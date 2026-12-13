/**
 * Terminals through the server's Remote Terminal agent (remote-terminal repo,
 * apps/local-agent; 127.0.0.1:7420, data in ~/.remote-terminal).
 *
 * Why: on a Mac, an SSH login runs outside the user's desktop session, so the
 * login Keychain stays locked and Claude Code reports "Not logged in". The
 * agent runs inside the desktop session (started by a login item, Featured App
 * or the IDE), so the terminals it opens can read the Keychain.
 *
 * How: the agent listens on the server's loopback only. We forward a phone
 * loopback port to it through the existing SSH connection (ssh -L) and use its
 * WebSocket as its local admin. The admin token is read over SFTP from the
 * user's own 0600 file each time a link opens and is kept in memory only: it
 * grants nothing an SSH login as that user doesn't already have.
 *
 * Agent sessions outlive the phone's connection (like tmux): after a drop the
 * app re-attaches and the agent replays what was missed.
 */
import { join } from '../../services/remote/paths';
import { ssh, SshError } from '../../services/ssh';

export const AGENT_DIR = '.remote-terminal';
const PROTOCOL_VERSION = 1;
const MAX_INPUT_CHUNK = 60 * 1024;
const REQUEST_TIMEOUT_MS = 15000;
const PING_MS = 15000;

export interface AgentSessionInfo {
  id: string;
  name: string;
  kind: 'shell' | 'claude';
  status: 'running' | 'exited' | 'lost';
  cwd: string;
  outputOffset: number;
  exitCode?: number;
}

export interface AgentEvents {
  output(agentSessionId: string, data: string, reset: boolean): void;
  /** The PTY's current size (it follows the screen that typed last). */
  size(agentSessionId: string, cols: number, rows: number): void;
  exit(agentSessionId: string, exitCode: number | undefined): void;
  /** The link closed (agent stopped, SSH dropped). Sessions keep running on the server. */
  closed(connId: string): void;
}

type Pending = { resolve: (m: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };

/** Agent error codes → app error codes. */
function agentError(code: string, message: string): SshError {
  if (code === 'not_found' || code === 'session_exited') return new SshError('NOT_FOUND', message);
  if (code === 'unauthorized' || code === 'forbidden') return new SshError('PERMISSION_DENIED', `Terminal agent refused: ${message}`);
  return new SshError('FAILED', `Terminal agent: ${message}`);
}

class AgentLink {
  private ws: WebSocket | null = null;
  private ready: Promise<void> | null = null;
  private pending = new Map<string, Pending>();
  private seq = 0;
  private reqCounter = 0;
  private ping: ReturnType<typeof setInterval> | null = null;
  /** Next output offset per agent session (for incremental re-attach). */
  readonly offsets = new Map<string, number>();

  constructor(readonly connId: string, private readonly home: string, private readonly events: AgentEvents) {}

  get open() {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  connect(): Promise<void> {
    if (this.open) return Promise.resolve();
    if (this.ready) return this.ready;
    this.ready = this.doConnect().finally(() => {
      this.ready = null;
    });
    return this.ready;
  }

  private async doConnect(): Promise<void> {
    const dir = join(this.home, AGENT_DIR);
    const [info, tok] = await Promise.all([ssh.read(this.connId, join(dir, 'agent.json'), 4096), ssh.read(this.connId, join(dir, 'admin.token'), 512)]);
    let port = 7420;
    try {
      const p = Number(JSON.parse(info.content).port);
      if (Number.isInteger(p) && p > 0 && p < 65536) port = p;
    } catch {
      // keep the default port
    }
    const token = tok.content.trim();
    if (!token) throw new SshError('UNAVAILABLE', 'The terminal agent has no admin token');
    const localPort = await ssh.forwardLocal(this.connId, port);

    await new Promise<void>((resolve, reject) => {
      // React Native's WebSocket takes headers as a third argument (not in the DOM types).
      const Ctor = WebSocket as unknown as new (url: string, protocols: string[] | undefined, opts: { headers: Record<string, string> }) => WebSocket;
      const ws = new Ctor(`ws://127.0.0.1:${localPort}/ws`, undefined, { headers: { Authorization: `Bearer ${token}` } });
      this.ws = ws;
      let welcomed = false;
      let live = false;
      const fail = (msg: string) => {
        if (welcomed) return;
        welcomed = true;
        reject(new SshError('UNAVAILABLE', msg));
      };
      const timer = setTimeout(() => {
        fail('The terminal agent did not answer');
        ws.close();
      }, REQUEST_TIMEOUT_MS);
      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'hello', clientId: clientIdFor(this.connId), clientKind: 'web', protocolVersion: PROTOCOL_VERSION }));
      };
      ws.onmessage = ev => {
        let m: any;
        try {
          m = JSON.parse(String(ev.data));
        } catch {
          return;
        }
        if (m.type === 'welcome') {
          welcomed = true;
          live = true;
          clearTimeout(timer);
          this.seq = Math.max(this.seq, Number(m.lastInputSeq) || 0);
          this.startPing();
          resolve();
          return;
        }
        if (m.type === 'error' && !welcomed) {
          clearTimeout(timer);
          fail(`Terminal agent: ${m.message}`);
          return;
        }
        this.onMessage(m);
      };
      ws.onerror = () => {
        clearTimeout(timer);
        fail('Could not reach the terminal agent on the server');
      };
      ws.onclose = () => {
        clearTimeout(timer);
        fail('The terminal agent closed the connection');
        // Only a link that was up reports 'closed' (a failed attempt just rejects).
        if (this.ws === ws) this.handleClose(live);
      };
    });
  }

  private startPing() {
    if (this.ping) clearInterval(this.ping);
    this.ping = setInterval(() => {
      if (this.open) this.ws?.send(JSON.stringify({ type: 'ping', t: Date.now() }));
    }, PING_MS);
  }

  private handleClose(notify = true) {
    this.ws = null;
    if (this.ping) clearInterval(this.ping);
    this.ping = null;
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new SshError('DISCONNECTED', 'The terminal agent connection was lost'));
    }
    this.pending.clear();
    if (notify) this.events.closed(this.connId);
  }

  private onMessage(m: any) {
    if (m.re && this.pending.has(m.re)) {
      const p = this.pending.get(m.re)!;
      this.pending.delete(m.re);
      clearTimeout(p.timer);
      if (m.type === 'error') p.reject(agentError(m.code, m.message));
      else p.resolve(m);
      // 'attached' replies also carry output: fall through to deliver it.
      if (m.type !== 'attached') return;
    }
    const info = m.session as (AgentSessionInfo & { cols?: number; rows?: number }) | undefined;
    if (info?.id && info.cols && info.rows && (m.type === 'attached' || m.type === 'session.updated' || m.type === 'session.created')) {
      this.events.size(info.id, info.cols, info.rows);
    }
    switch (m.type) {
      case 'attached':
        this.offsets.set(m.sessionId, m.offset + m.data.length);
        this.events.output(m.sessionId, m.data, !!m.reset);
        if (m.session?.status && m.session.status !== 'running') this.events.exit(m.sessionId, m.session.exitCode);
        break;
      case 'output':
        this.offsets.set(m.sessionId, m.offset + m.data.length);
        this.events.output(m.sessionId, m.data, false);
        break;
      case 'exit':
        this.events.exit(m.sessionId, m.exitCode);
        break;
      default:
        break;
    }
  }

  private request<T = any>(msg: Record<string, unknown>): Promise<T> {
    if (!this.open) return Promise.reject(new SshError('DISCONNECTED', 'The terminal agent is not connected'));
    const id = `r${++this.reqCounter}`;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new SshError('TIMEOUT', 'The terminal agent did not answer in time'));
      }, REQUEST_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer });
      this.ws!.send(JSON.stringify({ ...msg, id }));
    });
  }

  async create(o: { kind: 'shell' | 'claude'; cwd: string; cols: number; rows: number; name?: string }): Promise<AgentSessionInfo> {
    const r = await this.request<{ session: AgentSessionInfo }>({
      type: 'session.create',
      kind: o.kind,
      cwd: o.cwd,
      cols: clamp(o.cols, 2, 1000),
      rows: clamp(o.rows, 1, 500),
      name: o.name?.slice(0, 80),
      attach: true,
    });
    return r.session;
  }

  /** Every session the agent knows (running and recently ended), whoever opened it. */
  async list(): Promise<AgentSessionInfo[]> {
    const r = await this.request<{ sessions: AgentSessionInfo[] }>({ type: 'session.list' });
    return r.sessions ?? [];
  }

  /**
   * active: take over the terminal size now. false for a terminal opened elsewhere
   * (IDE, Featured App): its size changes only once you type here.
   */
  async attach(agentSessionId: string, cols: number, rows: number, active = true): Promise<AgentSessionInfo> {
    const r = await this.request<{ session: AgentSessionInfo }>({
      type: 'session.attach',
      sessionId: agentSessionId,
      fromOffset: this.offsets.get(agentSessionId),
      cols: clamp(cols, 2, 1000),
      rows: clamp(rows, 1, 500),
      active,
    });
    return r.session;
  }

  write(agentSessionId: string, data: string) {
    if (!this.open) return;
    for (let i = 0; i < data.length; i += MAX_INPUT_CHUNK) {
      this.ws!.send(JSON.stringify({ type: 'input', sessionId: agentSessionId, seq: ++this.seq, data: data.slice(i, i + MAX_INPUT_CHUNK) }));
    }
  }

  /** active false: remembered by the agent, applied when this phone types (shared terminals). */
  resize(agentSessionId: string, cols: number, rows: number, active = true) {
    if (this.open) this.ws!.send(JSON.stringify({ type: 'resize', sessionId: agentSessionId, cols: clamp(cols, 2, 1000), rows: clamp(rows, 1, 500), active }));
  }

  async kill(agentSessionId: string): Promise<void> {
    this.offsets.delete(agentSessionId);
    if (!this.open) return;
    await this.request({ type: 'session.kill', sessionId: agentSessionId }).catch(() => undefined);
    await this.request({ type: 'session.forget', sessionId: agentSessionId }).catch(() => undefined);
  }

  async detach(agentSessionId: string): Promise<void> {
    if (this.open) await this.request({ type: 'session.detach', sessionId: agentSessionId }).catch(() => undefined);
  }

  close() {
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    if (ws) this.handleClose();
  }
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(n) || lo));
/** Stable per connection so the agent can drop input it already applied after a reconnect. */
const clientIdFor = (connId: string) => `mc-${connId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60) || 'phone'}`;

const links = new Map<string, AgentLink>();
let handlers: AgentEvents | null = null;

/** Set once by the terminal service. */
export function setAgentEvents(e: AgentEvents) {
  handlers = e;
}

/** The connected link for a server (opens it, re-reading the token, when needed). */
export async function agentLink(connId: string, home: string): Promise<AgentLink> {
  if (!handlers) throw new SshError('UNAVAILABLE', 'Terminal agent support is not started');
  let l = links.get(connId);
  if (!l) {
    l = new AgentLink(connId, home, handlers);
    links.set(connId, l);
  }
  await l.connect();
  return l;
}

/** The link if it is open now (for input/resize, which must not wait). */
export const openLink = (connId: string): AgentLink | undefined => {
  const l = links.get(connId);
  return l?.open ? l : undefined;
};

export function closeAgentLink(connId: string) {
  links.get(connId)?.close();
}

/**
 * Probe run after connecting: the agent is installed for this user (token readable)
 * and its port, from agent.json. Liveness is checked when a link opens.
 */
export const AGENT_PROBE = `test -r ~/${AGENT_DIR}/admin.token && test -r ~/${AGENT_DIR}/agent.json && echo MC_AGENT_OK`;

/**
 * When nothing listens on the agent's port, restarts the Mac login item
 * com.featuredapp.terminal-agent: launchd starts it in the desktop session, so its
 * terminals can read the Keychain even though this command comes over SSH.
 * A running agent is never touched. Exit 0 = a restart was requested.
 */
export const AGENT_KICKSTART =
  `port=$(sed -n 's/.*"port":\\([0-9]*\\).*/\\1/p' ~/${AGENT_DIR}/agent.json 2>/dev/null); ` +
  'nc -z 127.0.0.1 "${port:-7420}" 2>/dev/null && exit 1; ' +
  'launchctl kickstart -k gui/$(id -u)/com.featuredapp.terminal-agent >/dev/null 2>&1';
