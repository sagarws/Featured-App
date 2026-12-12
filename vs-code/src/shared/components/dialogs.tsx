import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { create } from 'zustand';
import { font, radius, spacing, touch, useStyles, useTheme, type Theme } from '../../theme';
import { Button, TextField } from './controls';
import { Icon, type IconName } from './Icon';

export interface SheetAction<T> {
  label: string;
  value: T;
  icon?: IconName;
  destructive?: boolean;
  hint?: string;
}

type Dialog =
  | { kind: 'confirm'; title: string; message?: string; confirmText: string; destructive: boolean; resolve: (ok: boolean) => void }
  | {
      kind: 'prompt';
      title: string;
      message?: string;
      initial: string;
      placeholder?: string;
      confirmText: string;
      multiline: boolean;
      /** Masked input (passwords, tokens); no autocomplete or suggestions. */
      secure?: boolean;
      selectBase: boolean;
      validate?: (v: string) => string | null;
      resolve: (v: string | null) => void;
    }
  | { kind: 'sheet'; title?: string; actions: SheetAction<unknown>[]; resolve: (v: unknown) => void };

interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error' | 'success';
}

const useDialogStore = create<{ queue: Dialog[]; toast: Toast | null }>(() => ({ queue: [], toast: null }));

const push = (d: Dialog) => useDialogStore.setState(s => ({ queue: [...s.queue, d] }));
const pop = () => useDialogStore.setState(s => ({ queue: s.queue.slice(1) }));

/** Promise-based dialogs, callable from anywhere (hooks, services, handlers). */
export const dialog = {
  confirm(o: { title: string; message?: string; confirmText?: string; destructive?: boolean }): Promise<boolean> {
    return new Promise(resolve =>
      push({ kind: 'confirm', confirmText: o.confirmText ?? 'OK', destructive: !!o.destructive, ...o, resolve }),
    );
  },
  prompt(o: {
    title: string;
    message?: string;
    initial?: string;
    placeholder?: string;
    confirmText?: string;
    multiline?: boolean;
    secure?: boolean;
    /** Select the name without its extension (rename). */
    selectBase?: boolean;
    validate?: (v: string) => string | null;
  }): Promise<string | null> {
    return new Promise(resolve =>
      push({
        kind: 'prompt',
        initial: o.initial ?? '',
        confirmText: o.confirmText ?? 'OK',
        multiline: !!o.multiline,
        selectBase: !!o.selectBase,
        ...o,
        resolve,
      }),
    );
  },
  sheet<T>(o: { title?: string; actions: SheetAction<T>[] }): Promise<T | null> {
    return new Promise(resolve =>
      push({ kind: 'sheet', title: o.title, actions: o.actions as SheetAction<unknown>[], resolve: resolve as (v: unknown) => void }),
    );
  },
};

let toastId = 0;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
export function toast(text: string, kind: Toast['kind'] = 'info') {
  const id = ++toastId;
  useDialogStore.setState({ toast: { id, text, kind } });
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    if (useDialogStore.getState().toast?.id === id) useDialogStore.setState({ toast: null });
  }, kind === 'error' ? 5000 : 2500);
}

/** Mounted once at the root. */
export function DialogHost() {
  const current = useDialogStore(s => s.queue[0]);
  const t = useDialogStore(s => s.toast);
  return (
    <>
      {current?.kind === 'sheet' ? <SheetView d={current} /> : null}
      {current?.kind === 'confirm' ? <ConfirmView d={current} /> : null}
      {current?.kind === 'prompt' ? <PromptView key={current.title + current.initial} d={current} /> : null}
      {t ? <ToastView toast={t} /> : null}
    </>
  );
}

function ConfirmView({ d }: { d: Extract<Dialog, { kind: 'confirm' }> }) {
  const s = useStyles(makeStyles);
  const done = (ok: boolean) => {
    pop();
    d.resolve(ok);
  };
  return (
    <Modal transparent animationType="fade" onRequestClose={() => done(false)} statusBarTranslucent>
      <Pressable style={s.backdrop} onPress={() => done(false)}>
        <Pressable style={s.card} onPress={() => undefined}>
          <Text style={s.title}>{d.title}</Text>
          {d.message ? (
            <ScrollView style={s.messageScroll}>
              <Text style={s.message}>{d.message}</Text>
            </ScrollView>
          ) : null}
          <View style={s.buttons}>
            <Button title="Cancel" variant="secondary" compact onPress={() => done(false)} />
            <Button title={d.confirmText} variant={d.destructive ? 'danger' : 'primary'} compact onPress={() => done(true)} />
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function PromptView({ d }: { d: Extract<Dialog, { kind: 'prompt' }> }) {
  const s = useStyles(makeStyles);
  const [value, setValue] = useState(d.initial);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<TextInput>(null);
  const dot = d.initial.lastIndexOf('.');
  const selection = d.selectBase && dot > 0 ? { start: 0, end: dot } : { start: 0, end: d.initial.length };
  const [sel, setSel] = useState<{ start: number; end: number } | undefined>(selection);

  useEffect(() => {
    const id = setTimeout(() => input.current?.focus(), 150);
    return () => clearTimeout(id);
  }, []);

  const done = (v: string | null) => {
    if (v !== null && d.validate) {
      const err = d.validate(v);
      if (err) return setError(err);
    }
    pop();
    d.resolve(v);
  };
  return (
    <Modal transparent animationType="fade" onRequestClose={() => done(null)} statusBarTranslucent>
      <KeyboardAvoidingView style={s.flex} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <Pressable style={s.backdrop} onPress={() => done(null)}>
          <Pressable style={s.card} onPress={() => undefined}>
            <Text style={s.title}>{d.title}</Text>
            {d.message ? <Text style={s.message}>{d.message}</Text> : null}
            <TextField
              ref={input}
              value={value}
              onChangeText={v => {
                setValue(v);
                setError(null);
                setSel(undefined);
              }}
              selection={sel}
              placeholder={d.placeholder}
              error={error}
              multiline={d.multiline}
              secureTextEntry={!!d.secure}
              autoComplete={d.secure ? 'off' : undefined}
              importantForAutofill={d.secure ? 'no' : undefined}
              onSubmitEditing={d.multiline ? undefined : () => done(value)}
              returnKeyType="done"
            />
            <View style={s.buttons}>
              <Button title="Cancel" variant="secondary" compact onPress={() => done(null)} />
              <Button title={d.confirmText} compact onPress={() => done(value)} />
            </View>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function SheetView({ d }: { d: Extract<Dialog, { kind: 'sheet' }> }) {
  const { c } = useTheme();
  const s = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const slide = useRef(new Animated.Value(40)).current;
  useEffect(() => {
    Animated.timing(slide, { toValue: 0, duration: 160, useNativeDriver: true }).start();
  }, [slide]);
  const done = (v: unknown) => {
    pop();
    d.resolve(v);
  };
  return (
    <Modal transparent animationType="fade" onRequestClose={() => done(null)} statusBarTranslucent>
      <Pressable style={[s.backdrop, s.sheetBackdrop]} onPress={() => done(null)}>
        <Animated.View style={[s.sheet, { paddingBottom: insets.bottom + spacing.sm, transform: [{ translateY: slide }] }]}>
          <View style={s.grabber} />
          {d.title ? (
            <Text style={s.sheetTitle} numberOfLines={2}>
              {d.title}
            </Text>
          ) : null}
          <ScrollView bounces={false}>
            {d.actions.map((a, i) => (
              <Pressable
                key={`${a.label}-${i}`}
                style={({ pressed }) => [s.sheetRow, pressed && { backgroundColor: c.surfaceAlt }]}
                onPress={() => done(a.value)}
                accessibilityRole="button">
                {a.icon ? <Icon name={a.icon} size={18} color={a.destructive ? c.danger : c.textMuted} /> : null}
                <View style={s.flex}>
                  <Text style={[s.sheetText, a.destructive && { color: c.danger }]}>{a.label}</Text>
                  {a.hint ? <Text style={s.sheetHint}>{a.hint}</Text> : null}
                </View>
              </Pressable>
            ))}
          </ScrollView>
        </Animated.View>
      </Pressable>
    </Modal>
  );
}

function ToastView({ toast: t }: { toast: Toast }) {
  const { c } = useTheme();
  const s = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const color = t.kind === 'error' ? c.danger : t.kind === 'success' ? c.success : c.info;
  return (
    <View pointerEvents="none" style={[s.toastWrap, { bottom: insets.bottom + 72 }]}>
      <View style={[s.toast, { borderLeftColor: color }]}>
        <Text style={s.toastText}>{t.text}</Text>
      </View>
    </View>
  );
}

const makeStyles = ({ c }: Theme) =>
  StyleSheet.create({
    flex: { flex: 1 },
    backdrop: { flex: 1, backgroundColor: c.overlay, justifyContent: 'center', padding: spacing.lg },
    sheetBackdrop: { justifyContent: 'flex-end', padding: 0 },
    card: { backgroundColor: c.surface, borderRadius: radius.lg, padding: spacing.lg, maxWidth: 520, width: '100%', alignSelf: 'center' },
    title: { color: c.text, fontSize: font.lg, fontWeight: '700', marginBottom: spacing.sm },
    messageScroll: { maxHeight: 320 },
    message: { color: c.textMuted, fontSize: font.md, lineHeight: 20, marginBottom: spacing.md },
    buttons: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm, marginTop: spacing.sm },
    sheet: {
      backgroundColor: c.surface,
      borderTopLeftRadius: radius.lg,
      borderTopRightRadius: radius.lg,
      maxHeight: '75%',
      width: '100%',
      maxWidth: 640,
      alignSelf: 'center',
    },
    grabber: { width: 36, height: 4, borderRadius: 2, backgroundColor: c.border, alignSelf: 'center', marginVertical: spacing.sm },
    sheetTitle: { color: c.textMuted, fontSize: font.sm, paddingHorizontal: spacing.lg, paddingBottom: spacing.sm, fontWeight: '600' },
    sheetRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: touch.min + 4, paddingHorizontal: spacing.lg },
    sheetText: { color: c.text, fontSize: font.md },
    sheetHint: { color: c.textMuted, fontSize: font.xs, marginTop: 1 },
    toastWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', paddingHorizontal: spacing.lg },
    toast: {
      backgroundColor: c.surfaceAlt,
      borderRadius: radius.md,
      borderLeftWidth: 3,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
      maxWidth: 520,
      elevation: 6,
    },
    toastText: { color: c.text, fontSize: font.md },
  });
