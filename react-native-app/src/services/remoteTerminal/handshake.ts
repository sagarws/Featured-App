import { fromUtf8, utf8 } from './bytes';
import { Channel, type ByteTransport, type WireMessage } from './channel';
import {
  HANDSHAKE_TIMEOUT_MS,
  PROTOCOL_VERSION,
  SESSION_MAX_FRAME,
} from './constants';
import {
  deriveSessionKeys,
  deviceIdFromPublicKey,
  equalBytes,
  fingerprintOf,
  fromBase64,
  newEphemeral,
  pairedProof,
  pairProof,
  randomNonce,
  sharedSecret,
  sign,
  toBase64,
  transcriptHash,
  verify,
  type Identity,
} from './crypto';

/**
 * The phone's side of the connection setup (Featured App runs the other,
 * electron/main/remote/core/handshake.ts, with purpose 'terminal'):
 *
 *   phone → computer   hello {eph, nonce, id, name, os, pub, purpose:'terminal'}
 *   computer → phone   hello {eph, nonce, id, name, os, pub, …}, then {sig}
 *        T = SHA-256(label ‖ C ‖ H); keys = HKDF(X25519(eph, eph'), T)
 *   ── encrypted from here ──
 *   phone → computer   auth {sig: Ed25519(phone key, T), method:'pair'|'device', proof?}
 *   computer → phone   granted {hostProof?} | denied {code, message}
 *
 * There is no account or sign-in: a phone is trusted because it paired with
 * the one-time code shown on that computer, and is recognised afterwards by
 * its key. The phone checks the computer's key hashes to the ID it dialled
 * and matches the fingerprint pinned at pairing.
 */

export type DenyCode =
  | 'terminal-off'
  | 'not-paired'
  | 'wrong-code'
  | 'no-pairing'
  | 'rate-limited'
  | 'agent-offline'
  | 'too-many'
  | 'not-accepting';

export type HandshakeErrorCode =
  | DenyCode
  | 'identity'
  | 'key-changed'
  | 'protocol'
  | 'network';

export class HandshakeError extends Error {
  constructor(
    readonly code: HandshakeErrorCode,
    message: string,
    readonly retryAfterMs = 0,
  ) {
    super(message);
    this.name = 'HandshakeError';
  }
}

const DENY_CODES: readonly DenyCode[] = [
  'terminal-off',
  'not-paired',
  'wrong-code',
  'no-pairing',
  'rate-limited',
  'agent-offline',
  'too-many',
  'not-accepting',
];

export interface HostInfo {
  id: string;
  name: string;
  os: string;
  fingerprint: string;
}

export interface HandshakeOptions {
  identity: Identity;
  /** Shown on the computer's page. */
  phoneName: string;
  phoneOs: string;
  /** The computer the user chose; its key must hash to this. */
  expectedId: string;
  /** From the QR code or the first pairing; a different key is refused. */
  pinnedFingerprint?: string;
  auth: { method: 'pair'; code: string } | { method: 'device' };
}

export interface HandshakeResult {
  channel: Channel;
  host: HostInfo;
}

const clean = (v: unknown, max: number): string =>
  typeof v === 'string'
    ? v
        // eslint-disable-next-line no-control-regex -- strips control characters from the computer's name
        .replace(/[\u0000-\u001f\u007f]/g, '')
        .trim()
        .slice(0, max)
    : '';

export const runHandshake = async (
  transport: ByteTransport,
  options: HandshakeOptions,
): Promise<HandshakeResult> => {
  const channel = new Channel(transport);
  try {
    const eph = newEphemeral();
    const clientFrame = utf8(
      JSON.stringify({
        t: 'hello',
        v: PROTOCOL_VERSION,
        role: 'client',
        eph: toBase64(eph.publicRaw),
        nonce: toBase64(randomNonce()),
        id: options.identity.id,
        name: options.phoneName.slice(0, 64),
        os: options.phoneOs.slice(0, 64),
        platform: 'linux',
        pub: toBase64(options.identity.publicKey),
        purpose: 'terminal',
      }),
    );
    channel.sendRaw(clientFrame);
    const hostFrame = await channel.receiveRaw(HANDSHAKE_TIMEOUT_MS);
    const sigFrame = await channel.receiveRaw(HANDSHAKE_TIMEOUT_MS);

    let hello: Record<string, unknown>;
    try {
      hello = JSON.parse(fromUtf8(hostFrame)) as Record<string, unknown>;
    } catch {
      throw new HandshakeError('protocol', 'Not a Featured App computer.');
    }
    if (hello.t !== 'hello' || hello.role !== 'host')
      throw new HandshakeError('protocol', 'Not a Featured App computer.');
    if (hello.v !== PROTOCOL_VERSION)
      throw new HandshakeError(
        'protocol',
        'The computer runs an incompatible version of Featured App. Update both.',
      );
    const hostPub =
      typeof hello.pub === 'string' ? fromBase64(hello.pub) : null;
    const hostEph =
      typeof hello.eph === 'string' ? fromBase64(hello.eph) : null;
    if (!hostPub || !hostEph || hostEph.length !== 32)
      throw new HandshakeError('protocol', 'Bad answer from the computer.');

    const transcript = transcriptHash(clientFrame, hostFrame);
    let sig: Uint8Array | null = null;
    try {
      const s = JSON.parse(fromUtf8(sigFrame)) as Record<string, unknown>;
      sig = typeof s.sig === 'string' ? fromBase64(s.sig) : null;
    } catch {
      sig = null;
    }
    if (!sig || !verify(hostPub, transcript, sig))
      throw new HandshakeError(
        'identity',
        'The computer could not prove its identity.',
      );

    const host: HostInfo = {
      id: deviceIdFromPublicKey(hostPub),
      name: clean(hello.name, 64),
      os: clean(hello.os, 64),
      fingerprint: fingerprintOf(hostPub),
    };
    if (host.id !== options.expectedId)
      throw new HandshakeError(
        'identity',
        `That relay answered as ${host.id}, not ${options.expectedId}.`,
      );
    if (
      options.pinnedFingerprint &&
      host.fingerprint.replace(/\s/g, '') !==
        options.pinnedFingerprint.replace(/\s/g, '').toUpperCase()
    )
      throw new HandshakeError(
        'key-changed',
        'The computer’s security key is not the one you paired with. If Featured App was not reinstalled there, someone may be impersonating it.',
      );

    const keys = deriveSessionKeys(sharedSecret(eph, hostEph), transcript);
    channel.setKeys(keys.clientToHost, keys.hostToClient);
    channel.endRawMode();

    const auth: WireMessage = {
      t: 'auth',
      sig: toBase64(sign(options.identity, transcript)),
      method: options.auth.method,
    };
    if (options.auth.method === 'pair')
      auth.proof = toBase64(pairProof(options.auth.code, transcript));
    channel.send(auth);

    const answer = await channel.receive(HANDSHAKE_TIMEOUT_MS);
    if (answer.t === 'denied') {
      const code = DENY_CODES.includes(answer.code as DenyCode)
        ? (answer.code as DenyCode)
        : 'not-accepting';
      throw new HandshakeError(
        code,
        typeof answer.message === 'string' ? answer.message : code,
        Number(answer.retryAfterMs) || 0,
      );
    }
    if (answer.t !== 'granted')
      throw new HandshakeError(
        'protocol',
        'Unexpected answer from the computer.',
      );
    if (options.auth.method === 'pair') {
      const proof =
        typeof answer.hostProof === 'string'
          ? fromBase64(answer.hostProof)
          : null;
      if (
        !proof ||
        !equalBytes(proof, pairedProof(options.auth.code, transcript))
      )
        throw new HandshakeError(
          'identity',
          'The computer could not prove it showed this code.',
        );
    }
    channel.maxFrame = SESSION_MAX_FRAME;
    return { channel, host };
  } catch (error) {
    channel.close('Handshake failed.');
    if (error instanceof HandshakeError) throw error;
    throw new HandshakeError(
      'network',
      error instanceof Error ? error.message : String(error),
    );
  }
};
