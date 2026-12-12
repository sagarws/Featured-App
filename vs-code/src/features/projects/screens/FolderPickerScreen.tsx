import React, { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ScreenProps } from '../../../navigation/types';
import { isDirLike } from '../../../services/workspace/fs';
import { hostFor, isLocal } from '../../../services/host';
import { local } from '../../../services/local';
import { dirname, isInside, join, validateName } from '../../../services/remote/paths';
import { describeError, type RemoteEntry } from '../../../services/ssh';
import { Banner, Button, IconButton } from '../../../shared/components/controls';
import { dialog, toast } from '../../../shared/components/dialogs';
import { Icon } from '../../../shared/components/Icon';
import { font, spacing, touch, useStyles, useTheme, type Theme } from '../../../theme';
import { ensureConnected } from '../../connections/service';
import { useConnRuntime } from '../../connections/store';
import { useSettings } from '../../settings/store';
import { useProjects } from '../store';

/**
 * Browse folders and pick one as the project root: on a server (SFTP) or, for
 * connectionId 'local', inside this device's workspaces folder (never above it).
 */
export function FolderPickerScreen({ navigation, route }: ScreenProps<'FolderPicker'>) {
  const { connectionId } = route.params;
  const s = useStyles(makeStyles);
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const onDevice = isLocal(connectionId);
  const remoteHome = useConnRuntime(st => st.byId[connectionId]?.home);
  const [workspaces, setWorkspaces] = useState<string | undefined>();
  const home = onDevice ? workspaces : remoteHome;
  const host = hostFor(connectionId);
  const showHidden = useSettings(st => st.showHiddenFiles);
  const [path, setPath] = useState<string | null>(null);
  const [entries, setEntries] = useState<RemoteEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const expand = useCallback((p: string) => (p === '~' || p.startsWith('~/') ? join(home ?? '/', p.slice(1)) : p), [home]);

  const load = useCallback(
    async (target: string) => {
      setLoading(true);
      setError(null);
      try {
        await ensureConnected(connectionId);
        const base = onDevice ? (await local.paths()).workspaces : undefined;
        if (base && !workspaces) setWorkspaces(base);
        const real = await host.realpath(expand(target === '.' && base ? base : target));
        if (base && !isInside(base, real)) throw new Error('Local projects live in the app’s workspaces folder');
        const list = await host.list(real);
        setPath(real);
        setEntries(
          list
            .filter(e => isDirLike(e) && (showHidden || !e.name.startsWith('.')))
            .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })),
        );
      } catch (e) {
        setError(describeError(e));
      } finally {
        setLoading(false);
      }
    },
    [connectionId, expand, showHidden, onDevice, host, workspaces],
  );

  useEffect(() => {
    load(route.params.path || home || '.');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useLayoutEffect(() => {
    navigation.setOptions({
      title: 'Choose project folder',
      headerRight: () => (
        <View style={s.headerButtons}>
          <IconButton
            icon="go-to-file"
            label="Type a path"
            onPress={async () => {
              const typed = await dialog.prompt({ title: 'Go to folder', initial: path ?? '', placeholder: '/home/user/project' });
              if (typed?.trim()) load(typed.trim());
            }}
          />
          <IconButton icon="new-folder" label="New folder" onPress={newFolder} />
        </View>
      ),
    });
  });

  const newFolder = async () => {
    if (!path) return;
    const name = await dialog.prompt({ title: 'New folder', validate: validateName, confirmText: 'Create' });
    if (!name) return;
    try {
      await host.mkdir(join(path, name));
      await load(join(path, name));
    } catch (e) {
      toast(describeError(e), 'error');
    }
  };

  const choose = () => {
    if (!path) return;
    const project = useProjects.getState().add(connectionId, path);
    useProjects.getState().open(project.id);
    navigation.replace('Workspace', { projectId: project.id });
  };

  return (
    <View style={s.screen}>
      <View style={s.pathBar}>
        <IconButton icon="arrow-up" label="Parent folder" disabled={!path || path === '/' || (onDevice && path === home)} onPress={() => path && load(dirname(path))} />
        <IconButton icon="home" label="Home folder" onPress={() => load(home ?? '.')} />
        <Text style={s.path} numberOfLines={2}>
          {path ?? '…'}
        </Text>
      </View>
      {error ? <Banner kind="error" text={error} action={<Button title="Retry" compact variant="secondary" onPress={() => load(path ?? home ?? '.')} />} /> : null}
      <FlatList
        data={entries}
        keyExtractor={e => e.name}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => path && load(path)} colors={[c.accent]} />}
        renderItem={({ item }) => (
          <Pressable style={({ pressed }) => [s.row, pressed && { backgroundColor: c.surfaceAlt }]} onPress={() => path && load(join(path, item.name))}>
            <Icon name={item.type === 'link' ? 'file-symlink-directory' : 'folder'} size={18} color={c.textMuted} />
            <Text style={s.name} numberOfLines={1}>
              {item.name}
            </Text>
            <Icon name="chevron-right" size={16} color={c.textFaint} />
          </Pressable>
        )}
        ListEmptyComponent={!loading && !error ? <Text style={s.empty}>No sub-folders</Text> : null}
      />
      <View style={[s.footer, { paddingBottom: insets.bottom + spacing.sm }]}>
        <Button title="Open this folder" icon="folder-opened" disabled={!path} onPress={choose} />
      </View>
    </View>
  );
}

const makeStyles = ({ c }: Theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    headerButtons: { flexDirection: 'row' },
    pathBar: { flexDirection: 'row', alignItems: 'center', backgroundColor: c.surface, paddingRight: spacing.md },
    path: { flex: 1, color: c.text, fontFamily: font.mono, fontSize: font.sm },
    row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: touch.min + 4, paddingHorizontal: spacing.lg },
    name: { flex: 1, color: c.text, fontSize: font.md },
    empty: { color: c.textMuted, textAlign: 'center', padding: spacing.xl },
    footer: { padding: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border, backgroundColor: c.surface },
  });
