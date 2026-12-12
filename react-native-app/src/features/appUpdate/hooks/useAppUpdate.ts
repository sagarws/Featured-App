import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { appUpdateService } from '../appUpdate.service';
import type { AppUpdateState } from '../appUpdate.types';

export interface UseAppUpdateOptions {
  /**
   * Open the installer by itself, once per version per run, as soon as a
   * download is ready (a mandatory build, or one the user asked for). Pass
   * true from exactly one mounted component: the installer takes over the screen.
   */
  autoInstall?: boolean;
}

export interface UseAppUpdateResult {
  state: AppUpdateState;
  /** Begin downloading an optional update (the user tapped Update). */
  startDownload: () => Promise<void>;
  install: () => Promise<boolean>;
  retry: () => Promise<void>;
  /** Opens the published download link in the browser. */
  openDownloadPage: () => Promise<boolean>;
  /** True when the user closed the pop-up for the current version this run. */
  dismissed: boolean;
  dismiss: () => void;
}

/**
 * Subscribes to the app-wide updater and starts a (throttled) check on mount
 * and whenever the app returns to the foreground. The check and download run
 * in the background; nothing here blocks render.
 */
export function useAppUpdate({
  autoInstall = false,
}: UseAppUpdateOptions = {}): UseAppUpdateResult {
  const [state, setState] = useState<AppUpdateState>(() =>
    appUpdateService.getState(),
  );
  const [, setDismissTick] = useState(0);

  useEffect(() => {
    const unsubscribe = appUpdateService.subscribe(setState);
    // The state may have moved between the initial read and subscribing.
    setState(appUpdateService.getState());
    void appUpdateService.check();
    return unsubscribe;
  }, []);

  // Android blocks activities started from the background, so a download that
  // finishes while the app is hidden waits for the user to come back.
  // `currentState` can still be unknown right after launch, so only an explicit
  // "background" counts as hidden.
  const [foreground, setForeground] = useState(
    () => AppState.currentState !== 'background',
  );
  useEffect(() => {
    const sub = AppState.addEventListener('change', next => {
      setForeground(next !== 'background');
      // Throttled inside the service, so this is cheap.
      if (next === 'active') void appUpdateService.check();
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!autoInstall || !foreground || state.status !== 'ready') return;
    if (appUpdateService.claimAutoInstall(state.version)) {
      void appUpdateService.install();
    }
  }, [autoInstall, foreground, state]);

  const startDownload = useCallback(() => appUpdateService.startDownload(), []);
  const install = useCallback(() => appUpdateService.install(), []);
  const retry = useCallback(() => appUpdateService.retry(), []);
  const openDownloadPage = useCallback(
    () => appUpdateService.openDownloadPage(),
    [],
  );
  const version = state.status === 'idle' ? undefined : state.version;
  const dismiss = useCallback(() => {
    if (!version) return;
    appUpdateService.dismiss(version);
    setDismissTick(n => n + 1);
  }, [version]);
  const dismissed =
    version !== undefined && appUpdateService.isDismissed(version);

  return {
    state,
    startDownload,
    install,
    retry,
    openDownloadPage,
    dismissed,
    dismiss,
  };
}
