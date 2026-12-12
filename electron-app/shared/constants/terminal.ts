/*
 * Remote Terminal wire constants. The mobile app (react-native-boiler-plate,
 * src/services/remoteTerminal/constants.ts) has a copy: change both together.
 */

/** HMAC labels, appended to the Remote Desktop protocol label. */
export const TERMINAL_PAIR_LABEL = 'terminal-pair'
export const TERMINAL_PAIRED_LABEL = 'terminal-paired'

/** Pairing codes: 8 characters without look-alikes (0/O, 1/I/L). ~39 bits, one use, 5 minutes. */
export const TERMINAL_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const TERMINAL_CODE_LENGTH = 8
export const TERMINAL_PAIRING_MS = 5 * 60_000
/** Wrong codes before a pairing is cancelled (the limiter also locks the address / device out). */
export const TERMINAL_PAIRING_MAX_FAILURES = 5

/** What the QR code holds: featured-terminal:pair?v=1&id=…&code=…&fp=…&name=…&relay=… */
export const TERMINAL_QR_PREFIX = 'featured-terminal:pair?'

/** Phones connected at once. */
export const TERMINAL_MAX_PHONES = 4
/** Silence from a phone this long = gone (it pings every 10 s). */
export const TERMINAL_IDLE_MS = 45_000
