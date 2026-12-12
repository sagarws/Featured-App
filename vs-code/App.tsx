import React, { useEffect } from 'react';
import { StatusBar } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { startConnectionWatcher } from './src/features/connections/service';
import { startTerminalWatcher } from './src/features/terminal/service';
import { RootNavigator } from './src/navigation/RootNavigator';
import { DialogHost } from './src/shared/components/dialogs';
import { ThemeProvider, useTheme } from './src/theme';

function Shell() {
  const { dark, c } = useTheme();
  return (
    <>
      <StatusBar barStyle={dark ? 'light-content' : 'dark-content'} backgroundColor={c.surface} />
      <RootNavigator />
      <DialogHost />
    </>
  );
}

export default function App() {
  useEffect(() => {
    const stopConnections = startConnectionWatcher();
    const stopTerminals = startTerminalWatcher();
    return () => {
      stopConnections();
      stopTerminals();
    };
  }, []);
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <Shell />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
