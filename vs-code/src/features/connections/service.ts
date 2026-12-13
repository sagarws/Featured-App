import { AppState } from 'react-native';
import { describeError, ssh, sshEvents, SshError, toSshError } from '../../services/ssh';
import { dialog } from '../../shared/components/dialogs';
import { getConnection, secretIds, setRuntime, useConnections, useConnRuntime } from './store';
import { isLocal } from '../../services/host';
import { AGENT_PROBE } from '../terminal/agent';

type Listener = (connId: string) => void;
const connectedListeners = new Set<Listener>();
const lostListeners = new Set<Listener>();
const inflight = new Map<string, Promise<void>>();
const manual = new Set<string>();
const retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
const RETRY_DELAYS = [1000, 2000, 4000, 8000, 15000, 30000, 30000, 60000];

/** Called after every successful (re)connect: terminals re-attach here. */
export function onConnected(l: Listener): () => void {
  connectedListeners.add(l);
  return () => connectedListeners.delete(l);
}

export function onConnectionLost(l: Listener): () => void {
  lostListeners.add(l);
  return () => lostListeners.delete(l);
}

/**
 * Connects (once at a time per connection). On a never-seen host key and
 * `interactive`, asks the user to trust the fingerprint and pins it; a changed
 * key is always refused.
 */
export function connect(id: string, opts: { interactive?: boolean } = {}): Promise<void> {
  if (isLocal(id)) return Promise.resolve();
  const running = inflight.get(id);
  if (running) return running;
  const p = doConnect(id, opts.interactive ?? true).finally(() => inflight.delete(id));
  inflight.set(id, p);
  return p;
}

async function doConnect(id: string, interactive: boolean, attempt = 0): Promise<void> {
  const conn = getConnection(id);
  if (!conn) throw new SshError('FAILED', 'Unknown connection');
  manual.delete(id);
  clearRetry(id);
  const prev = useConnRuntime.getState().byId[id]?.status;
  setRuntime(id, { status: prev === 'reconnecting' ? 'reconnecting' : 'connecting', error: undefined });
  const ids = secretIds(id);
  try {
    const info = await ssh.connect(id, {
      host: conn.host,
      port: conn.port,
      username: conn.username,
      auth: conn.auth,
      secretId: ids.secret,
      passphraseSecretId: conn.hasPassphrase ? ids.passphrase : undefined,
      hostKey: conn.hostKey,
    });
    useConnections.getState().patch(id, { lastConnectedAt: Date.now(), hostKeyType: info.keyType });
  } catch (e) {
    const err = toSshError(e);
    if (err.code === 'HOSTKEY_UNKNOWN' && interactive && attempt === 0 && err.fingerprint) {
      const ok = await dialog.confirm({
        title: 'Trust this server?',
        message:
          `First connection to ${conn.host}:${conn.port}.\n\n${err.keyType ?? 'Host key'} fingerprint:\n${err.fingerprint}\n\n` +
          'Compare it with the server (ssh-keygen -lf /etc/ssh/ssh_host_*_key.pub). It will be pinned; a different key later is refused.',
        confirmText: 'Trust & connect',
      });
      if (ok) {
        useConnections.getState().patch(id, { hostKey: err.fingerprint, hostKeyType: err.keyType });
        return doConnect(id, interactive, attempt + 1);
      }
      setRuntime(id, { status: 'error', error: 'Host key not trusted' });
      throw err;
    }
    setRuntime(id, { status: 'error', error: describeError(err) });
    throw err;
  }
  const [home, tmux, agent] = await Promise.all([
    ssh.realpath(id, '.').catch(() => undefined),
    ssh
      .exec(id, 'command -v tmux >/dev/null 2>&1', { timeoutMs: 10000 })
      .then(r => r.code === 0)
      .catch(() => false),
    ssh
      .exec(id, AGENT_PROBE, { timeoutMs: 10000 })
      .then(r => r.stdout.includes('MC_AGENT_OK'))
      .catch(() => false),
  ]);
  setRuntime(id, { status: 'connected', error: undefined, home, hasTmux: tmux, hasAgent: agent });
  connectedListeners.forEach(l => l(id));
}

/** Connected now, or connects (asking about unknown host keys). */
export async function ensureConnected(id: string): Promise<void> {
  if (isLocal(id)) return;
  const rt = useConnRuntime.getState().byId[id];
  if (rt?.status === 'connected' && (await ssh.isConnected(id).catch(() => false))) return;
  await connect(id);
}

export async function disconnect(id: string): Promise<void> {
  if (isLocal(id)) return;
  manual.add(id);
  clearRetry(id);
  await ssh.disconnect(id).catch(() => undefined);
  setRuntime(id, { status: 'idle', error: undefined });
  lostListeners.forEach(l => l(id));
}

/** Tests credentials and host key without keeping the connection. */
export async function testConnection(id: string): Promise<string> {
  const testId = `${id}.test`;
  const conn = getConnection(id);
  if (!conn) throw new SshError('FAILED', 'Unknown connection');
  const ids = secretIds(id);
  const opts = {
    host: conn.host,
    port: conn.port,
    username: conn.username,
    auth: conn.auth,
    secretId: ids.secret,
    passphraseSecretId: conn.hasPassphrase ? ids.passphrase : undefined,
    hostKey: conn.hostKey,
  };
  try {
    await ssh.connect(testId, opts);
  } catch (e) {
    const err = toSshError(e);
    if (err.code !== 'HOSTKEY_UNKNOWN' || !err.fingerprint) throw err;
    const ok = await dialog.confirm({
      title: 'Trust this server?',
      message: `${err.keyType ?? 'Host key'} fingerprint:\n${err.fingerprint}`,
      confirmText: 'Trust',
    });
    if (!ok) throw err;
    useConnections.getState().patch(id, { hostKey: err.fingerprint, hostKeyType: err.keyType });
    await ssh.connect(testId, { ...opts, hostKey: err.fingerprint });
  }
  try {
    const r = await ssh.exec(testId, 'uname -sm; echo "$SHELL"; command -v git tmux claude rg 2>/dev/null', { timeoutMs: 15000 });
    return r.stdout.trim();
  } finally {
    await ssh.disconnect(testId).catch(() => undefined);
  }
}

function clearRetry(id: string) {
  const t = retryTimers.get(id);
  if (t) clearTimeout(t);
  retryTimers.delete(id);
}

function scheduleReconnect(id: string, attempt: number) {
  if (manual.has(id) || attempt >= RETRY_DELAYS.length) {
    if (!manual.has(id)) setRuntime(id, { status: 'error', error: 'Connection lost. Tap reconnect.' });
    return;
  }
  setRuntime(id, { status: 'reconnecting', error: undefined });
  clearRetry(id);
  retryTimers.set(
    id,
    setTimeout(() => {
      retryTimers.delete(id);
      if (AppState.currentState !== 'active') return; // resumed on foreground
      connect(id, { interactive: false }).catch(() => scheduleReconnect(id, attempt + 1));
    }, RETRY_DELAYS[attempt]),
  );
}

/** Wires transport events and foreground checks; returns the cleanup. */
export function startConnectionWatcher(): () => void {
  const sub = sshEvents.onDisconnected(({ connId }) => {
    if (connId.endsWith('.test')) return;
    lostListeners.forEach(l => l(connId));
    if (!manual.has(connId) && getConnection(connId)?.hostKey) scheduleReconnect(connId, 0);
    else if (!manual.has(connId)) setRuntime(connId, { status: 'error', error: 'Connection lost' });
  });
  const app = AppState.addEventListener('change', async state => {
    if (state !== 'active') return;
    const byId = useConnRuntime.getState().byId;
    for (const [id, rt] of Object.entries(byId)) {
      if (rt.status !== 'connected' && rt.status !== 'reconnecting') continue;
      const alive = await ssh.isConnected(id).catch(() => false);
      if (!alive && !inflight.has(id)) {
        lostListeners.forEach(l => l(id));
        scheduleReconnect(id, 0);
      }
    }
  });
  return () => {
    sub.remove();
    app.remove();
  };
}

/** Removes a connection and its stored secrets. */
export async function deleteConnection(id: string): Promise<void> {
  await disconnect(id);
  const ids = secretIds(id);
  await Promise.all([ssh.deleteSecret(ids.secret), ssh.deleteSecret(ids.passphrase)]).catch(() => undefined);
  useConnections.getState().remove(id);
}
