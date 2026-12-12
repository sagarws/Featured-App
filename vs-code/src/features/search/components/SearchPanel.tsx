import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, SectionList, StyleSheet, Text, TextInput, View } from 'react-native';
import { WorkspaceFs } from '../../../services/workspace/fs';
import { basename, dirname, join } from '../../../services/remote/paths';
import { hostFor } from '../../../services/host';
import { replaceInText, type SearchFileResult } from '../../../services/remote/search';
import { describeError } from '../../../services/ssh';
import { Banner, Button, IconButton } from '../../../shared/components/controls';
import { dialog, toast } from '../../../shared/components/dialogs';
import { Icon } from '../../../shared/components/Icon';
import { font, spacing, useStyles, useTheme, type Theme } from '../../../theme';
import { useConnStatus } from '../../connections/store';
import { iconFor } from '../../editor/languages';
import { checkExternalChange, openFile } from '../../editor/service';
import { fileKey, useEditor } from '../../editor/store';
import { useProject } from '../../projects/store';
import { useSettings } from '../../settings/store';
import { useWorkspace } from '../../workspace/store';
import { plural } from '../../../shared/utils/plural';

const MAX_RESULTS = 2000;

export function SearchPanel({ pid }: { pid: string }) {
  const s = useStyles(makeStyles);
  const { c } = useTheme();
  const project = useProject(pid);
  const conn = useConnStatus(project?.connectionId);
  const excludes = useSettings(st => st.excludes);
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [showReplace, setShowReplace] = useState(false);
  const [caseSensitive, setCase] = useState(false);
  const [wholeWord, setWord] = useState(false);
  const [regex, setRegex] = useState(false);
  const [results, setResults] = useState<SearchFileResult[]>([]);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const [tick, setTick] = useState(0);

  const opts = useMemo(() => ({ query, caseSensitive, wholeWord, regex }), [query, caseSensitive, wholeWord, regex]);

  useEffect(() => {
    if (!project || conn.status !== 'connected') return;
    if (query.length < 2) {
      setResults([]);
      setError(null);
      return;
    }
    if (regex) {
      try {
        new RegExp(query);
      } catch {
        setError('Invalid regular expression');
        return;
      }
    }
    const my = ++seq.current;
    const id = setTimeout(async () => {
      setBusy(true);
      try {
        const res = await hostFor(project.connectionId).searchText(project.root, { ...opts, excludes, maxResults: MAX_RESULTS });
        if (my === seq.current) {
          setResults(res);
          setError(null);
        }
      } catch (e) {
        if (my === seq.current) setError(describeError(e));
      } finally {
        if (my === seq.current) setBusy(false);
      }
    }, 450);
    return () => clearTimeout(id);
  }, [opts, excludes, project, conn.status, query.length, regex, query, tick]);

  const total = results.reduce((n, r) => n + r.matches.length, 0);
  const sections = results.map(r => ({ key: r.path, file: r, data: collapsed.has(r.path) ? [] : r.matches }));

  const open = (path: string, line: number) => {
    if (!project) return;
    void openFile(pid, join(project.root, path), { line });
    useWorkspace.getState().setView('editor');
  };

  const replaceAll = async (only?: string) => {
    if (!project) return;
    const files = only ? results.filter(r => r.path === only) : results;
    const meta = useEditor.getState().meta;
    const dirtyOpen = files.filter(f => meta[fileKey(pid, join(project.root, f.path))]?.dirty);
    const count = files.reduce((n, f) => n + f.matches.length, 0);
    const ok = await dialog.confirm({
      title: `Replace ${plural(count, 'match', 'matches')} in ${plural(files.length, 'file')}?`,
      message: `"${query}" → "${replacement}"${dirtyOpen.length ? `\n\nSkipped (unsaved edits open): ${dirtyOpen.map(f => f.path).join(', ')}` : ''}\n\nFiles are changed on the server. Use git to review or undo.`,
      confirmText: 'Replace',
      destructive: true,
    });
    if (!ok) return;
    const fs = new WorkspaceFs(project.connectionId, project.root);
    let changed = 0;
    const failed: string[] = [];
    setBusy(true);
    for (const f of files) {
      if (dirtyOpen.includes(f)) continue;
      const abs = join(project.root, f.path);
      try {
        const r = await fs.read(abs, useSettings.getState().maxEditorBytes);
        if (r.binary) continue;
        const out = replaceInText(r.content, opts, replacement);
        if (out.count) {
          await fs.write(abs, out.text, r.mtime);
          changed += out.count;
          void checkExternalChange(pid, abs);
        }
      } catch (e) {
        failed.push(`${f.path}: ${describeError(e)}`);
      }
    }
    setBusy(false);
    toast(`Replaced ${plural(changed, 'occurrence')}${failed.length ? `, ${plural(failed.length, 'file')} failed` : ''}`, failed.length ? 'error' : 'success');
    setTick(t => t + 1); // search again to show what is left
  };

  if (!project) return null;

  return (
    <View style={s.flex}>
      <View style={s.form}>
        <View style={s.row}>
          <IconButton icon={showReplace ? 'chevron-down' : 'chevron-right'} label="Toggle replace" size={16} onPress={() => setShowReplace(v => !v)} />
          <View style={s.inputBox}>
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search"
              placeholderTextColor={c.textFaint}
              style={s.input}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
            />
            <Toggle icon="case-sensitive" label="Match case" on={caseSensitive} onPress={() => setCase(v => !v)} />
            <Toggle icon="whole-word" label="Whole word" on={wholeWord} onPress={() => setWord(v => !v)} />
            <Toggle icon="regex" label="Regular expression" on={regex} onPress={() => setRegex(v => !v)} />
          </View>
        </View>
        {showReplace ? (
          <View style={s.row}>
            <View style={s.spacer} />
            <View style={s.inputBox}>
              <TextInput
                value={replacement}
                onChangeText={setReplacement}
                placeholder="Replace"
                placeholderTextColor={c.textFaint}
                style={s.input}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <IconButton icon="replace-all" label="Replace all" size={18} disabled={!results.length || busy} onPress={() => replaceAll()} />
            </View>
          </View>
        ) : null}
        <Text style={s.summary}>
          {busy ? 'Searching…' : query.length >= 2 ? `${total}${total >= MAX_RESULTS ? '+' : ''} matching line${total === 1 ? '' : 's'} in ${plural(results.length, 'file')}` : 'Type at least 2 characters'}
          {excludes.length ? ` · excluding ${excludes.slice(0, 3).join(', ')}${excludes.length > 3 ? '…' : ''}` : ''}
        </Text>
      </View>
      {error ? <Banner kind="error" text={error} /> : null}
      <SectionList
        sections={sections}
        keyExtractor={(m, i) => `${m.line}-${i}`}
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={40}
        renderSectionHeader={({ section }) => (
          <Pressable
            style={s.fileRow}
            onPress={() =>
              setCollapsed(prev => {
                const next = new Set(prev);
                if (next.has(section.key)) next.delete(section.key);
                else next.add(section.key);
                return next;
              })
            }
            onLongPress={() => showReplace && replaceAll(section.key)}>
            <Icon name={collapsed.has(section.key) ? 'chevron-right' : 'chevron-down'} size={14} color={c.textMuted} />
            <Icon name={iconFor(section.key).icon} size={14} color={c.textMuted} />
            <Text style={s.fileName} numberOfLines={1}>
              {basename(section.key)}
            </Text>
            <Text style={s.fileDir} numberOfLines={1}>
              {dirname(section.key) === '.' ? '' : dirname(section.key)}
            </Text>
            <Text style={s.count}>{section.file.matches.length}</Text>
          </Pressable>
        )}
        renderItem={({ item, section }) => (
          <Pressable style={({ pressed }) => [s.matchRow, pressed && { backgroundColor: c.surfaceAlt }]} onPress={() => open(section.key, item.line)}>
            <Text style={s.lineNo}>{item.line}</Text>
            <Highlighted text={item.text.trim()} query={query} caseSensitive={caseSensitive} regex={regex} />
          </Pressable>
        )}
      />
      {showReplace && results.length ? (
        <View style={s.footer}>
          <Button title={`Replace all (${total})`} icon="replace-all" variant="danger" busy={busy} onPress={() => replaceAll()} />
        </View>
      ) : null}
    </View>
  );
}

function Toggle({ icon, label, on, onPress }: { icon: 'case-sensitive' | 'whole-word' | 'regex'; label: string; on: boolean; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <IconButton
      icon={icon}
      label={label}
      size={18}
      color={on ? c.accentText : c.textMuted}
      style={on ? { backgroundColor: c.accent, width: 34, height: 34 } : { width: 34, height: 34 }}
      onPress={onPress}
      accessibilityState={{ selected: on }}
    />
  );
}

function Highlighted({ text, query, caseSensitive, regex }: { text: string; query: string; caseSensitive: boolean; regex: boolean }) {
  const s = useStyles(makeStyles);
  const parts = useMemo(() => {
    try {
      const re = new RegExp(regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseSensitive ? 'g' : 'gi');
      const out: { t: string; hit: boolean }[] = [];
      let last = 0;
      for (const m of text.matchAll(re)) {
        if (m.index === undefined || !m[0]) break;
        out.push({ t: text.slice(last, m.index), hit: false }, { t: m[0], hit: true });
        last = m.index + m[0].length;
      }
      out.push({ t: text.slice(last), hit: false });
      return out;
    } catch {
      return [{ t: text, hit: false }];
    }
  }, [text, query, caseSensitive, regex]);
  return (
    <Text style={s.matchText} numberOfLines={1}>
      {parts.map((p, i) => (
        <Text key={i} style={p.hit ? s.hit : undefined}>
          {p.t}
        </Text>
      ))}
    </Text>
  );
}

const makeStyles = ({ c }: Theme) =>
  StyleSheet.create({
    flex: { flex: 1 },
    form: { backgroundColor: c.sidebar, paddingVertical: spacing.xs, paddingRight: spacing.sm },
    row: { flexDirection: 'row', alignItems: 'center' },
    spacer: { width: 44 },
    inputBox: { flex: 1, flexDirection: 'row', alignItems: 'center', backgroundColor: c.bg, borderWidth: 1, borderColor: c.border, borderRadius: 6, marginVertical: 3, paddingRight: 2 },
    input: { flex: 1, color: c.text, fontSize: font.md, minHeight: 40, paddingHorizontal: spacing.sm },
    summary: { color: c.textMuted, fontSize: font.xs, paddingLeft: 44, paddingTop: spacing.xxs },
    fileRow: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, paddingHorizontal: spacing.sm, backgroundColor: c.bg },
    fileName: { color: c.text, fontSize: font.md, fontWeight: '600', flexShrink: 0, maxWidth: '55%' },
    fileDir: { flex: 1, color: c.textMuted, fontSize: font.xs },
    count: { color: c.textMuted, fontSize: font.xs, backgroundColor: c.surfaceAlt, borderRadius: 8, paddingHorizontal: 6, overflow: 'hidden' },
    matchRow: { flexDirection: 'row', alignItems: 'center', minHeight: 40, paddingLeft: 34, paddingRight: spacing.md, gap: spacing.sm },
    lineNo: { color: c.textFaint, fontSize: font.xs, fontFamily: font.mono, minWidth: 28, textAlign: 'right' },
    matchText: { flex: 1, color: c.text, fontSize: font.sm, fontFamily: font.mono },
    hit: { backgroundColor: 'rgba(234,92,0,0.35)', color: c.text },
    footer: { padding: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border },
  });
