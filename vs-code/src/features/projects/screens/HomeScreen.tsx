import React, { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ScreenProps } from '../../../navigation/types';
import { isLocal, LOCAL_CONNECTION_ID } from '../../../services/host';
import { local } from '../../../services/local';
import { cachedRuntimeStatus, checkRuntimeStatus, onRuntimeStatus, type RuntimeStatus } from '../../../services/runtime';
import { join, validateName } from '../../../services/remote/paths';
import { describeError } from '../../../services/ssh';
import { Button, IconButton, SectionHeader } from '../../../shared/components/controls';
import { dialog, toast } from '../../../shared/components/dialogs';
import { Icon } from '../../../shared/components/Icon';
import { useActiveWork, activitySummary } from '../../workspace/activeWork';
import { useTerminals } from '../../terminal/store';
import { StatusDot } from '../../../shared/components/StatusDot';
import { font, radius, spacing, touch, useStyles, useTheme, type Theme } from '../../../theme';
import { connect, deleteConnection, disconnect, ensureConnected, testConnection } from '../../connections/service';
import { useConnections, useConnRuntime, type Connection } from '../../connections/store';
import { gitFor } from '../../git/gitFor';
import { useProjects, type Project } from '../store';

export function HomeScreen({ navigation }: ScreenProps<'Home'>) {
  const s = useStyles(makeStyles);
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const connections = useConnections(st => st.connections);
  const projects = useProjects(st => st.projects);
  const runtime = useConnRuntime(st => st.byId);
  const [linux, setLinux] = useState<RuntimeStatus | null>(cachedRuntimeStatus());
  useEffect(() => {
    checkRuntimeStatus().catch(() => undefined);
    return onRuntimeStatus(setLinux);
  }, []);
  const activeIds = useActiveWork(st => st.ids);
  const termSessions = useTerminals(st => st.sessions);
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
      title: `${p.name} — ${isLocal(p.connectionId) ? 'this phone' : conn?.name ?? 'missing connection'}:${p.root}`,
      actions: [
        { label: 'Open', value: 'open', icon: 'folder-opened' },
        { label: 'Rename', value: 'rename', icon: 'edit' },
        { label: 'Remove from recent', value: 'remove', icon: 'close', hint: isLocal(p.connectionId) ? 'The files stay on this phone' : 'Files on the server are not touched' },
        ...(isLocal(p.connectionId)
          ? [{ label: 'Delete from this phone…', value: 'delete', icon: 'trash' as const, destructive: true, hint: 'Deletes the folder and its files' }]
          : []),
      ],
    });
    if (choice === 'delete') {
      const typed = await dialog.prompt({
        title: `Delete ${p.name}?`,
        message: `This permanently deletes ${p.root} from this phone, including commits that were never pushed. Type the project name to confirm.`,
        placeholder: p.name,
        confirmText: 'Delete',
        validate: v => (v.trim() === p.name ? null : 'Type the project name exactly'),
      });
      if (typed?.trim() === p.name) {
        try {
          await local.remove(p.root);
          useProjects.getState().remove(p.id);
          toast(`${p.name} deleted`, 'success');
        } catch (e) {
          toast(describeError(e), 'error');
        }
      }
      return;
    }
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

  const localProjects = sorted.filter(p => isLocal(p.connectionId));
  const servers = connections;
  const remoteProjects = sorted.filter(p => !isLocal(p.connectionId));

  const newLocalProject = async () => {
    const name = await dialog.prompt({ title: 'New local project', message: 'An empty folder on this phone (with a git repository).', placeholder: 'my-app', validate: validateName, confirmText: 'Create' });
    if (!name) return;
    try {
      const { workspaces } = await local.paths();
      const root = join(workspaces, name.trim());
      await local.mkdir(root);
      await gitFor({ connectionId: LOCAL_CONNECTION_ID, root }).init().catch(() => undefined);
      const project = useProjects.getState().add(LOCAL_CONNECTION_ID, root);
      openProject(project);
    } catch (e) {
      toast(describeError(e), 'error');
    }
  };

  const projectRow = (p: Project, where: string) => (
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
          {where}
        </Text>
      </View>
      {isLocal(p.connectionId) ? null : <StatusDot status={runtime[p.connectionId]?.status ?? 'idle'} />}
      <IconButton icon="kebab-vertical" label="Project actions" onPress={() => projectActions(p)} />
    </Pressable>
  );

  const connectionRow = (conn: Connection) => {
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
            {rt?.status === 'error' && rt.error
              ? rt.error
              : `${conn.username}@${conn.host}:${conn.port}`}
          </Text>
        </View>
        <StatusDot status={rt?.status ?? 'idle'} />
        <IconButton icon="kebab-vertical" label="Connection actions" onPress={() => connectionActions(conn)} />
      </Pressable>
    );
  };

  return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={[s.content, { paddingBottom: insets.bottom + 96 }]}>
        {activeIds.some(id => projects.some(p => p.id === id)) ? (
          <>
            <SectionHeader title="Active work · keeps running" />
            {activeIds.map(id => {
              const p = projects.find(x => x.id === id);
              if (!p) return null;
              const where = isLocal(p.connectionId) ? 'This phone' : connections.find(x => x.id === p.connectionId)?.name ?? 'Missing connection';
              return (
                <Pressable
                  key={`active-${id}`}
                  style={({ pressed }) => [s.card, s.activeCard, pressed && s.pressed]}
                  onPress={() => openProject(p)}
                  accessibilityRole="button"
                  accessibilityLabel={`Open active project ${p.name}`}>
                  <Icon name="pulse" size={22} color={c.accent} />
                  <View style={s.cardBody}>
                    <Text style={s.cardTitle} numberOfLines={1}>{p.name}</Text>
                    <Text style={s.cardSub} numberOfLines={1}>{`${where} · ${activitySummary(termSessions, id)}`}</Text>
                  </View>
                  {isLocal(p.connectionId) ? null : <StatusDot status={runtime[p.connectionId]?.status ?? 'idle'} />}
                  <IconButton icon="close" label={`Remove ${p.name} from Active work (terminals keep running)`} onPress={() => useActiveWork.getState().remove(id)} />
                </Pressable>
              );
            })}
          </>
        ) : null}
        <View style={s.mode}>
          <View style={s.modeHead}>
            <Icon name="device-mobile" size={22} color={c.accent} />
            <View style={s.flex}>
              <Text style={s.modeTitle}>Local workspace</Text>
              <Text style={s.modeSub}>Develop directly on this Android device. Works offline.</Text>
            </View>
          </View>
          <View style={s.modeActions}>
            <Button title="Clone" icon="repo-clone" compact onPress={() => navigation.navigate('Clone', { connectionId: LOCAL_CONNECTION_ID })} />
            <Button title="New" icon="new-folder" compact variant="secondary" onPress={newLocalProject} />
            <Button title="Open" icon="folder-opened" compact variant="secondary" onPress={() => navigation.navigate('FolderPicker', { connectionId: LOCAL_CONNECTION_ID })} />
          </View>
        </View>
        {localProjects.length ? <SectionHeader title="On this phone" /> : null}
        {localProjects.map(p => projectRow(p, `This phone · ${p.root.split('/workspaces/')[1] ?? p.root}`))}

        <Pressable style={({ pressed }) => [s.card, s.modeGapSm, pressed && s.pressed]} onPress={() => navigation.navigate('Runtime')} accessibilityRole="button">
          <Icon name="terminal-linux" size={22} color={linux?.installed ? c.accent : c.textMuted} />
          <View style={s.cardBody}>
            <Text style={s.cardTitle}>Linux environment</Text>
            <Text style={s.cardSub} numberOfLines={2}>
              {linux?.installed
                ? 'Set up · terminal, Git, Node.js, npm, Python and Claude CLI packages'
                : linux && !linux.supported
                  ? 'Not available on this phone (needs 64-bit ARM)'
                  : 'Set up Node.js, npm, Python, Git and Claude CLI inside this app'}
            </Text>
          </View>
          <Icon name="chevron-right" size={18} color={c.textFaint} />
        </Pressable>

        <View style={[s.mode, s.modeGap]}>
          <View style={s.modeHead}>
            <Icon name="remote-explorer" size={22} color={c.accent} />
            <View style={s.flex}>
              <Text style={s.modeTitle}>Remote workspace</Text>
              <Text style={s.modeSub}>Develop on a VPS, Mac or Linux server over SSH.</Text>
            </View>
          </View>
          <View style={s.modeActions}>
            <Button title="Add server" icon="add" compact variant={servers.length ? 'secondary' : 'primary'} onPress={() => navigation.navigate('ConnectionEdit')} />
            {servers.length ? (
              <Button title="Clone on server" icon="repo-clone" compact variant="secondary" onPress={() => navigation.navigate('Clone', { connectionId: servers[0].id })} />
            ) : null}
          </View>
        </View>
        {servers.length ? <SectionHeader title="Servers" /> : null}
        {servers.map(connectionRow)}
        {remoteProjects.length ? <SectionHeader title="Recent remote projects" /> : null}
        {remoteProjects.map(p => {
          const conn = connections.find(x => x.id === p.connectionId);
          return projectRow(p, `${conn?.name ?? 'Missing connection'} · ${p.root}`);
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
    activeCard: { borderWidth: 1, borderColor: c.accent },
    cardBody: { flex: 1, paddingVertical: spacing.sm },
    cardTitle: { color: c.text, fontSize: font.md, fontWeight: '600' },
    cardSub: { color: c.textMuted, fontSize: font.sm, marginTop: 2 },
    flex: { flex: 1 },
    mode: { backgroundColor: c.surface, borderRadius: radius.md, padding: spacing.md, gap: spacing.md, borderWidth: 1, borderColor: c.border },
    modeGap: { marginTop: spacing.lg },
    modeGapSm: { marginTop: spacing.sm },
    modeHead: { flexDirection: 'row', gap: spacing.md, alignItems: 'center' },
    modeTitle: { color: c.text, fontSize: font.lg, fontWeight: '700' },
    modeSub: { color: c.textMuted, fontSize: font.sm, marginTop: 2 },
    modeActions: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  });
