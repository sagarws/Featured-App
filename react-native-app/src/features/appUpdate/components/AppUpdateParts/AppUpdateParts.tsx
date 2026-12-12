import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Button } from '@/shared/components';
import { useTheme } from '@/theme';
import type { ActiveAppUpdateState } from '../../appUpdate.types';
import { appUpdatePartsStyles as styles } from './AppUpdateParts.styles';

/** Pieces shared by the update pop-up and the sidebar footer. */

export interface UpdateActions {
  state: ActiveAppUpdateState;
  startDownload: () => Promise<void>;
  install: () => Promise<boolean>;
  retry: () => Promise<void>;
  openDownloadPage: () => Promise<boolean>;
}

export function useStatusText(state: ActiveAppUpdateState): string {
  const { t } = useTranslation();
  if (state.status === 'downloading') {
    return t('appUpdate.downloading', {
      version: state.version,
      percent: Math.round(state.progress * 100),
    });
  }
  return t(`appUpdate.${state.status}`, { version: state.version });
}

/** The in-app action for the current state, or null while downloading. */
export function UpdateActionButton({
  state,
  startDownload,
  install,
  retry,
  size = 'sm',
}: UpdateActions & { size?: 'sm' | 'md' }) {
  const { t } = useTranslation();
  switch (state.status) {
    case 'available':
      return (
        <Button
          label={t('appUpdate.update')}
          size={size}
          onPress={startDownload}
          testID="app-update-start"
        />
      );
    case 'ready':
      return (
        <Button
          label={t('appUpdate.install')}
          size={size}
          onPress={install}
          testID="app-update-install"
        />
      );
    case 'failed':
      return (
        <Button
          label={t('common.retry')}
          size={size}
          variant="secondary"
          onPress={retry}
          testID="app-update-retry"
        />
      );
    case 'downloading':
    default:
      return null;
  }
}

/** "Download link": opens the published APK link in the browser. */
export function DownloadLink({ state, openDownloadPage }: UpdateActions) {
  const { t } = useTranslation();
  const { colors, typography, spacing } = useTheme();
  if (!state.pageUrl) return null;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={t('appUpdate.downloadLinkA11y', {
        version: state.version,
      })}
      hitSlop={spacing.sm}
      onPress={openDownloadPage}
      testID="app-update-link"
    >
      <Text
        style={[
          typography.label,
          styles.link,
          { color: colors.primaryText, paddingVertical: spacing.xs },
        ]}
      >
        {t('appUpdate.downloadLink')}
      </Text>
    </Pressable>
  );
}

export function UpdateProgressBar({ progress }: { progress: number }) {
  const { t } = useTranslation();
  const { colors, radius } = useTheme();
  const percent = Math.round(progress * 100);
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={t('appUpdate.progressLabel')}
      accessibilityValue={{ min: 0, max: 100, now: percent }}
      style={[
        styles.track,
        { backgroundColor: colors.surfaceMuted, borderRadius: radius.pill },
      ]}
      testID="app-update-progress"
    >
      <View
        style={[
          styles.fill,
          { width: `${percent}%`, backgroundColor: colors.primary },
        ]}
      />
    </View>
  );
}
