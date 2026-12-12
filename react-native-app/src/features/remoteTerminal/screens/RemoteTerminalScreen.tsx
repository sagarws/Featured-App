import React, { useState } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useDrawer } from '@/navigation/drawer';
import { ROUTES } from '@/navigation/routes';
import {
  Button,
  Card,
  EmptyState,
  Header,
  type StatusTone,
} from '@/shared/components';
import { useTheme } from '@/theme';
import { fingerprintOf } from '@/services/remoteTerminal';
import {
  useComputers,
  useComputersOnline,
  useTerminalPrefs,
} from '../hooks/useRemoteTerminal';
import { ItemCard } from '../components/ItemCard';
import { SectionTitle } from '../components/SectionTitle';
import { dropConnection, phoneName } from '../services/connections';
import {
  getIdentity,
  remoteTerminalStore,
  type PairedComputer,
} from '../store/remoteTerminal.store';

/** Drawer → Remote Terminal: the paired computers, and this phone. */
export default function RemoteTerminalScreen() {
  const { t } = useTranslation();
  const { top, bottom } = useSafeAreaInsets();
  const { colors, typography, spacing, radius } = useTheme();
  const navigation = useNavigation();
  const { openDrawer } = useDrawer();
  const computers = useComputers();
  const prefs = useTerminalPrefs();
  const [refresh, setRefresh] = useState(0);
  const online = useComputersOnline(computers, refresh);
  const [name, setName] = useState(prefs.phoneName);
  const identity = getIdentity();

  // Fresh online state whenever the screen comes back into view.
  useFocusEffect(
    React.useCallback(() => {
      setRefresh(n => n + 1);
    }, []),
  );

  const remove = (c: PairedComputer) =>
    Alert.alert(
      t('remoteTerminal.removeTitle', { name: c.name }),
      t('remoteTerminal.removeMessage'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('remoteTerminal.remove'),
          style: 'destructive',
          onPress: () => {
            dropConnection(c.id);
            remoteTerminalStore.removeComputer(c.id);
          },
        },
      ],
    );

  const status = (id: string): { label: string; tone: StatusTone } => {
    const v = online[id];
    if (v === undefined)
      return { label: t('remoteTerminal.checking'), tone: 'neutral' };
    if (v === null)
      return { label: t('remoteTerminal.unknown'), tone: 'neutral' };
    return v
      ? { label: t('remoteTerminal.online'), tone: 'success' }
      : { label: t('remoteTerminal.offline'), tone: 'neutral' };
  };

  return (
    <View
      style={[
        styles.flex,
        { backgroundColor: colors.background, paddingTop: top },
      ]}
    >
      <Header
        label={t('remoteTerminal.title')}
        onMenuPress={navigation.canGoBack() ? undefined : openDrawer}
      />
      <ScrollView
        contentContainerStyle={{
          padding: spacing.lg,
          gap: spacing.lg,
          paddingBottom: bottom + spacing.xl,
        }}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={[typography.body, { color: colors.textSecondary }]}>
          {t('remoteTerminal.intro')}
        </Text>

        {computers.length === 0 ? (
          <EmptyState
            icon="monitor"
            title={t('remoteTerminal.noComputers')}
            message={t('remoteTerminal.noComputersHint')}
            action={{
              label: t('remoteTerminal.addComputer'),
              onPress: () => navigation.navigate(ROUTES.TERMINAL_PAIR),
            }}
          />
        ) : (
          <>
            <SectionTitle
              icon="monitor"
              title={t('remoteTerminal.computers')}
              count={computers.length}
            />
            {computers.map(c => {
              const openIt = () =>
                navigation.navigate(ROUTES.TERMINAL_SESSIONS, {
                  computerId: c.id,
                });
              return (
                <ItemCard
                  key={c.id}
                  icon="monitor"
                  title={c.name}
                  lines={[
                    t('remoteTerminal.computerId', {
                      id: `${c.id.slice(0, 4)} ${c.id.slice(4)}`,
                    }),
                  ]}
                  status={status(c.id)}
                  onPress={openIt}
                  actions={[
                    {
                      label: t('remoteTerminal.openTerminals'),
                      icon: 'chevronRight',
                      variant: 'primary',
                      onPress: openIt,
                      testID: `computer-open-${c.id}`,
                    },
                    {
                      label: t('remoteTerminal.remove'),
                      icon: 'trash2',
                      variant: 'ghost',
                      onPress: () => remove(c),
                      accessibilityLabel: `${t('remoteTerminal.remove')} ${
                        c.name
                      }`,
                      testID: `computer-remove-${c.id}`,
                    },
                  ]}
                  testID={`computer-${c.id}`}
                />
              );
            })}
            <Button
              label={t('remoteTerminal.addComputer')}
              iconName="qrCode"
              variant="secondary"
              onPress={() => navigation.navigate(ROUTES.TERMINAL_PAIR)}
            />
          </>
        )}

        <Card>
          <Text
            style={[
              typography.label,
              { color: colors.textPrimary, marginBottom: spacing.sm },
            ]}
          >
            {t('remoteTerminal.thisPhone')}
          </Text>
          <TextInput
            value={name}
            onChangeText={setName}
            onEndEditing={() =>
              remoteTerminalStore.updatePrefs({
                phoneName: name.trim().slice(0, 64),
              })
            }
            placeholder={phoneName()}
            placeholderTextColor={colors.placeholder}
            accessibilityLabel={t('remoteTerminal.phoneName')}
            maxLength={64}
            style={[
              typography.body,
              styles.input,
              {
                color: colors.textPrimary,
                borderColor: colors.border,
                borderRadius: radius.md,
                paddingHorizontal: spacing.md,
              },
            ]}
          />
          <Text
            style={[
              typography.caption,
              { color: colors.textSecondary, marginTop: spacing.xs },
            ]}
          >
            {t('remoteTerminal.phoneName')}
          </Text>
          <Text
            style={[
              typography.caption,
              { color: colors.textSecondary, marginTop: spacing.md },
            ]}
          >
            {t('remoteTerminal.phoneId', { id: identity.id })}
          </Text>
          <Text
            style={[
              typography.caption,
              styles.mono,
              { color: colors.textSecondary },
            ]}
          >
            {t('remoteTerminal.fingerprint', {
              fp: fingerprintOf(identity.publicKey),
            })}
          </Text>
        </Card>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  input: { borderWidth: 1, minHeight: 44 },
  mono: { fontFamily: 'monospace' },
});
