import { create } from 'zustand';
import type { RemoteEntry } from '../../services/ssh';

export interface DirState {
  entries?: RemoteEntry[];
  loading: boolean;
  error?: string;
}

interface ExplorerState {
  /** Per project: loaded folders and expanded paths. */
  dirs: Record<string, Record<string, DirState>>;
  expanded: Record<string, string[]>;
  clipboard: { op: 'copy' | 'cut'; path: string; pid: string } | null;
  selected: Record<string, string | null>;
  setDir: (pid: string, path: string, d: Partial<DirState>) => void;
  dropDirs: (pid: string, under?: string) => void;
  toggle: (pid: string, path: string, open?: boolean) => void;
  collapseAll: (pid: string) => void;
  setClipboard: (c: ExplorerState['clipboard']) => void;
  select: (pid: string, path: string | null) => void;
}

export const useExplorer = create<ExplorerState>(set => ({
  dirs: {},
  expanded: {},
  clipboard: null,
  selected: {},
  setDir: (pid, path, d) =>
    set(s => ({
      dirs: { ...s.dirs, [pid]: { ...s.dirs[pid], [path]: { ...(s.dirs[pid]?.[path] ?? { loading: false }), ...d } } },
    })),
  dropDirs: (pid, under) =>
    set(s => {
      if (!under) return { dirs: { ...s.dirs, [pid]: {} } };
      const next = { ...s.dirs[pid] };
      for (const k of Object.keys(next)) if (k === under || k.startsWith(`${under}/`)) delete next[k];
      return { dirs: { ...s.dirs, [pid]: next } };
    }),
  toggle: (pid, path, open) =>
    set(s => {
      const cur = s.expanded[pid] ?? [];
      const isOpen = cur.includes(path);
      const want = open ?? !isOpen;
      if (want === isOpen) return {};
      return { expanded: { ...s.expanded, [pid]: want ? [...cur, path] : cur.filter(p => p !== path) } };
    }),
  collapseAll: pid => set(s => ({ expanded: { ...s.expanded, [pid]: [] } })),
  setClipboard: clipboard => set({ clipboard }),
  select: (pid, path) => set(s => ({ selected: { ...s.selected, [pid]: path } })),
}));
