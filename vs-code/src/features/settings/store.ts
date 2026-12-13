import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { StorageKeys, zustandStorage } from '../../store/mmkv';

export type ThemeMode = 'dark' | 'light' | 'system';
export type AutoSave = 'off' | 'afterDelay' | 'onFocusChange';

export interface Settings {
  theme: ThemeMode;
  editorFontSize: number;
  editorFontFamily: string;
  editorLineHeight: number;
  tabSize: number;
  wordWrap: boolean;
  autoSave: AutoSave;
  autoSaveDelayMs: number;
  terminalFontSize: number;
  terminalTheme: 'match' | 'dark' | 'light';
  /** '' = the account's login shell. */
  defaultShell: string;
  defaultConnectionId: string | null;
  showHiddenFiles: boolean;
  /** Folder names skipped by search and file pickers. */
  excludes: string[];
  /** Use tmux on the server (when installed) so sessions survive disconnects. */
  useTmux: boolean;
  /**
   * Open terminals through the computer's Remote Terminal agent when it is installed
   * (Mac: Claude can use the login Keychain; sessions survive disconnects).
   */
  useTerminalAgent: boolean;
  /** Largest file opened in the editor, bytes. */
  maxEditorBytes: number;
  /** Author of commits made in local projects (remote projects use the server's git config). */
  gitName: string;
  gitEmail: string;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  editorFontSize: 14,
  editorFontFamily: 'monospace',
  editorLineHeight: 1.5,
  tabSize: 2,
  wordWrap: false,
  autoSave: 'off',
  autoSaveDelayMs: 1500,
  terminalFontSize: 13,
  terminalTheme: 'match',
  defaultShell: '',
  defaultConnectionId: null,
  showHiddenFiles: false,
  excludes: ['node_modules', '.git', 'build', 'dist', '.next', '.gradle', 'Pods', 'vendor', '__pycache__', '.venv', 'target', 'coverage'],
  useTmux: true,
  useTerminalAgent: true,
  maxEditorBytes: 2 * 1024 * 1024,
  gitName: '',
  gitEmail: '',
};

interface SettingsState extends Settings {
  update: (patch: Partial<Settings>) => void;
  reset: () => void;
}

export const useSettings = create<SettingsState>()(
  persist(
    set => ({
      ...DEFAULT_SETTINGS,
      update: patch => set(patch),
      reset: () => set(DEFAULT_SETTINGS),
    }),
    {
      name: StorageKeys.settings,
      storage: createJSONStorage(() => zustandStorage),
      version: 1,
      merge: (persisted, current) => ({ ...current, ...(persisted as Partial<Settings>) }),
    },
  ),
);
