/*
 * Remote Terminal: phones (the mobile app) using this computer's terminals.
 * The terminals themselves belong to the remote-terminal agent on
 * 127.0.0.1; this app pairs phones and carries their traffic to it over the
 * Remote Desktop relay, end-to-end encrypted. See docs/REMOTE_TERMINAL.md.
 */

/** A phone allowed to connect: its Ed25519 key is pinned at pairing. */
export interface TerminalPhone {
  /** 8-digit ID derived from the phone's key (same rule as computers). */
  id: string
  name: string
  os: string
  /** Key fingerprint, as shown in the phone app. */
  fingerprint: string
  pairedAt: number
  lastSeenAt: number | null
}

/** A phone connected right now. */
export interface TerminalConnection {
  phoneId: string
  name: string
  address: string
  since: number
}

export type TerminalAgentState = 'online' | 'offline' | 'missing'

export interface TerminalAgentStatus {
  state: TerminalAgentState
  /** Why it is offline / missing, for the page. */
  message: string | null
  port: number
  /** The agent's own kill switch: off = phones are refused until it is turned back on here. */
  remoteEnabled: boolean
  /** Running terminals. */
  sessions: number
  dataDir: string
}

/**
 * The terminal agent built into this app: installed and started on "Allow
 * phones" when no agent is running yet.
 */
export interface TerminalAgentInstall {
  state: 'idle' | 'installing' | 'starting' | 'running' | 'error' | 'unavailable'
  message: string | null
  /** Version of the agent inside this app, null when it has none. */
  bundledVersion: string | null
  /** True when this app started the running agent. */
  managed: boolean
}

export interface TerminalPairing {
  /** One-time code, 8 characters; valid until expiresAt, then or after one use gone. */
  code: string
  expiresAt: number
  /** The QR code (PNG data URL) the phone scans: ID, code and this computer's key fingerprint. */
  qr: string
}

export interface TerminalStatus {
  /** "Allow phones" switch. Off = no phone can connect or pair. */
  enabled: boolean
  deviceId: string
  deviceName: string
  fingerprint: string
  relay: { address: string; state: 'off' | 'connecting' | 'online' | 'error'; error: string | null }
  agent: TerminalAgentStatus
  install: TerminalAgentInstall
  phones: TerminalPhone[]
  connections: TerminalConnection[]
  pairing: TerminalPairing | null
}
