import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/nowhere', getPath: () => '/nowhere' } }))

import { agentRuntime, installBundle, readBundleManifest, writeInstallJson, writeNodeWrapper } from '../electron/main/terminal/installer'
import { crc32, extractZip, readZip } from '../electron/main/terminal/zip'

interface Entry {
  name: string
  data: Buffer
  mode?: number
  type?: number
  deflate?: boolean
}

/** A zip the way scripts/build-terminal-agent.mjs writes it. */
function makeZip(entries: Entry[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const e of entries) {
    const name = Buffer.from(e.name)
    const packed = e.deflate === false ? e.data : deflateRawSync(e.data)
    const method = e.deflate === false ? 0 : 8
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(crc32(e.data), 14)
    local.writeUInt32LE(packed.length, 18)
    local.writeUInt32LE(e.data.length, 22)
    local.writeUInt16LE(name.length, 26)
    locals.push(local, name, packed)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(method, 10)
    central.writeUInt32LE(crc32(e.data), 16)
    central.writeUInt32LE(packed.length, 20)
    central.writeUInt32LE(e.data.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE((((e.type ?? 0o100000) | (e.mode ?? 0o644)) << 16) >>> 0, 38)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, name)
    offset += local.length + name.length + packed.length
  }
  const size = centrals.reduce((n, b) => n + b.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(size, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, ...centrals, end])
}

const dirs: string[] = []
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'fa-agent-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('terminal agent zip', () => {
  it('unpacks files with their permissions', () => {
    const dir = tmp()
    const zip = makeZip([
      { name: 'agent/dist/main.js', data: Buffer.from('console.log(1)\n') },
      { name: 'agent/bin/spawn-helper', data: Buffer.alloc(5000, 1), mode: 0o755 },
      { name: 'stored.txt', data: Buffer.from('plain'), deflate: false }
    ])
    expect(extractZip(zip, join(dir, 'out'))).toBe(3)
    expect(readFileSync(join(dir, 'out/agent/dist/main.js'), 'utf8')).toBe('console.log(1)\n')
    expect(readFileSync(join(dir, 'out/stored.txt'), 'utf8')).toBe('plain')
    expect(statSync(join(dir, 'out/agent/bin/spawn-helper')).mode & 0o777).toBe(0o755)
    expect(statSync(join(dir, 'out/agent/dist/main.js')).mode & 0o022).toBe(0)
  })

  it('refuses paths outside the folder, symlinks and damaged data', () => {
    const dir = tmp()
    for (const name of ['../evil.js', '/etc/evil', 'a/../../evil']) {
      expect(() => extractZip(makeZip([{ name, data: Buffer.from('x') }]), join(dir, 'out'))).toThrow(/Unsafe path/)
    }
    expect(existsSync(join(dir, 'evil.js'))).toBe(false)
    expect(() => readZip(makeZip([{ name: 'link', data: Buffer.from('/etc/passwd'), type: 0o120000, mode: 0o777 }]))).toThrow(/non-regular/)
    const zip = makeZip([{ name: 'a.txt', data: Buffer.from('hello world, hello world'), deflate: false }])
    zip[36] = zip[36]! ^ 0xff // a byte of the stored data (header 30 + name 5)
    expect(() => readZip(zip)).toThrow(/Damaged/)
    expect(() => readZip(Buffer.from('not a zip at all, definitely not one'))).toThrow(/Not a zip/)
  })

  it('reads the zip the bundle script builds', () => {
    const bundle = join(__dirname, '..', 'resources', 'terminal-agent')
    const manifest = readBundleManifest(bundle)
    if (!manifest) return // not built in this checkout
    const zip = readFileSync(join(bundle, 'terminal-agent.zip'))
    expect(createHash('sha256').update(zip).digest('hex')).toBe(manifest.sha256)
    const names = readZip(zip).map(e => e.name)
    expect(names).toContain('agent/dist/main.js')
    expect(names).toContain('agent/dist/claude-hook.js')
    for (const p of manifest.platforms) expect(names).toContain(`agent/node_modules/node-pty/prebuilds/${p}/pty.node`)
    const helper = readZip(zip).find(e => e.name.endsWith('darwin-arm64/spawn-helper'))
    expect(helper?.mode).toBe(0o755)
  })
})

describe('terminal agent install', () => {
  const bundle = (root: string, files: Entry[]) => {
    const from = join(root, 'bundle')
    mkdirSync(from)
    const zip = makeZip(files)
    const sha256 = createHash('sha256').update(zip).digest('hex')
    writeFileSync(join(from, 'terminal-agent.zip'), zip)
    const manifest = { version: '0.1.0+abc', sha256, size: zip.length, platforms: ['darwin-arm64'] }
    writeFileSync(join(from, 'terminal-agent.json'), JSON.stringify(manifest))
    return { from, manifest }
  }

  it('checks the checksum, installs once per version and reuses it', () => {
    const root = tmp()
    const { from, manifest } = bundle(root, [{ name: 'agent/dist/main.js', data: Buffer.from('// agent\n') }])
    expect(readBundleManifest(from)).toEqual(manifest)
    const main = installBundle(manifest, from, join(root, 'install'))
    expect(main).toBe(join(root, 'install', manifest.version, 'agent', 'dist', 'main.js'))
    expect(readFileSync(main, 'utf8')).toBe('// agent\n')

    // Second call: already installed, the zip is not even read.
    rmSync(join(from, 'terminal-agent.zip'))
    expect(installBundle(manifest, from, join(root, 'install'))).toBe(main)

    // A different checksum than the zip's: refused, nothing left behind.
    writeFileSync(join(from, 'terminal-agent.zip'), Buffer.from('tampered'))
    expect(() => installBundle({ ...manifest, version: '0.2.0' }, from, join(root, 'install'))).toThrow(/checksum/)
    expect(existsSync(join(root, 'install', '0.2.0'))).toBe(false)
  })

  it('rejects malformed manifests', () => {
    const root = tmp()
    writeFileSync(join(root, 'terminal-agent.json'), JSON.stringify({ version: '../../x', sha256: 'a'.repeat(64) }))
    expect(readBundleManifest(root)).toBeNull()
    writeFileSync(join(root, 'terminal-agent.json'), JSON.stringify({ version: '1.0.0', sha256: 'nothex' }))
    expect(readBundleManifest(root)).toBeNull()
    expect(readBundleManifest(join(root, 'missing'))).toBeNull()
  })

  it('writes the node wrapper and install.json without taking over another install', () => {
    const root = tmp()
    const wrapper = writeNodeWrapper(root, "/Applications/Featured App's.app/Contents/MacOS/Featured App")
    expect(statSync(wrapper).mode & 0o777).toBe(0o755)
    expect(readFileSync(wrapper, 'utf8')).toContain(`ELECTRON_RUN_AS_NODE=1 exec '/Applications/Featured App'\\''s.app/Contents/MacOS/Featured App' "$@"`)

    const data = join(root, 'data')
    mkdirSync(data)
    writeInstallJson(data, '/a/main.js', wrapper)
    expect(JSON.parse(readFileSync(join(data, 'install.json'), 'utf8'))).toMatchObject({ agentMain: '/a/main.js', installedBy: 'featured-app' })
    expect(statSync(join(data, 'install.json')).mode & 0o077).toBe(0)

    // An install from the remote-terminal project that still exists stays.
    const other = join(root, 'repo-main.js')
    writeFileSync(other, '')
    writeFileSync(join(data, 'install.json'), JSON.stringify({ agentMain: other, nodePath: 'node' }))
    writeInstallJson(data, '/a/main.js', wrapper)
    expect((JSON.parse(readFileSync(join(data, 'install.json'), 'utf8')) as { agentMain: string }).agentMain).toBe(other)
  })

  it('runs the agent with the plugin helper only in a packaged Mac app', () => {
    expect(agentRuntime('/x/Featured App', false, 'darwin')).toBe('/x/Featured App')
    expect(agentRuntime('/x/Featured App', true, 'linux')).toBe('/x/Featured App')
    expect(agentRuntime('/missing/MacOS/Featured App', true, 'darwin')).toBe('/missing/MacOS/Featured App')
  })
})
