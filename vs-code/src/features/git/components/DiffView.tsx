import React, { memo, useMemo } from 'react';
import { FlatList, ScrollView, StyleSheet, Text, View } from 'react-native';
import { font, spacing, useStyles, useTheme, type Theme } from '../../../theme';

interface Line {
  kind: 'add' | 'del' | 'hunk' | 'meta' | 'ctx';
  text: string;
  oldNo?: number;
  newNo?: number;
}

/** Unified diff → numbered lines. */
export function parseDiff(diff: string): Line[] {
  const out: Line[] = [];
  let oldNo = 0;
  let newNo = 0;
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('@@')) {
      const m = /@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(raw);
      if (m) {
        oldNo = Number(m[1]);
        newNo = Number(m[2]);
      }
      out.push({ kind: 'hunk', text: raw });
    } else if (raw.startsWith('diff ') || raw.startsWith('index ') || raw.startsWith('--- ') || raw.startsWith('+++ ') || raw.startsWith('new file') || raw.startsWith('deleted file') || raw.startsWith('similarity') || raw.startsWith('rename ') || raw.startsWith('Binary')) {
      out.push({ kind: 'meta', text: raw });
    } else if (raw.startsWith('+')) out.push({ kind: 'add', text: raw.slice(1), newNo: newNo++ });
    else if (raw.startsWith('-')) out.push({ kind: 'del', text: raw.slice(1), oldNo: oldNo++ });
    else if (raw.startsWith('\\')) out.push({ kind: 'meta', text: raw });
    else if (raw.length || out.length) out.push({ kind: 'ctx', text: raw.slice(1), oldNo: oldNo++, newNo: newNo++ });
  }
  return out;
}

/** Read-only unified diff, virtualised, horizontally scrollable. */
export function DiffView({ diff }: { diff: string }) {
  const s = useStyles(makeStyles);
  const lines = useMemo(() => parseDiff(diff), [diff]);
  if (!diff.trim()) return <Text style={s.empty}>No differences</Text>;
  return (
    <ScrollView horizontal style={s.flex} contentContainerStyle={s.wide}>
      <FlatList
        data={lines}
        keyExtractor={(_, i) => String(i)}
        renderItem={({ item }) => <DiffLine line={item} />}
        initialNumToRender={60}
        windowSize={15}
      />
    </ScrollView>
  );
}

const DiffLine = memo(function DiffLine({ line }: { line: Line }) {
  const s = useStyles(makeStyles);
  const { c } = useTheme();
  const bg = line.kind === 'add' ? 'rgba(46,160,67,0.22)' : line.kind === 'del' ? 'rgba(248,81,73,0.22)' : line.kind === 'hunk' ? c.accentSoft : 'transparent';
  return (
    <View style={[s.line, { backgroundColor: bg }]}>
      <Text style={s.no}>{line.oldNo ?? ''}</Text>
      <Text style={s.no}>{line.newNo ?? ''}</Text>
      <Text style={[s.sign, { color: line.kind === 'add' ? c.success : line.kind === 'del' ? c.danger : c.textFaint }]}>
        {line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ' '}
      </Text>
      <Text style={[s.code, (line.kind === 'meta' || line.kind === 'hunk') && { color: c.textMuted }]}>{line.text || ' '}</Text>
    </View>
  );
});

const makeStyles = ({ c }: Theme) =>
  StyleSheet.create({
    flex: { flex: 1, backgroundColor: c.bg },
    wide: { minWidth: '100%' },
    line: { flexDirection: 'row', minHeight: 20, alignItems: 'flex-start' },
    no: { width: 40, color: c.textFaint, fontFamily: font.mono, fontSize: font.xs, textAlign: 'right', paddingRight: 4, paddingTop: 2 },
    sign: { width: 16, fontFamily: font.mono, fontSize: font.sm, textAlign: 'center' },
    code: { color: c.text, fontFamily: font.mono, fontSize: font.sm, paddingRight: spacing.lg },
    empty: { color: c.textMuted, padding: spacing.xl, textAlign: 'center' },
  });
