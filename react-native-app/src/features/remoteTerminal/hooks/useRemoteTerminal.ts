import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import {
  relayLookup,
  type ConnectionSnapshot,
  type TerminalConnection,
} from '@/services/remoteTerminal';
import {
  acquireConnection,
  nudgeAll,
  releaseConnection,
} from '../services/connections';
import {
  remoteTerminalStore,
  type SavedFolder,
  type PairedComputer,
  type TerminalPrefs,
} from '../store/remoteTerminal.store';

export function useComputers(): PairedComputer[] {
  return useSyncExternalStore(
    remoteTerminalStore.subscribe,
    remoteTerminalStore.computers,
  );
}

export function useComputer(id: string): PairedComputer | undefined {
  const all = useComputers();
  return all.find(c => c.id === id);
}

export function useSavedFolders(computerId: string): SavedFolder[] {
  return useSyncExternalStore(remoteTerminalStore.subscribe, () =>
    remoteTerminalStore.folders(computerId),
  );
}

export function useTerminalPrefs(): TerminalPrefs {
  return useSyncExternalStore(
    remoteTerminalStore.subscribe,
    remoteTerminalStore.prefs,
  );
}

const STOPPED: ConnectionSnapshot = {
  state: 'stopped',
  error: null,
  server: null,
  sessions: [],
};
const noop = () => () => undefined;

/**
 * The computer's live connection while this screen is mounted; tries again
 * at once when the app comes back to the foreground.
 */
export function useConnection(computer: PairedComputer | undefined): {
  conn: TerminalConnection | null;
  snapshot: ConnectionSnapshot;
} {
  const [conn, setConn] = useState<TerminalConnection | null>(null);
  const id = computer?.id;

  useEffect(() => {
    if (!computer) return;
    const c = acquireConnection(computer);
    setConn(c);
    return () => {
      setConn(null);
      releaseConnection(computer.id);
    };
    // Re-acquire only for another computer or new pairing details.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, computer?.fingerprint, computer?.relay]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') nudgeAll();
    });
    return () => sub.remove();
  }, []);

  const subscribe = useMemo(
    () => (conn ? (listener: () => void) => conn.subscribe(listener) : noop),
    [conn],
  );
  const snapshot = useSyncExternalStore(
    subscribe,
    () => conn?.snapshot ?? STOPPED,
  );
  return { conn, snapshot };
}

/** Is each computer online on its relay? undefined while checking, null when unknown. */
export function useComputersOnline(
  computers: PairedComputer[],
  refreshKey: number,
): Record<string, boolean | null | undefined> {
  const [online, setOnline] = useState<
    Record<string, boolean | null | undefined>
  >({});
  const key = computers.map(c => `${c.id}@${c.relay}`).join(',');
  useEffect(() => {
    let cancelled = false;
    setOnline({});
    for (const c of computers) {
      void relayLookup(c.relay, c.id).then(value => {
        if (!cancelled) setOnline(prev => ({ ...prev, [c.id]: value }));
      });
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, refreshKey]);
  return online;
}
