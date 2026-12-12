import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { app } from 'electron'
import type { TerminalAgentInstall } from '@shared/types/terminal'
import { agentDataDir, agentPort } from './agent'
import { extractZip } from './zip'

/*
 * Installs and starts the remote-terminal agent bundled with this app
 * (resources/terminal-agent, from scripts/build-terminal-agent.mjs), so a
 * computer needs nothing else: "Allow phones" is the whole setup.
 *
 * - An agent that already answers on its port (started by the IDE extension
 *   or by hand) is used as it is: nothing is installed or started.
 * - The zip is checked against the SHA-256 in terminal-agent.json, unpacked
 *   into <userData>/terminal-agent/<version>, and run with this app's own
 *   Node (ELECTRON_RUN_AS_NODE), detached, so its terminals keep running when
 *   this app quits. It binds 127.0.0.1 only and keeps its data in
 *   ~/.remote-terminal like any other install.
 * - <userData>/terminal-agent/bin/node is a small wrapper the agent uses for
 *   Claude Code's hook script, and the IDE extension may use to start it.
 */

interface BundleManifest {
  version: string
  sha256: string
  size: number
  platforms: string[]
}

const bundleDir = (): string => (app.isPackaged ? join(process.resourcesPath, 'terminal-agent') : join(app.getAppPath(), 'resources', 'terminal-agent'))
const installRoot = (): string => join(app.getPath('userData'), 'terminal-agent')
export const platformKey = (): string => `${process.platform}-${process.arch}`

export const readBundleManifest = (dir = bundleDir()): BundleManifest | null => {
  try {
    const m = JSON.parse(readFileSync(join(dir, 'terminal-agent.json'), 'utf8')) as Partial<BundleManifest>
    if (typeof m.version !== 'string' || !/^[\w.+-]{1,64}$/.test(m.version)) return null
    if (typeof m.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(m.sha256)) return null
    return { version: m.version, sha256: m.sha256, size: Number(m.size) || 0, platforms: Array.isArray(m.platforms) ? m.platforms.map(String) : [] }
  } catch {
    return null
  }
}

export const agentHealthy = (port: number, timeoutMs = 1500): Promise<boolean> =>
  new Promise(resolve => {
    const req = request({ host: '127.0.0.1', port, path: '/api/health', method: 'GET', timeout: timeoutMs }, res => {
      res.resume()
      resolve(res.statusCode === 200)
    })
    req.on('error', () => resolve(false))
    req.on('timeout', () => {
      req.destroy()
      resolve(false)
    })
    req.end()
  })

/** Unpacks the bundle once per version; returns the agent's main.js. */
export function installBundle(manifest: BundleManifest, from = bundleDir(), root = installRoot()): string {
  const dir = join(root, manifest.version)
  const main = join(dir, 'agent', 'dist', 'main.js')
  const marker = join(dir, '.installed')
  if (existsSync(marker) && readFileSync(marker, 'utf8').trim() === manifest.sha256 && existsSync(main)) return main

  const zip = readFileSync(join(from, 'terminal-agent.zip'))
  const sha = createHash('sha256').update(zip).digest('hex')
  if (sha !== manifest.sha256) throw new Error('The bundled terminal agent is damaged (checksum mismatch). Reinstall Featured App.')
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const tmp = join(root, `.${manifest.version}.${randomBytes(4).toString('hex')}`)
  try {
    mkdirSync(tmp, { mode: 0o755 })
    extractZip(zip, tmp)
    writeFileSync(join(tmp, '.installed'), manifest.sha256 + '\n', { mode: 0o644 })
    rmSync(dir, { recursive: true, force: true })
    renameSync(tmp, dir)
  } catch (error) {
    rmSync(tmp, { recursive: true, force: true })
    throw error
  }
  return main
}

/**
 * The binary that runs the agent in Node mode. A signed Mac build uses
 * "<App> Helper (Plugin)": helpers carry build/entitlements.mac.inherit.plist,
 * which lets them load node-pty (ad-hoc signed), while the app itself keeps
 * library validation. Elsewhere (dev, unsigned) it is the app binary itself.
 */
export function agentRuntime(execPath = process.execPath, packaged = app.isPackaged, platform = process.platform): string {
  if (platform !== 'darwin' || !packaged) return execPath
  const name = `${basename(execPath)} Helper (Plugin)`
  const helper = join(dirname(execPath), '..', 'Frameworks', `${name}.app`, 'Contents', 'MacOS', name)
  return existsSync(helper) ? helper : execPath
}

const shellQuote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`

/** `node` for the agent's children: this app's binary in Node mode. Rewritten every start (the app may have moved). */
export function writeNodeWrapper(root = installRoot(), execPath = agentRuntime()): string {
  const bin = join(root, 'bin')
  mkdirSync(bin, { recursive: true, mode: 0o755 })
  const file = join(bin, 'node')
  writeFileSync(file, `#!/bin/sh\n# Written by Featured App: runs Node scripts with its built-in Node.\nELECTRON_RUN_AS_NODE=1 exec ${shellQuote(execPath)} "$@"\n`, { mode: 0o755 })
  chmodSync(file, 0o755)
  return file
}

/**
 * Tells the IDE extension where the agent is (it starts the agent from
 * install.json), unless that file points to another install that still exists.
 */
export function writeInstallJson(dataDir: string, agentMain: string, nodePath: string): void {
  const file = join(dataDir, 'install.json')
  try {
    const current = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    const ours = current['installedBy'] === 'featured-app'
    if (!ours && typeof current['agentMain'] === 'string' && existsSync(current['agentMain'])) return
  } catch {
    // missing or unreadable: write ours
  }
  writeFileSync(file, JSON.stringify({ agentMain, nodePath, installedBy: 'featured-app' }, null, 2) + '\n', { mode: 0o600 })
}

const childEnv = (dataDir: string, nodePath: string): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (k.startsWith('ELECTRON_') || k.startsWith('VSCODE_') || k === 'NODE_OPTIONS') continue
    env[k] = v
  }
  return { ...env, ELECTRON_RUN_AS_NODE: '1', RT_DATA_DIR: dataDir, RT_NODE_PATH: nodePath }
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

type Listener = (install: TerminalAgentInstall) => void

/** Install + start, one at a time; the page follows its state. */
export class AgentInstaller {
  status: TerminalAgentInstall
  private running: Promise<TerminalAgentInstall> | null = null

  constructor(private readonly onChange: Listener) {
    const manifest = readBundleManifest()
    this.status = {
      state: 'idle',
      message: null,
      bundledVersion: manifest?.version ?? null,
      managed: false,
    }
  }

  ensure(): Promise<TerminalAgentInstall> {
    this.running ??= this.run().finally(() => {
      this.running = null
    })
    return this.running
  }

  private set(next: Partial<TerminalAgentInstall>): TerminalAgentInstall {
    this.status = { ...this.status, ...next }
    this.onChange(this.status)
    return this.status
  }

  private async run(): Promise<TerminalAgentInstall> {
    const dataDir = agentDataDir()
    if (await agentHealthy(agentPort(dataDir))) return this.set({ state: 'running', message: null })

    const manifest = readBundleManifest()
    if (!manifest) {
      return this.set({ state: 'unavailable', message: 'This copy of Featured App has no terminal agent built in. Start the agent from the remote-terminal project instead.' })
    }
    if (!manifest.platforms.includes(platformKey())) {
      return this.set({ state: 'unavailable', message: `The built-in terminal agent supports ${manifest.platforms.join(', ')}; this computer is ${platformKey()}.` })
    }
    try {
      this.set({ state: 'installing', message: null, bundledVersion: manifest.version })
      const main = installBundle(manifest)
      const nodePath = writeNodeWrapper()
      mkdirSync(dataDir, { recursive: true, mode: 0o700 })
      writeInstallJson(dataDir, main, nodePath)

      this.set({ state: 'starting' })
      const log = openSync(join(dataDir, 'agent.log'), 'a', 0o600)
      try {
        const child = spawn(agentRuntime(), [main], {
          detached: true,
          stdio: ['ignore', log, log],
          env: childEnv(dataDir, nodePath),
          cwd: homedir(),
        })
        child.on('error', () => undefined)
        child.unref()
      } finally {
        closeSync(log)
      }
      for (let i = 0; i < 80; i++) {
        await sleep(250)
        if (await agentHealthy(agentPort(dataDir), 1000)) return this.set({ state: 'running', message: null, managed: true })
      }
      return this.set({ state: 'error', message: `The terminal agent did not start. See ${join(dataDir, 'agent.log')}.` })
    } catch (error) {
      return this.set({ state: 'error', message: error instanceof Error ? error.message : String(error) })
    }
  }
}
