import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { TerminalAgentStatus } from '@shared/types/terminal'

/*
 * The remote-terminal agent (github: remote-terminal, apps/local-agent): a
 * local service that owns the terminals and serves them on 127.0.0.1 only.
 * This app reaches it the way its IDE extension does: a WebSocket with the
 * admin token from its data folder (readable only by this user).
 */

export const DEFAULT_AGENT_PORT = 7420

export interface AgentEndpoint {
  port: number
  token: string
}

export const agentDataDir = (): string => {
  const dir = process.env['RT_DATA_DIR']?.trim()
  if (!dir) return join(homedir(), '.remote-terminal')
  return dir.startsWith('~/') ? join(homedir(), dir.slice(2)) : dir
}

const readJson = (file: string): Record<string, unknown> | null => {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8')) as unknown
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

const validPort = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0 && v < 65536

/** The running agent's port (agent.json), else the configured one, else the default. */
export const agentPort = (dir = agentDataDir()): number => {
  const runtime = readJson(join(dir, 'agent.json'))
  if (validPort(runtime?.['port'])) return runtime['port']
  const config = readJson(join(dir, 'config.json'))
  return validPort(config?.['port']) ? config['port'] : DEFAULT_AGENT_PORT
}

/** Port + admin token, or why there are none. */
export const readAgentEndpoint = (dir = agentDataDir()): AgentEndpoint | { error: string } => {
  const tokenFile = join(dir, 'admin.token')
  if (!existsSync(tokenFile)) return { error: 'The Remote Terminal agent is not installed on this computer (no admin token).' }
  let token: string
  try {
    token = readFileSync(tokenFile, 'utf8').trim()
  } catch {
    return { error: 'The Remote Terminal admin token is not readable.' }
  }
  if (!token) return { error: 'The Remote Terminal admin token is empty.' }
  return { port: agentPort(dir), token }
}

/** The agent's WebSocket, authenticated as its local admin. Loopback only. */
export const openAgentSocket = (endpoint: AgentEndpoint): WebSocket => {
  // Node's WebSocket (undici) takes headers in its init object; the DOM typings do not know that.
  const Ctor = WebSocket as unknown as new (url: string, init: { headers: Record<string, string> }) => WebSocket
  return new Ctor(`ws://127.0.0.1:${endpoint.port}/ws`, { headers: { Authorization: `Bearer ${endpoint.token}` } })
}

/** Anything a WebSocket delivered, as a parsed message, or null. */
export const parseAgentMessage = (data: unknown): Record<string, unknown> | null => {
  if (typeof data !== 'string') return null
  try {
    const m = JSON.parse(data) as unknown
    return m && typeof m === 'object' && typeof (m as Record<string, unknown>)['type'] === 'string' ? (m as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/**
 * One admin connection that keeps the page's view of the agent current:
 * online or not, its remote-access switch, how many terminals run. It
 * reconnects every few seconds while the agent is down.
 */
export class AgentMonitor {
  private ws: WebSocket | null = null
  private retry: NodeJS.Timeout | null = null
  private stopped = true
  private sessions = new Map<string, string>()
  status: TerminalAgentStatus

  constructor(
    private readonly onChange: (status: TerminalAgentStatus) => void,
    private readonly dir = agentDataDir()
  ) {
    this.status = { state: 'offline', message: null, port: agentPort(dir), remoteEnabled: true, sessions: 0, dataDir: dir }
  }

  start(): void {
    if (!this.stopped) return
    this.stopped = false
    this.open()
  }

  stop(): void {
    this.stopped = true
    if (this.retry) clearTimeout(this.retry)
    this.retry = null
    this.ws?.close()
    this.ws = null
  }

  /** Try now instead of at the next retry (the page was opened, a phone failed to connect). */
  refresh(): void {
    if (this.stopped || this.ws) return
    if (this.retry) clearTimeout(this.retry)
    this.retry = null
    this.open()
  }

  /** The agent's remote-access switch. Only this computer may turn it back on. */
  setRemote(enabled: boolean): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false
    this.ws.send(JSON.stringify({ type: 'remote.set', enabled }))
    return true
  }

  private set(patch: Partial<TerminalAgentStatus>): void {
    this.status = { ...this.status, ...patch }
    this.onChange(this.status)
  }

  private schedule(): void {
    if (this.stopped || this.retry) return
    this.retry = setTimeout(() => {
      this.retry = null
      this.open()
    }, 5000)
    this.retry.unref?.()
  }

  private open(): void {
    const endpoint = readAgentEndpoint(this.dir)
    if ('error' in endpoint) {
      this.set({ state: 'missing', message: endpoint.error, sessions: 0 })
      return this.schedule()
    }
    let ws: WebSocket
    try {
      ws = openAgentSocket(endpoint)
    } catch (error) {
      this.set({ state: 'offline', message: error instanceof Error ? error.message : String(error), port: endpoint.port })
      return this.schedule()
    }
    this.ws = ws
    ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', clientId: 'featured-app-monitor', clientKind: 'cli', protocolVersion: 1 }))
    ws.onmessage = event => this.handle(parseAgentMessage(event.data))
    ws.onclose = () => {
      if (this.ws !== ws) return
      this.ws = null
      this.sessions.clear()
      this.set({ state: 'offline', message: `The Remote Terminal agent is not running on port ${endpoint.port}.`, port: endpoint.port, sessions: 0 })
      this.schedule()
    }
    ws.onerror = () => undefined
  }

  private countSessions(): void {
    this.set({ sessions: [...this.sessions.values()].filter(s => s === 'running').length })
  }

  private handle(m: Record<string, unknown> | null): void {
    if (!m) return
    switch (m['type']) {
      case 'welcome': {
        const server = m['server'] as Record<string, unknown> | undefined
        this.set({ state: 'online', message: null, remoteEnabled: server?.['remoteEnabled'] !== false, port: agentPort(this.dir) })
        return
      }
      case 'remote.state':
        return this.set({ remoteEnabled: m['enabled'] !== false })
      case 'session.list': {
        this.sessions.clear()
        for (const s of Array.isArray(m['sessions']) ? (m['sessions'] as Record<string, unknown>[]) : []) this.sessions.set(String(s['id']), String(s['status']))
        return this.countSessions()
      }
      case 'session.created':
      case 'session.updated': {
        const s = m['session'] as Record<string, unknown> | undefined
        if (s) this.sessions.set(String(s['id']), String(s['status']))
        return this.countSessions()
      }
      case 'session.removed':
        this.sessions.delete(String(m['sessionId']))
        return this.countSessions()
    }
  }
}
