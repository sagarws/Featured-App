import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ScreenProps } from '../../../navigation/types';
import { hostFor, isLocal } from '../../../services/host';
import { local, localEvents, type GitProgress } from '../../../services/local';
import { join, shellQuote, validateName } from '../../../services/remote/paths';
import { describeError, SshError } from '../../../services/ssh';
import { Banner, Button, SectionHeader, TextField, ToggleRow } from '../../../shared/components/controls';
import { toast } from '../../../shared/components/dialogs';
import { newId } from '../../../shared/utils/id';
import { font, radius, spacing, useStyles, useTheme, type Theme } from '../../../theme';
import { ensureConnected } from '../../connections/service';
import { useConnections, useConnRuntime } from '../../connections/store';
import { gitAuth } from '../../github/service';
import { useGitHub } from '../../github/store';
import { useProjects } from '../store';

/** 'https://github.com/a/b.git' → 'b'. */
export function repoName(url: string): string {
  const m = /([^/:]+?)(?:\.git)?\/?$/.exec(url.trim());
  return m?.[1] ?? '';
}

/** https (all hosts) and, on servers only, git@host:owner/repo SSH URLs. */
export function validateRepoUrl(url: string, onDevice: boolean): string | null {
  const u = url.trim();
  if (!u) return 'Enter the repository URL';
  if (/^https?:\/\/[^\s/]+\/[^\s]+$/.test(u)) return null;
  if (!onDevice && /^(ssh:\/\/)?[\w.-]+@[\w.-]+[:/][^\s]+$/.test(u)) return null;
  return onDevice ? 'Use an https:// URL, e.g. https://github.com/owner/repo.git' : 'Use an https:// or git@host:owner/repo URL';
}

type Phase = { kind: 'form' } | { kind: 'cloning'; task: string; done: number; total: number } | { kind: 'error'; message: string };

/**
 * Clone a repository into a new project:
 *  - on this phone: JGit into app storage, with progress, cancel and GitHub token auth;
 *  - on a server: `git clone` there (its own credentials).
 */
export function CloneScreen({ navigation, route }: ScreenProps<'Clone'>) {
  const s = useStyles(makeStyles);
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { connectionId } = route.params;
  const onDevice = isLocal(connectionId);
  const connection = useConnections(st => st.connections.find(x => x.id === connectionId));
  const remoteHome = useConnRuntime(st => st.byId[connectionId]?.home);
  const account = useGitHub(st => st.account);
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [branch, setBranch] = useState('');
  const [parent, setParent] = useState('');
  const [submodules, setSubmodules] = useState(true);
  const [phase, setPhase] = useState<Phase>({ kind: 'form' });
  const taskId = useRef<string | null>(null);

  useEffect(() => {
    navigation.setOptions({ title: onDevice ? 'Clone to this phone' : `Clone on ${connection?.name ?? 'server'}` });
  }, [navigation, onDevice, connection?.name]);

  useEffect(() => {
    (async () => {
      try {
        if (onDevice) setParent((await local.paths()).workspaces);
        else {
          await ensureConnected(connectionId);
          setParent(p => p || connection?.defaultDir || remoteHome || '');
        }
      } catch (e) {
        setPhase({ kind: 'error', message: describeError(e) });
      }
    })();
  }, [onDevice, connectionId, connection?.defaultDir, remoteHome]);

  useEffect(() => {
    const sub = localEvents.onGitProgress((p: GitProgress) => {
      if (p.taskId === taskId.current) setPhase({ kind: 'cloning', task: p.task, done: p.done, total: p.total });
    });
    return () => sub.remove();
  }, []);

  // Leaving the screen stops a running clone (it would otherwise finish unseen).
  useEffect(() => navigation.addListener('beforeRemove', () => taskId.current && local.gitCancel(taskId.current)), [navigation]);

  useEffect(() => {
    if (!nameTouched) setName(repoName(url));
  }, [url, nameTouched]);

  const urlError = url ? validateRepoUrl(url, onDevice) : null;
  const nameError = name ? validateName(name) : null;
  const isGitHub = /^https:\/\/(www\.)?github\.com\//i.test(url.trim());
  const canClone = !!url && !urlError && !!name && !nameError && !!parent && phase.kind !== 'cloning';
  const pct = useMemo(() => (phase.kind === 'cloning' && phase.total > 0 ? Math.min(100, Math.round((phase.done / phase.total) * 100)) : null), [phase]);

  const clone = async () => {
    const dest = join(parent, name.trim());
    const id = newId('clone');
    taskId.current = id;
    setPhase({ kind: 'cloning', task: 'Connecting', done: 0, total: 0 });
    try {
      if (onDevice) {
        await local.git(id, dest, 'clone', { url: url.trim(), branch: branch.trim(), submodules, ...gitAuth(url.trim()) });
      } else {
        await ensureConnected(connectionId);
        const host = hostFor(connectionId);
        const exists = await host.stat(dest).then(() => true, () => false);
        if (exists) throw new SshError('EXISTS', `${name.trim()} already exists in ${parent}`, { origin: 'local' });
        const b = branch.trim() ? ` --branch ${shellQuote(branch.trim())}` : '';
        const r = await host.exec(
          `cd ${shellQuote(parent)} && GIT_TERMINAL_PROMPT=0 git clone${submodules ? ' --recurse-submodules' : ''}${b} -- ${shellQuote(url.trim())} ${shellQuote(name.trim())}`,
          { timeoutMs: 30 * 60 * 1000 },
        );
        if (r.code !== 0) {
          const msg = r.stderr.trim().split('\n').slice(-3).join('\n') || `git clone failed (${r.code})`;
          throw new SshError(/could not read Username|Authentication failed|terminal prompts disabled/i.test(msg) ? 'AUTH_FAILED' : 'COMMAND_FAILED', msg, { origin: 'local' });
        }
      }
      taskId.current = null;
      const project = useProjects.getState().add(connectionId, dest);
      useProjects.getState().open(project.id);
      toast(`Cloned ${name.trim()}`, 'success');
      navigation.replace('Workspace', { projectId: project.id });
    } catch (e) {
      taskId.current = null;
      const err = e instanceof SshError ? e : null;
      if (err?.code === 'CANCELLED') return setPhase({ kind: 'form' });
      setPhase({ kind: 'error', message: describeError(e) });
    }
  };

  return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={[s.content, { paddingBottom: insets.bottom + spacing.xl }]} keyboardShouldPersistTaps="handled">
        <TextField
          label="Repository URL"
          value={url}
          onChangeText={setUrl}
          placeholder="https://github.com/owner/repo.git"
          keyboardType="url"
          error={urlError}
          editable={phase.kind !== 'cloning'}
        />
        <TextField
          label="Folder name"
          value={name}
          onChangeText={v => {
            setNameTouched(true);
            setName(v);
          }}
          error={nameError}
          hint={parent ? `In ${onDevice ? 'this phone’s projects' : parent}` : undefined}
          editable={phase.kind !== 'cloning'}
        />
        <TextField label="Branch (optional)" value={branch} onChangeText={setBranch} placeholder="default branch" editable={phase.kind !== 'cloning'} />
        <ToggleRow label="Include submodules" value={submodules} onChange={setSubmodules} />

        <SectionHeader title="Access" />
        {onDevice ? (
          isGitHub && account ? (
            <Banner kind="info" text={`Signed in to GitHub as @${account.login}: private repositories you can access will clone.`} />
          ) : (
            <Banner
              kind="info"
              text={
                isGitHub
                  ? 'Public repositories need no sign-in. For a private repository, add a GitHub token in Settings → GitHub first.'
                  : 'Public repositories need no sign-in. Tokens are only sent to github.com.'
              }
            />
          )
        ) : (
          <Banner kind="info" text="The clone runs on the server with its own git credentials (SSH keys or credential helper)." />
        )}

        {phase.kind === 'error' ? <Banner kind="error" text={phase.message} /> : null}

        {phase.kind === 'cloning' ? (
          <View style={s.progress}>
            <View style={s.progressHead}>
              <ActivityIndicator color={c.accent} />
              <Text style={s.progressText} numberOfLines={2}>
                {phase.task || 'Cloning'}
                {pct !== null ? ` · ${pct}%` : phase.done ? ` · ${phase.done}` : ''}
              </Text>
            </View>
            <View style={s.track}>
              <View style={[s.bar, { width: `${pct ?? 15}%`, backgroundColor: c.accent }]} />
            </View>
            {onDevice ? (
              <Button
                title="Cancel"
                variant="secondary"
                onPress={() => {
                  if (taskId.current) local.gitCancel(taskId.current);
                }}
              />
            ) : (
              <Text style={s.hint}>Large repositories can take a while; the server keeps going if you leave.</Text>
            )}
          </View>
        ) : (
          <Button title="Clone" icon="repo-clone" disabled={!canClone} onPress={clone} style={s.cta} />
        )}
        {onDevice ? (
          <Text style={s.hint}>
            Needs an internet connection. The project is stored in this app’s private storage and stays available offline.
          </Text>
        ) : null}
      </ScrollView>
    </View>
  );
}

const makeStyles = ({ c }: Theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    content: { padding: spacing.md, gap: spacing.sm, maxWidth: 760, width: '100%', alignSelf: 'center' },
    progress: { backgroundColor: c.surface, borderRadius: radius.md, padding: spacing.md, gap: spacing.md, marginTop: spacing.md },
    progressHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    progressText: { color: c.text, fontSize: font.md, flex: 1 },
    track: { height: 6, borderRadius: 3, backgroundColor: c.border, overflow: 'hidden' },
    bar: { height: 6 },
    cta: { marginTop: spacing.md },
    hint: { color: c.textMuted, fontSize: font.sm, marginTop: spacing.sm },
  });
