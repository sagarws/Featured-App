import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { StackActions, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ensureCamera,
  openAppSettings,
  utilityNative,
  UtilityError,
} from '@/features/utility';
import { ROUTES } from '@/navigation/routes';
import { Button, Card, Header, Notice } from '@/shared/components';
import { useTheme } from '@/theme';
import {
  DEFAULT_RELAY,
  HandshakeError,
  RelayError,
  isPairingCode,
  parseComputerId,
  parsePairingQr,
  type PairingTarget,
} from '@/services/remoteTerminal';
import { pair } from '../services/connections';

type Problem = { message: string; settings?: boolean };

/**
 * Pair with a computer: scan the QR code Featured App shows (Remote Terminal →
 * Pair a phone), or type its ID and code. Once, per computer. No sign-in.
 */
export default function TerminalPairScreen() {
  const { t } = useTranslation();
  const { top, bottom } = useSafeAreaInsets();
  const { colors, typography, spacing, radius } = useTheme();
  const navigation = useNavigation();
  const [id, setId] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  const explain = (error: unknown): string => {
    if (error instanceof HandshakeError || error instanceof RelayError) {
      const reason =
        error instanceof HandshakeError
          ? error.code
          : /not online/i.test(error.message)
          ? 'computer-offline'
          : 'network';
      const key = `remoteTerminal.errors.${reason}`;
      const text = t(key);
      return text === key ? error.message : text;
    }
    return t('common.somethingWentWrong');
  };

  const run = async (target: PairingTarget) => {
    setBusy(true);
    setProblem(null);
    try {
      const computer = await pair(target);
      navigation.dispatch(
        StackActions.replace(ROUTES.TERMINAL_SESSIONS, {
          computerId: computer.id,
        }),
      );
    } catch (error) {
      setProblem({ message: explain(error) });
    } finally {
      setBusy(false);
    }
  };

  const scan = async () => {
    setProblem(null);
    const access = await ensureCamera();
    if (access !== 'granted') {
      setProblem({
        message: t('remoteTerminal.pair.cameraDenied'),
        settings: access === 'blocked',
      });
      return;
    }
    let value: string | null = null;
    try {
      const result = await utilityNative.scanBarcode({
        close: t('common.close'),
        aim: t('remoteTerminal.pair.scanAim'),
        pause: t('utility.scanPause'),
        resume: t('utility.scanResume'),
        paused: t('utility.scanPaused'),
        torchOn: t('utility.torchOn'),
        torchOff: t('utility.torchOff'),
      });
      value = result?.value ?? null;
    } catch (error) {
      setProblem({
        message:
          error instanceof UtilityError && error.code === 'camera_permission'
            ? t('remoteTerminal.pair.cameraDenied')
            : t('common.somethingWentWrong'),
      });
      return;
    }
    if (value === null) return;
    const target = parsePairingQr(value);
    if (!target) {
      setProblem({ message: t('remoteTerminal.pair.badQr') });
      return;
    }
    await run(target);
  };

  const submit = () => {
    const computerId = parseComputerId(id);
    if (!computerId)
      return setProblem({ message: t('remoteTerminal.pair.badId') });
    if (!isPairingCode(code))
      return setProblem({ message: t('remoteTerminal.pair.badCode') });
    void run({ id: computerId, code, relay: DEFAULT_RELAY });
  };

  const field = [
    typography.body,
    styles.input,
    {
      color: colors.textPrimary,
      borderColor: colors.border,
      borderRadius: radius.md,
      paddingHorizontal: spacing.md,
    },
  ];

  return (
    <View
      style={[
        styles.flex,
        { backgroundColor: colors.background, paddingTop: top },
      ]}
    >
      <Header label={t('remoteTerminal.pair.title')} />
      <ScrollView
        contentContainerStyle={{
          padding: spacing.lg,
          gap: spacing.lg,
          paddingBottom: bottom + spacing.xl,
        }}
        keyboardShouldPersistTaps="handled"
      >
        {problem ? (
          <Notice
            tone="error"
            message={problem.message}
            action={
              problem.settings
                ? {
                    label: t('remoteTerminal.pair.openSettings'),
                    onPress: () => {
                      void openAppSettings();
                    },
                  }
                : undefined
            }
            onDismiss={() => setProblem(null)}
          />
        ) : null}

        <Card>
          <Text
            style={[
              typography.body,
              { color: colors.textSecondary, marginBottom: spacing.md },
            ]}
          >
            {t('remoteTerminal.pair.scanHint')}
          </Text>
          <Button
            label={t('remoteTerminal.pair.scan')}
            iconName="qrCode"
            onPress={() => {
              void scan();
            }}
            loading={busy}
            disabled={busy}
            testID="pair-scan"
          />
        </Card>

        <Card>
          <Text
            style={[
              typography.label,
              { color: colors.textPrimary, marginBottom: spacing.md },
            ]}
          >
            {t('remoteTerminal.pair.orManual')}
          </Text>
          <TextInput
            value={id}
            onChangeText={setId}
            placeholder={t('remoteTerminal.pair.computerId')}
            placeholderTextColor={colors.placeholder}
            accessibilityLabel={t('remoteTerminal.pair.computerId')}
            keyboardType="number-pad"
            maxLength={10}
            style={field}
            testID="pair-id"
          />
          <TextInput
            value={code}
            onChangeText={v => setCode(v.toUpperCase())}
            placeholder={t('remoteTerminal.pair.code')}
            placeholderTextColor={colors.placeholder}
            accessibilityLabel={t('remoteTerminal.pair.code')}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={10}
            style={[field, { marginTop: spacing.md }]}
            testID="pair-code"
          />
          <Button
            label={
              busy
                ? t('remoteTerminal.pair.pairing')
                : t('remoteTerminal.pair.submit')
            }
            variant="secondary"
            onPress={submit}
            disabled={busy}
            style={{ marginTop: spacing.md }}
            testID="pair-submit"
          />
        </Card>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  input: { borderWidth: 1, minHeight: 44 },
});
