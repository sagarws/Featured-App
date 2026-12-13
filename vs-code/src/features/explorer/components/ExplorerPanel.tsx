import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import { hostFor, isLocal } from '../../../services/host';
import { basename, dirname, join, relative } from '../../../services/remote/paths';
import { describeError, type RemoteEntry } from '../../../services/ssh';
import { Banner, Button, IconButton } from '../../../shared/components/controls';
import { dialog, toast } from '../../../shared/components/dialogs';
import { Icon } from '../../../shared/components/Icon';
import { font, spacing, useStyles, useTheme, type Theme } from '../../../theme';
import { useConnStatus } from '../../connections/store';
import { iconFor } from '../../editor/languages';
import { openFile } from '../../editor/service';
import { fileKey, useEditor } from '../../editor/store';
import { useProject } from '../../projects/store';
import { useSettings } from '../../settings/store';
import { startTerminal } from '../../terminal/service';
import { useWorkspace } from '../../workspace/store';
import {
  copyPath,
  deleteEntry,
  downloadFile,
  isFolder,
  loadDir,
  newFile,
  newFolder,
  paste,
  refreshTree,
  renameEntry,
  reveal,
  toggleDir,
} from '../service';
import { useExplorer } from '../store';
import { plural } from '../../../shared/utils/plural';

interface Row {
  path: string;
  name: string;
  depth: number;
  entry?: RemoteEntry;
  dir: boolean;
  kind: 'node' | 'loading' | 'error' | 'empty';
  message?: string;
}

const ROW_HEIGHT = 40;

export function ExplorerPanel({ pid }: { pid: string }) {
  const s = useStyles(makeStyles);
  const { c } = useTheme();
  const project = useProject(pid);
  const root = project?.root ?? '/';
  const conn = useConnStatus(project?.connectionId);
  const dirs = useExplorer(st => st.dirs[pid]);
  const expanded = useExplorer(st => st.expanded[pid]);
  const selected = useExplorer(st => st.selected[pid] ?? null);
  const clipboard = useExplorer(st => st.clipboard);
  const showHidden = useSettings(st => st.showHiddenFiles);
  const excludes = useSettings(st => st.excludes);
  const revealPath = useWorkspace(st => st.revealPath);
  const activeFile = useEditor(st => st.byProject[pid]?.active ?? null);
  const [filter, setFilter] = useState('');
  const [filterResults, setFilterResults] = useState<string[] | null>(null);
  const [filterBusy, setFilterBusy] = useState(false);
  const list = useRef<FlatList<Row>>(null);
  const rootState = dirs?.[root];

  useEffect(() => {
    if (conn.status === 'connected' && !rootState?.entries && !rootState?.loading) void loadDir(pid, root);
  }, [conn.status, pid, root, rootState?.entries, rootState?.loading]);

  // After a reconnect, re-list: folders that failed while offline keep their error otherwise,
  // and the server may have changed in the meantime.
  const prevStatus = useRef(conn.status);
  useEffect(() => {
    const was = prevStatus.current;
    prevStatus.current = conn.status;
    if (conn.status === 'connected' && was !== 'connected' && useExplorer.getState().dirs[pid]?.[root]?.entries) void refreshTree(pid);
  }, [conn.status, pid, root]);

  useEffect(() => {
    if (conn.status === 'connected' && rootState?.entries) void refreshTree(pid);
    // Re-list when hidden files are toggled.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showHidden]);

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    const open = new Set(expanded ?? []);
    const walk = (dir: string, depth: number) => {
      const st = dirs?.[dir];
      if (!st || (st.loading && !st.entries)) {
        out.push({ path: `${dir}/…loading`, name: 'Loading…', depth, dir: false, kind: 'loading' });
        return;
      }
      if (st.error) out.push({ path: `${dir}/…error`, name: st.error, depth, dir: false, kind: 'error', message: dir });
      if (st.entries && !st.entries.length) out.push({ path: `${dir}/…empty`, name: 'Empty folder', depth, dir: false, kind: 'empty' });
      for (const e of st.entries ?? []) {
        const path = join(dir, e.name);
        const isDir = isFolder(e);
        out.push({ path, name: e.name, depth, entry: e, dir: isDir, kind: 'node' });
        if (isDir && open.has(path)) walk(path, depth + 1);
      }
    };
    walk(root, 0);
    return out;
  }, [dirs, expanded, root]);

  // Reveal requests (from the editor tab menu, search, git).
  useEffect(() => {
    if (!revealPath) return;
    useWorkspace.setState({ revealPath: null });
    void reveal(pid, revealPath);
  }, [revealPath, pid]);

  useEffect(() => {
    if (!selected) return;
    const i = rows.findIndex(r => r.path === selected);
    if (i >= 0) list.current?.scrollToIndex({ index: i, viewPosition: 0.4, animated: true });
    // Only when the selection changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  // Remote filename search, debounced.
  useEffect(() => {
    if (!filter.trim() || !project) {
      setFilterResults(null);
      return;
    }
    let cancelled = false;
    const id = setTimeout(async () => {
      setFilterBusy(true);
      try {
        const res = await hostFor(project.connectionId).findFiles(root, filter, excludes, 300);
        if (!cancelled) setFilterResults(res);
      } catch (e) {
        if (!cancelled) toast(describeError(e), 'error');
      } finally {
        if (!cancelled) setFilterBusy(false);
      }
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(id);
    };
  }, [filter, project, root, excludes]);

  const onPress = useCallback(
    (r: Row) => {
      if (r.kind === 'error' && r.message) return void loadDir(pid, r.message);
      if (r.kind !== 'node') return;
      useExplorer.getState().select(pid, r.path);
      if (r.dir) void toggleDir(pid, r.path);
      else {
        void openFile(pid, r.path);
        useWorkspace.getState().setView('editor');
      }
    },
    [pid],
  );

  const actions = useCallback(
    async (r: Row) => {
      if (r.kind !== 'node') return;
      useExplorer.getState().select(pid, r.path);
      const dir = r.dir ? r.path : dirname(r.path);
      const clip = useExplorer.getState().clipboard;
      const choice = await dialog.sheet({
        title: relative(root, r.path),
        actions: [
          ...(r.dir
            ? [
                { label: 'New file here', value: 'newFile', icon: 'new-file' as const },
                { label: 'New folder here', value: 'newFolder', icon: 'new-folder' as const },
              ]
            : [{ label: 'Open', value: 'open', icon: 'go-to-file' as const }]),
          { label: 'Rename', value: 'rename', icon: 'edit' as const },
          { label: 'Copy', value: 'copy', icon: 'copy' as const },
          { label: 'Cut (move)', value: 'cut', icon: 'arrow-swap' as const },
          ...(clip && clip.pid === pid ? [{ label: `Paste ${basename(clip.path)} into ${basename(dir)}`, value: 'paste', icon: 'clippy' as const }] : []),
          ...(!r.dir && !isLocal(project?.connectionId) ? [{ label: 'Download to phone', value: 'download', icon: 'cloud-download' as const }] : []),
          { label: 'Copy path', value: 'copyPath', icon: 'link' as const },
          { label: 'Open terminal here', value: 'terminal', icon: 'terminal' as const },
          ...(r.dir ? [{ label: 'Refresh', value: 'refresh', icon: 'refresh' as const }] : []),
          { label: 'Delete', value: 'delete', icon: 'trash' as const, destructive: true },
        ],
      });
      if (choice === 'open') onPress(r);
      if (choice === 'newFile') await newFile(pid, dir);
      if (choice === 'newFolder') await newFolder(pid, dir);
      if (choice === 'rename') await renameEntry(pid, r.path);
      if (choice === 'copy' || choice === 'cut') {
        useExplorer.getState().setClipboard({ op: choice, path: r.path, pid });
        toast(`${choice === 'copy' ? 'Copied' : 'Cut'} ${basename(r.path)} — long-press a folder to paste`);
      }
      if (choice === 'paste') await paste(pid, dir);
      if (choice === 'copyPath') copyPath(r.path);
      if (choice === 'download') await downloadFile(pid, r.path);
      if (choice === 'terminal') {
        const id = await startTerminal(pid, { cwd: dir });
        if (id) useWorkspace.getState().openSession(id);
      }
      if (choice === 'refresh') await loadDir(pid, r.path);
      if (choice === 'delete') await deleteEntry(pid, r.path, r.dir);
    },
    [pid, root, onPress, project?.connectionId],
  );

  const renderItem = useCallback(
    ({ item }: { item: Row }) => (
      <TreeRow
        row={item}
        open={item.dir && (expanded ?? []).includes(item.path)}
        selected={item.path === selected}
        active={item.path === activeFile}
        cut={clipboard?.op === 'cut' && clipboard.path === item.path}
        dirty={!item.dir && !!useEditor.getState().meta[fileKey(pid, item.path)]?.dirty}
        onPress={onPress}
        onLongPress={actions}
      />
    ),
    [expanded, selected, activeFile, clipboard, onPress, actions, pid],
  );

  if (!project) return null;

  return (
    <View style={s.flex}>
      <View style={s.header}>
        <Text style={s.title} numberOfLines={1}>
          {project.name.toUpperCase()}
        </Text>
        <IconButton icon="new-file" label="New file" size={18} onPress={() => newFile(pid, root)} />
        <IconButton icon="new-folder" label="New folder" size={18} onPress={() => newFolder(pid, root)} />
        <IconButton icon="refresh" label="Refresh" size={18} onPress={() => refreshTree(pid)} />
        <IconButton icon="collapse-all" label="Collapse folders" size={18} onPress={() => useExplorer.getState().collapseAll(pid)} />
        <IconButton
          icon={showHidden ? 'eye' : 'eye-closed'}
          label={showHidden ? 'Hide hidden files' : 'Show hidden files'}
          size={18}
          onPress={() => useSettings.getState().update({ showHiddenFiles: !showHidden })}
        />
      </View>
      <View style={s.filterBox}>
        <Icon name="filter" size={14} color={c.textMuted} />
        <TextInput
          value={filter}
          onChangeText={setFilter}
          placeholder="Find file by name"
          placeholderTextColor={c.textFaint}
          style={s.filterInput}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
        />
        {filter ? <IconButton icon="close" label="Clear filter" size={14} onPress={() => setFilter('')} /> : null}
      </View>
      <Text style={s.rootPath} numberOfLines={1}>
        {root}
      </Text>
      {clipboard && clipboard.pid === pid ? (
        <Banner
          kind="info"
          text={`${clipboard.op === 'copy' ? 'Copy' : 'Move'}: ${basename(clipboard.path)}`}
          action={
            <View style={s.row}>
              <Button title="Paste in root" compact variant="secondary" onPress={() => paste(pid, root)} />
              <IconButton icon="close" label="Cancel" onPress={() => useExplorer.getState().setClipboard(null)} />
            </View>
          }
        />
      ) : null}
      {filterResults ? (
        <FlatList
          data={filterResults}
          keyExtractor={p => p}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={<Text style={s.filterInfo}>{filterBusy ? 'Searching…' : plural(filterResults.length, 'file')}</Text>}
          renderItem={({ item }) => (
            <Pressable
              style={({ pressed }) => [s.resultRow, pressed && { backgroundColor: c.surfaceAlt }]}
              onPress={() => {
                const abs = join(root, item);
                void openFile(pid, abs);
                void reveal(pid, abs);
                useWorkspace.getState().setView('editor');
              }}>
              <Icon name={iconFor(item).icon} size={16} color={c.textMuted} />
              <View style={s.flex}>
                <Text style={s.name} numberOfLines={1}>
                  {basename(item)}
                </Text>
                <Text style={s.sub} numberOfLines={1}>
                  {dirname(item) === '.' ? '' : dirname(item)}
                </Text>
              </View>
            </Pressable>
          )}
        />
      ) : (
        <FlatList
          ref={list}
          data={rows}
          keyExtractor={r => r.path}
          renderItem={renderItem}
          getItemLayout={(_, index) => ({ length: ROW_HEIGHT, offset: ROW_HEIGHT * index, index })}
          initialNumToRender={30}
          windowSize={11}
          removeClippedSubviews
          onScrollToIndexFailed={() => undefined}
          refreshControl={<RefreshControl refreshing={false} onRefresh={() => refreshTree(pid)} colors={[c.accent]} />}
        />
      )}
    </View>
  );
}

interface TreeRowProps {
  row: Row;
  open: boolean;
  selected: boolean;
  active: boolean;
  cut: boolean;
  dirty: boolean;
  onPress: (r: Row) => void;
  onLongPress: (r: Row) => void;
}

const TreeRow = memo(function TreeRow({ row, open, selected, active, cut, dirty, onPress, onLongPress }: TreeRowProps) {
  const s = useStyles(makeStyles);
  const { c } = useTheme();
  const indent = spacing.sm + row.depth * 14;
  if (row.kind !== 'node') {
    return (
      <Pressable style={[s.treeRow, { paddingLeft: indent + 20 }]} onPress={() => onPress(row)}>
        <Text style={[s.sub, row.kind === 'error' && { color: c.danger }]} numberOfLines={1}>
          {row.kind === 'error' ? `${row.name} — tap to retry` : row.name}
        </Text>
      </Pressable>
    );
  }
  const file = iconFor(row.name);
  const tint = { accent: c.accent, warning: c.warning, success: c.success, info: c.info, muted: c.textMuted }[file.tint];
  return (
    <Pressable
      style={({ pressed }) => [
        s.treeRow,
        { paddingLeft: indent },
        active && { backgroundColor: c.accentSoft },
        selected && { backgroundColor: c.selection },
        pressed && { backgroundColor: c.surfaceAlt },
        cut && { opacity: 0.5 },
      ]}
      onPress={() => onPress(row)}
      onLongPress={() => onLongPress(row)}
      delayLongPress={350}
      accessibilityRole="button"
      accessibilityLabel={`${row.dir ? 'Folder' : 'File'} ${row.name}${row.dir ? (open ? ', expanded' : ', collapsed') : ''}`}>
      <View style={s.chevron}>{row.dir ? <Icon name={open ? 'chevron-down' : 'chevron-right'} size={14} color={c.textMuted} /> : null}</View>
      <Icon
        name={row.dir ? (open ? 'folder-opened' : 'folder') : row.entry?.type === 'link' ? 'file-symlink-file' : file.icon}
        size={16}
        color={row.dir ? c.textMuted : tint}
      />
      <Text style={[s.name, row.name.startsWith('.') && { color: c.textMuted }]} numberOfLines={1}>
        {row.name}
      </Text>
      {dirty ? <View style={s.dirty} /> : null}
    </Pressable>
  );
});

const makeStyles = ({ c }: Theme) =>
  StyleSheet.create({
    flex: { flex: 1 },
    row: { flexDirection: 'row', alignItems: 'center' },
    header: { flexDirection: 'row', alignItems: 'center', paddingLeft: spacing.md, backgroundColor: c.sidebar },
    title: { flex: 1, color: c.text, fontSize: font.xs, fontWeight: '700', letterSpacing: 0.5 },
    filterBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      marginHorizontal: spacing.sm,
      marginBottom: spacing.xs,
      paddingLeft: spacing.sm,
      borderRadius: 6,
      backgroundColor: c.bg,
      borderWidth: 1,
      borderColor: c.border,
      height: 36,
    },
    filterInput: { flex: 1, color: c.text, fontSize: font.sm, paddingVertical: 0 },
    filterInfo: { color: c.textMuted, fontSize: font.xs, paddingHorizontal: spacing.md, paddingVertical: spacing.xs },
    rootPath: { color: c.textFaint, fontSize: font.xs, fontFamily: font.mono, paddingHorizontal: spacing.md, paddingBottom: spacing.xs },
    treeRow: { height: ROW_HEIGHT, flexDirection: 'row', alignItems: 'center', gap: 6, paddingRight: spacing.md },
    chevron: { width: 16, alignItems: 'center' },
    name: { flex: 1, color: c.text, fontSize: font.md },
    sub: { color: c.textMuted, fontSize: font.xs },
    dirty: { width: 8, height: 8, borderRadius: 4, backgroundColor: c.text },
    resultRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48, paddingHorizontal: spacing.md },
  });
