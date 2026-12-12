import React, { useLayoutEffect, useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ScreenProps } from '../../../navigation/types';
import { describeError } from '../../../services/ssh';
import { Button, EmptyState, IconButton, SectionHeader } from '../../../shared/components/controls';
import { dialog, toast } from '../../../shared/components/dialogs';
import { Icon } from '../../../shared/components/Icon';
import { StatusDot } from '../../../shared/components/StatusDot';
import { font, radius, spacing, touch, useStyles, useTheme, type Theme } from '../../../theme';
import { connect, deleteConnection, disconnect, ensureConnected, testConnection } from '../../connections/service';
import { useConnections, useConnRuntime, type Connection } from '../../connections/store';
import { useProjects, type Project } from '../store';

export function HomeScreen({ navigation }: ScreenProps<'Home'>) {
  const s = useStyles(makeStyles);
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const connections = useConnections(st => st.connections);
  const projects = useProjects(st => st.projects);
  const runtime = useConnRuntime(st => st.byId);
  const sorted = useMemo(() => [...projects].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt), [projects]);

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => <IconButton icon="settings-gear" label="Settings" onPress={() => navigation.navigate('Settings')} />,
    });
  }, [navigation]);

  const openProject = (p: Project) => {
    useProjects.getState().open(p.id);
    navigation.navigate('Workspace', { projectId: p.id });
  };

  const projectActions = async (p: Project) => {
    const conn = connections.find(x => x.id === p.connectionId);
    const choice = await dialog.sheet({
      title: `${p.name} — ${conn?.name ?? 'missing connection'}:${p.root}`,
      actions: [
        { label: 'Open', value: 'open', icon: 'folder-opened' },
        { label: 'Rename', value: 'rename', icon: 'edit' },
        { label: 'Remove from recent', value: 'remove', icon: 'close', destructive: true, hint: 'Files on the server are not touched' },
      ],
    });
    if (choice === 'open') openProject(p);
    if (choice === 'rename') {
      const name = await dialog.prompt({ title: 'Project name', initial: p.name });
      if (name?.trim()) useProjects.getState().rename(p.id, name.trim());
    }
    if (choice === 'remove') useProjects.getState().remove(p.id);
  };

  const openFolder = async (conn: Connection) => {
    try {
      await ensureConnected(conn.id);
      navigation.navigate('FolderPicker', { connectionId: conn.id, path: conn.defaultDir || undefined });
    } catch (e) {
      toast(describeError(e), 'error');
    }
  };

  const connectionActions = async (conn: Connection) => {
    const status = runtime[conn.id]?.status ?? 'idle';
    const connected = status === 'connected';
    const choice = await dialog.sheet({
      title: `${conn.username}@${conn.host}:${conn.port}`,
      actions: [
        { label: 'Open folder…', value: 'open', icon: 'folder-opened' },
        connected
          ? { label: 'Disconnect', value: 'disconnect', icon: 'debug-disconnect' }
          : { label: 'Connect', value: 'connect', icon: 'plug' },
        { label: 'Test connection', value: 'test', icon: 'pulse' },
        { label: 'Edit', value: 'edit', icon: 'edit' },
        { label: 'Delete', value: 'delete', icon: 'trash', destructive: true },
      ],
    });
    try {
      if (choice === 'open') await openFolder(conn);
      if (choice === 'connect') await connect(conn.id);
      if (choice === 'disconnect') await disconnect(conn.id);
      if (choice === 'test') toast(`OK: ${(await testConnection(conn.id)).split('\n')[0]}`, 'success');
      if (choice === 'edit') navigation.navigate('ConnectionEdit', { id: conn.id });
      if (choice === 'delete') {
        const used = projects.filter(p => p.connectionId === conn.id).length;
        const ok = await dialog.confirm({
          title: `Delete ${conn.name}?`,
          message: `Removes the connection and its saved credentials from this phone${used ? ` and ${used} recent project(s)` : ''}. Nothing on the server changes.`,
          confirmText: 'Delete',
          destructive: true,
        });
        if (ok) {
          projects.filter(p => p.connectionId === conn.id).forEach(p => useProjects.getState().remove(p.id));
          await deleteConnection(conn.id);
        }
      }
    } catch (e) {
      toast(describeError(e), 'error');
    }
  };

  return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={[s.content, { paddingBottom: insets.bottom + 96 }]}>
        {connections.length === 0 ? (
          <EmptyState
            icon="remote-explorer"
            title="Connect to a development machine"
            body="Add your VPS or Linux server over SSH. Browse and edit its files, run commands, use git and Claude CLI — all on the server."
            action={<Button title="Add connection" icon="add" onPress={() => navigation.navigate('ConnectionEdit')} />}
          />
        ) : null}

        {sorted.length ? <SectionHeader title="Recent projects" /> : null}
        {sorted.map(p => {
          const conn = connections.find(x => x.id === p.connectionId);
          return (
            <Pressable
              key={p.id}
              style={({ pressed }) => [s.card, pressed && s.pressed]}
              onPress={() => openProject(p)}
              onLongPress={() => projectActions(p)}
              accessibilityRole="button"
              accessibilityLabel={`Open project ${p.name}`}>
              <Icon name="root-folder" size={22} color={c.accent} />
              <View style={s.cardBody}>
                <Text style={s.cardTitle} numberOfLines={1}>
                  {p.name}
                </Text>
                <Text style={s.cardSub} numberOfLines={1}>
                  {conn?.name ?? 'Missing connection'} · {p.root}
                </Text>
              </View>
              <StatusDot status={runtime[p.connectionId]?.status ?? 'idle'} />
              <IconButton icon="kebab-vertical" label="Project actions" onPress={() => projectActions(p)} />
            </Pressable>
          );
        })}

        {connections.length ? (
          <SectionHeader
            title="Connections"
            right={<IconButton icon="add" label="Add connection" onPress={() => navigation.navigate('ConnectionEdit')} />}
          />
        ) : null}
        {connections.map(conn => {
          const rt = runtime[conn.id];
          return (
            <Pressable
              key={conn.id}
              style={({ pressed }) => [s.card, pressed && s.pressed]}
              onPress={() => openFolder(conn)}
              onLongPress={() => connectionActions(conn)}
              accessibilityRole="button"
              accessibilityLabel={`Open a folder on ${conn.name}`}>
              <Icon name="server" size={22} color={c.textMuted} />
              <View style={s.cardBody}>
                <Text style={s.cardTitle} numberOfLines={1}>
                  {conn.name}
                </Text>
                <Text style={s.cardSub} numberOfLines={2}>
                  {rt?.status === 'error' && rt.error ? rt.error : `${conn.username}@${conn.host}:${conn.port}`}
                </Text>
              </View>
              <StatusDot status={rt?.status ?? 'idle'} />
              <IconButton icon="kebab-vertical" label="Connection actions" onPress={() => connectionActions(conn)} />
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const makeStyles = ({ c }: Theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    content: { padding: spacing.md, flexGrow: 1, maxWidth: 760, width: '100%', alignSelf: 'center' },
    card: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      backgroundColor: c.surface,
      borderRadius: radius.md,
      paddingLeft: spacing.md,
      minHeight: touch.min + 20,
      marginBottom: spacing.sm,
    },
    pressed: { opacity: 0.7 },
    cardBody: { flex: 1, paddingVertical: spacing.sm },
    cardTitle: { color: c.text, fontSize: font.md, fontWeight: '600' },
    cardSub: { color: c.textMuted, fontSize: font.sm, marginTop: 2 },
  });
