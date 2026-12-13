import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { StorageKeys, zustandStorage } from '../../store/mmkv';
import { useTerminals, type TermSession } from '../terminal/store';
import type { WorkspaceView } from './store';

/**
 * "Active work": projects kept at hand while working on another server, to
 * switch between them in one tap. Leaving a project never stops its terminals
 * (agent and tmux sessions live on the server; plain SSH shells live as long as
 * the connection), so a Claude chat keeps working; this list only makes it easy
 * to go back, and each project reopens on the view it was left on.
 */
interface ActiveWorkState {
  ids: string[];
  lastView: Record<string, WorkspaceView>;
  add: (pid: string) => void;
  remove: (pid: string) => void;
  setLastView: (pid: string, v: WorkspaceView) => void;
}

export const useActiveWork = create<ActiveWorkState>()(
  persist(
    set => ({
      ids: [],
      lastView: {},
      add: pid => set(s => (s.ids.includes(pid) ? s : { ids: [...s.ids, pid] })),
      remove: pid => set(s => ({ ids: s.ids.filter(x => x !== pid) })),
      setLastView: (pid, v) => set(s => (s.lastView[pid] === v ? s : { lastView: { ...s.lastView, [pid]: v } })),
    }),
    { name: StorageKeys.activeWork, storage: createJSONStorage(() => zustandStorage), version: 1 },
  ),
);

/** "2 terminals running · Claude", "1 disconnected", or "No terminals open". */
export function activitySummary(sessions: TermSession[], pid: string): string {
  const mine = sessions.filter(t => t.projectId === pid);
  if (!mine.length) return 'No terminals open';
  const running = mine.filter(t => t.status === 'running' || t.status === 'starting').length;
  const away = mine.filter(t => t.status === 'disconnected').length;
  const claude = mine.some(t => (t.kind === 'claude' || t.claudeSeen) && t.status !== 'exited');
  const parts = [];
  if (running) parts.push(`${running} terminal${running === 1 ? '' : 's'} running`);
  if (away) parts.push(`${away} reconnecting`);
  if (claude) parts.push('Claude');
  return parts.join(' · ') || `${mine.length} ended`;
}

export const useActivitySummary = (pid: string) => useTerminals(st => activitySummary(st.sessions, pid));
