import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { storage, StorageKeys, zustandStorage } from '../../store/mmkv';

export interface ProjectTabs {
  tabs: string[];
  active: string | null;
  /** Most recent first, max 30. */
  recent: string[];
}

export type FileStatus = 'loading' | 'ready' | 'error' | 'binary' | 'tooLarge';

export interface FileMeta {
  status: FileStatus;
  error?: string;
  /** Server mtime (s) of the version the buffer is based on. */
  mtime: number;
  size?: number;
  dirty: boolean;
  /** Restored from a local draft after a restart or disconnect. */
  restoredDraft?: boolean;
  /** The server copy changed while the buffer has unsaved edits. */
  externalChange?: boolean;
  /** Loaded into the editor page. */
  inPage?: boolean;
  saving?: boolean;
  cursor?: { line: number; col: number; sel: number };
}

const EMPTY: ProjectTabs = { tabs: [], active: null, recent: [] };

interface EditorState {
  byProject: Record<string, ProjectTabs>;
  meta: Record<string, FileMeta>;
  setTabs: (pid: string, fn: (t: ProjectTabs) => ProjectTabs) => void;
  setMeta: (key: string, patch: Partial<FileMeta>) => void;
  dropMeta: (key: string) => void;
}

export const fileKey = (pid: string, path: string) => `${pid}:${path}`;

export const useEditor = create<EditorState>()(
  persist(
    set => ({
      byProject: {},
      meta: {},
      setTabs: (pid, fn) => set(s => ({ byProject: { ...s.byProject, [pid]: fn(s.byProject[pid] ?? EMPTY) } })),
      setMeta: (key, patch) =>
        set(s => ({ meta: { ...s.meta, [key]: { ...(s.meta[key] ?? { status: 'loading', mtime: -1, dirty: false }), ...patch } } })),
      dropMeta: key =>
        set(s => {
          const meta = { ...s.meta };
          delete meta[key];
          return { meta };
        }),
    }),
    {
      name: StorageKeys.editor,
      storage: createJSONStorage(() => zustandStorage),
      version: 1,
      // Only tabs persist; buffers come from the server (and drafts below).
      partialize: s => ({ byProject: s.byProject }) as unknown as EditorState,
    },
  ),
);

export const useProjectTabs = (pid: string) => useEditor(s => s.byProject[pid] ?? EMPTY);
export const getProjectTabs = (pid: string) => useEditor.getState().byProject[pid] ?? EMPTY;

/** Unsaved buffers, persisted per file so nothing is lost on a crash, restart or network drop. */
export interface Draft {
  text: string;
  /** Server mtime the edits are based on. */
  baseMtime: number;
  savedAt: number;
}

export const drafts = {
  get(key: string): Draft | null {
    const raw = storage.getString(StorageKeys.draftPrefix + key);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as Draft;
    } catch {
      return null;
    }
  },
  set(key: string, d: Draft) {
    storage.set(StorageKeys.draftPrefix + key, JSON.stringify(d));
  },
  delete(key: string) {
    storage.delete(StorageKeys.draftPrefix + key);
  },
  has(key: string) {
    return storage.contains(StorageKeys.draftPrefix + key);
  },
};
