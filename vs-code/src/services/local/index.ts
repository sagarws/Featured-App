import { DeviceEventEmitter, type EmitterSubscription } from 'react-native';
import NativeLocalDev, { type Spec } from '../../specs/NativeLocalDev';
import { SshError, toSshError, type ExecResult, type ReadResult, type RemoteEntry, type RemoteStat } from '../ssh';
import type { SearchFileResult, SearchOptions } from '../remote/search';

export interface LocalPaths {
  /** Where local projects live (app-private storage). */
  workspaces: string;
  home: string;
  tmp: string;
  shell: string;
}

function mod(): Spec {
  if (!NativeLocalDev) throw new SshError('UNAVAILABLE', 'Local development is available on Android only', { origin: 'local' });
  return NativeLocalDev;
}

async function call<T>(fn: (m: Spec) => Promise<T>): Promise<T> {
  try {
    return await fn(mod());
  } catch (e) {
    throw toSshError(e, 'local');
  }
}

const json = <T>(s: string): T => JSON.parse(s) as T;

let paths: Promise<LocalPaths> | null = null;

/** Typed façade over NativeLocalDev. Nothing above this layer touches the native module. */
export const local = {
  paths: (): Promise<LocalPaths> => {
    paths ??= call(m => m.paths()).then(json<LocalPaths>).catch(e => {
      paths = null;
      throw e;
    });
    return paths;
  },

  list: async (path: string) => json<RemoteEntry[]>(await call(m => m.list(path))),
  stat: async (path: string) => json<RemoteStat>(await call(m => m.stat(path))),
  read: async (path: string, maxBytes: number) => json<ReadResult>(await call(m => m.read(path, maxBytes))),
  write: async (path: string, content: string, expectedMtime = -1) =>
    json<{ size: number; mtime: number }>(await call(m => m.write(path, content, expectedMtime))),
  mkdir: (path: string) => call(m => m.mkdir(path)),
  rename: (from: string, to: string) => call(m => m.rename(from, to)),
  remove: (path: string) => call(m => m.remove(path)),
  copy: (from: string, to: string) => call(m => m.copy(from, to)),
  realpath: (path: string) => call(m => m.realpath(path)),

  search: async (root: string, o: SearchOptions) => json<SearchFileResult[]>(await call(m => m.search(root, JSON.stringify(o)))),
  findFiles: async (root: string, pattern: string, excludes: string[], max: number) =>
    json<string[]>(await call(m => m.findFiles(root, pattern, JSON.stringify(excludes), max))),

  exec: async (command: string, opts: { cwd?: string; stdin?: string; timeoutMs?: number; maxBytes?: number } = {}) =>
    json<ExecResult>(
      await call(m => m.exec(command, opts.cwd ?? '', opts.stdin ?? '', opts.timeoutMs ?? 60000, opts.maxBytes ?? 4 * 1024 * 1024)),
    ),

  shellOpen: (shellId: string, cols: number, rows: number, command: string, cwd: string) =>
    call(m => m.shellOpen(shellId, cols, rows, command, cwd)),
  shellWrite: (shellId: string, data: string) => NativeLocalDev?.shellWrite(shellId, data),
  shellResize: (shellId: string, cols: number, rows: number) => NativeLocalDev?.shellResize(shellId, cols, rows),
  shellClose: (shellId: string) => NativeLocalDev?.shellClose(shellId),

  git: (taskId: string, repo: string, op: string, args: object = {}) =>
    call(m => m.git(taskId, repo, op, JSON.stringify(args))),
  gitCancel: (taskId: string) => NativeLocalDev?.gitCancel(taskId),

  runtimeStatus: async () => json<RuntimeStatus>(await call(m => m.runtimeStatus())),
  runtimeInstall: (taskId: string) => call(m => m.runtimeInstall(taskId)),
  runtimeUninstall: () => call(m => m.runtimeUninstall()),
  runtimeExec: async (command: string, opts: { cwd?: string; stdin?: string; timeoutMs?: number; maxBytes?: number } = {}) =>
    json<ExecResult>(
      await call(m => m.runtimeExec(command, opts.cwd ?? '', opts.stdin ?? '', opts.timeoutMs ?? 120000, opts.maxBytes ?? 4 * 1024 * 1024)),
    ),
  runtimeTask: (taskId: string, command: string, cwd = '') => call(m => m.runtimeTask(taskId, command, cwd)),
  runtimeCancel: (taskId: string) => NativeLocalDev?.runtimeCancel(taskId),
  runtimeShellOpen: (shellId: string, cols: number, rows: number, command: string, cwd: string) =>
    call(m => m.runtimeShellOpen(shellId, cols, rows, command, cwd)),
  runtimeEnv: async () => json<Record<string, string>>(await call(m => m.runtimeEnv())),
};

export interface RuntimeStatus {
  /** This build has the runtime for this CPU (arm64 phones). */
  supported: boolean;
  installed: boolean;
  version: string;
  bundledVersion: string;
  /** Root filesystem location (app-private storage). */
  root: string;
  abi: string;
}

export interface RuntimeOutput {
  taskId: string;
  kind: 'progress' | 'output';
  data: string;
}

export interface GitProgress {
  taskId: string;
  task: string;
  done: number;
  /** 0 when unknown. */
  total: number;
}

export const localEvents = {
  onGitProgress: (cb: (e: GitProgress) => void): EmitterSubscription => DeviceEventEmitter.addListener('git:progress', cb),
  onRuntimeOutput: (cb: (e: RuntimeOutput) => void): EmitterSubscription => DeviceEventEmitter.addListener('runtime:output', cb),
};
