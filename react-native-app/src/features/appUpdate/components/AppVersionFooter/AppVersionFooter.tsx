import React from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { appVersion } from '@/shared/utils';
import { useTheme } from '@/theme';
import { useAppUpdate } from '../../hooks/useAppUpdate';
import {
  DownloadLink,
  UpdateActionButton,
  UpdateProgressBar,
  useStatusText,
  type UpdateActions,
} from '../AppUpdateParts';
import { appVersionFooterStyles as styles } from './AppVersionFooter.styles';

/**
 * Bottom of the sidebar: the installed version and, when a newer build is
 * published, the update with its in-app action and the download link. Stays
 * available after the user closed the pop-up with "Later".
 */
export function AppVersionFooter() {
  const { t } = useTranslation();
  const { colors, typography, spacing } = useTheme();
  const { state, startDownload, install, retry, openDownloadPage } =
    useAppUpdate();
  const actions = { startDownload, install, retry, openDownloadPage };

  return (
    <View
      style={{
        paddingHorizontal: spacing.lg,
        paddingTop: spacing.sm,
        gap: spacing.sm,
      }}
      testID="app-version-footer"
    >
      {state.status === 'idle' ? null : (
        <UpdateCard {...actions} state={state} />
      )}
      <Text
        style={[
          typography.caption,
          styles.version,
          { color: colors.textSecondary },
        ]}
      >
        {t('appUpdate.versionLine', { version: appVersion })}
      </Text>
    </View>
  );
}

function UpdateCard(props: UpdateActions) {
  const { colors, typography, spacing, radius } = useTheme();
  const { state } = props;
  const message = useStatusText(state);
  return (
    <View
      accessibilityLiveRegion="polite"
      style={[
        styles.card,
        {
          backgroundColor: colors.primarySoft,
          borderColor: state.status === 'failed' ? colors.error : colors.border,
          borderRadius: radius.lg,
          padding: spacing.md,
          gap: spacing.sm,
        },
      ]}
      testID="app-update-card"
    >
      <Text style={[typography.body, { color: colors.textPrimary }]}>
        {message}
      </Text>
      {state.status === 'downloading' ? (
        <UpdateProgressBar progress={state.progress} />
      ) : null}
      <UpdateActionButton {...props} />
      <DownloadLink {...props} />
    </View>
  );
}
