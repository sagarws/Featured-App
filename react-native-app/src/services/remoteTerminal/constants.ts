/**
 * Remote Terminal wire constants. The desktop side is Featured App
 * (shared/constants/remote.ts, shared/constants/terminal.ts and
 * electron/main/remote/core/crypto.ts there): change both together.
 */

/** Hashed into every transcript, key and proof. */
export const PROTOCOL_LABEL = 'featured-remote-desktop/v1';
export const PROTOCOL_VERSION = 1;

export const PAIR_LABEL = 'terminal-pair';
export const PAIRED_LABEL = 'terminal-paired';

/** Featured App's built-in relay (REMOTE_SERVER.relay), used when a QR code names none. */
export const DEFAULT_RELAY = '89.116.32.17:47900';

export const QR_PREFIX = 'featured-terminal:pair?';
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 8;

/** Before authentication a peer may not make us buffer much. */
export const HANDSHAKE_MAX_FRAME = 64 * 1024;
/** After it: a terminal's whole scrollback can arrive in one `attached` message. */
export const SESSION_MAX_FRAME = 32 * 1024 * 1024;

export const HANDSHAKE_TIMEOUT_MS = 15_000;
/** The phone pings this often; the computer drops a phone silent for 45 s. */
export const PING_MS = 10_000;
/** Nothing from the computer for this long = the link is dead. */
export const LINK_TIMEOUT_MS = 25_000;
/** remote-terminal protocol (packages/protocol) version spoken through the bridge. */
export const TERMINAL_PROTOCOL_VERSION = 1;
/** Largest input chunk the agent accepts (MAX_INPUT_CHUNK is 64 KiB; stay well under). */
export const INPUT_CHUNK = 32 * 1024;
/** Images sent to the computer (Featured App accepts up to 10 MB, chunks up to 1 MB). */
export const UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
export const UPLOAD_CHUNK = 512 * 1024;
export const UPLOAD_TIMEOUT_MS = 90_000;
