import { DarkTheme, DefaultTheme, NavigationContainer, type Theme as NavTheme } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import React, { useMemo } from 'react';
import { ConnectionEditScreen } from '../features/connections/screens/ConnectionEditScreen';
import { CommitScreen } from '../features/git/screens/CommitScreen';
import { DiffScreen } from '../features/git/screens/DiffScreen';
import { CloneScreen } from '../features/projects/screens/CloneScreen';
import { FolderPickerScreen } from '../features/projects/screens/FolderPickerScreen';
import { HomeScreen } from '../features/projects/screens/HomeScreen';
import { useProjects } from '../features/projects/store';
import { SettingsScreen } from '../features/settings/screens/SettingsScreen';
import { RuntimeScreen } from '../features/runtime/screens/RuntimeScreen';
import { WorkspaceScreen } from '../features/workspace/screens/WorkspaceScreen';
import { useTheme } from '../theme';
import type { RootStackParamList } from './types';

const Stack = createNativeStackNavigator<RootStackParamList>();

export function RootNavigator() {
  const { dark, c } = useTheme();
  // Reopen the last active project at launch.
  const [initialProject] = React.useState(() => {
    const { activeId, projects } = useProjects.getState();
    return projects.some(p => p.id === activeId) ? activeId : null;
  });

  const navTheme = useMemo<NavTheme>(() => {
    const base = dark ? DarkTheme : DefaultTheme;
    return { ...base, colors: { ...base.colors, background: c.bg, card: c.surface, text: c.text, border: c.border, primary: c.accent } };
  }, [dark, c]);

  return (
    <NavigationContainer
      theme={navTheme}
      initialState={
        initialProject
          ? { routes: [{ name: 'Home' }, { name: 'Workspace', params: { projectId: initialProject } }], index: 1 }
          : undefined
      }>
      <Stack.Navigator
        screenOptions={{
          headerStyle: { backgroundColor: c.surface },
          headerTintColor: c.text,
          headerTitleStyle: { fontSize: 17 },
          contentStyle: { backgroundColor: c.bg },
          animation: 'slide_from_right',
        }}>
        <Stack.Screen name="Home" component={HomeScreen} options={{ title: 'MobileCode' }} />
        <Stack.Screen name="ConnectionEdit" component={ConnectionEditScreen} options={{ title: 'Connection' }} />
        <Stack.Screen name="FolderPicker" component={FolderPickerScreen} />
        <Stack.Screen name="Workspace" component={WorkspaceScreen} options={{ headerShown: false }} />
        <Stack.Screen name="Settings" component={SettingsScreen} />
        <Stack.Screen name="Diff" component={DiffScreen} />
        <Stack.Screen name="Commit" component={CommitScreen} />
        <Stack.Screen name="Clone" component={CloneScreen} options={{ title: 'Clone repository' }} />
        <Stack.Screen name="Runtime" component={RuntimeScreen} options={{ title: 'Linux environment' }} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
