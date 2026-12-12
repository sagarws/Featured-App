import { randomBytes } from 'node:crypto'
import { TERMINAL_MAX_PHONES, TERMINAL_PAIRING_MAX_FAILURES, TERMINAL_PAIRING_MS } from '@shared/constants/terminal'
import type { TerminalConnection, TerminalPhone } from '@shared/types/terminal'
import { safeEqual } from '../remote/core/crypto'
import { SESSION_MAX_FRAME } from '../remote/core/channel'
import type { TerminalLink } from '../remote/core/handshake'
import type { AuthLimiter } from '../remote/core/limiter'
import type { AgentEndpoint } from './agent'
import { PhoneBridge, type ByeCode } from './bridge'
import { newPairingCode, pairedProof, pairProof } from './protocol'

/*
 * Who may use the terminals: phones paired with a one-time code, recognised
 * afterwards by the key pinned at pairing. No Electron here (tested over
 * real sockets in tests/terminalHost.test.ts); service.ts wires it to the app.
 */

export type TerminalDeny = 'terminal-off' | 'not-paired' | 'wrong-code' | 'no-pairing' | 'rate-limited' | 'agent-offline' | 'too-many'

const DENY_MESSAGES: Record<TerminalDeny, string> = {
  'terminal-off': 'Phone access is turned off on the computer (Featured App → Remote Terminal).',
  'not-paired': 'This phone is not paired with that computer (or was removed). Pair it again.',
  'wrong-code': 'Wrong pairing code.',
  'no-pairing': 'No pairing code is open on the computer, or it expired. Show a new one there.',
  'rate-limited': 'Too many failed attempts. Wait before trying again.',
  'agent-offline': 'The Remote Terminal agent is not running on the computer.',
  'too-many': 'Too many phones are connected to that computer.'
}

export interface TerminalHostDeps {
  enabled: () => boolean
  phones: () => TerminalPhone[]
  addPhone: (phone: TerminalPhone) => void
  touchPhone: (id: string, at: number) => void
  endpoint: () => AgentEndpoint | { error: string }
  limiter: AuthLimiter
  changed: () => void
  log: (line: string) => void
}

interface Pairing {
  code: string
  expiresAt: number
  failures: number
}

const b64 = (v: unknown, bytes: number): Buffer | null => {
  if (typeof v !== 'string' || v.length > 256) return null
  const buf = Buffer.from(v, 'base64')
  return buf.length === bytes ? buf : null
}

export class TerminalHost {
  private pairing: Pairing | null = null
  private bridges = new Map<string, PhoneBridge>()

  constructor(private readonly deps: TerminalHostDeps) {}

  // ── pairing ───────────────────────────────────────────────────────────────

  startPairing(now = Date.now()): { code: string; expiresAt: number } {
    this.pairing = { code: newPairingCode(), expiresAt: now + TERMINAL_PAIRING_MS, failures: 0 }
    this.deps.changed()
    return { code: this.pairing.code, expiresAt: this.pairing.expiresAt }
  }

  cancelPairing(): void {
    if (!this.pairing) return
    this.pairing = null
    this.deps.changed()
  }

  /** The open pairing, if it has not expired. */
  currentPairing(now = Date.now()): { code: string; expiresAt: number } | null {
    if (this.pairing && this.pairing.expiresAt <= now) this.pairing = null
    return this.pairing ? { code: this.pairing.code, expiresAt: this.pairing.expiresAt } : null
  }

  // ── connected phones ──────────────────────────────────────────────────────

  connections(): TerminalConnection[] {
    return [...this.bridges.values()].map(b => ({ phoneId: b.phone.id, name: b.phone.name, address: b.phone.address, since: b.since }))
  }

  disconnect(phoneId: string, code: ByeCode = 'disconnected'): void {
    this.bridges.get(phoneId)?.end(code)
  }

  disconnectAll(code: ByeCode): void {
    for (const b of [...this.bridges.values()]) b.end(code)
  }

  // ── a phone that finished the key exchange ────────────────────────────────

  handle = (link: TerminalLink): void => {
    const { channel, peer, auth, transcript } = link
    const deny = (code: TerminalDeny, retryAfterMs = 0): void => {
      this.deps.log(`[terminal] refused ${peer.id} (${peer.address}): ${code}`)
      channel.closeAfter({ t: 'denied', code, message: DENY_MESSAGES[code], retryAfterMs })
    }
    if (!this.deps.enabled()) return deny('terminal-off')

    const keys = [`term-addr:${peer.address}`, `term-id:${peer.id}`]
    const wait = this.deps.limiter.retryAfter(keys)
    if (wait > 0) return deny('rate-limited', wait)

    const now = Date.now()
    let hostProof: Buffer | null = null
    if (auth['method'] === 'pair') {
      const pairing = this.currentPairing(now)
      if (!pairing) {
        this.deps.limiter.failure(keys)
        return deny('no-pairing')
      }
      const proof = b64(auth['proof'], 32)
      if (!proof || !safeEqual(pairProof(pairing.code, transcript), proof)) {
        this.deps.limiter.failure(keys)
        if (this.pairing && ++this.pairing.failures >= TERMINAL_PAIRING_MAX_FAILURES) this.cancelPairing()
        return deny('wrong-code')
      }
      // One use: whoever paired, the code is gone.
      this.pairing = null
      hostProof = pairedProof(pairing.code, transcript)
      this.deps.addPhone({ id: peer.id, name: peer.name, os: peer.os, fingerprint: peer.fingerprint, pairedAt: now, lastSeenAt: now })
      this.deps.log(`[terminal] paired ${peer.id} "${peer.name}" (${peer.fingerprint})`)
    } else if (auth['method'] === 'device') {
      // The ID comes from the key, and the key is the one pinned at pairing.
      const known = this.deps.phones().find(p => p.id === peer.id)
      if (!known || known.fingerprint !== peer.fingerprint) {
        this.deps.limiter.failure(keys)
        return deny('not-paired')
      }
    } else {
      return deny('not-paired')
    }
    this.deps.limiter.success(keys)

    const endpoint = this.deps.endpoint()
    if ('error' in endpoint) return deny('agent-offline')
    this.bridges.get(peer.id)?.end('replaced')
    if (this.bridges.size >= TERMINAL_MAX_PHONES) return deny('too-many')

    channel.maxFrame = SESSION_MAX_FRAME
    channel.send({
      t: 'granted',
      method: auth['method'],
      sessionId: randomBytes(9).toString('base64url'),
      ...(hostProof ? { hostProof: hostProof.toString('base64') } : {})
    })
    this.deps.touchPhone(peer.id, now)
    const bridge = new PhoneBridge(channel, { id: peer.id, name: peer.name, address: peer.address }, endpoint, (ended, code) => {
      if (this.bridges.get(ended.phone.id) === ended) this.bridges.delete(ended.phone.id)
      this.deps.touchPhone(ended.phone.id, Date.now())
      this.deps.log(`[terminal] ${ended.phone.id} disconnected: ${code}`)
      this.deps.changed()
    })
    this.bridges.set(peer.id, bridge)
    this.deps.log(`[terminal] ${peer.id} "${peer.name}" connected from ${peer.address}`)
    this.deps.changed()
  }
}
