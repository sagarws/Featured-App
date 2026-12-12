import { gcm } from '@noble/ciphers/aes.js';
import { ed25519, x25519 } from '@noble/curves/ed25519.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import {
  concat,
  equalBytes,
  fromBase64,
  toBase64,
  toHex,
  u32,
  utf8,
} from './bytes';
import { PAIR_LABEL, PAIRED_LABEL, PROTOCOL_LABEL } from './constants';

/**
 * The phone's half of Featured App's Remote Desktop cryptography
 * (electron/main/remote/core/crypto.ts there), with audited pure-JS
 * primitives: Ed25519 identity, X25519 per connection, HKDF-SHA256,
 * AES-256-GCM with strict counters, HMAC proofs. Byte-for-byte the same
 * encodings, so tests/terminalInterop checks one against the other.
 *
 * Randomness comes from crypto.getRandomValues (react-native-get-random-values,
 * loaded first thing in index.js).
 */

/** Ed25519 SubjectPublicKeyInfo header: what Node's export('der','spki') starts with. */
const ED25519_SPKI_PREFIX = Uint8Array.of(
  0x30,
  0x2a,
  0x30,
  0x05,
  0x06,
  0x03,
  0x2b,
  0x65,
  0x70,
  0x03,
  0x21,
  0x00,
);

export interface Identity {
  /** 32-byte Ed25519 private key (seed). */
  secret: Uint8Array;
  /** SPKI DER, 44 bytes: what goes on the wire as `pub`. */
  publicKey: Uint8Array;
  /** 8 digits, derived from the key. */
  id: string;
}

export const spkiFromRaw = (raw: Uint8Array): Uint8Array =>
  concat(ED25519_SPKI_PREFIX, raw);

/** The raw 32-byte key inside an Ed25519 SPKI, or null for anything else. */
export const rawFromSpki = (der: Uint8Array): Uint8Array | null =>
  der.length === 44 && equalBytes(der.subarray(0, 12), ED25519_SPKI_PREFIX)
    ? der.subarray(12)
    : null;

/** SHA-256 of the key, first 8 bytes as a big-endian number, mod 10⁸. */
export const deviceIdFromPublicKey = (der: Uint8Array): string => {
  const h = sha256(der);
  let n = 0n;
  for (let i = 0; i < 8; i++) n = (n << 8n) | BigInt(h[i]!);
  return (n % 100_000_000n).toString().padStart(8, '0');
};

/** 128-bit fingerprint: 8 groups of 4 hex digits, as both apps show it. */
export const fingerprintOf = (der: Uint8Array): string =>
  toHex(sha256(der))
    .slice(0, 32)
    .toUpperCase()
    .replace(/(.{4})(?=.)/g, '$1 ');

export const identityFromSecret = (secret: Uint8Array): Identity => {
  const publicKey = spkiFromRaw(ed25519.getPublicKey(secret));
  return { secret, publicKey, id: deviceIdFromPublicKey(publicKey) };
};

export const newIdentity = (): Identity =>
  identityFromSecret(ed25519.utils.randomSecretKey());

export const sign = (identity: Identity, message: Uint8Array): Uint8Array =>
  ed25519.sign(message, identity.secret);

export const verify = (
  publicKeyDer: Uint8Array,
  message: Uint8Array,
  signature: Uint8Array,
): boolean => {
  const raw = rawFromSpki(publicKeyDer);
  if (!raw) return false;
  try {
    return ed25519.verify(signature, message, raw);
  } catch {
    return false;
  }
};

export interface Ephemeral {
  secret: Uint8Array;
  publicRaw: Uint8Array;
}

export const newEphemeral = (): Ephemeral => {
  const secret = x25519.utils.randomSecretKey();
  return { secret, publicRaw: x25519.getPublicKey(secret) };
};

export const sharedSecret = (own: Ephemeral, peer: Uint8Array): Uint8Array => {
  if (peer.length !== 32) throw new Error('Bad key share.');
  const secret = x25519.getSharedSecret(own.secret, peer);
  if (secret.every(b => b === 0)) throw new Error('Bad key share.');
  return secret;
};

export const transcriptHash = (
  clientHello: Uint8Array,
  hostHello: Uint8Array,
): Uint8Array =>
  sha256(
    concat(
      utf8(PROTOCOL_LABEL),
      u32(clientHello.length),
      clientHello,
      u32(hostHello.length),
      hostHello,
    ),
  );

export interface SessionKeys {
  clientToHost: Uint8Array;
  hostToClient: Uint8Array;
}

export const deriveSessionKeys = (
  secret: Uint8Array,
  transcript: Uint8Array,
): SessionKeys => {
  const derive = (info: string) =>
    hkdf(sha256, secret, transcript, utf8(`${PROTOCOL_LABEL} ${info}`), 32);
  return { clientToHost: derive('c2h'), hostToClient: derive('h2c') };
};

/** Nonce for frame `counter`: 4 zero bytes, then the counter as u64 big-endian. */
const nonceFor = (counter: number): Uint8Array => {
  const nonce = new Uint8Array(12);
  let c = counter;
  for (let i = 11; i >= 4; i--) {
    nonce[i] = c % 256;
    c = Math.floor(c / 256);
  }
  return nonce;
};

export const seal = (
  key: Uint8Array,
  counter: number,
  plain: Uint8Array,
): Uint8Array => gcm(key, nonceFor(counter)).encrypt(plain);

/** Throws when the frame was altered, replayed or reordered. */
export const open = (
  key: Uint8Array,
  counter: number,
  sealed: Uint8Array,
): Uint8Array => gcm(key, nonceFor(counter)).decrypt(sealed);

/** Pairing codes: upper case, no spaces or dashes. */
export const normaliseCode = (value: string): string =>
  value.toUpperCase().replace(/[\s-]/g, '');

const codeProof = (code: string, label: string, transcript: Uint8Array) =>
  hmac(
    sha256,
    utf8(normaliseCode(code)),
    concat(utf8(`${PROTOCOL_LABEL} ${label}`), transcript),
  );

/** Sent by the phone: it knows the code the computer shows. */
export const pairProof = (code: string, transcript: Uint8Array) =>
  codeProof(code, PAIR_LABEL, transcript);

/** Expected from the computer: it knew the code too. */
export const pairedProof = (code: string, transcript: Uint8Array) =>
  codeProof(code, PAIRED_LABEL, transcript);

export const randomNonce = (): Uint8Array => randomBytes(32);

export { equalBytes, fromBase64, toBase64 };
