import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

/**
 * Codegen spec for on-device development
 * (android/app/src/main/java/com/mobilecode/local/LocalDevModule.kt).
 *
 * Only `src/services/local/` may import this file. Every path must be inside the
 * app's private storage (checked natively after resolving symlinks; INVALID_PATH
 * otherwise). File results use the same JSON shapes as the SFTP calls of NativeSsh,
 * so the explorer/editor code works unchanged.
 *
 * Events (DeviceEventEmitter):
 *   'ssh:shellData' / 'ssh:shellExit'      local PTY output/exit (same events as SSH shells)
 *   'git:progress' { taskId, task, done, total }   clone/fetch/pull/push progress
 *   'runtime:output' { taskId, kind: 'progress' | 'output', data }   runtime install / task output
 */
export interface Spec extends TurboModule {
  /** JSON { workspaces, home, tmp, shell }: absolute paths on this device. */
  paths(): Promise<string>;

  list(path: string): Promise<string>;
  stat(path: string): Promise<string>;
  read(path: string, maxBytes: number): Promise<string>;
  write(path: string, content: string, expectedMtime: number): Promise<string>;
  mkdir(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  /** Recursive. Refuses the workspaces folder itself. */
  remove(path: string): Promise<void>;
  copy(from: string, to: string): Promise<void>;
  realpath(path: string): Promise<string>;

  /**
   * Text search under root (skips binary files, files over 2 MB and the excluded folder
   * names). options JSON: { query, caseSensitive, wholeWord, regex, excludes, maxResults }.
   * Resolves JSON [{ path (relative), matches: [{ line, text }] }].
   */
  search(root: string, options: string): Promise<string>;
  /** File names matching a glob or substring (case-insensitive); JSON array of relative paths. */
  findFiles(root: string, pattern: string, excludes: string, max: number): Promise<string>;

  /** `/system/bin/sh -c command` in cwd. Resolves JSON { code, stdout, stderr, truncated }. */
  exec(command: string, cwd: string, stdin: string, timeoutMs: number, maxBytes: number): Promise<string>;

  /** Local PTY running the device shell (command '' = interactive shell) in cwd. */
  shellOpen(shellId: string, cols: number, rows: number, command: string, cwd: string): Promise<void>;
  shellWrite(shellId: string, data: string): void;
  shellResize(shellId: string, cols: number, rows: number): void;
  shellClose(shellId: string): void;

  /**
   * Git (JGit) on a repository in local storage. `op` names the operation and
   * `args` is its JSON arguments (see src/services/local/git.ts). Network
   * operations report 'git:progress' under taskId and stop on gitCancel(taskId).
   * Credentials are referenced by secret id and never come back to JavaScript.
   */
  git(taskId: string, repo: string, op: string, args: string): Promise<string>;
  gitCancel(taskId: string): void;

  /**
   * Embedded Linux runtime (Alpine Linux userspace run through proot; see
   * ANDROID_RUNTIME_LIMITATIONS.md). Status JSON:
   * { supported, installed, version, bundledVersion, root, abi }.
   */
  runtimeStatus(): Promise<string>;
  /** Unpacks the bundled, checksum-verified image; 'runtime:output' kind 'progress'. */
  runtimeInstall(taskId: string): Promise<void>;
  /** Deletes the runtime (installed packages included). Projects are not touched. */
  runtimeUninstall(): Promise<void>;
  /** `sh -lc command` inside the runtime; cwd '' = /root, a project path maps 1:1. Same JSON as exec. */
  runtimeExec(command: string, cwd: string, stdin: string, timeoutMs: number, maxBytes: number): Promise<string>;
  /** Long command with output streamed as 'runtime:output' { taskId, kind: 'output', data }; resolves the exit code. */
  runtimeTask(taskId: string, command: string, cwd: string): Promise<number>;
  runtimeCancel(taskId: string): void;
  /** PTY inside the runtime (command '' = login shell); write/resize/close with shellWrite etc. */
  runtimeShellOpen(shellId: string, cols: number, rows: number, command: string, cwd: string): Promise<void>;
  /** JSON object: environment variables inside the runtime. */
  runtimeEnv(): Promise<string>;

  addListener(eventName: string): void;
  removeListeners(count: number): void;
}

export default TurboModuleRegistry.get<Spec>('LocalDev');
