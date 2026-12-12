import {
  CODE_ALPHABET,
  CODE_LENGTH,
  DEFAULT_RELAY,
  QR_PREFIX,
} from './constants';
import { normaliseCode } from './crypto';

/** What the phone needs to pair with a computer. */
export interface PairingTarget {
  id: string;
  code: string;
  /** From the QR code: the computer's key fingerprint, checked before anything is sent. */
  fingerprint?: string;
  name?: string;
  relay: string;
}

const CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

export const isDeviceId = (v: string): boolean => /^\d{8}$/.test(v);
export const isPairingCode = (v: string): boolean =>
  CODE_RE.test(normaliseCode(v));

/** The 8-digit ID from what someone typed ("1930 4289" too). */
export const parseComputerId = (v: string): string | null => {
  const compact = v.replace(/[\s-]/g, '');
  return isDeviceId(compact) ? compact : null;
};

/** The relay field of a QR code: host:port or ws(s)://…, nothing else. */
const validRelay = (v: string | null): string | null =>
  v &&
  v.length < 256 &&
  (/^wss?:\/\/[^\s/]+(\/\S*)?$/i.test(v) || /^[\w.-]+:\d{2,5}$/.test(v))
    ? v
    : null;

/** Featured App's pairing QR code, or null for anything else. */
export const parsePairingQr = (text: string): PairingTarget | null => {
  if (!text.startsWith(QR_PREFIX)) return null;
  const q = new URLSearchParams(text.slice(QR_PREFIX.length));
  const id = q.get('id') ?? '';
  const code = normaliseCode(q.get('code') ?? '');
  const fp = (q.get('fp') ?? '').toUpperCase();
  if (q.get('v') !== '1' || !isDeviceId(id) || !isPairingCode(code))
    return null;
  return {
    id,
    code,
    ...(/^[0-9A-F]{32}$/.test(fp)
      ? { fingerprint: fp.replace(/(.{4})(?=.)/g, '$1 ') }
      : {}),
    ...(q.get('name') ? { name: (q.get('name') ?? '').slice(0, 64) } : {}),
    relay: validRelay(q.get('relay')) ?? DEFAULT_RELAY,
  };
};
