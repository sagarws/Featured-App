import React, { useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  useNavigation,
  useRoute,
  type RouteProp,
} from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ROUTES } from '@/navigation/routes';
import type { MainStackParamList } from '@/navigation/types';
import {
  Button,
  Card,
  EmptyState,
  Header,
  Loader,
  Notice,
  StatusPill,
  type StatusTone,
} from '@/shared/components';
import { useTheme } from '@/theme';
import type { SessionInfo, SessionKind } from '@/services/remoteTerminal';
import { ItemCard } from '../components/ItemCard';
import { SavedFolders } from '../components/SavedFolders';
import { SectionTitle } from '../components/SectionTitle';
import {
  useComputer,
  useConnection,
  useSavedFolders,
} from '../hooks/useRemoteTerminal';
import { remoteTerminalStore } from '../store/remoteTerminal.store';
import { errorText } from '../utils/errors';

const statusOf = (s: SessionInfo): { key: string; tone: StatusTone } => {
  if (s.status !== 'running')
    return { key: s.status === 'lost' ? 'lost' : 'exited', tone: 'neutral' };
  if (s.kind === 'claude') {
    if (s.claude?.state === 'waiting')
      return { key: 'claudeWaiting', tone: 'warning' };
    if (s.claude?.state === 'idle')
      return { key: 'claudeIdle', tone: 'success' };
    return { key: 'claudeRunning', tone: 'primary' };
  }
  return { key: 'running', tone: 'success' };
};

/** One computer: its terminals (the same ones the IDE shows), and new ones. */
export default function TerminalSessionsScreen() {
  const { t } = useTranslation();
  const { top, bottom } = useSafeAreaInsets();
  const { colors, typography, spacing, radius } = useTheme();
  const navigation = useNavigation();
  const { params } =
    useRoute<RouteProp<MainStackParamList, 'TerminalSessions'>>();
  const computer = useComputer(params.computerId);
  const { conn, snapshot } = useConnection(computer);
  const [creating, setCreating] = useState<SessionKind | null>(null);
  const [folder, setFolder] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const saved = useSavedFolders(params.computerId);

  if (!computer) {
    return (
      <View
        style={[
          styles.flex,
          { backgroundColor: colors.background, paddingTop: top },
        ]}
      >
        <Header label={t('remoteTerminal.sessions.title')} />
        <EmptyState icon="monitor" title={t('remoteTerminal.noComputers')} />
      </View>
    );
  }

  const online = snapshot.state === 'online';
  const open = (s: SessionInfo) =>
    navigation.navigate(ROUTES.TERMINAL_SESSION, {
      computerId: computer.id,
      sessionId: s.id,
    });

  const create = async (kind: SessionKind, path: string) => {
    if (!conn || busy) return;
    const cwd = path.trim();
    if (kind === 'claude' && !cwd) {
      setProblem(t('remoteTerminal.sessions.folderRequired'));
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      const s = await conn.createSession({ kind, cwd: cwd || undefined });
      // Remember where it started (the computer's resolved path) for next time.
      remoteTerminalStore.recordFolder(computer.id, s.cwd || cwd);
      setCreating(null);
      setFolder('');
      open(s);
    } catch (error) {
      setProblem(
        error instanceof Error ? error.message : t('common.somethingWentWrong'),
      );
    } finally {
      setBusy(false);
    }
  };

  const claudeAvailable = snapshot.server?.claudeAvailable !== false;

  const removeFolder = (path: string) =>
    Alert.alert(t('remoteTerminal.folders.removeTitle'), path, [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('remoteTerminal.remove'),
        style: 'destructive',
        onPress: () => remoteTerminalStore.removeFolder(computer.id, path),
      },
    ]);

  const end = (s: SessionInfo) =>
    Alert.alert(
      t('remoteTerminal.sessions.endTitle', { name: s.name }),
      t('remoteTerminal.sessions.endMessage'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('remoteTerminal.sessions.end'),
          style: 'destructive',
          onPress: () => {
            conn
              ?.request({ type: 'session.kill', sessionId: s.id })
              .catch(e =>
                setProblem(e instanceof Error ? e.message : String(e)),
              );
          },
        },
      ],
    );

  const emergency = () =>
    Alert.alert(
      t('remoteTerminal.sessions.emergencyTitle'),
      t('remoteTerminal.sessions.emergencyMessage'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('remoteTerminal.sessions.emergency'),
          style: 'destructive',
          onPress: () => {
            conn?.disableRemoteAccess().catch(() => undefined);
          },
        },
      ],
    );

  const banner = () => {
    if (snapshot.state === 'connecting' && !snapshot.error)
      return (
        <Notice tone="info" message={t('remoteTerminal.sessions.connecting')} />
      );
    if (!snapshot.error || online) return null;
    const stopped = snapshot.state === 'stopped';
    const repair = ['not-paired', 'revoked', 'key-changed'].includes(
      snapshot.error.code,
    );
    return (
      <Notice
        tone={stopped ? 'error' : 'warning'}
        message={errorText(t, snapshot.error)}
        action={
          repair
            ? {
                label: t('remoteTerminal.sessions.repair'),
                onPress: () => navigation.navigate(ROUTES.TERMINAL_PAIR),
              }
            : {
                label: t('remoteTerminal.sessions.retry'),
                onPress: () => conn?.nudge(),
              }
        }
      />
    );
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
      <Header
        label={computer.name}
        right={
          online ? (
            <StatusPill label={t('remoteTerminal.online')} tone="success" />
          ) : null
        }
      />
      <ScrollView
        contentContainerStyle={{
          padding: spacing.lg,
          gap: spacing.lg,
          paddingBottom: bottom + spacing.xl,
        }}
        keyboardShouldPersistTaps="handled"
      >
        {banner()}
        {problem ? (
          <Notice
            tone="error"
            message={problem}
            onDismiss={() => setProblem(null)}
          />
        ) : null}

        {snapshot.state === 'connecting' && !snapshot.sessions.length ? (
          <Loader />
        ) : null}

        {online && snapshot.sessions.length === 0 ? (
          <EmptyState
            icon="monitor"
            compact
            title={t('remoteTerminal.sessions.none')}
            message={t('remoteTerminal.sessions.noneHint')}
          />
        ) : null}

        {snapshot.sessions.length > 0 ? (
          <View style={{ gap: spacing.md }}>
            <SectionTitle
              icon="monitor"
              title={t('remoteTerminal.sessions.title')}
              count={snapshot.sessions.length}
            />
            {snapshot.sessions.map(s => {
              const st = statusOf(s);
              const running = s.status === 'running';
              return (
                <ItemCard
                  key={s.id}
                  icon={s.kind === 'claude' ? 'sparkles' : 'monitor'}
                  title={s.name}
                  lines={[s.cwd]}
                  status={{
                    label: t(`remoteTerminal.sessions.${st.key}`),
                    tone: st.tone,
                  }}
                  onPress={s.status === 'lost' ? undefined : () => open(s)}
                  actions={[
                    ...(s.status === 'lost'
                      ? []
                      : [
                          {
                            label: t('remoteTerminal.sessions.open'),
                            icon: 'chevronRight' as const,
                            variant: 'primary' as const,
                            onPress: () => open(s),
                            testID: `session-open-${s.id}`,
                          },
                        ]),
                    ...(online && s.cwd
                      ? [
                          {
                            label: t('remoteTerminal.sessions.newHere'),
                            icon: 'folderPlus' as const,
                            onPress: () => {
                              void create('shell', s.cwd);
                            },
                            disabled: busy,
                            accessibilityLabel: t(
                              'remoteTerminal.sessions.newHereIn',
                              { path: s.cwd },
                            ),
                            testID: `session-new-here-${s.id}`,
                          },
                        ]
                      : []),
                    running
                      ? {
                          label: t('remoteTerminal.sessions.end'),
                          icon: 'power' as const,
                          variant: 'ghost' as const,
                          onPress: () => end(s),
                          disabled: !online,
                          testID: `session-end-${s.id}`,
                        }
                      : {
                          label: t('remoteTerminal.sessions.forget'),
                          icon: 'trash2' as const,
                          variant: 'ghost' as const,
                          onPress: () => {
                            conn
                              ?.request({
                                type: 'session.forget',
                                sessionId: s.id,
                              })
                              .catch(() => undefined);
                          },
                          disabled: !online,
                          testID: `session-forget-${s.id}`,
                        },
                  ]}
                  testID={`session-${s.id}`}
                />
              );
            })}
          </View>
        ) : null}

        {online ? (
          creating ? (
            <Card>
              <Text
                style={[
                  typography.label,
                  { color: colors.textPrimary, marginBottom: spacing.sm },
                ]}
              >
                {creating === 'claude'
                  ? t('remoteTerminal.sessions.newClaude')
                  : t('remoteTerminal.sessions.newTerminal')}
              </Text>
              {saved.length ? (
                <View
                  style={[
                    styles.chips,
                    { gap: spacing.xs, marginBottom: spacing.sm },
                  ]}
                >
                  {saved.map(f => (
                    <Pressable
                      key={f.path}
                      onPress={() => setFolder(f.path)}
                      accessibilityRole="button"
                      accessibilityLabel={`${f.name} ${f.path}`}
                      style={[
                        styles.chip,
                        {
                          borderRadius: radius.pill,
                          paddingHorizontal: spacing.md,
                          backgroundColor:
                            folder === f.path
                              ? colors.primary
                              : colors.surfaceMuted,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          typography.caption,
                          {
                            color:
                              folder === f.path
                                ? colors.primaryForeground
                                : colors.textPrimary,
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {f.name}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
              <TextInput
                value={folder}
                onChangeText={setFolder}
                placeholder={
                  snapshot.server?.defaultCwd ||
                  t('remoteTerminal.sessions.folder')
                }
                placeholderTextColor={colors.placeholder}
                accessibilityLabel={t('remoteTerminal.sessions.folder')}
                autoCapitalize="none"
                autoCorrect={false}
                style={field}
              />
              <View
                style={[styles.row, { gap: spacing.sm, marginTop: spacing.md }]}
              >
                <Button
                  label={t('common.cancel')}
                  variant="ghost"
                  onPress={() => setCreating(null)}
                  style={styles.flex}
                />
                <Button
                  label={
                    busy
                      ? t('remoteTerminal.sessions.creating')
                      : t('remoteTerminal.sessions.create')
                  }
                  onPress={() => {
                    void create(creating, folder);
                  }}
                  disabled={busy}
                  style={styles.flex}
                />
              </View>
            </Card>
          ) : (
            <View style={[styles.row, { gap: spacing.sm }]}>
              <Button
                label={t('remoteTerminal.sessions.newTerminal')}
                iconName="plus"
                onPress={() => setCreating('shell')}
                style={styles.flex}
              />
              <Button
                label={t('remoteTerminal.sessions.newClaude')}
                iconName="sparkles"
                variant="secondary"
                onPress={() =>
                  claudeAvailable
                    ? setCreating('claude')
                    : setProblem(t('remoteTerminal.sessions.claudeMissing'))
                }
                style={styles.flex}
              />
            </View>
          )
        ) : null}

        <SavedFolders
          folders={saved}
          disabled={!online || busy}
          claudeAvailable={claudeAvailable}
          onStart={(path, kind) => {
            void create(kind, path);
          }}
          onRename={(path, name) =>
            remoteTerminalStore.renameFolder(computer.id, path, name)
          }
          onRemove={removeFolder}
        />

        {online ? (
          <Button
            label={t('remoteTerminal.sessions.emergency')}
            iconName="power"
            variant="danger"
            onPress={emergency}
          />
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  input: { borderWidth: 1, minHeight: 44 },
  chips: { flexDirection: 'row', flexWrap: 'wrap' },
  chip: { height: 32, justifyContent: 'center', maxWidth: 180 },
});
