import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

/**
 * Codegen spec for the native SSH engine
 * (android/app/src/main/java/com/mobilecode/ssh/SshModule.kt, sshj + BouncyCastle).
 *
 * Only `src/services/ssh/` may import this file. Results that carry structure
 * are JSON strings (parsed and validated in the service layer). Rejections carry
 * a stable `code` (see services/ssh/errors.ts). Secrets (passwords, private
 * keys) are written once with `saveSecret` / `generateKeyPair` and afterwards
 * referenced by id only: they never come back to JavaScript.
 *
 * Events (DeviceEventEmitter):
 *   'ssh:shellData'    { shellId, data }        PTY output, UTF-8 decoded
 *   'ssh:shellExit'    { shellId, code }        the remote process ended (-1 unknown)
 *   'ssh:disconnected' { connId, reason }       transport closed (network, server, keep-alive)
 */
export interface Spec extends TurboModule {
  saveSecret(id: string, value: string): Promise<void>;
  hasSecret(id: string): Promise<boolean>;
  deleteSecret(id: string): Promise<void>;
  /** New ed25519 key stored as secret `id`; resolves the OpenSSH public key line. */
  generateKeyPair(id: string, comment: string): Promise<string>;

  /**
   * options JSON: { host, port, username, auth: 'password' | 'key', secretId,
   *   passphraseSecretId?, hostKey?: 'SHA256:…' (pinned), timeoutMs }
   * Resolves JSON { fingerprint, keyType }.
   */
  connect(connId: string, options: string): Promise<string>;
  disconnect(connId: string): Promise<void>;
  isConnected(connId: string): Promise<boolean>;

  /** Resolves JSON { code, stdout, stderr, truncated }. */
  exec(
    connId: string,
    command: string,
    stdin: string,
    timeoutMs: number,
    maxBytes: number,
  ): Promise<string>;

  /** JSON array of { name, type: 'file'|'dir'|'link'|'other', size, mtime, mode, linkType? }. */
  sftpList(connId: string, path: string): Promise<string>;
  /** JSON { type, size, mtime, mode }. Rejects NOT_FOUND. */
  sftpStat(connId: string, path: string): Promise<string>;
  /** JSON { binary, content, size, mtime }. Rejects TOO_LARGE above maxBytes. */
  sftpRead(connId: string, path: string, maxBytes: number): Promise<string>;
  /**
   * Writes UTF-8 text. expectedMtime >= 0: reject CONFLICT when the file's
   * mtime differs (changed on the server since it was read). Resolves JSON { size, mtime }.
   */
  sftpWrite(
    connId: string,
    path: string,
    content: string,
    expectedMtime: number,
  ): Promise<string>;
  sftpMkdir(connId: string, path: string): Promise<void>;
  sftpRename(connId: string, from: string, to: string): Promise<void>;
  /** A file, link or empty folder (recursive deletes go through exec). */
  sftpRemove(connId: string, path: string): Promise<void>;
  sftpRealpath(connId: string, path: string): Promise<string>;
  /**
   * Phone 127.0.0.1:<port> → server 127.0.0.1:remotePort through this connection (ssh -L).
   * Reused while alive, closed with the connection. Resolves the phone port.
   */
  forwardLocal(connId: string, remotePort: number): Promise<number>;
  closeForward(connId: string, remotePort: number): Promise<void>;
  /** Copies a remote file into the phone's Download folder. Resolves JSON { name, size }. */
  sftpDownload(connId: string, path: string): Promise<string>;

  /** PTY session; command '' starts the login shell. */
  shellOpen(
    connId: string,
    shellId: string,
    cols: number,
    rows: number,
    command: string,
  ): Promise<void>;
  shellWrite(shellId: string, data: string): void;
  shellResize(shellId: string, cols: number, rows: number): void;
  shellClose(shellId: string): void;

  addListener(eventName: string): void;
  removeListeners(count: number): void;
}

export default TurboModuleRegistry.get<Spec>('Ssh');
