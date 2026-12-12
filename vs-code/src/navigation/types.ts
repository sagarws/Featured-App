import type { NativeStackScreenProps } from '@react-navigation/native-stack';

export type RootStackParamList = {
  Home: undefined;
  ConnectionEdit: { id?: string } | undefined;
  FolderPicker: { connectionId: string; path?: string };
  Workspace: { projectId: string };
  Settings: undefined;
  Diff: { projectId: string; path: string; staged: boolean };
  Commit: { projectId: string; hash: string; subject: string };
  /** Clone a repository: on this phone (JGit) or on a server (git CLI). */
  Clone: { connectionId: string };
  /** The on-device Linux environment and its packages. */
  Runtime: undefined;
};

export type ScreenProps<T extends keyof RootStackParamList> = NativeStackScreenProps<RootStackParamList, T>;

declare global {
  namespace ReactNavigation {
    interface RootParamList extends RootStackParamList {}
  }
}
