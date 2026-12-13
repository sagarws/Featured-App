import React, { useCallback, useEffect, useRef } from 'react';
import { AppState, BackHandler, Keyboard, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ScreenProps } from '../../../navigation/types';
import { describeError } from '../../../services/ssh';
import { Banner, Button, IconButton } from '../../../shared/components/controls';
import { dialog, toast } from '../../../shared/components/dialogs';
import { Icon, type IconName } from '../../../shared/components/Icon';
import { StatusDot } from '../../../shared/components/StatusDot';
import { useKeyboardInset } from '../../../shared/hooks/useKeyboardInset';
import { font, spacing, useIsWide, useStyles, useTheme, type Theme } from '../../../theme';
import { ClaudePanel } from '../../claude/components/ClaudePanel';
import { connect, disconnect } from '../../connections/service';
import { useConnections, useConnStatus } from '../../connections/store';
import { EditorPanel } from '../../editor/components/EditorPanel';
import { onFocusChange, saveAll } from '../../editor/service';
import { useEditor } from '../../editor/store';
import { ExplorerPanel } from '../../explorer/components/ExplorerPanel';
import { GitPanel } from '../../git/components/GitPanel';
import { useProject, useProjects } from '../../projects/store';
import { SearchPanel } from '../../search/components/SearchPanel';
import { TerminalPanel } from '../../terminal/components/TerminalPanel';
import { useTerminals } from '../../terminal/store';
import { useWorkspace, type WorkspaceView } from '../store';
import { activitySummary, useActiveWork } from '../activeWork';
import { StackActions } from '@react-navigation/native';
import { plural } from '../../../shared/utils/plural';

const NAV: { view: WorkspaceView; icon: IconName; label: string }[] = [
  { view: 'explorer', icon: 'files', label: 'Files' },
  { view: 'editor', icon: 'code', label: 'Editor' },
  { view: 'search', icon: 'search', label: 'Search' },
  { view: 'git', icon: 'source-control', label: 'Git' },
  { view: 'terminal', icon: 'terminal', label: 'Terminal' },
  { view: 'claude', icon: 'sparkle', label: 'Claude' },
];

/** Side panels (left column on wide screens). */
const SIDE: WorkspaceView[] = ['explorer', 'search', 'git'];

export function WorkspaceScreen({ navigation, route }: ScreenProps<'Workspace'>) {
  const { projectId: pid } = route.params;
  const s = useStyles(makeStyles);
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const wide = useIsWide();
  const dims = useWindowDimensions();
  // Phone landscape: little height, so a side rail replaces the bottom bar (no split view).
  const rail = wide || dims.width > dims.height;
  const project = useProject(pid);
  const connection = useConnections(st => st.connections.find(x => x.id === project?.connectionId));
  const conn = useConnStatus(project?.connectionId);
  const view = useWorkspace(st => st.view);
  const mounted = useWorkspace(st => st.mounted);
  const meta = useEditor(st => st.meta);
  const dirtyCount = Object.entries(meta).filter(([k, m]) => k.startsWith(`${pid}:`) && m.dirty).length;
  const runningSessions = useTerminals(st => st.sessions.filter(t => t.projectId === pid && t.status === 'running').length);
  const root = useRef<View>(null);
  const keyboard = useKeyboardInset(root);
  const lastSide = useRef<WorkspaceView>('explorer');
  if (SIDE.includes(view)) lastSide.current = view;

  const activeIds = useActiveWork(st => st.ids);
  const isActive = activeIds.includes(pid);
  const otherActive = activeIds.filter(id => id !== pid && useProjects.getState().projects.some(p => p.id === id));

  // Connect on open; a new project resets the views, then reopens the one it was left on
  // (a Claude chat in the terminal stays in front when switching back).
  useEffect(() => {
    useWorkspace.getState().reset();
    const last = useActiveWork.getState().lastView[pid];
    if (last && last !== 'explorer') useWorkspace.getState().setView(last);
    useProjects.getState().open(pid);
    if (project) connect(project.connectionId).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid]);

  useEffect(() => {
    useActiveWork.getState().setLastView(pid, view);
  }, [pid, view]);

  /** Active work list: jump to another project kept active (its terminals never stopped). */
  const switcher = useCallback(async () => {
    const projects = useProjects.getState().projects;
    const conns = useConnections.getState().connections;
    const sessions = useTerminals.getState().sessions;
    const ids = useActiveWork.getState().ids.filter(id => projects.some(p => p.id === id));
    const choice = await dialog.sheet({
      title: 'Active work — terminals keep running while you switch',
      actions: [
        ...ids.map(id => {
          const p = projects.find(x => x.id === id)!;
          const where = conns.find(x => x.id === p.connectionId)?.name ?? (p.connectionId === 'local' ? 'This phone' : '');
          return {
            label: `${p.name}${id === pid ? ' (here)' : ''}`,
            value: id,
            icon: (id === pid ? 'circle-filled' : 'root-folder') as IconName,
            hint: `${where} · ${activitySummary(sessions, id)}`,
          };
        }),
        { label: 'Open another project…', value: '__home', icon: 'add' as IconName, hint: 'Keeps this one active' },
      ],
    });
    if (!choice || choice === pid) return;
    useActiveWork.getState().add(pid);
    if (choice === '__home') navigation.popTo('Home');
    else navigation.dispatch(StackActions.replace('Workspace', { projectId: choice }));
  }, [pid, navigation]);

  // Auto-save on focus change: leaving a view or the app.
  const prevView = useRef(view);
  useEffect(() => {
    if (prevView.current === 'editor' && view !== 'editor') onFocusChange(pid);
    prevView.current = view;
  }, [view, pid]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', st => {
      if (st !== 'active') onFocusChange(pid);
    });
    return () => sub.remove();
  }, [pid]);

  // Android back: close the current view first, then leave (asking about unsaved files).
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      const v = useWorkspace.getState().view;
      if (v !== 'explorer' && v !== 'editor') {
        useWorkspace.getState().setView(useEditor.getState().byProject[pid]?.active ? 'editor' : 'explorer');
        return true;
      }
      if (v === 'editor') {
        useWorkspace.getState().setView('explorer');
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [pid]);

  useEffect(
    () =>
      navigation.addListener('beforeRemove', e => {
        if (!dirtyCount) return;
        e.preventDefault();
        void dialog
          .sheet({
            title: `${plural(dirtyCount, 'unsaved file')}. They are kept on this phone either way.`,
            actions: [
              { label: 'Save all and leave', value: 'save', icon: 'save-all' },
              { label: 'Leave (keep drafts)', value: 'leave', icon: 'arrow-left' },
              { label: 'Stay', value: 'stay', icon: 'close' },
            ],
          })
          .then(async choice => {
            if (choice === 'save') await saveAll(pid);
            if (choice === 'save' || choice === 'leave') navigation.dispatch(e.data.action);
          });
      }),
    [navigation, dirtyCount, pid],
  );

  const menu = useCallback(async () => {
    if (!project) return;
    const connected = conn.status === 'connected';
    const choice = await dialog.sheet({
      title: `${project.name} — ${connection?.name ?? ''}`,
      actions: [
        isActive
          ? { label: 'Open another project (this stays active)', value: 'keep', icon: 'add', hint: 'Claude and terminals here keep running' }
          : { label: 'Keep active & open another', value: 'keep', icon: 'pinned', hint: 'Adds this to Active work; Claude and terminals keep running' },
        ...(otherActive.length
          ? [{ label: `Switch active work… (${otherActive.length + (isActive ? 1 : 0)})`, value: 'switch', icon: 'arrow-swap' as IconName }]
          : []),
        ...(isActive ? [{ label: 'Remove from Active work', value: 'unkeep', icon: 'pinned-dirty' as IconName, hint: 'Terminals are not closed' }] : []),
        { label: 'Save all', value: 'saveAll', icon: 'save-all' },
        { label: 'Switch project', value: 'home', icon: 'folder-library' },
        connected ? { label: 'Disconnect', value: 'disconnect', icon: 'debug-disconnect' } : { label: 'Reconnect', value: 'connect', icon: 'plug' },
        { label: 'Settings', value: 'settings', icon: 'settings-gear' },
      ],
    });
    try {
      if (choice === 'keep') {
        useActiveWork.getState().add(pid);
        toast(`${project.name} stays active: its terminals keep running`, 'success');
        navigation.popTo('Home');
      }
      if (choice === 'switch') await switcher();
      if (choice === 'unkeep') useActiveWork.getState().remove(pid);
      if (choice === 'saveAll') await saveAll(pid);
      if (choice === 'home') navigation.popTo('Home');
      if (choice === 'disconnect') await disconnect(project.connectionId);
      if (choice === 'connect') await connect(project.connectionId);
      if (choice === 'settings') navigation.navigate('Settings');
    } catch (e) {
      toast(describeError(e), 'error');
    }
  }, [project, conn.status, connection, pid, navigation, isActive, otherActive.length, switcher]);

  if (!project) {
    return (
      <View style={s.screen}>
        <Banner kind="error" text="This project no longer exists." action={<Button title="Home" compact onPress={() => navigation.popTo('Home')} />} />
      </View>
    );
  }

  const keyboardOpen = keyboard > 0;
  const statusText =
    conn.status === 'connected' ? connection?.host : conn.status === 'error' ? 'Disconnected' : conn.status === 'idle' ? 'Not connected' : conn.status === 'reconnecting' ? 'Reconnecting…' : 'Connecting…';

  const panel = (v: WorkspaceView, visible: boolean) => {
    if (!mounted.includes(v) && !visible) return null;
    const style = [s.panel, !visible && s.hidden];
    switch (v) {
      case 'explorer':
        return <View key={v} style={style}><ExplorerPanel pid={pid} /></View>;
      case 'editor':
        return <View key={v} style={style}><EditorPanel pid={pid} visible={visible} /></View>;
      case 'search':
        return <View key={v} style={style}><SearchPanel pid={pid} /></View>;
      case 'git':
        return <View key={v} style={style}><GitPanel pid={pid} visible={visible} /></View>;
      case 'terminal':
        return <View key={v} style={style}><TerminalPanel pid={pid} visible={visible} /></View>;
      case 'claude':
        return <View key={v} style={style}><ClaudePanel pid={pid} visible={visible} /></View>;
    }
  };

  const mainView: WorkspaceView = wide && SIDE.includes(view) ? 'editor' : view;
  const sideView = wide ? lastSide.current : null;

  return (
    <View ref={root} style={[s.screen, { paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right, paddingBottom: keyboardOpen ? keyboard : rail ? insets.bottom : 0 }]}>
      <View style={s.topBar}>
        <IconButton icon="arrow-left" label="Projects" onPress={() => navigation.popTo('Home')} />
        <Pressable style={s.titleBox} onPress={menu} accessibilityRole="button" accessibilityLabel="Project menu">
          <Text style={s.title} numberOfLines={1}>
            {project.name}
          </Text>
          <View style={s.subRow}>
            <StatusDot status={conn.status} size={7} />
            <Text style={s.sub} numberOfLines={1}>
              {statusText}
            </Text>
          </View>
        </Pressable>
        {dirtyCount ? (
          <Pressable style={s.unsaved} onPress={() => saveAll(pid)} accessibilityRole="button" accessibilityLabel={`Save ${dirtyCount} unsaved files`}>
            <Icon name="circle-filled" size={10} color={c.warning} />
            <Text style={s.unsavedText}>{dirtyCount} unsaved</Text>
          </Pressable>
        ) : null}
        {otherActive.length ? (
          <Pressable style={s.switchChip} onPress={switcher} accessibilityRole="button" accessibilityLabel={`Active work: ${otherActive.length + 1} projects`}>
            <Icon name="arrow-swap" size={16} color={c.accent} />
            <Text style={s.switchText}>{otherActive.length + (isActive ? 1 : 0)}</Text>
          </Pressable>
        ) : null}
        <IconButton icon="ellipsis" label="Project menu" onPress={menu} />
      </View>
      {conn.status === 'error' ? (
        <Banner kind="error" text={conn.error ?? 'Disconnected'} action={<Button title="Reconnect" compact onPress={() => connect(project.connectionId).catch(e => toast(describeError(e), 'error'))} />} />
      ) : null}

      <View style={s.body}>
        {rail ? (
          <View style={s.activityBar}>
            {NAV.map(n => (
              <IconButton
                key={n.view}
                icon={n.icon}
                label={n.label}
                size={22}
                active={view === n.view || (wide && n.view === 'editor' && SIDE.includes(view))}
                color={view === n.view ? c.statusBarText : c.textFaint}
                badge={n.view === 'terminal' ? runningSessions : n.view === 'editor' ? dirtyCount : undefined}
                onPress={() => useWorkspace.getState().setView(n.view)}
                style={view === n.view ? s.activityActive : undefined}
              />
            ))}
          </View>
        ) : null}
        {wide && sideView && SIDE.includes(view) ? (
          <View style={s.side}>{SIDE.map(v => panel(v, v === sideView))}</View>
        ) : null}
        <View style={s.main}>
          {(wide ? (['editor', 'terminal', 'claude'] as WorkspaceView[]) : NAV.map(n => n.view)).map(v => panel(v, v === mainView))}
        </View>
      </View>

      {!rail && !keyboardOpen ? (
        <View style={[s.bottomNav, { paddingBottom: insets.bottom }]}>
          {NAV.map(n => {
            const active = view === n.view;
            const badge = n.view === 'terminal' ? runningSessions : n.view === 'editor' ? dirtyCount : 0;
            return (
              <Pressable
                key={n.view}
                style={s.navItem}
                onPress={() => {
                  if (n.view !== 'editor') Keyboard.dismiss();
                  useWorkspace.getState().setView(n.view);
                }}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                accessibilityLabel={n.label}>
                <View>
                  <Icon name={n.icon} size={22} color={active ? c.accent : c.textMuted} />
                  {badge ? <View style={s.navBadge}><Text style={s.navBadgeText}>{badge}</Text></View> : null}
                </View>
                <Text style={[s.navLabel, active && { color: c.accent }]}>{n.label}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = ({ c }: Theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    topBar: { flexDirection: 'row', alignItems: 'center', height: 52, backgroundColor: c.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border },
    titleBox: { flex: 1, justifyContent: 'center', minHeight: 44 },
    title: { color: c.text, fontSize: font.md, fontWeight: '700' },
    subRow: { flexDirection: 'row', alignItems: 'center' },
    sub: { color: c.textMuted, fontSize: font.xs, flexShrink: 1 },
    unsaved: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: spacing.sm, minHeight: 44 },
    unsavedText: { color: c.warning, fontSize: font.xs, fontWeight: '600' },
    switchChip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: spacing.sm, height: 32, borderRadius: 16, borderWidth: 1, borderColor: c.border },
    switchText: { color: c.accent, fontSize: font.sm, fontWeight: '700' },
    body: { flex: 1, flexDirection: 'row' },
    activityBar: { width: 52, backgroundColor: c.activityBar, alignItems: 'center', paddingTop: spacing.xs, gap: 2 },
    activityActive: { borderLeftWidth: 2, borderLeftColor: c.statusBarText, borderRadius: 0 },
    side: { width: 320, backgroundColor: c.sidebar, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: c.border },
    main: { flex: 1 },
    panel: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: c.bg },
    hidden: { display: 'none' },
    bottomNav: { flexDirection: 'row', backgroundColor: c.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border },
    navItem: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 6, minHeight: 56 },
    navLabel: { color: c.textMuted, fontSize: 10, marginTop: 2 },
    navBadge: { position: 'absolute', top: -4, right: -10, minWidth: 16, height: 16, borderRadius: 8, backgroundColor: c.accent, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 3 },
    navBadgeText: { color: c.accentText, fontSize: 9, fontWeight: '700' },
  });
