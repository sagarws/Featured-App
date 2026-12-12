import { createHmac, randomInt } from 'node:crypto'
import {
  TERMINAL_CODE_ALPHABET,
  TERMINAL_CODE_LENGTH,
  TERMINAL_PAIR_LABEL,
  TERMINAL_PAIRED_LABEL,
  TERMINAL_QR_PREFIX
} from '@shared/constants/terminal'
import { PROTOCOL_LABEL } from '../remote/core/crypto'

/*
 * Remote Terminal, the parts with no I/O: pairing codes and proofs, the QR
 * payload, and the filter on what a phone may ask the agent to do.
 *
 * After the Remote Desktop key exchange (purpose 'terminal') the phone sends
 *   {t:'auth', sig, method:'pair', proof: HMAC(code, label‖' terminal-pair'‖T)}   first time
 *   {t:'auth', sig, method:'device'}                                               afterwards
 * and the host answers {t:'granted', hostProof?} or {t:'denied', code}. The
 * host proof (pairing only) shows the phone that this computer knew the code,
 * so a typed ID cannot be answered by an impostor key.
 *
 * Session: {t:'rt', m} carries one remote-terminal protocol message either
 * way (packages/protocol in the remote-terminal repo); {t:'ping'} / {t:'pong'}
 * keep the link alive; {t:'bye', code, message} ends it.
 */

export const newPairingCode = (): string =>
  Array.from({ length: TERMINAL_CODE_LENGTH }, () => TERMINAL_CODE_ALPHABET[randomInt(TERMINAL_CODE_ALPHABET.length)]).join('')

/** Typed codes: case and spaces/dashes ignored. */
export const normaliseCode = (value: string): string => value.toUpperCase().replace(/[\s-]/g, '')

const proof = (code: string, label: string, transcript: Buffer): Buffer =>
  createHmac('sha256', Buffer.from(normaliseCode(code), 'utf8')).update(`${PROTOCOL_LABEL} ${label}`).update(transcript).digest()

/** The phone's: it knows the code shown on this computer. */
export const pairProof = (code: string, transcript: Buffer): Buffer => proof(code, TERMINAL_PAIR_LABEL, transcript)

/** This computer's answer: it knew the code too. */
export const pairedProof = (code: string, transcript: Buffer): Buffer => proof(code, TERMINAL_PAIRED_LABEL, transcript)

export interface PairingQr {
  id: string
  code: string
  /** 32 hex digits, no spaces. */
  fingerprint: string
  name: string
  /** The relay this computer is registered on (host:port or wss://…); the phone dials it. */
  relay: string
}

export const pairingQrPayload = (q: PairingQr): string =>
  `${TERMINAL_QR_PREFIX}${new URLSearchParams({ v: '1', id: q.id, code: q.code, fp: q.fingerprint.replace(/\s/g, ''), name: q.name.slice(0, 64), ...(q.relay ? { relay: q.relay } : {}) }).toString()}`

// ── what a phone may send to the agent ──────────────────────────────────────

const PASS_THROUGH = new Set(['ping', 'session.list', 'session.attach', 'session.detach', 'input', 'resize', 'session.rename', 'session.kill', 'session.forget'])

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/**
 * The message to forward to the agent for one the phone sent, or null to
 * drop it. The bridge talks to the agent as its local admin, so this is the
 * line between "use the terminals" (allowed) and "administer the agent"
 * (pairing codes, devices, settings, turning remote access back on: refused).
 * The agent still validates every field itself.
 */
export const filterPhoneMessage = (m: unknown, clientId: string): Record<string, unknown> | null => {
  if (!isRecord(m) || typeof m['type'] !== 'string') return null
  const type = m['type']
  if (type === 'hello') return { type: 'hello', ...(typeof m['id'] === 'string' ? { id: m['id'] } : {}), clientId, clientKind: 'web', protocolVersion: m['protocolVersion'] }
  if (type === 'session.create') {
    // Never `shell` (a program to run) or `claudeArgs` (could carry --dangerously-skip-permissions).
    const out: Record<string, unknown> = { type, kind: m['kind'] === 'claude' ? 'claude' : 'shell' }
    for (const key of ['id', 'name', 'cwd', 'cols', 'rows', 'attach'] as const) if (m[key] !== undefined) out[key] = m[key]
    return out
  }
  // A phone may switch remote access off (emergency stop), never back on.
  if (type === 'remote.set') return m['enabled'] === false ? { type, enabled: false, ...(typeof m['id'] === 'string' ? { id: m['id'] } : {}) } : null
  return PASS_THROUGH.has(type) ? m : null
}

/** Agent messages a phone never gets (admin-only answers it cannot have asked for). */
const HIDDEN_FROM_PHONE = new Set(['devices', 'pairing', 'settings', 'urls'])

export const forwardToPhone = (m: unknown): boolean => isRecord(m) && typeof m['type'] === 'string' && !HIDDEN_FROM_PHONE.has(m['type'])
