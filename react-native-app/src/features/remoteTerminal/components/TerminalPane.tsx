import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Icon } from '@/shared/components';
import { useTheme } from '@/theme';
import type {
  SessionInfo,
  TerminalConnection,
  TerminalHandle,
  TerminalSize,
} from '@/services/remoteTerminal';
import { copyText } from '../services/media';
import { promptInput } from '../utils/keys';
import { TerminalView, type TerminalViewHandle } from './TerminalView';

export interface TerminalPaneHandle {
  /** Raw bytes to the pty; false when they could not be sent. */
  send(data: string): boolean;
  /** Text from the input box, bracketed when the program asked for it. */
  sendPrompt(text: string): boolean;
  focusKeyboard(): void;
  /** Make this phone the active viewer and size the pty to this pane. */
  fit(): void;
}

export interface TerminalPaneProps {
  conn: TerminalConnection | null;
  session: SessionInfo | undefined;
  sessionId: string;
  fontSize: number;
  /** Shown with a title bar when the screen is split. */
  split: boolean;
  active: boolean;
  onActivate: () => void;
  /** Keys typed in the terminal itself (the screen applies Ctrl/Alt). */
  onInput: (data: string) => void;
  onZoom: (size: number) => void;
  /** Selected terminal text, to add to the input box. */
  onUseText: (text: string) => void;
  /** Present on the pane that can be closed. */
  onClose?: () => void;
  testID?: string;
}

/** One live terminal: attaches, follows the pty's size, sends input. */
export const TerminalPane = forwardRef<TerminalPaneHandle, TerminalPaneProps>(
  function TerminalPaneInner(
    {
      conn,
      session,
      sessionId,
      fontSize,
      split,
      active,
      onActivate,
      onInput,
      onZoom,
      onUseText,
      onClose,
      testID,
    },
    ref,
  ) {
    const { t } = useTranslation();
    const { colors, typography, spacing, radius } = useTheme();
    const view = useRef<TerminalViewHandle>(null);
    const handle = useRef<TerminalHandle | null>(null);
    const fitSize = useRef<TerminalSize | null>(null);
    const bracketed = useRef(false);
    const [ready, setReady] = useState(false);
    const [away, setAway] = useState(false);
    const [selection, setSelection] = useState('');
    const [copied, setCopied] = useState(false);

    // Attach once the page and the connection are both there.
    useEffect(() => {
      if (!conn || !ready) return;
      const h = conn.openTerminal(
        sessionId,
        {
          reset: data => view.current?.reset(data),
          write: data => view.current?.write(data),
          ended: msg => view.current?.ended(msg),
        },
        fitSize.current,
      );
      handle.current = h;
      return () => {
        h.close();
        handle.current = null;
      };
    }, [conn, ready, sessionId]);

    // Draw at the pty's real size (the active viewer's).
    useEffect(() => {
      if (session?.cols && session.rows)
        view.current?.resize(session.cols, session.rows);
    }, [session?.cols, session?.rows]);

    useEffect(() => {
      if (ready) view.current?.setFontSize(fontSize);
    }, [ready, fontSize]);

    useEffect(() => {
      if (!copied) return;
      const timer = setTimeout(() => setCopied(false), 1500);
      return () => clearTimeout(timer);
    }, [copied]);

    const clearSelection = () => {
      view.current?.clearSelection();
      setSelection('');
    };

    const send = (data: string) => handle.current?.input(data) ?? false;

    useImperativeHandle(ref, () => ({
      send,
      sendPrompt: text => {
        const { body, enter } = promptInput(text, bracketed.current);
        if (!send(body)) return false;
        if (enter) setTimeout(() => send('\r'), 80);
        return true;
      },
      focusKeyboard: () => view.current?.focus(),
      fit: () => {
        if (fitSize.current) handle.current?.resize(fitSize.current, true);
      },
    }));

    return (
      <View
        style={[
          styles.pane,
          split && styles.splitPane,
          split && {
            borderRadius: radius.md,
            borderColor: active ? colors.primary : colors.border,
          },
        ]}
        testID={testID}
      >
        {split ? (
          <Pressable
            onPress={onActivate}
            style={[
              styles.bar,
              {
                gap: spacing.sm,
                paddingHorizontal: spacing.sm,
                backgroundColor: active ? colors.primarySoft : colors.surface,
              },
            ]}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            accessibilityLabel={session?.name ?? sessionId}
          >
            <Icon
              name={session?.kind === 'claude' ? 'sparkles' : 'monitor'}
              size={14}
              color={active ? colors.primary : colors.textSecondary}
            />
            <Text
              style={[
                typography.caption,
                styles.flex,
                { color: active ? colors.primaryText : colors.textSecondary },
              ]}
              numberOfLines={1}
            >
              {session?.name ?? ''}
              {session?.cwd ? `  ·  ${session.cwd}` : ''}
            </Text>
            {onClose ? (
              <Pressable
                onPress={onClose}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={t('remoteTerminal.terminal.closeSplit')}
                testID={testID ? `${testID}-close` : undefined}
              >
                <Icon name="x" size={16} color={colors.textSecondary} />
              </Pressable>
            ) : null}
          </Pressable>
        ) : null}
        <TerminalView
          ref={view}
          onReady={() => setReady(true)}
          onInput={data => {
            onActivate();
            onInput(data);
          }}
          onFit={(cols, rows) => {
            const prev = fitSize.current;
            if (prev && prev.cols === cols && prev.rows === rows) return;
            fitSize.current = { cols, rows };
            // Passive: applied at once only while this phone is the active
            // viewer (it typed last), e.g. when the keyboard opens.
            handle.current?.resize(fitSize.current);
          }}
          onModes={m => {
            bracketed.current = m.bracketedPaste;
          }}
          onZoom={onZoom}
          onAway={setAway}
          onTouch={onActivate}
          onSelection={text => {
            setSelection(text);
            if (text) onActivate();
          }}
        />
        {selection ? (
          <View
            style={[
              styles.selectionBar,
              split ? styles.selectionBarSplit : styles.selectionBarSingle,
              {
                gap: spacing.xs,
                padding: spacing.xs,
                borderRadius: radius.lg,
                backgroundColor: colors.card,
                borderColor: colors.border,
              },
            ]}
            testID={testID ? `${testID}-selection` : undefined}
          >
            {[
              {
                key: 'copy',
                icon: 'copy' as const,
                label: copied
                  ? t('remoteTerminal.terminal.copied')
                  : t('remoteTerminal.terminal.copy'),
                onPress: () => {
                  void copyText(selection).then(ok => {
                    if (ok) setCopied(true);
                  });
                },
              },
              {
                key: 'input',
                icon: 'type' as const,
                label: t('remoteTerminal.terminal.toInput'),
                onPress: () => {
                  onUseText(selection);
                  clearSelection();
                },
              },
              {
                key: 'all',
                icon: 'textSelect' as const,
                label: t('remoteTerminal.terminal.selectAll'),
                onPress: () => view.current?.selectAll(),
              },
            ].map(a => (
              <Pressable
                key={a.key}
                onPress={a.onPress}
                accessibilityRole="button"
                accessibilityLabel={a.label}
                style={({ pressed }) => [
                  styles.selectionAction,
                  {
                    borderRadius: radius.md,
                    paddingHorizontal: spacing.sm,
                    backgroundColor: pressed
                      ? colors.primarySoft
                      : 'transparent',
                  },
                ]}
                testID={testID ? `${testID}-${a.key}` : undefined}
              >
                <Icon name={a.icon} size={16} color={colors.primary} />
                <Text
                  style={[typography.caption, { color: colors.textPrimary }]}
                >
                  {a.label}
                </Text>
              </Pressable>
            ))}
            <Pressable
              onPress={clearSelection}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={t('remoteTerminal.terminal.clearSelection')}
              style={styles.selectionClose}
              testID={testID ? `${testID}-clear` : undefined}
            >
              <Icon name="x" size={16} color={colors.textSecondary} />
            </Pressable>
          </View>
        ) : null}
        {away ? (
          <Pressable
            onPress={() => {
              view.current?.toBottom();
              setAway(false);
            }}
            accessibilityRole="button"
            accessibilityLabel={t('remoteTerminal.terminal.latest')}
            style={[
              styles.latest,
              { borderRadius: radius.pill, backgroundColor: colors.primary },
            ]}
            testID={testID ? `${testID}-latest` : undefined}
          >
            <Icon name="arrowDown" size={16} color={colors.primaryForeground} />
            <Text
              style={[typography.caption, { color: colors.primaryForeground }]}
            >
              {t('remoteTerminal.terminal.latest')}
            </Text>
          </Pressable>
        ) : null}
      </View>
    );
  },
);

const styles = StyleSheet.create({
  pane: { flex: 1, overflow: 'hidden', backgroundColor: '#0b0d12' },
  splitPane: { borderWidth: 2 },
  flex: { flex: 1 },
  bar: { height: 28, flexDirection: 'row', alignItems: 'center' },
  selectionBar: {
    position: 'absolute',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 6,
  },
  selectionBarSingle: { top: 8 },
  selectionBarSplit: { top: 36 },
  selectionAction: {
    height: 34,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  selectionClose: {
    paddingHorizontal: 6,
    height: 34,
    justifyContent: 'center',
  },
  latest: {
    position: 'absolute',
    right: 12,
    bottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 6,
    elevation: 4,
  },
});
