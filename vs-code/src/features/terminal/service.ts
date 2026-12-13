import { hostFor, isLocal } from '../../services/host';
import { shellQuote } from '../../services/remote/paths';
import { describeError, SshError, sshEvents } from '../../services/ssh';
import { toast } from '../../shared/components/dialogs';
import { newId } from '../../shared/utils/id';
import { ensureConnected, onConnected, onConnectionLost } from '../connections/service';
import { local } from '../../services/local';
import { useConnRuntime } from '../connections/store';
import { getProject } from '../projects/store';
import { useSettings } from '../settings/store';
import { AGENT_KICKSTART, agentLink, closeAgentLink, openLink, setAgentEvents } from './agent';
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
  const rt = useConnRuntime.getState().byId[p.connectionId];
  const viaAgent = !isLocal(p.connectionId) && useSettings.getState().useTerminalAgent && !!rt?.hasAgent;
  const useTmux = !viaAgent && !isLocal(p.connectionId) && useSettings.getState().useTmux && !!rt?.hasTmux;
  const sameKind = useTerminals.getState().sessions.filter(s => s.projectId === pid && s.kind === kind).length;
  const session: TermSession = {
    id,
    projectId: pid,
    connectionId: p.connectionId,
    kind,
    title: kind === 'claude' ? `Claude${sameKind ? ` ${sameKind + 1}` : ''}` : `${opts.cwd && opts.cwd !== p.root ? opts.cwd.split('/').pop() : 'Terminal'}${sameKind ? ` ${sameKind + 1}` : ''}`,
    cwd: opts.cwd ?? p.root,
    tmux: useTmux ? `mc-${id}` : undefined,
    viaAgent: viaAgent || undefined,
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
  if (s.viaAgent) {
    if (await openViaAgent(s)) return;
    // A new session the agent could not take: fall back to a plain SSH terminal.
    const rt = useConnRuntime.getState().byId[s.connectionId];
    const tmux = useSettings.getState().useTmux && rt?.hasTmux ? `mc-${s.id}` : undefined;
    patch(s.id, { viaAgent: undefined, agent: undefined, tmux });
    s = { ...s, viaAgent: undefined, agent: undefined, tmux };
  }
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

/**
 * Creates or re-attaches the session on the computer's terminal agent.
 * false: a new session could not be created there (the caller falls back to SSH).
 */
async function openViaAgent(s: TermSession): Promise<boolean> {
  const { patch } = useTerminals.getState();
  const home = useConnRuntime.getState().byId[s.connectionId]?.home;
  let link;
  try {
    if (!home) throw new Error('home folder unknown');
    link = await agentLink(s.connectionId, home).catch(async e => {
      // Nothing listening: ask the Mac login item to start the agent, then try once more.
      const r = await hostFor(s.connectionId).exec(AGENT_KICKSTART, { timeoutMs: 15000 }).catch(() => null);
      if (r?.code !== 0) throw e;
      await new Promise(res => setTimeout(res, 4000));
      return agentLink(s.connectionId, home);
    });
  } catch (e) {
    if (!s.agent) {
      note(s.id, `Terminal agent not reachable (${describeError(e)}). Using a plain SSH terminal: on a Mac, Claude may say "Not logged in".\r\n`);
      return false;
    }
    patch(s.id, { status: 'disconnected' });
    note(s.id, `Cannot reach the terminal agent: ${describeError(e)}. The session keeps running on the computer; tap Reconnect to try again.`);
    return true;
  }
  try {
    if (s.agent) {
      await link.attach(s.agent, s.cols, s.rows);
    } else {
      const created = await link.create({ kind: s.kind, cwd: s.cwd, cols: s.cols, rows: s.rows, name: s.title });
      patch(s.id, { agent: created.id });
    }
    if (getSession(s.id)?.status === 'starting') patch(s.id, { status: 'running' });
  } catch (e) {
    if (s.agent && e instanceof SshError && e.code === 'NOT_FOUND') {
      patch(s.id, { status: 'exited', agent: undefined });
      note(s.id, 'This session ended on the computer (the terminal agent was restarted). Tap Restart for a new one.');
    } else {
      patch(s.id, { status: 'error', error: describeError(e) });
      note(s.id, `Could not start: ${describeError(e)}`);
    }
  }
  return true;
}

const byAgentId = (agentId: string) => useTerminals.getState().sessions.find(x => x.viaAgent && x.agent === agentId);

function wireAgentEvents() {
  setAgentEvents({
    output(agentId, data, reset) {
      const s = byAgentId(agentId);
      if (!s) return;
      if (reset) {
        termOutput.clear(s.id);
        note(s.id, '');
      }
      if (data) termOutput.append(s.id, data);
    },
    exit(agentId, code) {
      const s = byAgentId(agentId);
      if (!s || s.status === 'exited') return;
      useTerminals.getState().patch(s.id, { status: 'exited', exitCode: code });
      note(s.id, `Process exited${code === undefined ? '' : ` with code ${code}`}`);
    },
    closed(connId) {
      for (const s of useTerminals.getState().sessions) {
        if (s.connectionId !== connId || !s.viaAgent || s.status !== 'running') continue;
        useTerminals.getState().patch(s.id, { status: 'disconnected' });
        note(s.id, 'Disconnected from the terminal agent — the session keeps running on the computer. Reconnecting…');
      }
      // The SSH connection may still be up (agent restarted): re-attach shortly.
      setTimeout(() => {
        if (useConnRuntime.getState().byId[connId]?.status !== 'connected') return;
        for (const s of useTerminals.getState().sessions) {
          if (s.connectionId === connId && s.viaAgent && s.status === 'disconnected') void open(s);
        }
      }, 3000);
    },
  });
}

export function writeInput(id: string, data: string) {
  const s = getSession(id);
  if (!s || s.status !== 'running') return false;
  if (s.viaAgent) {
    const link = s.agent ? openLink(s.connectionId) : undefined;
    if (!link) return false;
    link.write(s.agent!, data);
    return true;
  }
  hostFor(s.connectionId).shellWrite(id, data);
  return true;
}

export function resize(id: string, cols: number, rows: number) {
  const s = getSession(id);
  if (!s || (s.cols === cols && s.rows === rows)) return;
  useTerminals.getState().patch(id, { cols, rows });
  if (s.status !== 'running') return;
  if (s.viaAgent) {
    if (s.agent) openLink(s.connectionId)?.resize(s.agent, cols, rows);
  } else hostFor(s.connectionId).shellResize(id, cols, rows);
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
  if (s.viaAgent && s.agent) {
    await openLink(s.connectionId)?.kill(s.agent);
    useTerminals.getState().patch(id, { agent: undefined });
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
  if (s.viaAgent && s.agent) {
    const home = useConnRuntime.getState().byId[s.connectionId]?.home;
    const link = openLink(s.connectionId) ?? (home ? await agentLink(s.connectionId, home).catch(() => undefined) : undefined);
    await link?.kill(s.agent);
  }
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
  wireAgentEvents();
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
    closeAgentLink(connId);
    for (const s of useTerminals.getState().sessions) {
      if (s.connectionId !== connId || s.status !== 'running') continue;
      if (s.viaAgent) {
        useTerminals.getState().patch(s.id, { status: 'disconnected' });
        note(s.id, 'Disconnected — the session keeps running on the computer.');
        continue;
      }
      useTerminals.getState().patch(s.id, s.tmux ? { status: 'disconnected' } : { status: 'exited', exitCode: -1 });
      note(s.id, s.tmux ? 'Disconnected — the session keeps running on the server (tmux).' : 'Connection lost. Without tmux on the server this session has ended.');
    }
  });
  const offConnected = onConnected(connId => {
    for (const s of useTerminals.getState().sessions) {
      if (s.connectionId === connId && s.status === 'disconnected' && (s.tmux || (s.viaAgent && s.agent))) {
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
