import { DeviceEventEmitter, type EmitterSubscription } from 'react-native';
import NativeSsh, { type Spec } from '../../specs/NativeSsh';
import { SshError, toSshError } from './errors';

export * from './errors';

export type AuthMethod = 'password' | 'key';

export interface ConnectOptions {
  host: string;
  port: number;
  username: string;
  auth: AuthMethod;
  secretId: string;
  passphraseSecretId?: string;
  /** Pinned 'SHA256:…'; omit on first connect (rejects HOSTKEY_UNKNOWN with the fingerprint). */
  hostKey?: string;
  timeoutMs?: number;
}

export interface HostKeyInfo {
  fingerprint: string;
  keyType: string;
}

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
  truncated: boolean;
}

export type EntryType = 'file' | 'dir' | 'link' | 'other';

export interface RemoteEntry {
  name: string;
  type: EntryType;
  size: number;
  /** Seconds since epoch. */
  mtime: number;
  mode: number;
  linkType?: EntryType | 'broken';
}

export interface RemoteStat {
  type: EntryType;
  size: number;
  mtime: number;
  mode: number;
}

export interface ReadResult {
  binary: boolean;
  content: string;
  size: number;
  mtime: number;
}

function mod(): Spec {
  if (!NativeSsh) throw new SshError('UNAVAILABLE', 'SSH is available on Android only');
  return NativeSsh;
}

async function call<T>(fn: (m: Spec) => Promise<T>): Promise<T> {
  try {
    return await fn(mod());
  } catch (e) {
    throw toSshError(e);
  }
}

const json = <T>(s: string): T => JSON.parse(s) as T;

/** Typed façade over the native module. Nothing above this layer touches NativeSsh. */
export const ssh = {
  saveSecret: (id: string, value: string) => call(m => m.saveSecret(id, value)),
  hasSecret: (id: string) => call(m => m.hasSecret(id)),
  deleteSecret: (id: string) => call(m => m.deleteSecret(id)),
  generateKeyPair: (id: string, comment: string) => call(m => m.generateKeyPair(id, comment)),

  connect: async (connId: string, o: ConnectOptions): Promise<HostKeyInfo> =>
    json<HostKeyInfo>(await call(m => m.connect(connId, JSON.stringify({ timeoutMs: 15000, ...o })))),
  disconnect: (connId: string) => call(m => m.disconnect(connId)),
  isConnected: (connId: string) => call(m => m.isConnected(connId)),

  exec: async (
    connId: string,
    command: string,
    opts: { stdin?: string; timeoutMs?: number; maxBytes?: number } = {},
  ): Promise<ExecResult> =>
    json<ExecResult>(
      await call(m =>
        m.exec(connId, command, opts.stdin ?? '', opts.timeoutMs ?? 60000, opts.maxBytes ?? 4 * 1024 * 1024),
      ),
    ),

  list: async (connId: string, path: string) => json<RemoteEntry[]>(await call(m => m.sftpList(connId, path))),
  stat: async (connId: string, path: string) => json<RemoteStat>(await call(m => m.sftpStat(connId, path))),
  read: async (connId: string, path: string, maxBytes: number) =>
    json<ReadResult>(await call(m => m.sftpRead(connId, path, maxBytes))),
  write: async (connId: string, path: string, content: string, expectedMtime = -1) =>
    json<{ size: number; mtime: number }>(await call(m => m.sftpWrite(connId, path, content, expectedMtime))),
  mkdir: (connId: string, path: string) => call(m => m.sftpMkdir(connId, path)),
  rename: (connId: string, from: string, to: string) => call(m => m.sftpRename(connId, from, to)),
  remove: (connId: string, path: string) => call(m => m.sftpRemove(connId, path)),
  realpath: (connId: string, path: string) => call(m => m.sftpRealpath(connId, path)),
  forwardLocal: (connId: string, remotePort: number) => call(m => m.forwardLocal(connId, remotePort)),
  closeForward: (connId: string, remotePort: number) => call(m => m.closeForward(connId, remotePort)),
  download: async (connId: string, path: string) =>
    json<{ name: string; size: number }>(await call(m => m.sftpDownload(connId, path))),

  shellOpen: (connId: string, shellId: string, cols: number, rows: number, command = '') =>
    call(m => m.shellOpen(connId, shellId, cols, rows, command)),
  shellWrite: (shellId: string, data: string) => NativeSsh?.shellWrite(shellId, data),
  shellResize: (shellId: string, cols: number, rows: number) => NativeSsh?.shellResize(shellId, cols, rows),
  shellClose: (shellId: string) => NativeSsh?.shellClose(shellId),
};

export const sshEvents = {
  onShellData: (cb: (e: { shellId: string; data: string }) => void): EmitterSubscription =>
    DeviceEventEmitter.addListener('ssh:shellData', cb),
  onShellExit: (cb: (e: { shellId: string; code: number }) => void): EmitterSubscription =>
    DeviceEventEmitter.addListener('ssh:shellExit', cb),
  onDisconnected: (cb: (e: { connId: string; reason: string }) => void): EmitterSubscription =>
    DeviceEventEmitter.addListener('ssh:disconnected', cb),
};
