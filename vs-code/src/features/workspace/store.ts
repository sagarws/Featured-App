import { create } from 'zustand';

export type WorkspaceView = 'explorer' | 'editor' | 'search' | 'git' | 'terminal' | 'claude';

interface WorkspaceState {
  view: WorkspaceView;
  /** Views that were shown at least once (kept mounted to preserve their state). */
  mounted: WorkspaceView[];
  /** Path the explorer should expand to and highlight. */
  revealPath: string | null;
  /** Terminal session to focus when the terminal view opens. */
  focusSession: string | null;
  setView: (v: WorkspaceView) => void;
  reveal: (path: string) => void;
  openSession: (id: string) => void;
  reset: () => void;
}

export const useWorkspace = create<WorkspaceState>(set => ({
  view: 'explorer',
  mounted: ['explorer'],
  revealPath: null,
  focusSession: null,
  setView: v => set(s => ({ view: v, mounted: s.mounted.includes(v) ? s.mounted : [...s.mounted, v] })),
  reveal: path => set(s => ({ view: 'explorer', revealPath: path, mounted: s.mounted.includes('explorer') ? s.mounted : [...s.mounted, 'explorer'] })),
  openSession: id => set(s => ({ view: 'terminal', focusSession: id, mounted: s.mounted.includes('terminal') ? s.mounted : [...s.mounted, 'terminal'] })),
  reset: () => set({ view: 'explorer', mounted: ['explorer'], revealPath: null, focusSession: null }),
}));
