import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Segmented, SectionHeader, ToggleRow } from '../../../shared/components/controls';
import { dialog } from '../../../shared/components/dialogs';
import { font, radius, spacing, useStyles, useTheme, type Theme } from '../../../theme';
import { useConnections } from '../../connections/store';
import { DEFAULT_SETTINGS, useSettings, type AutoSave, type ThemeMode } from '../store';

export function SettingsScreen() {
  const s = useStyles(makeStyles);
  const st = useSettings();
  const connections = useConnections(x => x.connections);
  const { update } = st;

  const editNumber = async (title: string, value: number, min: number, max: number, apply: (n: number) => void, step = 1) => {
    const v = await dialog.prompt({
      title,
      initial: String(value),
      validate: x => {
        const n = Number(x);
        return Number.isFinite(n) && n >= min && n <= max ? null : `Enter ${min}–${max}`;
      },
    });
    if (v !== null) apply(Math.round(Number(v) / step) * step);
  };

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.content}>
      <SectionHeader title="Appearance" />
      <View style={s.card}>
        <Segmented<ThemeMode>
          value={st.theme}
          onChange={theme => update({ theme })}
          options={[
            { value: 'dark', label: 'Dark' },
            { value: 'light', label: 'Light' },
            { value: 'system', label: 'System' },
          ]}
        />
      </View>

      <SectionHeader title="Editor" />
      <View style={s.card}>
        <Stepper label="Font size" value={st.editorFontSize} min={9} max={28} onChange={v => update({ editorFontSize: v })} />
        <Stepper label="Line height" value={st.editorLineHeight} min={1} max={2.5} step={0.1} format={v => v.toFixed(1)} onChange={v => update({ editorLineHeight: Math.round(v * 10) / 10 })} />
        <Stepper label="Tab size" value={st.tabSize} min={1} max={8} onChange={v => update({ tabSize: v })} />
        <Text style={s.label}>Font family</Text>
        <Segmented
          value={st.editorFontFamily}
          onChange={f => update({ editorFontFamily: f })}
          options={[
            { value: 'monospace', label: 'Monospace' },
            { value: 'serif', label: 'Serif mono' },
            { value: 'sans-serif', label: 'Sans' },
          ]}
        />
        <ToggleRow label="Word wrap" hint={st.wordWrap ? 'Long lines wrap to the screen width' : 'Long lines scroll horizontally'} value={st.wordWrap} onChange={v => update({ wordWrap: v })} />
        <Text style={s.label}>Auto save</Text>
        <Segmented<AutoSave>
          value={st.autoSave}
          onChange={v => update({ autoSave: v })}
          options={[
            { value: 'off', label: 'Off' },
            { value: 'afterDelay', label: 'After delay' },
            { value: 'onFocusChange', label: 'On focus change' },
          ]}
        />
        {st.autoSave === 'afterDelay' ? (
          <Stepper label="Delay (ms)" value={st.autoSaveDelayMs} min={500} max={10000} step={500} onChange={v => update({ autoSaveDelayMs: v })} />
        ) : null}
        <Row
          label="Largest file to open"
          value={`${Math.round(st.maxEditorBytes / 1024 / 1024)} MB`}
          onPress={() => editNumber('Largest file (MB)', st.maxEditorBytes / 1024 / 1024, 1, 10, n => update({ maxEditorBytes: n * 1024 * 1024 }))}
        />
      </View>

      <SectionHeader title="Terminal" />
      <View style={s.card}>
        <Stepper label="Font size" value={st.terminalFontSize} min={8} max={28} onChange={v => update({ terminalFontSize: v })} />
        <Text style={s.label}>Theme</Text>
        <Segmented
          value={st.terminalTheme}
          onChange={v => update({ terminalTheme: v })}
          options={[
            { value: 'match', label: 'Match app' },
            { value: 'dark', label: 'Dark' },
            { value: 'light', label: 'Light' },
          ]}
        />
        <Row
          label="Default shell"
          value={st.defaultShell || 'Login shell ($SHELL)'}
          onPress={async () => {
            const v = await dialog.prompt({ title: 'Default shell', message: 'Path on the server, e.g. /bin/bash or /usr/bin/zsh. Empty = the account login shell.', initial: st.defaultShell, placeholder: '/bin/bash' });
            if (v !== null) update({ defaultShell: v.trim() });
          }}
        />
        <ToggleRow label="Keep sessions alive with tmux" hint="When tmux is installed on the server, terminals and Claude sessions survive disconnects and app restarts." value={st.useTmux} onChange={v => update({ useTmux: v })} />
      </View>

      <SectionHeader title="Files" />
      <View style={s.card}>
        <ToggleRow label="Show hidden files" value={st.showHiddenFiles} onChange={v => update({ showHiddenFiles: v })} />
        <Row
          label="Excluded folders (search)"
          value={st.excludes.join(', ')}
          onPress={async () => {
            const v = await dialog.prompt({ title: 'Excluded folders', message: 'Comma-separated folder names', initial: st.excludes.join(', '), multiline: true });
            if (v !== null) update({ excludes: v.split(',').map(x => x.trim()).filter(Boolean) });
          }}
        />
      </View>

      <SectionHeader title="Connections" />
      <View style={s.card}>
        <Row
          label="Default connection"
          value={connections.find(c => c.id === st.defaultConnectionId)?.name ?? 'None'}
          onPress={async () => {
            const v = await dialog.sheet({
              title: 'Default connection',
              actions: [{ label: 'None', value: '' }, ...connections.map(c => ({ label: c.name, value: c.id, hint: `${c.username}@${c.host}` }))],
            });
            if (v !== null) update({ defaultConnectionId: v || null });
          }}
        />
      </View>

      <SectionHeader title="About" />
      <View style={s.card}>
        <Text style={s.about}>
          MobileCode — a mobile code editor for remote machines over SSH. Icons: Codicons (CC-BY-4.0, Microsoft). Editor: CodeMirror 6. Terminal:
          xterm.js. SSH: sshj + BouncyCastle.
        </Text>
        <Pressable
          onPress={async () => {
            if (await dialog.confirm({ title: 'Reset all settings?', confirmText: 'Reset', destructive: true })) useSettings.setState(DEFAULT_SETTINGS);
          }}>
          <Text style={s.reset}>Reset settings</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

function Stepper({ label, value, min, max, step = 1, format, onChange }: { label: string; value: number; min: number; max: number; step?: number; format?: (v: number) => string; onChange: (v: number) => void }) {
  const s = useStyles(makeStyles);
  const clamp = (v: number) => Math.max(min, Math.min(max, v));
  return (
    <View style={s.row}>
      <Text style={s.rowLabel}>{label}</Text>
      <Pressable style={s.step} onPress={() => onChange(clamp(value - step))} accessibilityLabel={`Decrease ${label}`}>
        <Text style={s.stepText}>−</Text>
      </Pressable>
      <Text style={s.value}>{format ? format(value) : value}</Text>
      <Pressable style={s.step} onPress={() => onChange(clamp(value + step))} accessibilityLabel={`Increase ${label}`}>
        <Text style={s.stepText}>+</Text>
      </Pressable>
    </View>
  );
}

function Row({ label, value, onPress }: { label: string; value: string; onPress: () => void }) {
  const s = useStyles(makeStyles);
  const { c } = useTheme();
  return (
    <Pressable style={({ pressed }) => [s.row, pressed && { backgroundColor: c.surfaceAlt }]} onPress={onPress} accessibilityRole="button">
      <Text style={s.rowLabel}>{label}</Text>
      <Text style={s.rowValue} numberOfLines={2}>
        {value}
      </Text>
    </Pressable>
  );
}

const makeStyles = ({ c }: Theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    content: { paddingBottom: 60, maxWidth: 760, width: '100%', alignSelf: 'center' },
    card: { backgroundColor: c.surface, marginHorizontal: spacing.md, borderRadius: radius.md, padding: spacing.md, gap: spacing.xs },
    label: { color: c.textMuted, fontSize: font.sm, marginTop: spacing.sm, marginBottom: spacing.xs, fontWeight: '600' },
    row: { flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: spacing.sm },
    rowLabel: { flex: 1, color: c.text, fontSize: font.md },
    rowValue: { color: c.textMuted, fontSize: font.sm, maxWidth: '55%', textAlign: 'right' },
    step: { width: 40, height: 40, borderRadius: 20, backgroundColor: c.surfaceAlt, alignItems: 'center', justifyContent: 'center' },
    stepText: { color: c.text, fontSize: 20 },
    value: { color: c.text, fontSize: font.md, minWidth: 44, textAlign: 'center', fontFamily: font.mono },
    about: { color: c.textMuted, fontSize: font.sm, lineHeight: 18 },
    reset: { color: c.danger, fontSize: font.md, paddingVertical: spacing.md },
  });
