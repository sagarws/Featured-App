import { Platform } from 'react-native';
import {
  TerminalConnection,
  pairWithComputer,
  type ComputerRef,
  type ConnectionDeps,
  type PairingTarget,
} from '@/services/remoteTerminal';
import {
  getIdentity,
  remoteTerminalStore,
} from '../store/remoteTerminal.store';

/**
 * One live connection per computer, shared by its screens: kept while any
 * screen uses it and for a short grace afterwards, so going from the session
 * list to a terminal and back does not reconnect.
 */

const GRACE_MS = 30_000;

const entries = new Map<
  string,
  {
    conn: TerminalConnection;
    refs: number;
    timer: ReturnType<typeof setTimeout> | null;
  }
>();

export const phoneOs = (): string =>
  Platform.OS === 'android'
    ? `Android ${String(Platform.Version)}`
    : `${Platform.OS} ${String(Platform.Version)}`;

/** The name the computer shows; the device model when the user set none. */
export const phoneName = (): string => {
  const own = remoteTerminalStore.prefs().phoneName.trim();
  if (own) return own;
  const model = (Platform.constants as { Model?: string }).Model;
  return model ? String(model) : 'Phone';
};

const deps = (): ConnectionDeps => ({
  identity: getIdentity(),
  phoneName: phoneName(),
  phoneOs: phoneOs(),
});

export function acquireConnection(computer: ComputerRef): TerminalConnection {
  let entry = entries.get(computer.id);
  if (
    entry &&
    (entry.conn.computer.fingerprint !== computer.fingerprint ||
      entry.conn.computer.relay !== computer.relay)
  ) {
    // Paired again since: start over with the new details.
    entry.conn.stop();
    entries.delete(computer.id);
    entry = undefined;
  }
  if (!entry) {
    entry = {
      conn: new TerminalConnection(computer, deps()),
      refs: 0,
      timer: null,
    };
    entries.set(computer.id, entry);
  }
  if (entry.timer) clearTimeout(entry.timer);
  entry.timer = null;
  entry.refs++;
  entry.conn.start();
  return entry.conn;
}

export function releaseConnection(id: string): void {
  const entry = entries.get(id);
  if (!entry) return;
  entry.refs = Math.max(0, entry.refs - 1);
  if (entry.refs > 0) return;
  entry.timer = setTimeout(() => {
    entry.conn.stop();
    entries.delete(id);
  }, GRACE_MS);
}

/** Forget a computer: disconnect now. */
export function dropConnection(id: string): void {
  const entry = entries.get(id);
  if (!entry) return;
  if (entry.timer) clearTimeout(entry.timer);
  entry.conn.stop();
  entries.delete(id);
}

export function nudgeAll(): void {
  for (const e of entries.values()) if (e.refs > 0) e.conn.nudge();
}

export async function pair(target: PairingTarget): Promise<ComputerRef> {
  const computer = await pairWithComputer(target, deps());
  dropConnection(computer.id);
  remoteTerminalStore.saveComputer(computer);
  return computer;
}
