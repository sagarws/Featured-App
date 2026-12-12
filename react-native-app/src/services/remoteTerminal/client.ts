import type { ByteTransport, Channel, WireMessage } from './channel';
import {
  INPUT_CHUNK,
  LINK_TIMEOUT_MS,
  PING_MS,
  TERMINAL_PROTOCOL_VERSION,
  UPLOAD_CHUNK,
  UPLOAD_MAX_BYTES,
  UPLOAD_TIMEOUT_MS,
} from './constants';
import type { Identity } from './crypto';
import {
  HandshakeError,
  runHandshake,
  type HandshakeErrorCode,
  type HostInfo,
} from './handshake';
import { dialRelay, RelayError } from './relay';
import type {
  ClientMessage,
  ServerInfo,
  ServerMessage,
  SessionInfo,
  SessionKind,
} from './types';

/**
 * One computer, kept connected while a screen needs it: reconnects with
 * backoff, and keeps the remote-terminal rules the browser client keeps —
 *
 *   - output carries absolute offsets: a terminal re-attaches from the last
 *     offset it showed, and the agent replays the gap or sends a reset;
 *   - input carries a sequence number and is acknowledged; after a reconnect
 *     only unacknowledged input is resent, in order; nothing is queued while
 *     offline (typing then is refused, not saved for later).
 */

export interface ComputerRef {
  id: string;
  name: string;
  fingerprint: string;
  relay: string;
}

export type ConnectionState = 'connecting' | 'online' | 'offline' | 'stopped';

export type ConnectionErrorCode =
  | HandshakeErrorCode
  | 'computer-offline'
  | 'remote-disabled'
  | 'revoked'
  | 'disconnected'
  | 'replaced'
  | 'turned-off'
  | 'closed';

export interface ConnectionError {
  code: ConnectionErrorCode;
  message: string;
}

export interface ConnectionSnapshot {
  state: ConnectionState;
  error: ConnectionError | null;
  server: ServerInfo | null;
  sessions: SessionInfo[];
}

/** Where a terminal's output goes (the xterm WebView). */
export interface TerminalSink {
  /** Clear the screen, then show `data` (a full replay). */
  reset(data: string): void;
  write(data: string): void;
  ended(message: string): void;
}

export interface TerminalSize {
  cols: number;
  rows: number;
}

export interface TerminalHandle {
  /** false = not sent (offline, or the session ended). */
  input(data: string): boolean;
  resize(size: TerminalSize, active?: boolean): void;
  close(): void;
}

export interface ConnectionDeps {
  identity: Identity;
  phoneName: string;
  phoneOs: string;
  /** Replaceable in tests. */
  dial?: (relay: string, id: string) => Promise<ByteTransport>;
}

/** Errors after which retrying cannot help: the user must act. */
const FATAL: ReadonlySet<ConnectionErrorCode> = new Set<ConnectionErrorCode>([
  'not-paired',
  'identity',
  'key-changed',
  'protocol',
  'terminal-off',
  'remote-disabled',
  'revoked',
  'disconnected',
  'replaced',
  'turned-off',
]);

const BYE_CODES: readonly ConnectionErrorCode[] = [
  'remote-disabled',
  'revoked',
  'disconnected',
  'replaced',
  'turned-off',
];

interface OpenTerminal {
  sink: TerminalSink;
  lastOffset: number;
  attached: boolean;
  size: TerminalSize | null;
  active: boolean;
}

type Pending = {
  resolve: (m: ServerMessage) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export class UploadError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'UploadError';
  }
}

export class TerminalConnection {
  private channel: Channel | null = null;
  private wanted = false;
  private attempt = 0;
  private backoff = 1000;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<() => void>();
  private waiters = new Map<string, Pending>();
  private requestCounter = 0;
  private uploads = new Map<
    string,
    {
      resolve: (path: string) => void;
      reject: (e: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private seq = 0;
  private unacked = new Map<number, { sessionId: string; data: string }>();
  private terminals = new Map<string, OpenTerminal>();
  private sessionMap = new Map<string, SessionInfo>();
  private onEvent:
    | ((m: Extract<ServerMessage, { type: 'event' }>) => void)
    | null = null;
  host: HostInfo | null = null;
  snapshot: ConnectionSnapshot = {
    state: 'stopped',
    error: null,
    server: null,
    sessions: [],
  };

  constructor(
    readonly computer: ComputerRef,
    private readonly deps: ConnectionDeps,
  ) {}

  // ── lifecycle ─────────────────────────────────────────────────────────────

  start(): void {
    if (this.wanted) return;
    this.wanted = true;
    this.backoff = 1000;
    void this.open();
  }

  stop(): void {
    this.wanted = false;
    this.clearTimers();
    const channel = this.channel;
    this.channel = null;
    if (channel && !channel.isClosed) {
      channel.send({ t: 'bye' });
      channel.close('Closed.');
    }
    this.failWaiters('Disconnected.');
    this.set({ state: 'stopped' });
  }

  /** Try again now: the app came to the foreground, or the user tapped Retry. */
  nudge(): void {
    if (!this.wanted) {
      this.start();
      return;
    }
    if (this.snapshot.state === 'offline') {
      if (this.retryTimer) clearTimeout(this.retryTimer);
      this.retryTimer = null;
      this.backoff = 1000;
      void this.open();
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  setEventListener(
    listener: ((m: Extract<ServerMessage, { type: 'event' }>) => void) | null,
  ): void {
    this.onEvent = listener;
  }

  get online(): boolean {
    return this.snapshot.state === 'online' && !!this.channel;
  }

  private set(patch: Partial<ConnectionSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const l of [...this.listeners]) l();
  }

  private clearTimers(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.retryTimer = null;
    this.pingTimer = null;
  }

  private async open(): Promise<void> {
    if (!this.wanted || this.channel) return;
    const attempt = ++this.attempt;
    this.set({ state: 'connecting' });
    try {
      const transport = await (this.deps.dial ?? dialRelay)(
        this.computer.relay,
        this.computer.id,
      );
      if (!this.wanted || attempt !== this.attempt) {
        transport.close();
        return;
      }
      const { channel, host } = await runHandshake(transport, {
        identity: this.deps.identity,
        phoneName: this.deps.phoneName,
        phoneOs: this.deps.phoneOs,
        expectedId: this.computer.id,
        pinnedFingerprint: this.computer.fingerprint,
        auth: { method: 'device' },
      });
      if (!this.wanted || attempt !== this.attempt) {
        channel.close('Closed.');
        return;
      }
      this.host = host;
      this.channel = channel;
      channel.onClose = () => this.dropped(channel);
      channel.startPushMode(msg => this.fromComputer(channel, msg));
      this.pingTimer = setInterval(() => {
        if (Date.now() - channel.lastReceivedAt > LINK_TIMEOUT_MS) {
          channel.close('The connection went quiet.');
          return;
        }
        channel.send({ t: 'ping' });
      }, PING_MS);
      this.raw({
        type: 'hello',
        clientId: 'phone',
        clientKind: 'web',
        protocolVersion: TERMINAL_PROTOCOL_VERSION,
      });
    } catch (error) {
      if (attempt !== this.attempt) return;
      this.failed(error);
    }
  }

  private failed(error: unknown): void {
    let code: ConnectionErrorCode = 'closed';
    let message = error instanceof Error ? error.message : String(error);
    let wait = 0;
    if (error instanceof HandshakeError) {
      code = error.code;
      wait = error.retryAfterMs;
    } else if (error instanceof RelayError) {
      code = /not online/i.test(message) ? 'computer-offline' : 'network';
      if (code === 'computer-offline')
        message =
          'The computer is not reachable. Check that it is on and Featured App is running.';
    }
    this.fail({ code, message }, wait);
  }

  private fail(error: ConnectionError, waitMs = 0): void {
    this.clearTimers();
    this.channel = null;
    for (const t of this.terminals.values()) t.attached = false;
    this.failWaiters(error.message);
    if (FATAL.has(error.code)) {
      this.wanted = false;
      this.set({ state: 'stopped', error });
      return;
    }
    this.set({ state: 'offline', error });
    if (!this.wanted) return;
    const delay = Math.max(waitMs, this.backoff);
    this.backoff = Math.min(this.backoff * 2, 30_000);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.open();
    }, delay);
  }

  private dropped(channel: Channel): void {
    if (this.channel !== channel) return;
    this.fail({ code: 'closed', message: 'Connection lost. Reconnecting…' });
  }

  private failWaiters(message: string): void {
    for (const w of this.waiters.values()) {
      clearTimeout(w.timer);
      w.reject(new Error(message));
    }
    this.waiters.clear();
    for (const u of this.uploads.values()) {
      clearTimeout(u.timer);
      u.reject(new Error(message));
    }
    this.uploads.clear();
  }

  // ── messages ──────────────────────────────────────────────────────────────

  private raw(m: ClientMessage | (ClientMessage & { id: string })): boolean {
    return !!this.channel && this.channel.send({ t: 'rt', m });
  }

  /** A request the agent answers with `re`. */
  request<T extends ServerMessage = ServerMessage>(
    m: ClientMessage,
    timeoutMs = 15_000,
  ): Promise<T> {
    const id = `p${++this.requestCounter}`;
    return new Promise((resolve, reject) => {
      if (
        !this.online ||
        !this.raw({ ...m, id } as ClientMessage & { id: string })
      )
        return reject(new Error('Not connected to the computer.'));
      const timer = setTimeout(() => {
        this.waiters.delete(id);
        reject(new Error('The computer did not answer.'));
      }, timeoutMs);
      this.waiters.set(id, {
        resolve: r => resolve(r as T),
        reject,
        timer,
      });
    });
  }

  private fromComputer(channel: Channel, msg: WireMessage): void {
    if (this.channel !== channel) return;
    if (msg.t === 'pong') return;
    if (msg.t === 'bye') {
      const code = BYE_CODES.includes(msg.code as ConnectionErrorCode)
        ? (msg.code as ConnectionErrorCode)
        : 'closed';
      this.channel = null;
      channel.close('Closed by the computer.');
      this.fail({
        code,
        message:
          typeof msg.message === 'string'
            ? msg.message
            : 'The computer closed the connection.',
      });
      return;
    }
    if (
      (msg.t === 'uploaded' || msg.t === 'upload-failed') &&
      typeof msg.id === 'string'
    ) {
      const u = this.uploads.get(msg.id);
      if (!u) return;
      this.uploads.delete(msg.id);
      clearTimeout(u.timer);
      if (msg.t === 'uploaded' && typeof msg.path === 'string')
        u.resolve(msg.path);
      else
        u.reject(
          new UploadError(
            typeof msg.code === 'string' ? msg.code : 'failed',
            typeof msg.message === 'string'
              ? msg.message
              : 'The computer refused the image.',
          ),
        );
      return;
    }
    if (msg.t === 'rt' && msg.m && typeof msg.m === 'object')
      this.handle(msg.m as ServerMessage);
  }

  private handle(m: ServerMessage): void {
    const re = 're' in m ? m.re : undefined;
    if (re && this.waiters.has(re)) {
      const w = this.waiters.get(re)!;
      this.waiters.delete(re);
      clearTimeout(w.timer);
      if (m.type === 'error') w.reject(new Error(m.message));
      else w.resolve(m);
    }
    switch (m.type) {
      case 'welcome':
        this.backoff = 1000;
        if (m.lastInputSeq > this.seq) this.seq = m.lastInputSeq;
        this.set({ state: 'online', error: null, server: m.server });
        this.resync();
        return;
      case 'session.list':
        this.sessionMap = new Map(m.sessions.map(s => [s.id, s]));
        return this.publishSessions();
      case 'session.created':
      case 'session.updated':
        this.sessionMap.set(m.session.id, m.session);
        return this.publishSessions();
      case 'session.removed':
        this.sessionMap.delete(m.sessionId);
        this.terminals.get(m.sessionId)?.sink.ended('Session removed.');
        return this.publishSessions();
      case 'remote.state':
        if (this.snapshot.server)
          this.set({
            server: { ...this.snapshot.server, remoteEnabled: m.enabled },
          });
        return;
      case 'attached': {
        this.sessionMap.set(m.session.id, m.session);
        this.publishSessions();
        const t = this.terminals.get(m.sessionId);
        if (!t) return;
        if (m.reset) {
          t.sink.reset(m.data);
          t.lastOffset = m.offset + m.data.length;
        } else if (!this.writeOutput(t, m.offset, m.data)) {
          return this.reattach(m.sessionId, t);
        }
        t.attached = true;
        if (m.session.status === 'exited')
          t.sink.ended(
            `session ended${
              m.session.exitCode !== undefined
                ? ` · exit ${m.session.exitCode}`
                : ''
            }`,
          );
        return;
      }
      case 'output': {
        const t = this.terminals.get(m.sessionId);
        if (!t || !t.attached) return;
        if (!this.writeOutput(t, m.offset, m.data))
          this.reattach(m.sessionId, t);
        return;
      }
      case 'input.ack':
        for (const k of [...this.unacked.keys()])
          if (k <= m.seq) this.unacked.delete(k);
        return;
      case 'exit':
        this.terminals
          .get(m.sessionId)
          ?.sink.ended(
            `process exited${
              m.exitCode !== undefined ? ` · code ${m.exitCode}` : ''
            }`,
          );
        return;
      case 'event':
        this.onEvent?.(m);
        return;
    }
  }

  private publishSessions(): void {
    this.set({
      sessions: [...this.sessionMap.values()].sort(
        (a, b) => b.lastActivityAt - a.lastActivityAt,
      ),
    });
  }

  /** Never shows output twice or with a hole: false = there is a gap. */
  private writeOutput(t: OpenTerminal, offset: number, data: string): boolean {
    if (offset === t.lastOffset) {
      t.sink.write(data);
      t.lastOffset = offset + data.length;
      return true;
    }
    if (offset < t.lastOffset) {
      const end = offset + data.length;
      if (end > t.lastOffset) {
        t.sink.write(data.slice(t.lastOffset - offset));
        t.lastOffset = end;
      }
      return true;
    }
    return false;
  }

  private reattach(sessionId: string, t: OpenTerminal): void {
    t.attached = false;
    this.raw({
      type: 'session.attach',
      sessionId,
      fromOffset: t.lastOffset > 0 ? t.lastOffset : undefined,
      ...(t.size ?? {}),
      active: t.active,
    });
  }

  /** After (re)connecting: attach open terminals from where they were, then resend unacked input in order. */
  private resync(): void {
    for (const [id, t] of this.terminals) this.reattach(id, t);
    const pending = [...this.unacked.entries()].sort((a, b) => a[0] - b[0]);
    for (const [seq, p] of pending)
      this.raw({ type: 'input', sessionId: p.sessionId, seq, data: p.data });
  }

  // ── terminals ─────────────────────────────────────────────────────────────

  async createSession(opts: {
    kind: SessionKind;
    name?: string;
    cwd?: string;
  }): Promise<SessionInfo> {
    const r = await this.request<
      Extract<ServerMessage, { type: 'session.created' }>
    >({
      type: 'session.create',
      kind: opts.kind,
      ...(opts.name ? { name: opts.name } : {}),
      ...(opts.cwd ? { cwd: opts.cwd } : {}),
    });
    this.sessionMap.set(r.session.id, r.session);
    this.publishSessions();
    return r.session;
  }

  /** Show a session: the whole scrollback first, then live output. */
  openTerminal(
    sessionId: string,
    sink: TerminalSink,
    size: TerminalSize | null,
  ): TerminalHandle {
    const t: OpenTerminal = {
      sink,
      lastOffset: 0,
      attached: false,
      size,
      active: true,
    };
    this.terminals.set(sessionId, t);
    if (this.online) this.reattach(sessionId, t);
    return {
      input: data => this.sendInput(sessionId, data),
      resize: (next, active = false) => {
        t.size = next;
        if (active) t.active = true;
        this.raw({
          type: 'resize',
          sessionId,
          cols: next.cols,
          rows: next.rows,
          ...(active ? { active: true } : {}),
        });
      },
      close: () => {
        if (this.terminals.get(sessionId) !== t) return;
        this.terminals.delete(sessionId);
        this.raw({ type: 'session.detach', sessionId });
      },
    };
  }

  private sendInput(sessionId: string, data: string): boolean {
    if (!this.online || !data) return false;
    if (this.sessionMap.get(sessionId)?.status !== 'running') return false;
    let i = 0;
    while (i < data.length) {
      let end = Math.min(i + INPUT_CHUNK, data.length);
      const code = data.charCodeAt(end - 1);
      // Never split a surrogate pair between two chunks.
      if (end < data.length && code >= 0xd800 && code <= 0xdbff) end--;
      const part = data.slice(i, end);
      i = end;
      const seq = ++this.seq;
      this.unacked.set(seq, { sessionId, data: part });
      this.raw({ type: 'input', sessionId, seq, data: part });
    }
    return true;
  }

  /**
   * Sends an image to the computer, which saves it in a private temp folder
   * and answers with its path (to put in a prompt: Claude Code reads it).
   */
  uploadImage(bytes: Uint8Array, mime: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const channel = this.channel;
      if (!this.online || !channel)
        return reject(
          new UploadError('offline', 'Not connected to the computer.'),
        );
      if (!bytes.length || bytes.length > UPLOAD_MAX_BYTES)
        return reject(new UploadError('too-large', 'Images up to 10 MB.'));
      const id = `u${++this.requestCounter}`;
      const total = Math.ceil(bytes.length / UPLOAD_CHUNK);
      const timer = setTimeout(() => {
        this.uploads.delete(id);
        reject(new UploadError('timeout', 'The computer did not answer.'));
      }, UPLOAD_TIMEOUT_MS);
      this.uploads.set(id, { resolve, reject, timer });
      for (let seq = 0; seq < total; seq++) {
        const chunk = bytes.subarray(
          seq * UPLOAD_CHUNK,
          (seq + 1) * UPLOAD_CHUNK,
        );
        if (
          !channel.send(
            { t: 'upload', id, seq, total, size: bytes.length, mime },
            chunk,
          )
        ) {
          clearTimeout(timer);
          this.uploads.delete(id);
          return reject(
            new UploadError('offline', 'Not connected to the computer.'),
          );
        }
      }
    });
  }

  /** Emergency stop: the agent refuses every phone and browser until re-enabled on the computer. */
  async disableRemoteAccess(): Promise<void> {
    await this.request({ type: 'remote.set', enabled: false });
  }
}

/**
 * Pair once with the code shown on the computer. The computer pins this
 * phone's key; the phone keeps the computer's fingerprint. No account or
 * sign-in is involved.
 */
export const pairWithComputer = async (
  target: { id: string; code: string; fingerprint?: string; relay: string },
  deps: ConnectionDeps,
): Promise<ComputerRef> => {
  const transport = await (deps.dial ?? dialRelay)(target.relay, target.id);
  const { channel, host } = await runHandshake(transport, {
    identity: deps.identity,
    phoneName: deps.phoneName,
    phoneOs: deps.phoneOs,
    expectedId: target.id,
    pinnedFingerprint: target.fingerprint,
    auth: { method: 'pair', code: target.code },
  });
  channel.send({ t: 'bye' });
  channel.close('Paired.');
  return {
    id: host.id,
    name: host.name || host.id,
    fingerprint: host.fingerprint,
    relay: target.relay,
  };
};
