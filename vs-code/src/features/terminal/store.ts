import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { StorageKeys, zustandStorage } from '../../store/mmkv';

export type SessionKind = 'shell' | 'claude';
export type SessionStatus = 'starting' | 'running' | 'disconnected' | 'exited' | 'error';

export interface TermSession {
  id: string;
  projectId: string;
  connectionId: string;
  kind: SessionKind;
  title: string;
  cwd: string;
  /** tmux session name on the server when the session is tmux-backed (survives disconnects). */
  tmux?: string;
  /**
   * Runs through the server's Remote Terminal agent (terminal/agent.ts): the session
   * lives on the computer, inside the user's desktop session (Mac Keychain works).
   */
  viaAgent?: boolean;
  /** The agent's session id, once created. */
  agent?: string;
  /** Opened elsewhere (IDE, Featured App, another phone) and attached here: Close only detaches. */
  shared?: boolean;
  status: SessionStatus;
  exitCode?: number;
  error?: string;
  createdAt: number;
  /** Last PTY size sent to the server (this phone's fitted size). */
  cols: number;
  rows: number;
  /**
   * The PTY's real size when it can differ from ours: an agent terminal follows
   * whichever screen typed last (the Mac, another phone). The view draws at this size.
   */
  ptyCols?: number;
  ptyRows?: number;
  /** Claude Code was seen running in this terminal (shows its keys and the message box). */
  claudeSeen?: boolean;
}

interface TerminalState {
  sessions: TermSession[];
  activeByProject: Record<string, string | null>;
  add: (s: TermSession) => void;
  patch: (id: string, patch: Partial<TermSession>) => void;
  remove: (id: string) => void;
  setActive: (pid: string, id: string | null) => void;
}

export const useTerminals = create<TerminalState>()(
  persist(
    set => ({
      sessions: [],
      activeByProject: {},
      add: s => set(st => ({ sessions: [...st.sessions, s], activeByProject: { ...st.activeByProject, [s.projectId]: s.id } })),
      patch: (id, patch) => set(st => ({ sessions: st.sessions.map(s => (s.id === id ? { ...s, ...patch } : s)) })),
      remove: id =>
        set(st => {
          const gone = st.sessions.find(s => s.id === id);
          const sessions = st.sessions.filter(s => s.id !== id);
          const activeByProject = { ...st.activeByProject };
          if (gone && activeByProject[gone.projectId] === id) {
            activeByProject[gone.projectId] = sessions.filter(s => s.projectId === gone.projectId).at(-1)?.id ?? null;
          }
          return { sessions, activeByProject };
        }),
      setActive: (pid, id) => set(st => ({ activeByProject: { ...st.activeByProject, [pid]: id } })),
    }),
    {
      name: StorageKeys.terminals,
      storage: createJSONStorage(() => zustandStorage),
      version: 1,
      // Only tmux- and agent-backed sessions can be re-attached after the app restarts.
      partialize: st =>
        ({
          sessions: st.sessions.filter(s => s.tmux || (s.viaAgent && s.agent)).map(s => ({ ...s, status: 'disconnected' as const })),
          activeByProject: st.activeByProject,
        }) as unknown as TerminalState,
    },
  ),
);

export const getSession = (id: string) => useTerminals.getState().sessions.find(s => s.id === id);
