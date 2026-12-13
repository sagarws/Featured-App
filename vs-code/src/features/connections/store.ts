import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { AuthMethod } from '../../services/ssh';
import { StorageKeys, zustandStorage } from '../../store/mmkv';
import { LOCAL_CONNECTION_ID } from '../../services/host';

/** A saved machine. Never contains a password or private key (see secretIds). */
export interface Connection {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  auth: AuthMethod;
  /** For key auth: the OpenSSH public key line (generated or derived), to show and copy. */
  publicKey?: string;
  hasPassphrase: boolean;
  defaultDir: string;
  /** Pinned host key 'SHA256:…' after the user trusted it. */
  hostKey?: string;
  hostKeyType?: string;
  createdAt: number;
  lastConnectedAt?: number;
}

export const secretIds = (id: string) => ({ secret: `conn.${id}.secret`, passphrase: `conn.${id}.passphrase` });

export type ConnStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error';

export interface ConnRuntime {
  status: ConnStatus;
  error?: string;
  /** Remote home directory (realpath of '.'). */
  home?: string;
  /** Feature probes, filled after connecting. */
  hasTmux?: boolean;
  /** The Remote Terminal agent is installed for this user (terminals that can use the Mac Keychain). */
  hasAgent?: boolean;
}

interface ConnectionsState {
  connections: Connection[];
  upsert: (c: Connection) => void;
  remove: (id: string) => void;
  patch: (id: string, patch: Partial<Connection>) => void;
}

export const useConnections = create<ConnectionsState>()(
  persist(
    set => ({
      connections: [],
      upsert: c =>
        set(s => ({
          connections: s.connections.some(x => x.id === c.id)
            ? s.connections.map(x => (x.id === c.id ? c : x))
            : [...s.connections, c],
        })),
      remove: id => set(s => ({ connections: s.connections.filter(x => x.id !== id) })),
      patch: (id, patch) => set(s => ({ connections: s.connections.map(x => (x.id === id ? { ...x, ...patch } : x)) })),
    }),
    { name: StorageKeys.connections, storage: createJSONStorage(() => zustandStorage), version: 1 },
  ),
);

/** Live state per connection (not persisted). */
export const useConnRuntime = create<{ byId: Record<string, ConnRuntime> }>(() => ({ byId: {} }));

export function setRuntime(id: string, patch: Partial<ConnRuntime>) {
  useConnRuntime.setState(s => ({
    byId: { ...s.byId, [id]: { ...(s.byId[id] ?? { status: 'idle' }), ...patch } },
  }));
}

const IDLE: ConnRuntime = { status: 'idle' };
/** This device is always "connected" (see services/host LOCAL_CONNECTION_ID). */
const LOCAL: ConnRuntime = { status: 'connected', hasTmux: false };

/** Stable fallback objects: a fresh one per call would re-render forever (useSyncExternalStore). */
export const useConnStatus = (id: string | undefined) =>
  useConnRuntime(s => (id === LOCAL_CONNECTION_ID ? LOCAL : (id ? s.byId[id] : undefined) ?? IDLE));

export const getConnection = (id: string) => useConnections.getState().connections.find(c => c.id === id);
