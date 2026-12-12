import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { StorageKeys, zustandStorage } from '../../store/mmkv';

/** Secret id of the GitHub token in the Keystore-backed SecretStore (the token itself is never stored here). */
export const GITHUB_TOKEN_SECRET = 'github.token';

export interface GitHubAccount {
  login: string;
  name: string;
  /** Classic tokens list their scopes; fine-grained tokens report none. */
  scopes: string[];
  savedAt: number;
}

interface GitHubState {
  account: GitHubAccount | null;
  set: (account: GitHubAccount | null) => void;
}

export const useGitHub = create<GitHubState>()(
  persist(
    set => ({
      account: null,
      set: account => set({ account }),
    }),
    { name: StorageKeys.github, storage: createJSONStorage(() => zustandStorage), version: 1 },
  ),
);
