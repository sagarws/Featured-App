/**
 * Where a project's files and processes live. Features talk to a Host, never to
 * the transport: the same explorer, editor, search and terminal code works for
 *  - RemoteHost: a server over SSH (SFTP + exec + PTY channels), and
 *  - LocalHost: this Android device (app storage + device shell + local PTY).
 * The two never mix: a project belongs to exactly one host.
 */
import { local } from '../local';
import { shellQuote } from '../remote/paths';
import { searchFiles, searchText, type SearchFileResult, type SearchOptions } from '../remote/search';
import { ssh, SshError, type ExecResult, type ReadResult, type RemoteEntry, type RemoteStat } from '../ssh';

/** Connection id of the on-device host (never a saved SSH connection). */
export const LOCAL_CONNECTION_ID = 'local';
export const isLocal = (connectionId: string | undefined) => connectionId === LOCAL_CONNECTION_ID;

/** Where a project's files and processes live, for messages: "on this phone" / "on the server". */
export const placeOf = (connectionId: string | undefined) => (isLocal(connectionId) ? 'on this phone' : 'on the server');
/** Where an outside change to an open file came from (Claude CLI, git, a terminal). */
export const changedPlace = (connectionId: string | undefined) => (isLocal(connectionId) ? 'outside the editor' : 'on the server');

export interface ExecOptions {
  stdin?: string;
  timeoutMs?: number;
  maxBytes?: number;
}

export interface Host {
  readonly kind: 'remote' | 'local';
  exec(command: string, opts?: ExecOptions): Promise<ExecResult>;

  list(path: string): Promise<RemoteEntry[]>;
  stat(path: string): Promise<RemoteStat>;
  read(path: string, maxBytes: number): Promise<ReadResult>;
  write(path: string, content: string, expectedMtime?: number): Promise<{ size: number; mtime: number }>;
  mkdir(path: string): Promise<void>;
  mkdirp(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  removeTree(path: string): Promise<void>;
  copyTree(from: string, to: string): Promise<void>;
  realpath(path: string): Promise<string>;

  searchText(root: string, o: SearchOptions): Promise<SearchFileResult[]>;
  findFiles(root: string, pattern: string, excludes: string[], max: number): Promise<string[]>;

  /** PTY; `command` '' = interactive shell; the session starts in `cwd`. */
  shellOpen(shellId: string, cols: number, rows: number, command: string, cwd: string): Promise<void>;
  shellWrite(shellId: string, data: string): void;
  shellResize(shellId: string, cols: number, rows: number): void;
  shellClose(shellId: string): void;
}

async function run(h: Host, command: string): Promise<void> {
  const r = await h.exec(command, { timeoutMs: 120000 });
  if (r.code !== 0) {
    const msg = r.stderr.trim() || `exit code ${r.code}`;
    throw new SshError(/permission denied/i.test(msg) ? 'PERMISSION_DENIED' : 'COMMAND_FAILED', msg);
  }
}

class RemoteHost implements Host {
  readonly kind = 'remote' as const;
  constructor(readonly connId: string) {}
  exec(command: string, opts?: ExecOptions) {
    return ssh.exec(this.connId, command, opts);
  }
  list(path: string) {
    return ssh.list(this.connId, path);
  }
  stat(path: string) {
    return ssh.stat(this.connId, path);
  }
  read(path: string, maxBytes: number) {
    return ssh.read(this.connId, path, maxBytes);
  }
  write(path: string, content: string, expectedMtime = -1) {
    return ssh.write(this.connId, path, content, expectedMtime);
  }
  mkdir(path: string) {
    return ssh.mkdir(this.connId, path);
  }
  mkdirp(path: string) {
    return run(this, `mkdir -p -- ${shellQuote(path)}`);
  }
  rename(from: string, to: string) {
    return ssh.rename(this.connId, from, to);
  }
  removeTree(path: string) {
    return run(this, `rm -rf -- ${shellQuote(path)}`);
  }
  copyTree(from: string, to: string) {
    return run(this, `cp -R -- ${shellQuote(from)} ${shellQuote(to)}`);
  }
  realpath(path: string) {
    return ssh.realpath(this.connId, path);
  }
  searchText(root: string, o: SearchOptions) {
    return searchText(this.connId, root, o);
  }
  findFiles(root: string, pattern: string, excludes: string[], max: number) {
    return searchFiles(this.connId, root, pattern, excludes, max);
  }
  shellOpen(shellId: string, cols: number, rows: number, command: string) {
    // Remote commands carry their own `cd` (see terminal/service buildCommand).
    return ssh.shellOpen(this.connId, shellId, cols, rows, command);
  }
  shellWrite(shellId: string, data: string) {
    ssh.shellWrite(shellId, data);
  }
  shellResize(shellId: string, cols: number, rows: number) {
    ssh.shellResize(shellId, cols, rows);
  }
  shellClose(shellId: string) {
    ssh.shellClose(shellId);
  }
}

class LocalHost implements Host {
  readonly kind = 'local' as const;
  exec(command: string, opts?: ExecOptions) {
    return local.exec(command, opts);
  }
  list(path: string) {
    return local.list(path);
  }
  stat(path: string) {
    return local.stat(path);
  }
  read(path: string, maxBytes: number) {
    return local.read(path, maxBytes);
  }
  write(path: string, content: string, expectedMtime = -1) {
    return local.write(path, content, expectedMtime);
  }
  mkdir(path: string) {
    return local.mkdir(path);
  }
  async mkdirp(path: string) {
    try {
      await local.stat(path);
    } catch (e) {
      if (e instanceof SshError && e.code === 'NOT_FOUND') return local.mkdir(path);
      throw e;
    }
  }
  rename(from: string, to: string) {
    return local.rename(from, to);
  }
  removeTree(path: string) {
    return local.remove(path);
  }
  copyTree(from: string, to: string) {
    return local.copy(from, to);
  }
  realpath(path: string) {
    return local.realpath(path);
  }
  searchText(root: string, o: SearchOptions) {
    return o.query ? local.search(root, o) : Promise.resolve([]);
  }
  findFiles(root: string, pattern: string, excludes: string[], max: number) {
    return pattern.trim() ? local.findFiles(root, pattern.trim(), excludes, max) : Promise.resolve([]);
  }
  /**
   * The Linux environment's shell when it is set up (bash/ash with git, node, …),
   * otherwise Android's own shell (mksh + toybox). `command` '' = interactive.
   */
  async shellOpen(shellId: string, cols: number, rows: number, command: string, cwd: string) {
    const rt = await local.runtimeStatus().catch(() => null);
    if (rt?.installed) return local.runtimeShellOpen(shellId, cols, rows, command, cwd);
    if (command) throw new SshError('NOT_INSTALLED', 'Set up the Linux environment first (Home → Linux environment).', { origin: 'local' });
    return local.shellOpen(shellId, cols, rows, '', cwd);
  }
  shellWrite(shellId: string, data: string) {
    local.shellWrite(shellId, data);
  }
  shellResize(shellId: string, cols: number, rows: number) {
    local.shellResize(shellId, cols, rows);
  }
  shellClose(shellId: string) {
    local.shellClose(shellId);
  }
}

const localHost = new LocalHost();
const remoteHosts = new Map<string, RemoteHost>();

export function hostFor(connectionId: string): Host {
  if (isLocal(connectionId)) return localHost;
  let h = remoteHosts.get(connectionId);
  if (!h) {
    h = new RemoteHost(connectionId);
    remoteHosts.set(connectionId, h);
  }
  return h;
}
