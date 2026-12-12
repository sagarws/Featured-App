#!/usr/bin/env node
/**
 * Bundles the remote-terminal agent into resources/terminal-agent/ so Featured
 * App can install and run it on any Mac by itself (Sidebar → Remote Terminal →
 * Allow phones). Run after changing the agent:
 *
 *   RT_REPO=../remote-terminal node scripts/build-terminal-agent.mjs
 *
 * Needs `npm install && npm run build` in the remote-terminal repo first.
 *
 * Output:
 *   resources/terminal-agent/terminal-agent.zip
 *     agent/dist/main.js, agent/dist/claude-hook.js   one ESM file each (esbuild)
 *     agent/node_modules/node-pty/                     lib + macOS prebuilds (N-API)
 *     agent/package.json                               {"type":"module"}
 *     web/dist/                                        the browser client the agent serves
 *   resources/terminal-agent/terminal-agent.json      {version, sha256, size, platforms}
 *
 * The agent runs on Electron's own Node (ELECTRON_RUN_AS_NODE), so the
 * target Mac needs no Node install. node-pty's N-API binary loads there as is.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateRawSync } from 'node:zlib'
import { build } from 'esbuild'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(process.env.RT_REPO || join(root, '..', 'remote-terminal'))
const outDir = join(root, 'resources', 'terminal-agent')
const PLATFORMS = ['darwin-arm64', 'darwin-x64']

const need = path => {
  if (!existsSync(path)) {
    console.error(`missing ${path}\nRun \`npm install && npm run build\` in ${repo} (or set RT_REPO).`)
    process.exit(1)
  }
  return path
}
need(join(repo, 'apps/local-agent/dist/main.js'))
need(join(repo, 'apps/web/dist/index.html'))
const ptyDir = need(join(repo, 'node_modules/node-pty'))
for (const p of PLATFORMS) need(join(ptyDir, 'prebuilds', p, 'pty.node'))

const agentPkg = JSON.parse(readFileSync(join(repo, 'apps/local-agent/package.json'), 'utf8'))
const ptyPkg = JSON.parse(readFileSync(join(ptyDir, 'package.json'), 'utf8'))

/** @type {{name: string, data: Buffer, mode: number}[]} */
const files = []
const add = (name, data, mode = 0o644) => files.push({ name, data: Buffer.from(data), mode })
const addTree = (from, to, keep = () => true) => {
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const src = join(from, entry.name)
    const rel = relative(from, src).split(sep).join('/')
    if (entry.isDirectory()) addTree(src, `${to}/${rel}`, keep)
    else if (entry.isFile() && keep(src)) add(`${to}/${rel}`, readFileSync(src), statSync(src).mode & 0o777)
  }
}

// 1. The agent and the Claude hook, one file each. node-pty stays external (native).
for (const entry of ['main', 'claude-hook']) {
  const result = await build({
    entryPoints: [join(repo, `apps/local-agent/dist/${entry}.js`)],
    absWorkingDir: repo,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    external: ['node-pty'],
    // Bundled CommonJS dependencies (ws, qrcode) call require().
    banner: { js: "import { createRequire as __rtCreateRequire } from 'node:module'; const require = __rtCreateRequire(import.meta.url);" },
    write: false,
    logLevel: 'warning',
    legalComments: 'none',
  })
  add(`agent/dist/${entry}.js`, result.outputFiles[0].contents)
}
add('agent/package.json', JSON.stringify({ name: 'remote-terminal-agent', version: agentPkg.version, private: true, type: 'module' }, null, 2) + '\n')

// 2. node-pty: its JavaScript and the macOS binaries (spawn-helper must stay executable).
add('agent/node_modules/node-pty/package.json', JSON.stringify({ name: 'node-pty', version: ptyPkg.version, main: ptyPkg.main, license: ptyPkg.license }, null, 2) + '\n')
addTree(join(ptyDir, 'lib'), 'agent/node_modules/node-pty/lib', src => src.endsWith('.js') && !src.endsWith('.test.js'))
for (const p of PLATFORMS) addTree(join(ptyDir, 'prebuilds', p), `agent/node_modules/node-pty/prebuilds/${p}`)
if (existsSync(join(ptyDir, 'LICENSE'))) add('agent/node_modules/node-pty/LICENSE', readFileSync(join(ptyDir, 'LICENSE')))

// 3. The browser client the agent serves (optional for phones, kept for completeness).
addTree(join(repo, 'apps/web/dist'), 'web/dist', src => !src.endsWith('.map'))

// ── zip (deflate, Unix modes kept) ──
const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = buf => {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1 // fixed date: reproducible zips
const locals = []
const centrals = []
let offset = 0
for (const f of files.sort((a, b) => a.name.localeCompare(b.name))) {
  const name = Buffer.from(f.name, 'utf8')
  const packed = deflateRawSync(f.data, { level: 9 })
  const crc = crc32(f.data)
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0)
  local.writeUInt16LE(20, 4)
  local.writeUInt16LE(0x0800, 6) // UTF-8 names
  local.writeUInt16LE(8, 8) // deflate
  local.writeUInt16LE(0, 10)
  local.writeUInt16LE(DOS_DATE, 12)
  local.writeUInt32LE(crc, 14)
  local.writeUInt32LE(packed.length, 18)
  local.writeUInt32LE(f.data.length, 22)
  local.writeUInt16LE(name.length, 26)
  local.writeUInt16LE(0, 28)
  locals.push(local, name, packed)
  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014b50, 0)
  central.writeUInt16LE((3 << 8) | 20, 4) // made by Unix
  central.writeUInt16LE(20, 6)
  central.writeUInt16LE(0x0800, 8)
  central.writeUInt16LE(8, 10)
  central.writeUInt16LE(0, 12)
  central.writeUInt16LE(DOS_DATE, 14)
  central.writeUInt32LE(crc, 16)
  central.writeUInt32LE(packed.length, 20)
  central.writeUInt32LE(f.data.length, 24)
  central.writeUInt16LE(name.length, 28)
  central.writeUInt32LE(((0o100000 | f.mode) << 16) >>> 0, 38) // regular file + mode
  central.writeUInt32LE(offset, 42)
  centrals.push(central, name)
  offset += local.length + name.length + packed.length
}
const centralSize = centrals.reduce((n, b) => n + b.length, 0)
const end = Buffer.alloc(22)
end.writeUInt32LE(0x06054b50, 0)
end.writeUInt16LE(files.length, 8)
end.writeUInt16LE(files.length, 10)
end.writeUInt32LE(centralSize, 12)
end.writeUInt32LE(offset, 16)
const zip = Buffer.concat([...locals, ...centrals, end])

mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, 'terminal-agent.zip'), zip)
const sha256 = createHash('sha256').update(zip).digest('hex')
const manifest = { version: `${agentPkg.version}+${sha256.slice(0, 12)}`, agentVersion: agentPkg.version, sha256, size: zip.length, files: files.length, platforms: PLATFORMS }
writeFileSync(join(outDir, 'terminal-agent.json'), JSON.stringify(manifest, null, 2) + '\n')
console.log(`wrote ${relative(root, join(outDir, 'terminal-agent.zip'))}: ${files.length} files, ${(zip.length / 1024 / 1024).toFixed(1)} MB, version ${manifest.version}`)
