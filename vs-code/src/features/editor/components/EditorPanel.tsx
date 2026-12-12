import Clipboard from '@react-native-clipboard/clipboard';
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, Keyboard } from 'react-native';
import { changedPlace } from '../../../services/host';
import { basename, relative } from '../../../services/remote/paths';
import { Banner, Button, EmptyState, IconButton } from '../../../shared/components/controls';
import { dialog, toast } from '../../../shared/components/dialogs';
import { Icon } from '../../../shared/components/Icon';
import { font, spacing, useStyles, useTheme, type Theme } from '../../../theme';
import { useProject } from '../../projects/store';
import { useWorkspace } from '../../workspace/store';
import { editorBridge } from '../bridge';
import { iconFor, languageFor } from '../languages';
import {
  checkExternalChange,
  closeAll,
  closeTab,
  openFile,
  reload,
  restoreTabs,
  retryLoad,
  save,
  saveAll,
} from '../service';
import { fileKey, useEditor, useProjectTabs } from '../store';
import { EditorWebView } from './EditorWebView';

const SYMBOLS = ['{', '}', '(', ')', '[', ']', '<', '>', ';', ':', '=', '"', "'", '`', '/', '\\', '|', '&', '!', '?', '$', '#', '_', '-', '+', '*', '%', '@'];

export function EditorPanel({ pid, visible }: { pid: string; visible: boolean }) {
  const s = useStyles(makeStyles);
  const { c } = useTheme();
  const project = useProject(pid);
  const { tabs, active, recent } = useProjectTabs(pid);
  const activeKey = active ? fileKey(pid, active) : '';
  const m = useEditor(st => (activeKey ? st.meta[activeKey] : undefined));
  const dirtyMap = useEditor(st => st.meta);
  const [pageReady, setPageReady] = useState(false);
  const tabScroll = useRef<ScrollView>(null);

  useEffect(() => {
    if (pageReady) restoreTabs(pid);
  }, [pageReady, pid]);

  // Changes made on the server (Claude CLI, git) show up while the file is open.
  useEffect(() => {
    if (!visible || !active) return;
    void checkExternalChange(pid, active);
    const id = setInterval(() => void checkExternalChange(pid, active), 4000);
    return () => clearInterval(id);
  }, [visible, active, pid]);

  const tabActions = async (path: string) => {
    const choice = await dialog.sheet({
      title: project ? relative(project.root, path) : path,
      actions: [
        { label: 'Save', value: 'save', icon: 'save' },
        { label: 'Close', value: 'close', icon: 'close' },
        { label: 'Close others', value: 'others', icon: 'close-all' },
        { label: 'Close all', value: 'all', icon: 'close-all' },
        { label: 'Reload from server', value: 'reload', icon: 'refresh' },
        { label: 'Reveal in Explorer', value: 'reveal', icon: 'files' },
        { label: 'Copy path', value: 'copy', icon: 'copy' },
      ],
    });
    if (choice === 'save') await save(pid, path);
    if (choice === 'close') await closeTab(pid, path);
    if (choice === 'others') await closeAll(pid, { keep: path });
    if (choice === 'all') await closeAll(pid);
    if (choice === 'reload') await reload(pid, path);
    if (choice === 'reveal') useWorkspace.getState().reveal(path);
    if (choice === 'copy') {
      Clipboard.setString(path);
      toast('Path copied');
    }
  };

  const menu = async () => {
    const choice = await dialog.sheet({
      title: 'Editor',
      actions: [
        { label: 'Save all', value: 'saveAll', icon: 'save-all' },
        { label: 'Recent files…', value: 'recent', icon: 'history' },
        { label: 'Go to line…', value: 'goto', icon: 'symbol-numeric' },
        { label: 'Find / replace', value: 'find', icon: 'search' },
        { label: 'Close all', value: 'closeAll', icon: 'close-all' },
      ],
    });
    if (choice === 'saveAll') await saveAll(pid);
    if (choice === 'closeAll') await closeAll(pid);
    if (choice === 'find') editorBridge.post({ type: 'cmd', name: 'find' });
    if (choice === 'goto') gotoLine();
    if (choice === 'recent') {
      const pick = await dialog.sheet({
        title: 'Recent files',
        actions: recent.slice(0, 20).map(r => ({ label: basename(r), hint: project ? relative(project.root, r) : r, value: r, icon: iconFor(r).icon })),
      });
      if (pick) await openFile(pid, pick);
    }
  };

  const gotoLine = async () => {
    const v = await dialog.prompt({ title: 'Go to line', placeholder: 'Line number', validate: x => (/^\d+$/.test(x.trim()) ? null : 'Enter a number') });
    if (v) editorBridge.post({ type: 'goto', line: Number(v.trim()) });
  };

  const copy = async (cut: boolean) => {
    const text = await editorBridge.request({ type: 'getSelection', cut });
    if (text) {
      Clipboard.setString(text);
      toast(cut ? 'Cut' : 'Copied');
    } else toast('Select text first');
  };

  const paste = async () => {
    const text = await Clipboard.getString();
    if (text) editorBridge.post({ type: 'insert', text });
  };

  const cmd = (name: string) => editorBridge.post({ type: 'cmd', name });
  const ready = m?.status === 'ready';

  return (
    <View style={s.flex}>
      {tabs.length ? (
        <View style={s.tabBar}>
          <ScrollView ref={tabScroll} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tabs}>
            {tabs.map(path => {
              const key = fileKey(pid, path);
              const isActive = path === active;
              const dirty = dirtyMap[key]?.dirty;
              const { icon } = iconFor(path);
              return (
                <Pressable
                  key={path}
                  onPress={() => openFile(pid, path)}
                  onLongPress={() => tabActions(path)}
                  style={[s.tab, isActive && s.tabActive]}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: isActive }}
                  accessibilityLabel={`${basename(path)}${dirty ? ', unsaved' : ''}`}>
                  <Icon name={icon} size={14} color={isActive ? c.text : c.textMuted} />
                  <Text style={[s.tabText, isActive && s.tabTextActive]} numberOfLines={1}>
                    {basename(path)}
                  </Text>
                  <Pressable hitSlop={10} onPress={() => closeTab(pid, path)} accessibilityLabel={`Close ${basename(path)}`} style={s.tabClose}>
                    {dirty ? <View style={s.dirtyDot} /> : <Icon name="close" size={14} color={c.textMuted} />}
                  </Pressable>
                </Pressable>
              );
            })}
          </ScrollView>
          <IconButton icon="ellipsis" label="Editor menu" onPress={menu} />
        </View>
      ) : null}

      {m?.restoredDraft && !m.externalChange ? (
        <Banner kind="info" text="Unsaved changes restored on this phone." action={<Button title="Save" compact onPress={() => active && save(pid, active)} />} />
      ) : null}
      {m?.externalChange ? (
        <Banner
          kind="warning"
          text={`This file changed ${changedPlace(project?.connectionId)} while you have unsaved edits.`}
          action={
            <View style={s.row}>
              <Button title="Reload" compact variant="secondary" onPress={() => active && reload(pid, active)} />
              <Button title="Keep mine" compact variant="secondary" onPress={() => active && useEditor.getState().setMeta(activeKey, { externalChange: false })} />
            </View>
          }
        />
      ) : null}

      <View style={s.flex}>
        <EditorWebView onReadyChange={setPageReady} />
        {!active ? (
          <View style={[StyleSheet.absoluteFill, s.overlay]}>
            <EmptyState
              icon="files"
              title="No file open"
              body="Open a file from the Explorer, Search or Source Control."
              action={<Button title="Open Explorer" icon="files" variant="secondary" onPress={() => useWorkspace.getState().setView('explorer')} />}
            />
          </View>
        ) : m && m.status !== 'ready' ? (
          <View style={[StyleSheet.absoluteFill, s.overlay]}>
            {m.status === 'loading' ? <EmptyState icon="loading" title={`Opening ${basename(active)}…`} /> : null}
            {m.status === 'binary' ? <EmptyState icon="file-binary" title="Binary file" body="This file is not text, so it is not shown in the editor." /> : null}
            {m.status === 'tooLarge' ? <EmptyState icon="warning" title="File too large" body={`${m.error ?? ''}\nChange the limit in Settings → Editor.`} /> : null}
            {m.status === 'error' ? (
              <EmptyState icon="error" title="Could not open the file" body={m.error} action={<Button title="Retry" onPress={() => retryLoad(pid, active)} />} />
            ) : null}
          </View>
        ) : null}
      </View>

      {active && ready ? (
        <>
          <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} style={s.keys} contentContainerStyle={s.keysContent}>
            <IconButton icon="save" label="Save" onPress={() => save(pid, active)} color={m?.dirty ? c.accent : undefined} />
            <IconButton icon="discard" label="Undo" onPress={() => cmd('undo')} />
            <IconButton icon="redo" label="Redo" onPress={() => cmd('redo')} />
            <IconButton icon="search" label="Find and replace" onPress={() => cmd('find')} />
            <KeyChip label="⇥" onPress={() => cmd('indent')} />
            <KeyChip label="⇤" onPress={() => cmd('outdent')} />
            <IconButton icon="arrow-left" label="Left" onPress={() => editorBridge.post({ type: 'key', key: 'ArrowLeft' })} />
            <IconButton icon="arrow-up" label="Up" onPress={() => editorBridge.post({ type: 'key', key: 'ArrowUp' })} />
            <IconButton icon="arrow-down" label="Down" onPress={() => editorBridge.post({ type: 'key', key: 'ArrowDown' })} />
            <IconButton icon="arrow-right" label="Right" onPress={() => editorBridge.post({ type: 'key', key: 'ArrowRight' })} />
            {SYMBOLS.map(sym => (
              <KeyChip key={sym} label={sym} onPress={() => editorBridge.post({ type: 'insert', text: sym })} />
            ))}
            <IconButton icon="copy" label="Copy" onPress={() => copy(false)} />
            <KeyChip label="Cut" onPress={() => copy(true)} />
            <IconButton icon="clippy" label="Paste" onPress={paste} />
            <KeyChip label="All" onPress={() => cmd('selectAll')} />
            <IconButton icon="symbol-numeric" label="Go to line" onPress={gotoLine} />
            <IconButton icon="chevron-down" label="Hide keyboard" onPress={() => { cmd('blur'); Keyboard.dismiss(); }} />
          </ScrollView>
          <View style={s.status}>
            <Text style={s.statusText} numberOfLines={1}>
              {m?.saving ? 'Saving…' : m?.dirty ? '● Unsaved' : 'Saved'}
            </Text>
            <Text style={s.statusText}>
              Ln {m?.cursor?.line ?? 1}, Col {m?.cursor?.col ?? 1}
              {m?.cursor?.sel ? ` (${m.cursor.sel} selected)` : ''}
            </Text>
            <Text style={s.statusText}>{languageFor(active) || 'text'}</Text>
          </View>
        </>
      ) : null}
    </View>
  );
}

function KeyChip({ label, onPress }: { label: string; onPress: () => void }) {
  const s = useStyles(makeStyles);
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.chip, pressed && s.chipPressed]} accessibilityRole="button" accessibilityLabel={label}>
      <Text style={s.chipText}>{label}</Text>
    </Pressable>
  );
}

const makeStyles = ({ c }: Theme) =>
  StyleSheet.create({
    flex: { flex: 1 },
    row: { flexDirection: 'row', gap: spacing.xs },
    tabBar: { flexDirection: 'row', alignItems: 'center', backgroundColor: c.tabInactive, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border },
    tabs: { alignItems: 'stretch' },
    tab: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingLeft: spacing.md,
      paddingRight: spacing.xs,
      height: 40,
      maxWidth: 200,
      borderRightWidth: StyleSheet.hairlineWidth,
      borderRightColor: c.border,
    },
    tabActive: { backgroundColor: c.tabActive, borderTopWidth: 2, borderTopColor: c.accent },
    tabText: { color: c.textMuted, fontSize: font.sm, flexShrink: 1 },
    tabTextActive: { color: c.text },
    tabClose: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
    dirtyDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: c.text },
    overlay: { backgroundColor: c.bg },
    keys: { flexGrow: 0, backgroundColor: c.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border },
    keysContent: { alignItems: 'center', paddingHorizontal: spacing.xs },
    chip: { minWidth: 38, height: 38, marginHorizontal: 2, alignItems: 'center', justifyContent: 'center', borderRadius: 6, backgroundColor: c.surfaceAlt, paddingHorizontal: 6 },
    chipPressed: { backgroundColor: c.selection },
    chipText: { color: c.text, fontSize: font.md, fontFamily: font.mono },
    status: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: spacing.sm, paddingVertical: 3, backgroundColor: c.statusBar, gap: spacing.sm },
    statusText: { color: c.statusBarText, fontSize: font.xs },
  });
