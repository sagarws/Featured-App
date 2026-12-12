import { StorageKeys, terminalStorage } from '@/store/mmkv';
import {
  fromBase64,
  identityFromSecret,
  newIdentity,
  toBase64,
  type ComputerRef,
  type Identity,
} from '@/services/remoteTerminal';

/**
 * Remote Terminal's own data (terminalStorage): this phone's identity key,
 * the computers it paired with, and two preferences. No account: the key is
 * what a computer recognises.
 */

export interface PairedComputer extends ComputerRef {
  pairedAt: number;
}

/** A folder a terminal was started in, to start there again with one tap. */
export interface SavedFolder {
  path: string;
  /** Defaults to the folder's own name; the user can rename it. */
  name: string;
  usedAt: number;
}

export const MAX_FOLDERS = 15;

/** `~/Projects/my-app/` → `my-app`; `/` → `/`; `~` → `~`. */
export const folderName = (path: string): string => {
  const trimmed = path.trim().replace(/[\\/]+$/, '');
  if (!trimmed) return path.trim() || '/';
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || trimmed;
};

export interface TerminalPrefs {
  /** Shown on the computer's Remote Terminal page. */
  phoneName: string;
  fontSize: number;
}

export const FONT_MIN = 8;
export const FONT_MAX = 28;
export const clampFont = (size: number): number =>
  Math.max(FONT_MIN, Math.min(FONT_MAX, Math.round(size) || 13));
const DEFAULT_PREFS: TerminalPrefs = {
  phoneName: '',
  fontSize: 13,
};

const readJson = (key: string): unknown => {
  const raw = terminalStorage.getString(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
};

let identity: Identity | null = null;

/** Made on first use and kept: a new key would mean pairing every computer again. */
export function getIdentity(): Identity {
  if (identity) return identity;
  const stored = terminalStorage.getString(StorageKeys.TerminalIdentity);
  const secret = stored ? fromBase64(stored) : null;
  if (secret && secret.length === 32) {
    identity = identityFromSecret(secret);
  } else {
    identity = newIdentity();
    terminalStorage.set(
      StorageKeys.TerminalIdentity,
      toBase64(identity.secret),
    );
  }
  return identity;
}

const cleanComputers = (value: unknown): PairedComputer[] =>
  (Array.isArray(value) ? value : []).filter(
    (c): c is PairedComputer =>
      !!c &&
      typeof c === 'object' &&
      /^\d{8}$/.test((c as PairedComputer).id) &&
      typeof (c as PairedComputer).fingerprint === 'string' &&
      typeof (c as PairedComputer).relay === 'string' &&
      typeof (c as PairedComputer).name === 'string',
  );

type FolderMap = Record<string, SavedFolder[]>;

const cleanFolders = (value: unknown): FolderMap => {
  const out: FolderMap = {};
  if (!value || typeof value !== 'object') return out;
  for (const [id, list] of Object.entries(value as Record<string, unknown>)) {
    if (!/^\d{8}$/.test(id) || !Array.isArray(list)) continue;
    out[id] = list
      .filter(
        (f): f is SavedFolder =>
          !!f &&
          typeof (f as SavedFolder).path === 'string' &&
          typeof (f as SavedFolder).name === 'string' &&
          typeof (f as SavedFolder).usedAt === 'number',
      )
      .slice(0, MAX_FOLDERS);
  }
  return out;
};

const EMPTY_FOLDERS: SavedFolder[] = [];

const listeners = new Set<() => void>();
let computers: PairedComputer[] = cleanComputers(
  readJson(StorageKeys.TerminalComputers),
);
let prefs: TerminalPrefs = {
  ...DEFAULT_PREFS,
  ...(readJson(StorageKeys.TerminalPrefs) as Partial<TerminalPrefs> | null),
};

let folders: FolderMap = cleanFolders(readJson(StorageKeys.TerminalFolders));

const saveFolders = (next: FolderMap) => {
  folders = next;
  terminalStorage.set(StorageKeys.TerminalFolders, JSON.stringify(folders));
};

const emit = () => listeners.forEach(l => l());

export const remoteTerminalStore = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  computers: (): PairedComputer[] => computers,
  computer: (id: string): PairedComputer | undefined =>
    computers.find(c => c.id === id),
  /** Pairing again with a computer replaces it. */
  saveComputer(computer: ComputerRef): void {
    computers = [
      { ...computer, pairedAt: Date.now() },
      ...computers.filter(c => c.id !== computer.id),
    ];
    terminalStorage.set(
      StorageKeys.TerminalComputers,
      JSON.stringify(computers),
    );
    emit();
  },
  removeComputer(id: string): void {
    computers = computers.filter(c => c.id !== id);
    if (folders[id]) {
      const rest = { ...folders };
      delete rest[id];
      saveFolders(rest);
    }
    terminalStorage.set(
      StorageKeys.TerminalComputers,
      JSON.stringify(computers),
    );
    emit();
  },
  folders: (computerId: string): SavedFolder[] =>
    folders[computerId] ?? EMPTY_FOLDERS,
  /** Most recent first; a folder used again moves up and keeps its name. */
  recordFolder(computerId: string, path: string): void {
    const clean = path.trim();
    if (!clean) return;
    const list = folders[computerId] ?? [];
    const old = list.find(f => f.path === clean);
    const entry: SavedFolder = {
      path: clean,
      name: old?.name ?? folderName(clean),
      usedAt: Date.now(),
    };
    saveFolders({
      ...folders,
      [computerId]: [entry, ...list.filter(f => f.path !== clean)].slice(
        0,
        MAX_FOLDERS,
      ),
    });
    emit();
  },
  renameFolder(computerId: string, path: string, name: string): void {
    const list = folders[computerId];
    if (!list) return;
    const clean = name.trim().slice(0, 40) || folderName(path);
    saveFolders({
      ...folders,
      [computerId]: list.map(f =>
        f.path === path ? { ...f, name: clean } : f,
      ),
    });
    emit();
  },
  removeFolder(computerId: string, path: string): void {
    const list = folders[computerId];
    if (!list) return;
    saveFolders({
      ...folders,
      [computerId]: list.filter(f => f.path !== path),
    });
    emit();
  },
  prefs: (): TerminalPrefs => prefs,
  updatePrefs(patch: Partial<TerminalPrefs>): void {
    prefs = { ...prefs, ...patch };
    terminalStorage.set(StorageKeys.TerminalPrefs, JSON.stringify(prefs));
    emit();
  },
};
