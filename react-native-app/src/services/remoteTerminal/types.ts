/**
 * The remote-terminal agent's protocol (packages/protocol in the
 * remote-terminal repo), the part the phone uses. Messages travel inside the
 * encrypted channel as {t:'rt', m}.
 */

export type SessionKind = 'shell' | 'claude';
export type SessionStatus = 'running' | 'exited' | 'lost';
export type ClaudeState =
  | 'unknown'
  | 'starting'
  | 'running'
  | 'waiting'
  | 'idle'
  | 'ended';

export interface SessionInfo {
  id: string;
  name: string;
  kind: SessionKind;
  status: SessionStatus;
  shell: string;
  cwd: string;
  cols: number;
  rows: number;
  createdAt: number;
  lastActivityAt: number;
  exitCode?: number;
  subscribers: number;
  claude?: { state: ClaudeState; message?: string; updatedAt: number };
}

export interface ServerInfo {
  hostname: string;
  platform: string;
  defaultCwd: string;
  remoteEnabled: boolean;
  claudeAvailable: boolean;
}

export type ServerMessage =
  | {
      type: 'welcome';
      server: ServerInfo;
      lastInputSeq: number;
    }
  | { type: 'pong'; re?: string; t: number }
  | { type: 'session.list'; re?: string; sessions: SessionInfo[] }
  | { type: 'session.created'; re?: string; session: SessionInfo }
  | { type: 'session.updated'; session: SessionInfo }
  | { type: 'session.removed'; sessionId: string }
  | {
      type: 'attached';
      re?: string;
      sessionId: string;
      session: SessionInfo;
      reset: boolean;
      offset: number;
      data: string;
    }
  | { type: 'detached'; re?: string; sessionId: string }
  | { type: 'output'; sessionId: string; offset: number; data: string }
  | { type: 'input.ack'; sessionId: string; seq: number }
  | { type: 'exit'; sessionId: string; exitCode?: number }
  | { type: 'remote.state'; enabled: boolean }
  | {
      type: 'event';
      kind: string;
      sessionId?: string;
      message: string;
    }
  | { type: 'ok'; re?: string }
  | { type: 'error'; re?: string; code: string; message: string };

export type ClientMessage =
  | {
      type: 'hello';
      clientId: string;
      clientKind: 'web';
      protocolVersion: number;
    }
  | { type: 'ping'; t: number }
  | { type: 'session.list' }
  | {
      type: 'session.create';
      kind: SessionKind;
      name?: string;
      cwd?: string;
      cols?: number;
      rows?: number;
    }
  | {
      type: 'session.attach';
      sessionId: string;
      fromOffset?: number;
      cols?: number;
      rows?: number;
      active?: boolean;
    }
  | { type: 'session.detach'; sessionId: string }
  | { type: 'input'; sessionId: string; seq: number; data: string }
  | {
      type: 'resize';
      sessionId: string;
      cols: number;
      rows: number;
      active?: boolean;
    }
  | { type: 'session.rename'; sessionId: string; name: string }
  | { type: 'session.kill'; sessionId: string }
  | { type: 'session.forget'; sessionId: string }
  | { type: 'remote.set'; enabled: false };
