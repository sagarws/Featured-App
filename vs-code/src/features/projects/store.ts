import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { StorageKeys, zustandStorage } from '../../store/mmkv';
import { basename } from '../../services/remote/paths';
import { newId } from '../../shared/utils/id';

/** A project = a folder on a connection. */
export interface Project {
  id: string;
  connectionId: string;
  root: string;
  name: string;
  lastOpenedAt: number;
}

interface ProjectsState {
  projects: Project[];
  /** The project open in the workspace (reopened at launch). */
  activeId: string | null;
  add: (connectionId: string, root: string) => Project;
  remove: (id: string) => void;
  rename: (id: string, name: string) => void;
  open: (id: string) => void;
  close: () => void;
}

export const useProjects = create<ProjectsState>()(
  persist(
    (set, get) => ({
      projects: [],
      activeId: null,
      add: (connectionId, root) => {
        const existing = get().projects.find(p => p.connectionId === connectionId && p.root === root);
        if (existing) return existing;
        const p: Project = { id: newId('p'), connectionId, root, name: basename(root) || root, lastOpenedAt: Date.now() };
        set(s => ({ projects: [p, ...s.projects] }));
        return p;
      },
      remove: id => set(s => ({ projects: s.projects.filter(p => p.id !== id), activeId: s.activeId === id ? null : s.activeId })),
      rename: (id, name) => set(s => ({ projects: s.projects.map(p => (p.id === id ? { ...p, name } : p)) })),
      open: id =>
        set(s => ({
          activeId: id,
          projects: s.projects.map(p => (p.id === id ? { ...p, lastOpenedAt: Date.now() } : p)),
        })),
      close: () => set({ activeId: null }),
    }),
    { name: StorageKeys.projects, storage: createJSONStorage(() => zustandStorage), version: 1 },
  ),
);

export const getProject = (id: string) => useProjects.getState().projects.find(p => p.id === id);

export const useProject = (id: string | null | undefined) =>
  useProjects(s => (id ? s.projects.find(p => p.id === id) : undefined));
