import { newId } from '../../shared/utils/id';
import { local, localEvents, type RuntimeStatus } from '../local';
import { SshError } from '../ssh';

/**
 * The embedded Linux runtime: an Alpine Linux userspace inside the app, run through
 * proot (see ANDROID_RUNTIME_LIMITATIONS.md). Everything here executes on this phone;
 * nothing is sent to a server. Packages come from Alpine's signed repositories via `apk`.
 */

export type { RuntimeStatus };

let status: RuntimeStatus | null = null;
const listeners = new Set<(s: RuntimeStatus) => void>();

/** Last known status (null until checked). */
export const cachedRuntimeStatus = () => status;

export function onRuntimeStatus(cb: (s: RuntimeStatus) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export async function checkRuntimeStatus(): Promise<RuntimeStatus> {
  status = await local.runtimeStatus();
  listeners.forEach(l => l(status!));
  return status;
}

/** Unpacks the bundled image (seconds, offline). `onProgress` gets step descriptions. */
export async function initializeRuntime(onProgress?: (step: string) => void): Promise<RuntimeStatus> {
  const taskId = newId('rt');
  const sub = localEvents.onRuntimeOutput(e => e.taskId === taskId && e.kind === 'progress' && onProgress?.(e.data));
  try {
    await local.runtimeInstall(taskId);
  } finally {
    sub.remove();
  }
  return checkRuntimeStatus();
}

export async function removeRuntime(): Promise<RuntimeStatus> {
  await local.runtimeUninstall();
  return checkRuntimeStatus();
}

/** Runs a command to completion inside the runtime (cwd: a project folder, or '' for /root). */
export function executeCommand(command: string, opts: { cwd?: string; stdin?: string; timeoutMs?: number } = {}) {
  return local.runtimeExec(command, opts);
}

export interface RunningTask {
  id: string;
  /** Resolves the exit code; rejects CANCELLED after cancel(). */
  done: Promise<number>;
  cancel(): void;
}

/** Long-running command with streamed output (package installs, builds). */
export function runTask(command: string, onOutput: (text: string) => void, cwd = ''): RunningTask {
  const id = newId('task');
  const sub = localEvents.onRuntimeOutput(e => e.taskId === id && e.kind === 'output' && onOutput(e.data));
  const done = local.runtimeTask(id, command, cwd).finally(() => sub.remove());
  return { id, done, cancel: () => local.runtimeCancel(id) };
}

export const createTerminalSession = (shellId: string, cols: number, rows: number, cwd: string, command = '') =>
  local.runtimeShellOpen(shellId, cols, rows, command, cwd);
export const sendTerminalInput = (shellId: string, data: string) => local.shellWrite(shellId, data);
export const resizeTerminal = (shellId: string, cols: number, rows: number) => local.shellResize(shellId, cols, rows);
export const terminateTerminalSession = (shellId: string) => local.shellClose(shellId);
export const getEnvironmentVariables = () => local.runtimeEnv();

// ── packages (apk) ─────────────────────────────────────────────────────────

export interface InstalledPackage {
  name: string;
  version: string;
  description: string;
}

/** apk package names are [a-z0-9][a-z0-9._+-]*; anything else is refused before reaching a shell. */
export const PACKAGE_NAME = /^[a-z0-9][a-z0-9._+-]{0,99}$/;

function checkNames(names: string[]) {
  const bad = names.find(n => !PACKAGE_NAME.test(n));
  if (bad !== undefined || !names.length) throw new SshError('INVALID_PATH', `Invalid package name: ${bad ?? '(none)'}`, { origin: 'local' });
}

/** `apk info -v` lines are name-version-rN; the version starts at the first "-<digit>". */
export function splitPackage(nameVersion: string): { name: string; version: string } {
  const m = /^(.+?)-(\d[^-]*-r\d+)$/.exec(nameVersion.trim());
  return m ? { name: m[1], version: m[2] } : { name: nameVersion.trim(), version: '' };
}

/** Parses apk-tools 3 output: `apk list -I`, a marker line, then `apk info -d <world…>`. */
export function parseInstalled(world: string[], output: string): InstalledPackage[] {
  const [list, info = ''] = output.split('\n@@INFO@@\n');
  const versions = new Map<string, string>();
  for (const line of list.split('\n')) {
    const nv = line.split(' ')[0];
    if (!/\[installed\]/.test(line) || !nv) continue;
    const { name, version } = splitPackage(nv);
    versions.set(name, version);
  }
  const descriptions = new Map<string, string>();
  for (const block of info.split(/\n\s*\n/)) {
    const m = /^(\S+) description:\n([\s\S]*)$/.exec(block.trim());
    if (m) descriptions.set(m[1], m[2].trim());
  }
  return world
    .filter(name => versions.has(name))
    .map(name => {
      const version = versions.get(name)!;
      return { name, version, description: descriptions.get(`${name}-${version}`) ?? '' };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Explicitly installed packages (the world file), with versions and descriptions. */
export async function getInstalledPackages(): Promise<InstalledPackage[]> {
  const r = await executeCommand("apk list -I 2>/dev/null; echo '@@INFO@@'; apk info -d $(cat /etc/apk/world) 2>/dev/null; echo '@@WORLD@@'; cat /etc/apk/world", {
    timeoutMs: 60000,
  });
  const [rest, world = ''] = r.stdout.split('\n@@WORLD@@\n');
  return parseInstalled(world.split('\n').map(w => w.trim()).filter(Boolean), rest);
}

export function installPackage(names: string[], onOutput: (t: string) => void): RunningTask {
  checkNames(names);
  return runTask(`apk update && apk add ${names.join(' ')}`, onOutput);
}

/** The base system: removing these would break the environment itself (use "Remove Linux environment"). */
export const CORE_PACKAGES = new Set(['alpine-baselayout', 'alpine-baselayout-data', 'alpine-keys', 'alpine-release', 'apk-tools', 'busybox', 'busybox-binsh', 'musl', 'musl-utils', 'ca-certificates-bundle', 'libcrypto3', 'libssl3', 'zlib']);

export function removePackage(names: string[], onOutput: (t: string) => void): RunningTask {
  checkNames(names);
  const core = names.find(n => CORE_PACKAGES.has(n));
  if (core) throw new SshError('PERMISSION_DENIED', `${core} is part of the base system and cannot be removed`, { origin: 'local' });
  return runTask(`apk del ${names.join(' ')}`, onOutput);
}

export function upgradePackages(onOutput: (t: string) => void): RunningTask {
  return runTask('apk update && apk upgrade', onOutput);
}

export async function searchPackages(query: string): Promise<InstalledPackage[]> {
  if (!/^[a-zA-Z0-9._+-]{2,60}$/.test(query)) return [];
  const r = await executeCommand(`apk search -v -d -- '*${query}*' 2>/dev/null | head -400`, { timeoutMs: 60000 });
  return rankSearch(
    query,
    r.stdout
      .split('\n')
      .filter(Boolean)
      .map(l => {
        const [nv, ...rest] = l.split(' - ');
        return { ...splitPackage(nv), description: rest.join(' - ').trim() };
      }),
  ).slice(0, 40);
}

/** Exact name, then name prefix, then name contains, then description-only matches; shorter names first. */
export function rankSearch(query: string, list: InstalledPackage[]): InstalledPackage[] {
  const q = query.toLowerCase();
  const rank = (n: string) => (n === q ? 0 : n.startsWith(q) ? 1 : n.includes(q) ? 2 : 3);
  return [...list].sort((a, b) => rank(a.name) - rank(b.name) || a.name.length - b.name.length || a.name.localeCompare(b.name));
}

// ── tools ───────────────────────────────────────────────────────────────────

export interface ToolCheck {
  id: string;
  label: string;
  /** Verified by running the executable; null = not installed (or did not run). */
  version: string | null;
}

/** Each tool is reported only after its executable actually ran. */
export const TOOLS: { id: string; label: string; check: string; packages: string[]; npm?: string }[] = [
  { id: 'git', label: 'Git', check: 'git --version', packages: ['git'] },
  { id: 'node', label: 'Node.js', check: 'node --version', packages: ['nodejs'] },
  { id: 'npm', label: 'npm', check: 'npm --version', packages: ['npm'] },
  { id: 'python', label: 'Python', check: 'python3 --version', packages: ['python3'] },
  { id: 'pip', label: 'pip', check: 'pip --version', packages: ['py3-pip'] },
  { id: 'bash', label: 'Bash', check: 'bash --version', packages: ['bash'] },
  { id: 'java', label: 'Java (OpenJDK 21)', check: 'java -version 2>&1', packages: ['openjdk21-jdk'] },
  { id: 'build', label: 'C/C++ toolchain (gcc, make)', check: 'gcc --version', packages: ['build-base'] },
  {
    id: 'claude',
    label: 'Claude CLI',
    check: 'claude --version',
    packages: ['nodejs', 'npm', 'git', 'ripgrep', 'bash'],
    npm: '@anthropic-ai/claude-code',
  },
];

export async function checkTools(): Promise<ToolCheck[]> {
  // The executable must exist and the check must exit 0; only then is its first output line a version.
  const script = TOOLS.map(
    t =>
      `printf '%s\\t' ${t.id}; if command -v ${t.check.split(' ')[0]} >/dev/null 2>&1 && v=$({ ${t.check}; } 2>/dev/null); then printf '%s' "$v" | head -1 | tr -d '\\n'; fi; echo`,
  ).join('; ');
  const r = await executeCommand(script, { timeoutMs: 120000 });
  const found = new Map(
    r.stdout
      .split('\n')
      .map(l => l.split('\t'))
      .filter(([id, v]) => id && v?.trim())
      .map(([id, v]) => [id, v.trim()] as const),
  );
  return TOOLS.map(t => ({ id: t.id, label: t.label, version: found.get(t.id) ?? null }));
}

export function installTool(id: string, onOutput: (t: string) => void): RunningTask {
  const tool = TOOLS.find(t => t.id === id);
  if (!tool) throw new SshError('NOT_FOUND', `Unknown tool ${id}`, { origin: 'local' });
  checkNames(tool.packages);
  // npm 12 blocks install scripts unless allowed per package; Claude Code's postinstall links its native binary.
  const npm = tool.npm ? ` && npm install -g --no-audit --no-fund --allow-scripts=${tool.npm} ${tool.npm}` : '';
  return runTask(`apk update && apk add ${tool.packages.join(' ')}${npm} && ${tool.check}`, onOutput);
}
