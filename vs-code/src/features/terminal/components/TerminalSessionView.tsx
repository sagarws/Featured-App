import Clipboard from '@react-native-clipboard/clipboard';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Banner, Button, IconButton } from '../../../shared/components/controls';
import { dialog, toast } from '../../../shared/components/dialogs';
import { dark, font, light, spacing, useStyles, useTheme, type Theme } from '../../../theme';
import { useSettings } from '../../settings/store';
import { applyMods, arrowKey, NO_MODS, pasteInput, promptInput, type Arrow, type Mods } from '../keys';
import { termOutput } from '../output';
import { fitToPhone, onTerminalNote, reconnectSession, resize, restart, writeInput } from '../service';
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
  const [isReady, setIsReady] = useState(false);
  const inputToggled = useRef(false);
  const [mods, setMods] = useState<Mods>(NO_MODS);
  const [bracketed, setBracketed] = useState(false);
  const [selection, setSelection] = useState('');
  const [away, setAway] = useState(false);
  const [showInput, setShowInput] = useState(session?.kind === 'claude');
  const [prompt, setPrompt] = useState('');
  const modsRef = useRef(mods);
  modsRef.current = mods;
  const isClaude = session?.kind === 'claude' || !!session?.claudeSeen;

  // Draw at the PTY's real size: ours, or the size another screen gave an agent terminal.
  const drawCols = (session?.viaAgent ? session.ptyCols : undefined) ?? session?.cols ?? 80;
  const drawRows = (session?.viaAgent ? session.ptyRows : undefined) ?? session?.rows ?? 24;
  useEffect(() => {
    if (isReady) view.current?.resize(drawCols, drawRows);
  }, [isReady, drawCols, drawRows]);

  // Another screen holds the size only if the difference lasts: every layout change here
  // (keyboard opening on a tap, the key bar) differs for a moment until the computer applies
  // the new size, and showing the bar then made the terminal blink.
  const mismatch =
    !!session?.viaAgent && session.status === 'running' && !!session.ptyCols && (session.ptyCols !== session.cols || session.ptyRows !== session.rows);
  const [sizedElsewhere, setSizedElsewhere] = useState(false);
  useEffect(() => {
    if (!mismatch) {
      setSizedElsewhere(false);
      return;
    }
    const timer = setTimeout(() => setSizedElsewhere(true), 2000);
    return () => clearTimeout(timer);
  }, [mismatch, session?.ptyCols, session?.ptyRows, session?.cols, session?.rows]);

  // A disconnected agent terminal on screen reconnects by itself (at most every 10 s).
  const lastAutoReconnect = useRef(0);
  useEffect(() => {
    if (!visible || session?.status !== 'disconnected' || !session.viaAgent) return;
    if (Date.now() - lastAutoReconnect.current < 10000) return;
    lastAutoReconnect.current = Date.now();
    void reconnectSession(sessionId, true);
  }, [visible, session?.status, session?.viaAgent, sessionId]);

  // Nothing at all from the server several seconds after starting: its shell startup files
  // are probably waiting on something. Say so instead of showing a blank screen.
  const [silent, setSilent] = useState(false);
  useEffect(() => {
    if (session?.status !== 'running' || termOutput.get(sessionId)) {
      setSilent(false);
      return;
    }
    const timer = setTimeout(() => setSilent(!termOutput.get(sessionId)), 6000);
    const off = termOutput.subscribe(sessionId, () => setSilent(false));
    return () => {
      clearTimeout(timer);
      off();
    };
  }, [session?.status, sessionId]);

  // Claude started in a plain terminal: offer the message box once (unless toggled by hand).
  useEffect(() => {
    if (session?.claudeSeen && !inputToggled.current) setShowInput(true);
  }, [session?.claudeSeen]);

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
    setIsReady(true);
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

  // Ctrl+D at a shell prompt logs out: ask first. Ctrl+C is sent at once.
  const sendEof = async () => {
    if (isClaude || (await dialog.confirm({ title: 'Send Ctrl+D?', message: 'Ends input (at a shell prompt this closes the terminal).', confirmText: 'Send' }))) {
      send('\x04');
    }
  };
  const toggleInput = () => {
    inputToggled.current = true;
    setShowInput(v => !v);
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
      {silent && !banner ? (
        <View style={s.sizeBar}>
          <Text style={s.sizeText} numberOfLines={3}>
            No prompt yet. The server's shell startup (~/.zshrc, ~/.zprofile…) may be stuck, and typing waits until it finishes.
          </Text>
          <Button title="Send Ctrl+C" compact variant="secondary" onPress={() => send('\x03')} />
        </View>
      ) : null}
      {sizedElsewhere && !banner ? (
        <View style={s.sizeBar}>
          <Text style={s.sizeText} numberOfLines={2}>
            Sized by another screen ({session.ptyCols}×{session.ptyRows}). Typing here fits it to this phone.
          </Text>
          <Button title="Fit to phone" compact variant="secondary" onPress={() => fitToPhone(sessionId)} />
        </View>
      ) : null}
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
            placeholder={isClaude ? 'Message Claude… (Send = Enter)' : 'Command… (Send = Enter)'}
            placeholderTextColor={c.textFaint}
            style={s.input}
            multiline
            autoCapitalize="none"
            autoCorrect={isClaude}
          />
          <IconButton icon="send" label="Send" color={c.accent} onPress={submitPrompt} />
        </View>
      ) : null}
      <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} style={s.keys} contentContainerStyle={s.keysContent}>
        <IconButton icon="keyboard" label="Keyboard" onPress={() => view.current?.focus()} />
        <IconButton icon="edit" label="Toggle input box" active={showInput} onPress={toggleInput} />
        <Key label="Esc" onPress={() => key('\x1b')} />
        <Key label="Tab" onPress={() => key('\t')} />
        <Key label="⇧Tab" onPress={() => key('\x1b[Z')} />
        <Key label="Ctrl" active={mods.ctrl} onPress={() => setMods(m => ({ ...m, ctrl: !m.ctrl }))} />
        <Key label="Alt" active={mods.alt} onPress={() => setMods(m => ({ ...m, alt: !m.alt }))} />
        <IconButton icon="arrow-up" label="Up" onPress={() => arrow('up')} />
        <IconButton icon="arrow-down" label="Down" onPress={() => arrow('down')} />
        <IconButton icon="arrow-left" label="Left" onPress={() => arrow('left')} />
        <IconButton icon="arrow-right" label="Right" onPress={() => arrow('right')} />
        <Key label="⏎" onPress={() => key('\r')} />
        <Key label="^C" onPress={() => key('\x03')} />
        <Key label="^D" onPress={sendEof} />
        {isClaude ? (
          <>
            <Key label="1" onPress={() => key('1')} />
            <Key label="2" onPress={() => key('2')} />
            <Key label="3" onPress={() => key('3')} />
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
    sizeBar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: 6, backgroundColor: c.surfaceAlt },
    sizeText: { flex: 1, color: c.textMuted, fontSize: font.sm },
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
