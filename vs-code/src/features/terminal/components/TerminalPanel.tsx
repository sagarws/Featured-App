import React, { useEffect, useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button, EmptyState, IconButton } from '../../../shared/components/controls';
import { dialog } from '../../../shared/components/dialogs';
import { Icon } from '../../../shared/components/Icon';
import { StatusDot } from '../../../shared/components/StatusDot';
import { font, spacing, useStyles, useTheme, type Theme } from '../../../theme';
import { isLocal, placeOf } from '../../../services/host';
import { useProjects } from '../../projects/store';
import { useWorkspace } from '../../workspace/store';
import { clearSession, closeSession, rename, restart, startTerminal } from '../service';
import { useTerminals, type TermSession } from '../store';
import { TerminalSessionView } from './TerminalSessionView';

export function TerminalPanel({ pid, visible }: { pid: string; visible: boolean }) {
  const s = useStyles(makeStyles);
  const { c } = useTheme();
  const all = useTerminals(st => st.sessions);
  const sessions = useMemo(() => all.filter(x => x.projectId === pid), [all, pid]);
  const activeId = useTerminals(st => st.activeByProject[pid] ?? null);
  const focus = useWorkspace(st => st.focusSession);
  const active = sessions.find(x => x.id === activeId) ?? sessions[sessions.length - 1];
  const onPhone = useProjects(st => isLocal(st.projects.find(p => p.id === pid)?.connectionId ?? ''));

  useEffect(() => {
    if (focus && sessions.some(x => x.id === focus)) {
      useTerminals.getState().setActive(pid, focus);
      useWorkspace.setState({ focusSession: null });
    }
  }, [focus, sessions, pid]);

  const create = async () => {
    const kind = await dialog.sheet({
      title: 'New session',
      actions: [
        { label: 'New terminal', value: 'shell' as const, icon: 'terminal', hint: 'Login shell in the project folder' },
        { label: 'New Claude CLI session', value: 'claude' as const, icon: 'sparkle', hint: 'Runs `claude` in the project folder' },
      ],
    });
    if (kind) await startTerminal(pid, { kind });
  };

  const actions = async (t: TermSession) => {
    const choice = await dialog.sheet({
      title: `${t.title} — ${t.cwd}${t.tmux ? ' (tmux)' : ''}`,
      actions: [
        { label: 'Rename', value: 'rename', icon: 'edit' },
        { label: 'Clear', value: 'clear', icon: 'clear-all' },
        { label: 'Restart', value: 'restart', icon: 'debug-restart' },
        { label: 'Close (ends the process)', value: 'close', icon: 'trash', destructive: true },
      ],
    });
    if (choice === 'rename') {
      const name = await dialog.prompt({ title: 'Session name', initial: t.title });
      if (name?.trim()) rename(t.id, name.trim());
    }
    if (choice === 'clear') clearSession(t.id);
    if (choice === 'restart') {
      const ok = await dialog.confirm({ title: `Restart ${t.title}?`, message: 'The running program is stopped and started again.', confirmText: 'Restart', destructive: true });
      if (ok) await restart(t.id);
    }
    if (choice === 'close') {
      const ok =
        t.status !== 'running' ||
        (await dialog.confirm({ title: `Close ${t.title}?`, message: `The process ${placeOf(t.connectionId)} is ended.`, confirmText: 'Close', destructive: true }));
      if (ok) await closeSession(t.id);
    }
  };

  if (!sessions.length) {
    return (
      <EmptyState
        icon="terminal"
        title="No terminal sessions"
        body={
          onPhone
            ? 'Commands run on this phone (Linux environment, or Android’s shell until it is set up), in the project folder.'
            : 'Commands run on the connected machine, in the project folder.'
        }
        action={
          <View style={s.emptyActions}>
            <Button title="New terminal" icon="terminal" onPress={() => startTerminal(pid, { kind: 'shell' })} />
            <Button title="Start Claude CLI" icon="sparkle" variant="secondary" onPress={() => startTerminal(pid, { kind: 'claude' })} />
          </View>
        }
      />
    );
  }

  return (
    <View style={s.flex}>
      <View style={s.strip}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
          {sessions.map(t => {
            const isActive = t.id === active?.id;
            return (
              <Pressable
                key={t.id}
                onPress={() => useTerminals.getState().setActive(pid, t.id)}
                onLongPress={() => actions(t)}
                style={[s.chip, isActive && s.chipActive]}
                accessibilityRole="tab"
                accessibilityState={{ selected: isActive }}>
                <Icon name={t.kind === 'claude' ? 'sparkle' : 'terminal'} size={14} color={isActive ? c.text : c.textMuted} />
                <Text style={[s.chipText, isActive && { color: c.text }]} numberOfLines={1}>
                  {t.title}
                </Text>
                <StatusDot status={t.status === 'running' ? 'running' : t.status === 'starting' ? 'connecting' : t.status === 'disconnected' ? 'reconnecting' : t.status === 'error' ? 'error' : 'exited'} size={7} />
              </Pressable>
            );
          })}
        </ScrollView>
        <IconButton icon="add" label="New session" onPress={create} />
        {active ? <IconButton icon="kebab-vertical" label="Session actions" onPress={() => actions(active)} /> : null}
      </View>
      {active ? <TerminalSessionView key={active.id} sessionId={active.id} visible={visible} /> : null}
    </View>
  );
}

const makeStyles = ({ c }: Theme) =>
  StyleSheet.create({
    flex: { flex: 1 },
    emptyActions: { gap: spacing.sm, marginTop: spacing.md, alignSelf: 'stretch' },
    strip: { flexDirection: 'row', alignItems: 'center', backgroundColor: c.tabInactive, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border },
    chips: { alignItems: 'center', paddingHorizontal: spacing.xs, gap: spacing.xs },
    chip: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 34, paddingHorizontal: spacing.md, borderRadius: 17, maxWidth: 180 },
    chipActive: { backgroundColor: c.surfaceAlt },
    chipText: { color: c.textMuted, fontSize: font.sm, flexShrink: 1 },
  });
