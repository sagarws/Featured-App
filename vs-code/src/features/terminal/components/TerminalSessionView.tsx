import Clipboard from '@react-native-clipboard/clipboard';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Banner, Button, IconButton } from '../../../shared/components/controls';
import { dialog, toast } from '../../../shared/components/dialogs';
import { dark, font, light, spacing, useStyles, useTheme, type Theme } from '../../../theme';
import { useSettings } from '../../settings/store';
import { applyMods, arrowKey, NO_MODS, pasteInput, promptInput, type Arrow, type Mods } from '../keys';
import { termOutput } from '../output';
import { onTerminalNote, reconnectSession, resize, restart, writeInput } from '../service';
import { useTerminals } from '../store';
import { TerminalView, type TerminalViewHandle } from './TerminalView';

/** One live terminal: xterm view, key bar, optional prompt box. */
export function TerminalSessionView({ sessionId, visible }: { sessionId: string; visible: boolean }) {
  const s = useStyles(makeStyles);
  const theme = useTheme();
  const { c } = theme;
  const session = useTerminals(st => st.sessions.find(x => x.id === sessionId));
  const fontSize = useSettings(st => st.terminalFontSize);
  const termTheme = useSettings(st => st.terminalTheme);
  const view = useRef<TerminalViewHandle>(null);
  const ready = useRef(false);
  const [mods, setMods] = useState<Mods>(NO_MODS);
  const [bracketed, setBracketed] = useState(false);
  const [selection, setSelection] = useState('');
  const [away, setAway] = useState(false);
  const [showInput, setShowInput] = useState(session?.kind === 'claude');
  const [prompt, setPrompt] = useState('');
  const modsRef = useRef(mods);
  modsRef.current = mods;

  const palette = termTheme === 'dark' ? dark : termTheme === 'light' ? light : c;
  const colors = { bg: palette.terminalBg, fg: palette.terminalFg, cursor: palette.terminalFg, selection: palette.selection };

  useEffect(() => {
    const offData = termOutput.subscribe(sessionId, chunk => {
      if (ready.current) view.current?.write(chunk);
    });
    const offNote = onTerminalNote((id, text) => {
      if (id !== sessionId || !ready.current) return;
      if (text) view.current?.ended(text);
      else view.current?.reset('');
    });
    return () => {
      offData();
      offNote();
    };
  }, [sessionId]);

  useEffect(() => {
    if (ready.current) view.current?.setTheme(colors);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [colors.bg, colors.fg]);

  useEffect(() => {
    if (ready.current) view.current?.setFontSize(fontSize);
  }, [fontSize]);

  useEffect(() => {
    if (visible && ready.current) setTimeout(() => view.current?.focus(), 50);
  }, [visible]);

  const onReady = useCallback(() => {
    ready.current = true;
    view.current?.setTheme(colors);
    view.current?.setFontSize(useSettings.getState().terminalFontSize);
    view.current?.reset(termOutput.get(sessionId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  const send = useCallback(
    (data: string) => {
      if (!writeInput(sessionId, data)) toast('The session is not running', 'error');
    },
    [sessionId],
  );

  const onInput = useCallback(
    (data: string) => {
      const m = modsRef.current;
      if (m.ctrl || m.alt) {
        send(applyMods(data, m));
        setMods(NO_MODS);
      } else send(data);
    },
    [send],
  );

  const key = (seq: string) => {
    send(seq);
    if (mods.ctrl || mods.alt) setMods(NO_MODS);
  };
  const arrow = (d: Arrow) => key(arrowKey(d, mods));

  const confirmSignal = async (label: string, seq: string) => {
    if (session?.kind === 'claude' || (await dialog.confirm({ title: `Send ${label}?`, message: label === 'Ctrl+C' ? 'Interrupts the running program.' : 'Ends input (may close the shell).', confirmText: 'Send' }))) {
      send(seq);
    }
  };

  const paste = async () => {
    const text = await Clipboard.getString();
    if (text) send(pasteInput(text, bracketed));
  };

  const submitPrompt = () => {
    if (!prompt) return send('\r');
    const { body, enter } = promptInput(prompt, bracketed);
    send(body);
    if (enter) setTimeout(() => send('\r'), 30);
    setPrompt('');
  };

  if (!session) return null;
  const banner =
    session.status === 'disconnected'
      ? { kind: 'warning' as const, text: session.tmux ? 'Disconnected. The session is still running on the server (tmux).' : 'Disconnected.', action: 'Reconnect' }
      : session.status === 'error'
      ? { kind: 'error' as const, text: session.error ?? 'The session failed.', action: 'Retry' }
      : session.status === 'exited'
      ? { kind: 'info' as const, text: `Session ended${session.exitCode !== undefined && session.exitCode >= 0 ? ` (exit ${session.exitCode})` : ''}.`, action: 'Restart' }
      : null;

  return (
    <View style={s.flex}>
      {banner ? (
        <Banner
          kind={banner.kind}
          text={banner.text}
          action={
            <Button
              title={banner.action}
              compact
              variant="secondary"
              onPress={() => (session.status === 'disconnected' ? reconnectSession(sessionId) : restart(sessionId))}
            />
          }
        />
      ) : null}
      {selection ? (
        <View style={s.selBar}>
          <Text style={s.selText} numberOfLines={1}>
            {selection.length} characters selected
          </Text>
          <Button title="Copy" icon="copy" compact onPress={() => { Clipboard.setString(selection); toast('Copied'); view.current?.clearSelection(); }} />
          <Button title="To input" compact variant="secondary" onPress={() => { setShowInput(true); setPrompt(p => p + selection); view.current?.clearSelection(); }} />
          <IconButton icon="list-selection" label="Select all" onPress={() => view.current?.selectAll()} />
          <IconButton icon="close" label="Clear selection" onPress={() => view.current?.clearSelection()} />
        </View>
      ) : null}
      <View style={[s.flex, { backgroundColor: colors.bg }]}>
        <TerminalView
          ref={view}
          onReady={onReady}
          onInput={onInput}
          onFit={(cols, rows) => resize(sessionId, cols, rows)}
          onModes={m => setBracketed(m.bracketedPaste)}
          onZoom={size => useSettings.getState().update({ terminalFontSize: size })}
          onAway={setAway}
          onSelection={setSelection}
        />
        {away ? (
          <Pressable style={s.latest} onPress={() => view.current?.toBottom()} accessibilityRole="button">
            <Text style={s.latestText}>↓ Latest</Text>
          </Pressable>
        ) : null}
      </View>
      {showInput ? (
        <View style={s.inputRow}>
          <TextInput
            value={prompt}
            onChangeText={setPrompt}
            placeholder={session.kind === 'claude' ? 'Message Claude… (Send = Enter)' : 'Command… (Send = Enter)'}
            placeholderTextColor={c.textFaint}
            style={s.input}
            multiline
            autoCapitalize="none"
            autoCorrect={session.kind === 'claude'}
          />
          <IconButton icon="send" label="Send" color={c.accent} onPress={submitPrompt} />
        </View>
      ) : null}
      <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} style={s.keys} contentContainerStyle={s.keysContent}>
        <IconButton icon="keyboard" label="Keyboard" onPress={() => view.current?.focus()} />
        <IconButton icon="edit" label="Toggle input box" active={showInput} onPress={() => setShowInput(v => !v)} />
        <Key label="Esc" onPress={() => key('\x1b')} />
        <Key label="Tab" onPress={() => key('\t')} />
        <Key label="Ctrl" active={mods.ctrl} onPress={() => setMods(m => ({ ...m, ctrl: !m.ctrl }))} />
        <Key label="Alt" active={mods.alt} onPress={() => setMods(m => ({ ...m, alt: !m.alt }))} />
        <IconButton icon="arrow-up" label="Up" onPress={() => arrow('up')} />
        <IconButton icon="arrow-down" label="Down" onPress={() => arrow('down')} />
        <IconButton icon="arrow-left" label="Left" onPress={() => arrow('left')} />
        <IconButton icon="arrow-right" label="Right" onPress={() => arrow('right')} />
        <Key label="⏎" onPress={() => key('\r')} />
        <Key label="^C" onPress={() => confirmSignal('Ctrl+C', '\x03')} />
        <Key label="^D" onPress={() => confirmSignal('Ctrl+D', '\x04')} />
        {session.kind === 'claude' ? (
          <>
            <Key label="1" onPress={() => key('1')} />
            <Key label="2" onPress={() => key('2')} />
            <Key label="3" onPress={() => key('3')} />
            <Key label="⇧Tab" onPress={() => key('\x1b[Z')} />
          </>
        ) : null}
        <IconButton icon="clippy" label="Paste" onPress={paste} />
        {['|', '~', '/', '-', '_', '$', '>', '&', '*'].map(ch => (
          <Key key={ch} label={ch} onPress={() => key(ch)} />
        ))}
        <Key label="A−" onPress={() => useSettings.getState().update({ terminalFontSize: Math.max(8, fontSize - 1) })} />
        <Key label="A+" onPress={() => useSettings.getState().update({ terminalFontSize: Math.min(28, fontSize + 1) })} />
      </ScrollView>
    </View>
  );
}

function Key({ label, onPress, active }: { label: string; onPress: () => void; active?: boolean }) {
  const s = useStyles(makeStyles);
  const { c } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [s.key, (active || pressed) && { backgroundColor: active ? c.accent : c.selection }]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}>
      <Text style={[s.keyText, active && { color: c.accentText }]}>{label}</Text>
    </Pressable>
  );
}

const makeStyles = ({ c }: Theme) =>
  StyleSheet.create({
    flex: { flex: 1 },
    selBar: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingLeft: spacing.md, backgroundColor: c.surfaceAlt },
    selText: { flex: 1, color: c.text, fontSize: font.sm },
    latest: { position: 'absolute', right: spacing.md, bottom: spacing.md, backgroundColor: c.accent, borderRadius: 16, paddingHorizontal: spacing.md, paddingVertical: 6 },
    latestText: { color: c.accentText, fontWeight: '700', fontSize: font.sm },
    inputRow: { flexDirection: 'row', alignItems: 'flex-end', backgroundColor: c.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border, paddingLeft: spacing.sm },
    input: { flex: 1, color: c.text, fontSize: font.md, maxHeight: 140, minHeight: 44, paddingVertical: spacing.sm },
    keys: { flexGrow: 0, backgroundColor: c.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border },
    keysContent: { alignItems: 'center', paddingHorizontal: spacing.xs },
    key: { minWidth: 40, height: 38, marginHorizontal: 2, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center', borderRadius: 6, backgroundColor: c.surfaceAlt },
    keyText: { color: c.text, fontSize: font.sm, fontWeight: '600', fontFamily: font.mono },
  });
