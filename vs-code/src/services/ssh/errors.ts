/** Stable error codes from the native SSH engine (SshModule.kt) and LocalDev (LocalDevModule.kt / LocalGit.kt). */
export type SshErrorCode =
  | 'AUTH_FAILED'
  | 'HOSTKEY_UNKNOWN'
  | 'HOSTKEY_MISMATCH'
  | 'UNREACHABLE'
  | 'TIMEOUT'
  | 'NOT_CONNECTED'
  | 'DISCONNECTED'
  | 'NOT_FOUND'
  | 'PERMISSION_DENIED'
  | 'EXISTS'
  | 'IS_DIRECTORY'
  | 'TOO_LARGE'
  | 'CONFLICT'
  | 'NO_SECRET'
  | 'BAD_KEY'
  | 'BAD_OPTIONS'
  | 'UNAVAILABLE'
  | 'COMMAND_FAILED'
  | 'INVALID_PATH'
  | 'NOT_A_DIRECTORY'
  // Local development / Git / GitHub
  | 'OFFLINE'
  | 'TLS'
  | 'INVALID_URL'
  | 'INVALID_TOKEN'
  | 'CANCELLED'
  | 'NOT_A_REPO'
  | 'NO_IDENTITY'
  | 'REJECTED'
  | 'NOT_INSTALLED'
  | 'UNSUPPORTED'
  | 'FAILED';

/** Which engine raised the error: user-facing wording differs (a "server" vs this device). */
export type ErrorOrigin = 'ssh' | 'local';

export class SshError extends Error {
  readonly code: SshErrorCode;
  readonly fingerprint?: string;
  readonly keyType?: string;
  readonly origin: ErrorOrigin;

  constructor(code: SshErrorCode, message: string, extra?: { fingerprint?: string; keyType?: string; origin?: ErrorOrigin }) {
    super(message);
    this.name = 'SshError';
    this.code = code;
    this.fingerprint = extra?.fingerprint;
    this.keyType = extra?.keyType;
    this.origin = extra?.origin ?? 'ssh';
  }
}

const KNOWN = new Set<string>([
  'AUTH_FAILED', 'HOSTKEY_UNKNOWN', 'HOSTKEY_MISMATCH', 'UNREACHABLE', 'TIMEOUT', 'NOT_CONNECTED',
  'DISCONNECTED', 'NOT_FOUND', 'PERMISSION_DENIED', 'EXISTS', 'IS_DIRECTORY', 'TOO_LARGE', 'CONFLICT',
  'NO_SECRET', 'BAD_KEY', 'BAD_OPTIONS', 'UNAVAILABLE', 'COMMAND_FAILED', 'INVALID_PATH', 'NOT_A_DIRECTORY',
  'OFFLINE', 'TLS', 'INVALID_URL', 'INVALID_TOKEN', 'CANCELLED', 'NOT_A_REPO', 'NO_IDENTITY', 'REJECTED', 'NOT_INSTALLED', 'UNSUPPORTED', 'FAILED',
]);

/** Any thrown value → SshError (native rejections carry `code` and `userInfo`). */
export function toSshError(e: unknown, origin: ErrorOrigin = 'ssh'): SshError {
  if (e instanceof SshError) return e;
  const err = e as { code?: unknown; message?: unknown; userInfo?: Record<string, unknown> | null };
  const code = typeof err?.code === 'string' && KNOWN.has(err.code) ? (err.code as SshErrorCode) : 'FAILED';
  const message = typeof err?.message === 'string' ? err.message : String(e);
  const info = err?.userInfo ?? undefined;
  return new SshError(code, message, {
    fingerprint: typeof info?.fingerprint === 'string' ? info.fingerprint : undefined,
    keyType: typeof info?.keyType === 'string' ? info.keyType : undefined,
    origin,
  });
}

/** A short, user-facing explanation with what to do next. */
export function describeError(e: unknown): string {
  const err = toSshError(e);
  // On-device errors already carry a specific, user-facing message.
  if (err.origin === 'local') return err.message;
  switch (err.code) {
    case 'AUTH_FAILED':
      return 'Authentication failed. Check the username, password or key, and that the public key is in ~/.ssh/authorized_keys.';
    case 'HOSTKEY_MISMATCH':
      return `The server's identity changed (${err.fingerprint ?? 'unknown key'}). This can mean a reinstalled server — or an attack. Verify it, then reset the pinned key in the connection settings.`;
    case 'UNREACHABLE':
      return `Cannot reach the server. Check the host, port and your network. (${err.message})`;
    case 'TIMEOUT':
      return 'The server did not answer in time. Check the network and try again.';
    case 'NOT_CONNECTED':
    case 'DISCONNECTED':
      return 'The connection was lost. Reconnect to continue — unsaved changes are kept on this phone.';
    case 'PERMISSION_DENIED':
      return 'Permission denied on the server.';
    case 'NOT_FOUND':
      return 'That file or folder no longer exists on the server.';
    case 'CONFLICT':
      return 'The file was changed on the server after you opened it.';
    case 'NO_SECRET':
      return 'The saved password or key is missing. Edit the connection and enter it again.';
    case 'BAD_KEY':
      return 'The private key could not be read. Check its format (OpenSSH / PEM) and passphrase.';
    case 'UNAVAILABLE':
      return 'The SSH engine is not available on this platform (Android only).';
    default:
      return err.message;
  }
}
