import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ScreenProps } from '../../../navigation/types';
import {
  checkRuntimeStatus,
  checkTools,
  CORE_PACKAGES,
  getInstalledPackages,
  initializeRuntime,
  installPackage,
  installTool,
  PACKAGE_NAME,
  removePackage,
  removeRuntime,
  searchPackages,
  upgradePackages,
  type InstalledPackage,
  type RunningTask,
  type RuntimeStatus,
  type ToolCheck,
} from '../../../services/runtime';
import { describeError, SshError } from '../../../services/ssh';
import {
  Banner,
  Button,
  SectionHeader,
  TextField,
} from '../../../shared/components/controls';
import { dialog, toast } from '../../../shared/components/dialogs';
import { Icon } from '../../../shared/components/Icon';
import {
  font,
  radius,
  spacing,
  useStyles,
  useTheme,
  type Theme,
} from '../../../theme';

const LOG_LIMIT = 40_000;

/**
 * The on-device Linux environment: set-up, verified tools and the package manager
 * (Alpine's apk). All of it runs inside this app on this phone.
 */
export function RuntimeScreen({ navigation }: ScreenProps<'Runtime'>) {
  const s = useStyles(makeStyles);
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const [status, setStatus] = useState<RuntimeStatus | null>(null);
  const [step, setStep] = useState<string | null>(null);
  const [tools, setTools] = useState<ToolCheck[] | null>(null);
  const [packages, setPackages] = useState<InstalledPackage[] | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<InstalledPackage[] | null>(null);
  const [task, setTask] = useState<{ title: string; run: RunningTask } | null>(
    null,
  );
  const [log, setLog] = useState('');
  const [error, setError] = useState<string | null>(null);
  const logRef = useRef<ScrollView>(null);

  useEffect(
    () => navigation.setOptions({ title: 'Linux environment' }),
    [navigation],
  );

  const refresh = useCallback(async () => {
    try {
      const st = await checkRuntimeStatus();
      setStatus(st);
      if (st.installed) {
        const [t, p] = await Promise.all([
          checkTools(),
          getInstalledPackages(),
        ]);
        setTools(t);
        setPackages(p);
      }
    } catch (e) {
      setError(describeError(e));
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Stop a running install when leaving the screen.
  useEffect(
    () => navigation.addListener('beforeRemove', () => task?.run.cancel()),
    [navigation, task],
  );

  const append = (t: string) => setLog(prev => (prev + t).slice(-LOG_LIMIT));

  const setUp = async () => {
    setError(null);
    try {
      setStep('Starting');
      setStatus(await initializeRuntime(setStep));
      setStep(null);
      await refresh();
    } catch (e) {
      setStep(null);
      setError(describeError(e));
    }
  };

  const start = async (
    title: string,
    make: (out: (t: string) => void) => RunningTask,
  ) => {
    if (task) return;
    setError(null);
    setLog(`$ ${title}\n`);
    let run: RunningTask;
    try {
      run = make(append);
    } catch (e) {
      return setError(describeError(e));
    }
    setTask({ title, run });
    try {
      const code = await run.done;
      append(`\n[exit ${code}]\n`);
      if (code === 0) toast(`${title}: done`, 'success');
      else setError(`${title} failed (exit ${code}). See the log below.`);
    } catch (e) {
      if (!(e instanceof SshError && e.code === 'CANCELLED'))
        setError(describeError(e));
      else
        append(
          /\b(apk (add|upgrade)|Install)\b/.test(title)
            ? '\n[cancelled] apk stops without undoing: packages it had already unpacked stay on disk, unregistered. Install again to complete them, or install and then remove to clean up.\n'
            : '\n[cancelled]\n',
        );
    } finally {
      setTask(null);
      refresh();
    }
  };

  const search = async () => {
    setResults(null);
    try {
      setResults(await searchPackages(query.trim()));
    } catch (e) {
      setError(describeError(e));
    }
  };

  const confirmRemoveRuntime = async () => {
    const ok = await dialog.confirm({
      title: 'Remove the Linux environment?',
      message:
        'Deletes the runtime and every package installed in it (Node.js, Python, …). Your projects are not touched.',
      confirmText: 'Remove',
      destructive: true,
    });
    if (!ok) return;
    try {
      setStatus(await removeRuntime());
      setTools(null);
      setPackages(null);
    } catch (e) {
      setError(describeError(e));
    }
  };

  const packageRow = (p: InstalledPackage, installed: boolean) => (
    <View key={p.name} style={s.pkg}>
      <View style={s.flex}>
        <Text style={s.pkgName}>
          {p.name} <Text style={s.pkgVersion}>{p.version}</Text>
        </Text>
        {p.description ? (
          <Text style={s.pkgDesc} numberOfLines={2}>
            {p.description}
          </Text>
        ) : null}
      </View>
      {installed && CORE_PACKAGES.has(p.name) ? (
        <Text style={s.pkgDesc}>System</Text>
      ) : (
        <Button
          title={installed ? 'Remove' : 'Install'}
          compact
          variant="secondary"
          disabled={!!task || !PACKAGE_NAME.test(p.name)}
          onPress={() =>
            installed
              ? start(`apk del ${p.name}`, out => removePackage([p.name], out))
              : start(`apk add ${p.name}`, out => installPackage([p.name], out))
          }
        />
      )}
    </View>
  );

  if (!status) {
    return (
      <View style={[s.screen, s.center]}>
        {error ? (
          <Banner kind="error" text={error} />
        ) : (
          <ActivityIndicator color={c.accent} />
        )}
      </View>
    );
  }

  return (
    <ScrollView
      style={s.screen}
      contentContainerStyle={[
        s.content,
        { paddingBottom: insets.bottom + spacing.xl },
      ]}
      keyboardShouldPersistTaps="handled"
    >
      <View style={s.card}>
        <View style={s.row}>
          <Icon name="terminal-linux" size={24} color={c.accent} />
          <View style={s.flex}>
            <Text style={s.title}>
              {status.installed
                ? `Alpine Linux ${status.version.replace(/^alpine-/, '')}`
                : 'Linux environment'}
            </Text>
            <Text style={s.sub}>
              {status.installed
                ? 'Runs on this phone, inside this app. Local terminals and Claude CLI use it.'
                : status.supported
                ? 'A Linux userspace inside this app for Node.js, npm, Python, Git and Claude CLI. Set-up takes a few seconds and works offline; packages are downloaded when you install them.'
                : `Not available on this phone (${
                    status.abi || 'unknown CPU'
                  }): the Linux environment needs a 64-bit ARM (arm64) device.`}
            </Text>
          </View>
        </View>
        {status.supported && !status.installed ? (
          <Button
            title={step ?? 'Set up'}
            icon="play"
            busy={!!step}
            disabled={!!step}
            onPress={setUp}
          />
        ) : null}
      </View>

      {error ? <Banner kind="error" text={error} /> : null}

      {status.installed ? (
        <>
          <SectionHeader
            title="Tools"
            right={
              <Button
                title="Check"
                compact
                variant="secondary"
                disabled={!!task}
                onPress={refresh}
              />
            }
          />
          <View style={s.card}>
            {tools === null ? <ActivityIndicator color={c.accent} /> : null}
            {tools?.map(t => (
              <View key={t.id} style={s.tool}>
                <Icon
                  name={t.version ? 'pass-filled' : 'circle-large-outline'}
                  size={18}
                  color={t.version ? c.success : c.textFaint}
                />
                <View style={s.flex}>
                  <Text style={s.pkgName}>{t.label}</Text>
                  <Text style={s.pkgDesc} numberOfLines={1}>
                    {t.version ?? 'Not installed'}
                  </Text>
                </View>
                {t.version ? null : (
                  <Button
                    title="Install"
                    compact
                    disabled={!!task}
                    onPress={() =>
                      start(`Install ${t.label}`, out => installTool(t.id, out))
                    }
                  />
                )}
              </View>
            ))}
            <Text style={s.hint}>
              A tool is shown as installed only after its program ran and
              reported a version.
            </Text>
          </View>

          {task || log ? (
            <>
              <SectionHeader
                title={task ? task.title : 'Last run'}
                right={
                  task ? (
                    <Button
                      title="Cancel"
                      compact
                      variant="secondary"
                      onPress={() => task.run.cancel()}
                    />
                  ) : (
                    <Button
                      title="Clear"
                      compact
                      variant="secondary"
                      onPress={() => setLog('')}
                    />
                  )
                }
              />
              <ScrollView
                ref={logRef}
                style={s.log}
                nestedScrollEnabled
                onContentSizeChange={() =>
                  logRef.current?.scrollToEnd({ animated: false })
                }
              >
                <Text style={s.logText} selectable>
                  {log}
                </Text>
              </ScrollView>
            </>
          ) : null}

          <SectionHeader
            title="Packages (apk)"
            right={
              <Button
                title="Update all"
                compact
                variant="secondary"
                disabled={!!task}
                onPress={() => start('apk upgrade', upgradePackages)}
              />
            }
          />
          <View style={s.card}>
            <TextField
              placeholder="Search Alpine packages, e.g. ripgrep"
              value={query}
              onChangeText={setQuery}
              returnKeyType="search"
              onSubmitEditing={search}
              right={
                <Pressable
                  onPress={search}
                  style={s.searchBtn}
                  accessibilityLabel="Search packages"
                >
                  <Icon name="search" size={18} color={c.textMuted} />
                </Pressable>
              }
            />
            {results?.length === 0 ? (
              <Text style={s.hint}>No packages found.</Text>
            ) : null}
            {results?.map(p =>
              packageRow(p, !!packages?.some(x => x.name === p.name)),
            )}
          </View>

          <SectionHeader
            title={`Installed${packages ? ` (${packages.length})` : ''}`}
          />
          <View style={s.card}>
            {packages === null ? (
              <ActivityIndicator color={c.accent} />
            ) : (
              packages.map(p => packageRow(p, true))
            )}
          </View>

          <SectionHeader title="About" />
          <View style={s.card}>
            <Text style={s.hint}>
              Alpine Linux (musl) run with proot inside this app’s private
              storage ({status.root}). Packages come from Alpine’s signed
              repositories. Projects appear at the same path as in the editor;
              the home folder is /root with a “projects” link. Android limits
              apply: no root, no system services, and programs may stop if
              Android ends the app. See ANDROID_RUNTIME_LIMITATIONS.md.
            </Text>
            <Button
              title="Remove Linux environment"
              icon="trash"
              variant="secondary"
              disabled={!!task}
              onPress={confirmRemoveRuntime}
            />
          </View>
        </>
      ) : null}
    </ScrollView>
  );
}

const makeStyles = ({ c }: Theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    center: {
      alignItems: 'center',
      justifyContent: 'center',
      padding: spacing.lg,
    },
    content: {
      padding: spacing.md,
      gap: spacing.sm,
      maxWidth: 760,
      width: '100%',
      alignSelf: 'center',
    },
    flex: { flex: 1 },
    card: {
      backgroundColor: c.surface,
      borderRadius: radius.md,
      padding: spacing.md,
      gap: spacing.sm,
    },
    row: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start' },
    title: { color: c.text, fontSize: font.lg, fontWeight: '700' },
    sub: {
      color: c.textMuted,
      fontSize: font.sm,
      marginTop: 2,
      lineHeight: 18,
    },
    tool: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      minHeight: 44,
    },
    pkg: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      paddingVertical: spacing.xs,
    },
    pkgName: { color: c.text, fontSize: font.md },
    pkgVersion: { color: c.textMuted, fontSize: font.sm },
    pkgDesc: { color: c.textMuted, fontSize: font.sm },
    hint: { color: c.textMuted, fontSize: font.sm, lineHeight: 18 },
    log: {
      maxHeight: 260,
      backgroundColor: c.bg,
      borderRadius: radius.sm,
      borderWidth: 1,
      borderColor: c.border,
    },
    logText: {
      fontFamily: font.mono,
      fontSize: 11,
      color: c.text,
      padding: spacing.sm,
    },
    searchBtn: { padding: spacing.sm },
  });
