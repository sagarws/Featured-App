import { hostFor, isLocal } from '../../services/host';
import { shellQuote } from '../../services/remote/paths';
import { describeError, sshEvents } from '../../services/ssh';
import { toast } from '../../shared/components/dialogs';
import { newId } from '../../shared/utils/id';
import { ensureConnected, onConnected, onConnectionLost } from '../connections/service';
import { local } from '../../services/local';
import { useConnRuntime } from '../connections/store';
import { getProject } from '../projects/store';
import { useSettings } from '../settings/store';
import { termOutput } from './output';
import { getSession, useTerminals, type SessionKind, type TermSession } from './store';

/** Notes written into the terminal view (not sent to the server). */
type NoteListener = (sessionId: string, text: string) => void;
const noteListeners = new Set<NoteListener>();
export function onTerminalNote(l: NoteListener): () => void {
  noteListeners.add(l);
  return () => noteListeners.delete(l);
}
const note = (id: string, text: string) => noteListeners.forEach(l => l(id, text));

/**
 * The command the PTY runs. Login + interactive shell so PATH and the user's
 * rc files apply (Claude CLI is often in ~/.local/bin, added by .bashrc/.zshrc).
 * With tmux the session lives on the server and is re-attached by name.
 */
export function buildCommand(s: Pick<TermSession, 'kind' | 'cwd' | 'tmux'>, defaultShell: string): string {
  const shell = defaultShell.trim() ? shellQuote(defaultShell.trim()) : '"${SHELL:-/bin/sh}"';
  const inner = s.kind === 'claude' ? `${shell} -lic claude` : `${shell} -l`;
  const cd = `cd ${shellQuote(s.cwd)} 2>/dev/null || cd`;
  if (s.tmux) {
    const name = shellQuote(s.tmux);
    return (
      `${cd}; export COLORTERM=truecolor; exec tmux -u new-session -A -s ${name} -c ${shellQuote(s.cwd)} ${shellQuote(inner)}` +
      ` \\; set-option -q status off \\; set-option -q mouse on`
    );
  }
  return `${cd}; export COLORTERM=truecolor; exec ${inner}`;
}

export async function startTerminal(
  pid: string,
  opts: { kind?: SessionKind; cwd?: string; cols?: number; rows?: number } = {},
): Promise<string | null> {
  const p = getProject(pid);
  if (!p) return null;
  try {
    await ensureConnected(p.connectionId);
  } catch (e) {
    toast(describeError(e), 'error');
    return null;
  }
  const kind = opts.kind ?? 'shell';
  if (kind === 'claude' && isLocal(p.connectionId)) {
    // Runs the real Claude CLI inside this app's Linux environment, never on a server.
    const rt = await local.runtimeStatus().catch(() => null);
    if (!rt?.installed) {
      toast('Set up the Linux environment first: Home → Linux environment.', 'error');
      return null;
    }
  }
  const id = newId('t');
  const useTmux = !isLocal(p.connectionId) && useSettings.getState().useTmux && !!useConnRuntime.getState().byId[p.connectionId]?.hasTmux;
  const sameKind = useTerminals.getState().sessions.filter(s => s.projectId === pid && s.kind === kind).length;
  const session: TermSession = {
    id,
    projectId: pid,
    connectionId: p.connectionId,
    kind,
    title: kind === 'claude' ? `Claude${sameKind ? ` ${sameKind + 1}` : ''}` : `${opts.cwd && opts.cwd !== p.root ? opts.cwd.split('/').pop() : 'Terminal'}${sameKind ? ` ${sameKind + 1}` : ''}`,
    cwd: opts.cwd ?? p.root,
    tmux: useTmux ? `mc-${id}` : undefined,
    status: 'starting',
    createdAt: Date.now(),
    cols: opts.cols ?? 80,
    rows: opts.rows ?? 24,
  };
  useTerminals.getState().add(session);
  await open(session);
  return id;
}

async function open(s: TermSession): Promise<void> {
  const { patch } = useTerminals.getState();
  patch(s.id, { status: 'starting', error: undefined, exitCode: undefined });
  try {
    // Local: the device shell, started in the folder by the PTY. Remote: the command carries its own cd.
    // Local: the PTY starts in the folder itself; Claude runs as the session's program.
    const command = isLocal(s.connectionId) ? (s.kind === 'claude' ? 'exec claude' : '') : buildCommand(s, useSettings.getState().defaultShell);
    await hostFor(s.connectionId).shellOpen(s.id, s.cols, s.rows, command, s.cwd);
    patch(s.id, { status: 'running' });
  } catch (e) {
    patch(s.id, { status: 'error', error: describeError(e) });
    note(s.id, `Could not start: ${describeError(e)}`);
  }
}

export function writeInput(id: string, data: string) {
  const s = getSession(id);
  if (!s || s.status !== 'running') return false;
  hostFor(s.connectionId).shellWrite(id, data);
  return true;
}

export function resize(id: string, cols: number, rows: number) {
  const s = getSession(id);
  if (!s || (s.cols === cols && s.rows === rows)) return;
  useTerminals.getState().patch(id, { cols, rows });
  if (s.status === 'running') hostFor(s.connectionId).shellResize(id, cols, rows);
}

/** Re-attaches (tmux) or starts the session again. */
export async function restart(id: string): Promise<void> {
  const s = getSession(id);
  if (!s) return;
  try {
    await ensureConnected(s.connectionId);
  } catch (e) {
    toast(describeError(e), 'error');
    return;
  }
  hostFor(s.connectionId).shellClose(id);
  if (s.tmux && s.status === 'running') {
    await hostFor(s.connectionId).exec( `tmux kill-session -t ${shellQuote(s.tmux)} 2>/dev/null`).catch(() => undefined);
  }
  termOutput.clear(id);
  note(id, '');
  await open({ ...s, ...getSession(id) } as TermSession);
}

export async function reconnectSession(id: string): Promise<void> {
  const s = getSession(id);
  if (!s) return;
  try {
    await ensureConnected(s.connectionId);
  } catch (e) {
    toast(describeError(e), 'error');
    return;
  }
  termOutput.clear(id);
  note(id, '');
  await open(s);
}

export async function closeSession(id: string): Promise<void> {
  const s = getSession(id);
  if (!s) return;
  hostFor(s.connectionId).shellClose(id);
  if (s.tmux) {
    await hostFor(s.connectionId).exec( `tmux kill-session -t ${shellQuote(s.tmux)} 2>/dev/null`).catch(() => undefined);
  }
  useTerminals.getState().remove(id);
  termOutput.drop(id);
}

/** Clears the view and history; shells redraw their prompt on Ctrl+L. */
export function clearSession(id: string) {
  termOutput.clear(id);
  note(id, '');
  const s = getSession(id);
  if (s?.kind === 'shell') writeInput(id, '\x0c');
}

export function rename(id: string, title: string) {
  useTerminals.getState().patch(id, { title });
}

/** Where Claude CLI is on the server and its version (login shell PATH). */
export async function detectClaude(connId: string): Promise<{ path: string; version: string } | null> {
  if (isLocal(connId)) {
    // Inside this app's Linux environment (Alpine): reported only if the program runs.
    const rt = await local.runtimeStatus().catch(() => null);
    if (!rt?.installed) return null;
    const v = await local.runtimeExec('command -v claude && claude --version', { timeoutMs: 60000 });
    const out = v.stdout.split('\n').map(l => l.trim()).filter(Boolean);
    return v.code === 0 && out[0] ? { path: `${out[0]} (on this phone)`, version: out[1] ?? '' } : null;
  }
  const r = await hostFor(connId).exec(`"\${SHELL:-/bin/sh}" -lic 'command -v claude && claude --version' 2>/dev/null </dev/null`, {
    timeoutMs: 30000,
  });
  const lines = r.stdout.split('\n').map(l => l.trim()).filter(Boolean);
  const path = lines.find(l => l.startsWith('/') && l.endsWith('claude'));
  if (!path) return null;
  return { path, version: lines.find(l => /\d+\.\d+/.test(l) && !l.startsWith('/')) ?? '' };
}

/** Wires PTY events; returns the cleanup (Fast Refresh re-runs it, so listeners never double). */
export function startTerminalWatcher(): () => void {
  const subs = [
    sshEvents.onShellData(({ shellId, data }) => termOutput.append(shellId, data)),
    sshEvents.onShellExit(({ shellId, code }) => {
    const s = getSession(shellId);
    if (!s || s.status === 'starting') return;
    const { patch } = useTerminals.getState();
    // -1: no exit status — the transport died, the remote process may live on in tmux.
    if (code === -1 && s.tmux) {
      patch(shellId, { status: 'disconnected' });
      note(shellId, 'Disconnected — the session keeps running on the server (tmux). Reconnecting…');
      return;
    }
    patch(shellId, { status: 'exited', exitCode: code });
    if (s.kind === 'claude' && code === 127) {
      patch(shellId, { status: 'error', error: 'Claude CLI was not found on the server.' });
      note(shellId, 'Claude CLI was not found in the login shell PATH. Install it on the server: npm install -g @anthropic-ai/claude-code');
    } else note(shellId, code === -1 ? 'Session ended (connection lost)' : `Process exited with code ${code}`);
    }),
  ];
  const offLost = onConnectionLost(connId => {
    for (const s of useTerminals.getState().sessions) {
      if (s.connectionId !== connId || s.status !== 'running') continue;
      useTerminals.getState().patch(s.id, s.tmux ? { status: 'disconnected' } : { status: 'exited', exitCode: -1 });
      note(s.id, s.tmux ? 'Disconnected — the session keeps running on the server (tmux).' : 'Connection lost. Without tmux on the server this session has ended.');
    }
  });
  const offConnected = onConnected(connId => {
    for (const s of useTerminals.getState().sessions) {
      if (s.connectionId === connId && s.status === 'disconnected' && s.tmux) {
        termOutput.clear(s.id);
        note(s.id, '');
        void open(s);
      }
    }
  });
  return () => {
    subs.forEach(x => x.remove());
    offLost();
    offConnected();
  };
}
