import { StackActions, useNavigation } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { join, shellQuote } from '../../../services/remote/paths';
import { hostFor, isLocal } from '../../../services/host';
import { describeError } from '../../../services/ssh';
import { Banner, Button, IconButton, SectionHeader } from '../../../shared/components/controls';
import { dialog } from '../../../shared/components/dialogs';
import { Icon } from '../../../shared/components/Icon';
import { StatusDot } from '../../../shared/components/StatusDot';
import { font, radius, spacing, useStyles, useTheme, type Theme } from '../../../theme';
import { useConnections, useConnStatus } from '../../connections/store';
import { iconFor } from '../../editor/languages';
import { openFile } from '../../editor/service';
import { useProject, useProjects } from '../../projects/store';
import { useSettings } from '../../settings/store';
import { closeSession, detectClaude, restart, startTerminal } from '../../terminal/service';
import { useTerminals, type TermSession } from '../../terminal/store';
import { useWorkspace } from '../../workspace/store';

type Detect = { state: 'checking' } | { state: 'found'; path: string; version: string } | { state: 'missing' } | { state: 'error'; message: string };

/** AI workspace: the real Claude CLI runs in a terminal; this panel manages and follows it. */
export function ClaudePanel({ pid, visible }: { pid: string; visible: boolean }) {
  const s = useStyles(makeStyles);
  const { c } = useTheme();
  const project = useProject(pid);
  const connection = useConnections(st => st.connections.find(x => x.id === project?.connectionId));
  const conn = useConnStatus(project?.connectionId);
  const excludes = useSettings(st => st.excludes);
  const all = useTerminals(st => st.sessions);
  const projects = useProjects(st => st.projects);
  const mine = useMemo(() => all.filter(t => t.kind === 'claude' && t.projectId === pid), [all, pid]);
  const others = useMemo(() => all.filter(t => t.kind === 'claude' && t.projectId !== pid), [all, pid]);
  const navigation = useNavigation();
  const [detect, setDetect] = useState<Detect>({ state: 'checking' });
  const [changed, setChanged] = useState<string[] | null>(null);
  const [loadingChanged, setLoadingChanged] = useState(false);
  const focus = mine.find(t => t.status === 'running') ?? mine[mine.length - 1];

  const check = useCallback(async () => {
    if (!project) return;
    setDetect({ state: 'checking' });
    try {
      const r = await detectClaude(project.connectionId);
      setDetect(r ? { state: 'found', ...r } : { state: 'missing' });
    } catch (e) {
      setDetect({ state: 'error', message: describeError(e) });
    }
  }, [project]);

  useEffect(() => {
    if (conn.status === 'connected' && detect.state === 'checking') void check();
    // Detect once per connection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conn.status]);

  /** Files modified since the session started (what Claude changed). */
  const loadChanged = useCallback(async () => {
    if (!project || !focus) return setChanged(null);
    setLoadingChanged(true);
    try {
      const minutes = Math.max(1, Math.ceil((Date.now() - focus.createdAt) / 60000) + 1);
      const prune = excludes.filter(d => /^[\w.@+-]+$/.test(d)).map(d => `-name ${shellQuote(d)}`).join(' -o ');
      const cmd = `cd ${shellQuote(project.root)} && find . ${prune ? `\\( ${prune} \\) -prune -o ` : ''}-type f -mmin -${minutes} -print 2>/dev/null | head -n 200`;
      const r = await hostFor(project.connectionId).exec(cmd, { timeoutMs: 30000 });
      setChanged(r.stdout.split('\n').filter(Boolean).map(p => p.replace(/^\.\//, '')));
    } catch {
      setChanged(null);
    } finally {
      setLoadingChanged(false);
    }
  }, [project, focus, excludes]);

  useEffect(() => {
    if (!visible || !focus || conn.status !== 'connected') return;
    void loadChanged();
    const id = setInterval(() => void loadChanged(), 8000);
    return () => clearInterval(id);
  }, [visible, focus, conn.status, loadChanged]);

  if (!project) return null;
  const onPhone = isLocal(project.connectionId);

  const start = async () => {
    const id = await startTerminal(pid, { kind: 'claude' });
    if (id) useWorkspace.getState().openSession(id);
  };

  const sessionActions = async (t: TermSession) => {
    const choice = await dialog.sheet({
      title: t.title,
      actions: [
        { label: 'Open', value: 'open', icon: 'terminal' },
        { label: 'Restart', value: 'restart', icon: 'debug-restart' },
        { label: 'Stop session', value: 'stop', icon: 'debug-stop', destructive: true },
      ],
    });
    if (choice === 'open') useWorkspace.getState().openSession(t.id);
    if (choice === 'restart') await restart(t.id);
    if (choice === 'stop') {
      const ok = await dialog.confirm({ title: `Stop ${t.title}?`, message: onPhone ? 'Claude CLI is ended on this phone.' : 'Claude CLI is ended on the server.', confirmText: 'Stop', destructive: true });
      if (ok) await closeSession(t.id);
    }
  };

  return (
    <ScrollView style={s.flex} contentContainerStyle={s.content} refreshControl={<RefreshControl refreshing={false} onRefresh={() => { void check(); void loadChanged(); }} colors={[c.accent]} />}>
      <View style={s.hero}>
        <Icon name="sparkle" size={28} color={c.accent} />
        <View style={s.flex}>
          <Text style={s.heroTitle}>Claude CLI</Text>
          <Text style={s.heroSub} numberOfLines={2}>
            {onPhone ? 'This phone' : connection?.name ?? '—'} · {project.root}
          </Text>
        </View>
      </View>

      {detect.state === 'checking' ? <Banner kind="info" text={onPhone ? 'Looking for claude in this phone’s Linux environment…' : conn.status === 'connected' ? 'Looking for claude on the server…' : 'Connect to check for Claude CLI.'} /> : null}
      {detect.state === 'found' ? (
        <Banner kind="info" text={`Installed: ${detect.path}${detect.version ? ` (${detect.version})` : ''}`} />
      ) : null}
      {detect.state === 'missing' ? (
        <Banner
          kind="warning"
          text={
            onPhone
              ? 'Claude CLI is not installed in this phone’s Linux environment. Install it under Linux environment → Tools → Claude CLI, then sign in in the first session. It runs on this phone, never on a server.'
              : 'Claude CLI was not found in the login shell PATH on the server. Install it there (in a terminal):\nnpm install -g @anthropic-ai/claude-code\nthen run `claude` once to sign in.'
          }
          action={
            onPhone ? (
              <Button title="Set up" compact variant="secondary" onPress={() => navigation.dispatch(StackActions.push('Runtime'))} />
            ) : (
              <Button title="Check again" compact variant="secondary" onPress={check} />
            )
          }
        />
      ) : null}
      {detect.state === 'error' ? <Banner kind="error" text={detect.message} action={<Button title="Retry" compact variant="secondary" onPress={check} />} /> : null}

      <View style={s.actions}>
        <Button title="New Claude session" icon="sparkle" onPress={start} disabled={conn.status !== 'connected'} />
        <Text style={s.help}>
          Runs the real `claude` executable in a terminal in the project folder, with your Claude account and permission prompts. Approve or deny
          actions in the terminal. {onPhone ? 'Runs on this phone and keeps running in the background while the session is open.' : tmuxNote(conn.hasTmux)}
        </Text>
      </View>

      <SectionHeader title={`Sessions in ${project.name}`} />
      {mine.length ? (
        mine.map(t => <SessionCard key={t.id} t={t} onPress={() => useWorkspace.getState().openSession(t.id)} onMore={() => sessionActions(t)} />)
      ) : (
        <Text style={s.empty}>No Claude sessions yet.</Text>
      )}

      {focus ? (
        <>
          <SectionHeader
            title={`Files changed since ${new Date(focus.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}
            right={<IconButton icon="refresh" label="Refresh changed files" size={16} onPress={loadChanged} />}
          />
          {changed === null ? (
            <Text style={s.empty}>{loadingChanged ? 'Checking…' : '—'}</Text>
          ) : changed.length === 0 ? (
            <Text style={s.empty}>No files changed yet.</Text>
          ) : (
            changed.map(p => (
              <Pressable
                key={p}
                style={({ pressed }) => [s.fileRow, pressed && { backgroundColor: c.surfaceAlt }]}
                onPress={() => {
                  void openFile(pid, join(project.root, p));
                  useWorkspace.getState().setView('editor');
                }}>
                <Icon name={iconFor(p).icon} size={16} color={c.textMuted} />
                <Text style={s.fileText} numberOfLines={1}>
                  {p}
                </Text>
                <Icon name="go-to-file" size={14} color={c.textFaint} />
              </Pressable>
            ))
          )}
        </>
      ) : null}

      {others.length ? (
        <>
          <SectionHeader title="Other projects" />
          {others.map(t => (
            <SessionCard
              key={t.id}
              t={t}
              subtitle={projects.find(p => p.id === t.projectId)?.name}
              onPress={() => {
                useProjects.getState().open(t.projectId);
                navigation.dispatch(StackActions.replace('Workspace', { projectId: t.projectId }));
                useWorkspace.getState().openSession(t.id);
              }}
              onMore={() => sessionActions(t)}
            />
          ))}
        </>
      ) : null}
    </ScrollView>
  );
}

function tmuxNote(hasTmux?: boolean) {
  return hasTmux
    ? 'tmux is available: sessions keep running on the server when the phone disconnects.'
    : 'tmux is not installed on the server: a session ends if the connection drops (install tmux to keep sessions alive).';
}

function SessionCard({ t, subtitle, onPress, onMore }: { t: TermSession; subtitle?: string; onPress: () => void; onMore: () => void }) {
  const s = useStyles(makeStyles);
  const { c } = useTheme();
  const status = t.status === 'running' ? 'running' : t.status === 'disconnected' ? 'reconnecting' : t.status === 'error' ? 'error' : t.status === 'starting' ? 'connecting' : 'exited';
  return (
    <Pressable style={({ pressed }) => [s.card, pressed && { opacity: 0.7 }]} onPress={onPress} onLongPress={onMore} accessibilityRole="button">
      <Icon name="sparkle" size={18} color={c.accent} />
      <View style={s.flex}>
        <Text style={s.cardTitle}>{t.title}</Text>
        <Text style={s.cardSub} numberOfLines={1}>
          {subtitle ? `${subtitle} · ` : ''}
          {t.status}
          {t.tmux ? ' · tmux' : ''} · started {new Date(t.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </Text>
        {t.error ? <Text style={[s.cardSub, { color: c.danger }]}>{t.error}</Text> : null}
      </View>
      <StatusDot status={status} />
      <IconButton icon="kebab-vertical" label="Session actions" onPress={onMore} />
    </Pressable>
  );
}

const makeStyles = ({ c }: Theme) =>
  StyleSheet.create({
    flex: { flex: 1 },
    content: { paddingBottom: spacing.xxl },
    hero: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.lg, backgroundColor: c.sidebar },
    heroTitle: { color: c.text, fontSize: font.lg, fontWeight: '700' },
    heroSub: { color: c.textMuted, fontSize: font.sm, fontFamily: font.mono },
    actions: { padding: spacing.md, gap: spacing.sm },
    help: { color: c.textMuted, fontSize: font.sm, lineHeight: 18 },
    empty: { color: c.textMuted, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
    card: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginHorizontal: spacing.md, marginBottom: spacing.sm, paddingLeft: spacing.md, borderRadius: radius.md, backgroundColor: c.surface, minHeight: 60 },
    cardTitle: { color: c.text, fontSize: font.md, fontWeight: '600' },
    cardSub: { color: c.textMuted, fontSize: font.xs, marginTop: 2 },
    fileRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44, paddingHorizontal: spacing.lg },
    fileText: { flex: 1, color: c.text, fontSize: font.sm, fontFamily: font.mono },
  });
