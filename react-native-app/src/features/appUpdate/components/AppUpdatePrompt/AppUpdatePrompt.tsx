import React from 'react';
import { Modal, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Button } from '@/shared/components';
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
import { appUpdatePromptStyles as styles } from './AppUpdatePrompt.styles';

/**
 * The update pop-up. Mount it once, at the app root: it starts the check,
 * and it is the one place that opens the installer by itself.
 *
 * - Optional build: "Update" downloads in the app and opens the installer;
 *   "Download link" opens the published link in the browser; "Later" closes
 *   it for this run (the sidebar footer still offers the update).
 * - Mandatory build: cannot be dismissed until the update is installed.
 *
 * Renders nothing while up to date.
 */
export function AppUpdatePrompt() {
  const { state, dismissed, dismiss, ...actions } = useAppUpdate({
    autoInstall: true,
  });
  if (state.status === 'idle') return null;
  if (!state.mandatory && dismissed) return null;
  return <UpdateDialog {...actions} state={state} onLater={dismiss} />;
}

function UpdateDialog({
  onLater,
  ...props
}: UpdateActions & { onLater: () => void }) {
  const { t } = useTranslation();
  const { colors, spacing, radius, typography } = useTheme();
  const { state } = props;
  const message = useStatusText(state);

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      // A mandatory update must not be dismissed with the back button.
      onRequestClose={state.mandatory ? () => undefined : onLater}
      testID={state.mandatory ? 'app-update-required' : 'app-update-dialog'}
    >
      <View style={[styles.backdrop, { backgroundColor: colors.overlay }]}>
        <View
          accessibilityViewIsModal
          accessibilityLiveRegion="polite"
          style={[
            styles.dialog,
            {
              backgroundColor: colors.surface,
              borderRadius: radius.lg,
              padding: spacing.xl,
              gap: spacing.md,
            },
          ]}
        >
          <Text
            accessibilityRole="header"
            style={[
              typography.h2,
              styles.center,
              { color: colors.textPrimary },
            ]}
          >
            {t(
              state.mandatory
                ? 'appUpdate.requiredTitle'
                : 'appUpdate.availableTitle',
            )}
          </Text>
          <Text
            style={[
              typography.body,
              styles.center,
              { color: colors.textSecondary },
            ]}
          >
            {t(
              state.mandatory
                ? 'appUpdate.requiredBody'
                : 'appUpdate.availableBody',
              { version: state.version, current: appVersion },
            )}
          </Text>
          <Text
            style={[
              typography.body,
              styles.center,
              { color: colors.textPrimary },
            ]}
          >
            {message}
          </Text>
          {state.status === 'downloading' ? (
            <UpdateProgressBar progress={state.progress} />
          ) : null}
          {state.status === 'ready' ? (
            <Text
              style={[
                typography.caption,
                styles.center,
                { color: colors.textSecondary },
              ]}
            >
              {t('appUpdate.readyHint')}
            </Text>
          ) : null}
          <UpdateActionButton {...props} size="md" />
          <DownloadLink {...props} />
          {state.mandatory ? null : (
            <Button
              label={t('appUpdate.later')}
              variant="ghost"
              size="md"
              onPress={onLater}
              testID="app-update-later"
            />
          )}
        </View>
      </View>
    </Modal>
  );
}
