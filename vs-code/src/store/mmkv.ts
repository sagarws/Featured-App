import { MMKV } from 'react-native-mmkv';
import type { StateStorage } from 'zustand/middleware';

/**
 * Local storage. No secrets here: passwords and private keys live in the
 * native Keystore-backed SecretStore and are referenced by id only.
 */
export const storage = new MMKV({ id: 'mobilecode' });

/** Every storage key, in one place. */
export const StorageKeys = {
  connections: 'connections.v1',
  projects: 'projects.v1',
  settings: 'settings.v1',
  editor: 'editor.v1',
  /** Prefix: one key per unsaved buffer (`draft.<projectId>:<path>`). */
  draftPrefix: 'draft.',
  terminals: 'terminals.v1',
  explorer: 'explorer.v1',
  search: 'search.v1',
  github: 'github.v1',
  /** Projects kept active to switch between ("Active work") and the view each was left on. */
  activeWork: 'activeWork.v1',
} as const;

export const zustandStorage: StateStorage = {
  getItem: name => storage.getString(name) ?? null,
  setItem: (name, value) => storage.set(name, value),
  removeItem: name => storage.delete(name),
};
