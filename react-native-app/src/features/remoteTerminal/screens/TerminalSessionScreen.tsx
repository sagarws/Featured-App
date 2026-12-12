import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  StackActions,
  useNavigation,
  useRoute,
  type RouteProp,
} from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { IconName } from '@/shared/assets';
import { ROUTES } from '@/navigation/routes';
import type { MainStackParamList } from '@/navigation/types';
import { Header, Icon, Notice, StatusPill } from '@/shared/components';
import { useTheme } from '@/theme';
import {
  TerminalPane,
  type TerminalPaneHandle,
} from '../components/TerminalPane';
import {
  useComputer,
  useConnection,
  useTerminalPrefs,
} from '../hooks/useRemoteTerminal';
import { useKeyboardInset } from '../hooks/useKeyboardInset';
import {
  clipboardImage,
  ImageError,
  imagesSupported,
  pickImage,
  type PickedImage,
} from '../services/media';
import { clampFont, remoteTerminalStore } from '../store/remoteTerminal.store';
import { errorText } from '../utils/errors';
import {
  applyMods,
  arrowKey,
  NO_MODS,
  type Arrow,
  type Mods,
} from '../utils/keys';

/**
 * One terminal live (the same pty the IDE shows), or two split one above the
 * other. The key bar and input box go to the selected pane. Typing makes this
 * phone the active viewer, so the pty takes the pane's size.
 */
export default function TerminalSessionScreen() {
  const { t } = useTranslation();
  const { top, bottom } = useSafeAreaInsets();
  const { colors, typography, spacing, radius } = useTheme();
  const navigation = useNavigation();
  const { params } =
    useRoute<RouteProp<MainStackParamList, 'TerminalSession'>>();
  const computer = useComputer(params.computerId);
  const { conn, snapshot } = useConnection(computer);
  const prefs = useTerminalPrefs();

  const [splitId, setSplitId] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const panes = [params.sessionId, ...(splitId ? [splitId] : [])];
  const paneRefs = useRef<(TerminalPaneHandle | null)[]>([]);
  const activeAt = Math.min(activeIndex, panes.length - 1);
  const session = snapshot.sessions.find(s => s.id === panes[activeAt]);

  const [mods, setMods] = useState<Mods>(NO_MODS);
  const modsRef = useRef<Mods>(NO_MODS);
  const [text, setText] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sendingImage, setSendingImage] = useState(false);
  const rootRef = useRef<View>(null);
  const keyboard = useKeyboardInset(rootRef);

  const setModsBoth = (next: Mods) => {
    modsRef.current = next;
    setMods(next);
  };

  const activePane = () => paneRefs.current[activeAt] ?? null;

  const failed = () =>
    setNotice(
      session && session.status !== 'running'
        ? t('remoteTerminal.terminal.endedInput')
        : t('remoteTerminal.terminal.offlineInput'),
    );

  const sendTo = (pane: TerminalPaneHandle | null, data: string) => {
    const ok = pane?.send(data) ?? false;
    if (!ok) failed();
    else if (notice) setNotice(null);
    return ok;
  };

  const key = (data: string) => {
    setModsBoth(NO_MODS);
    sendTo(activePane(), data);
  };

  const arrow = (dir: Arrow) => key(arrowKey(dir, modsRef.current));

  const confirmKey = (message: string, data: string) =>
    Alert.alert(message, undefined, [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('remoteTerminal.terminal.confirm'), onPress: () => key(data) },
    ]);

  const submit = () => {
    if (!text) return;
    if (!(activePane()?.sendPrompt(text) ?? false)) return failed();
    setText('');
  };

  /** Adds text to the input box, separated by a space. */
  const addToInput = (more: string) =>
    setText(prev =>
      prev && !/\s$/.test(prev) ? `${prev} ${more}` : `${prev}${more}`,
    );

  /**
   * Sends an image to the computer (saved there in a private temp folder)
   * and puts its path in the input box: Claude Code reads images by path.
   */
  const attachImage = async (get: () => Promise<PickedImage | null>) => {
    if (!conn || sendingImage) return;
    setSendingImage(true);
    setNotice(null);
    try {
      const image = await get();
      if (!image) return;
      const path = await conn.uploadImage(image.bytes, image.mime);
      addToInput(`${path} `);
    } catch (error) {
      setNotice(
        error instanceof ImageError
          ? t(`remoteTerminal.image.${error.code}`)
          : error instanceof Error
          ? error.message
          : t('common.somethingWentWrong'),
      );
    } finally {
      setSendingImage(false);
    }
  };

  const chooseImage = () =>
    Alert.alert(
      t('remoteTerminal.image.title'),
      t('remoteTerminal.image.hint'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('remoteTerminal.image.paste'),
          onPress: () => {
            void attachImage(async () => {
              const image = await clipboardImage();
              if (!image) setNotice(t('remoteTerminal.image.noClipboard'));
              return image;
            });
          },
        },
        {
          text: t('remoteTerminal.image.choose'),
          onPress: () => {
            void attachImage(pickImage);
          },
        },
      ],
    );

  const font = (step: number) =>
    remoteTerminalStore.updatePrefs({
      fontSize: clampFont(prefs.fontSize + step),
    });

  /** A new shell in the selected terminal's current folder. */
  const newHere = async (): Promise<string | null> => {
    if (!conn || busy || !computer) return null;
    setBusy(true);
    try {
      const s = await conn.createSession({
        kind: 'shell',
        cwd: session?.cwd || undefined,
      });
      remoteTerminalStore.recordFolder(
        computer.id,
        s.cwd || session?.cwd || '',
      );
      return s.id;
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : t('common.somethingWentWrong'),
      );
      return null;
    } finally {
      setBusy(false);
    }
  };

  const openNewHere = async () => {
    const id = await newHere();
    if (id && computer)
      navigation.dispatch(
        StackActions.push(ROUTES.TERMINAL_SESSION, {
          computerId: computer.id,
          sessionId: id,
        }),
      );
  };

  const closeSplit = () => {
    setSplitId(null);
    setActiveIndex(0);
  };

  const toggleSplit = async () => {
    if (splitId) return closeSplit();
    const id = await newHere();
    if (id) {
      setSplitId(id);
      setActiveIndex(1);
    }
  };

  const keyButton = (
    label: string,
    onPress: () => void,
    selected = false,
    a11y?: string,
  ) => (
    <Pressable
      key={label}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      accessibilityState={{ selected }}
      style={({ pressed }) => [
        styles.key,
        {
          borderRadius: radius.md,
          backgroundColor: selected
            ? colors.primary
            : pressed
            ? colors.primarySoft
            : colors.surfaceMuted,
        },
      ]}
    >
      <Text
        style={[
          typography.label,
          { color: selected ? colors.primaryForeground : colors.textPrimary },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );

  const headerButton = (
    icon: IconName,
    label: string,
    onPress: () => void,
    testID: string,
    selected = false,
  ) => (
    <Pressable
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected, disabled: busy }}
      hitSlop={4}
      style={({ pressed }) => [
        styles.headerButton,
        {
          borderRadius: radius.md,
          backgroundColor: selected
            ? colors.primarySoft
            : pressed
            ? colors.surfaceMuted
            : 'transparent',
        },
      ]}
      testID={testID}
    >
      <Icon
        name={icon}
        size={20}
        color={selected ? colors.primary : colors.textPrimary}
      />
    </Pressable>
  );

  const claude = session?.kind === 'claude';
  const offline = snapshot.state !== 'online';

  return (
    <View
      ref={rootRef}
      style={[
        styles.flex,
        {
          backgroundColor: colors.background,
          paddingTop: top,
          paddingBottom: keyboard,
        },
      ]}
    >
      <Header
        label={session?.name ?? t('remoteTerminal.sessions.title')}
        right={
          <View style={[styles.row, styles.headerRow]}>
            {busy ? <ActivityIndicator color={colors.primary} /> : null}
            {claude && session?.claude?.state === 'waiting' ? (
              <StatusPill
                label={t('remoteTerminal.sessions.claudeWaiting')}
                tone="warning"
              />
            ) : null}
            {headerButton(
              'folderPlus',
              t('remoteTerminal.terminal.newHere'),
              () => {
                void openNewHere();
              },
              'terminal-new-here',
            )}
            {headerButton(
              'layers',
              splitId
                ? t('remoteTerminal.terminal.unsplit')
                : t('remoteTerminal.terminal.split'),
              () => {
                void toggleSplit();
              },
              'terminal-split',
              !!splitId,
            )}
            {headerButton(
              'monitor',
              t('remoteTerminal.terminal.fit'),
              () => activePane()?.fit(),
              'terminal-fit',
            )}
          </View>
        }
      />
      {offline && snapshot.error ? (
        <View style={{ padding: spacing.sm }}>
          <Notice
            tone={snapshot.state === 'stopped' ? 'error' : 'warning'}
            message={errorText(t, snapshot.error)}
          />
        </View>
      ) : null}
      {notice ? (
        <View style={{ padding: spacing.sm }}>
          <Notice
            tone="warning"
            message={notice}
            onDismiss={() => setNotice(null)}
          />
        </View>
      ) : null}

      <View
        style={[
          styles.flex,
          splitId ? { gap: spacing.xs, padding: spacing.xs } : null,
        ]}
      >
        {panes.map((id, i) => (
          <TerminalPane
            key={id}
            ref={r => {
              paneRefs.current[i] = r;
            }}
            conn={conn}
            session={snapshot.sessions.find(s => s.id === id)}
            sessionId={id}
            fontSize={prefs.fontSize}
            split={!!splitId}
            active={i === activeAt}
            onActivate={() => setActiveIndex(i)}
            onInput={data => {
              const m = modsRef.current;
              if (m.ctrl || m.alt) setModsBoth(NO_MODS);
              sendTo(paneRefs.current[i] ?? null, applyMods(data, m));
            }}
            onZoom={size =>
              remoteTerminalStore.updatePrefs({ fontSize: clampFont(size) })
            }
            onUseText={addToInput}
            onClose={i === 1 ? closeSplit : undefined}
            testID={`terminal-pane-${i}`}
          />
        ))}
      </View>

      <ScrollView
        horizontal
        keyboardShouldPersistTaps="always"
        showsHorizontalScrollIndicator={false}
        style={[styles.keyBar, { backgroundColor: colors.surface }]}
        contentContainerStyle={{ padding: spacing.xs, gap: spacing.xs }}
      >
        {keyButton(
          '⌨',
          () => activePane()?.focusKeyboard(),
          false,
          t('remoteTerminal.terminal.keyboard'),
        )}
        {keyButton('Esc', () => key('\x1b'))}
        {keyButton('Tab', () => key('\t'))}
        {keyButton(
          'Ctrl',
          () =>
            setModsBoth({ ...modsRef.current, ctrl: !modsRef.current.ctrl }),
          mods.ctrl,
        )}
        {keyButton(
          'Alt',
          () => setModsBoth({ ...modsRef.current, alt: !modsRef.current.alt }),
          mods.alt,
        )}
        {keyButton('↑', () => arrow('up'))}
        {keyButton('↓', () => arrow('down'))}
        {keyButton('←', () => arrow('left'))}
        {keyButton('→', () => arrow('right'))}
        {claude ? ['1', '2', '3'].map(n => keyButton(n, () => key(n))) : null}
        {keyButton('Enter', () => key('\r'))}
        {keyButton('^C', () =>
          confirmKey(t('remoteTerminal.terminal.ctrlC'), '\x03'),
        )}
        {keyButton('^D', () =>
          confirmKey(t('remoteTerminal.terminal.ctrlD'), '\x04'),
        )}
        {keyButton(
          'A−',
          () => font(-1),
          false,
          t('remoteTerminal.terminal.fontSmaller'),
        )}
        {keyButton(
          'A+',
          () => font(1),
          false,
          t('remoteTerminal.terminal.fontBigger'),
        )}
      </ScrollView>

      <View
        style={[
          styles.row,
          {
            gap: spacing.sm,
            padding: spacing.sm,
            // The keyboard covers the system bar area when it is open.
            paddingBottom: (keyboard > 0 ? 0 : bottom) + spacing.sm,
            backgroundColor: colors.surface,
          },
        ]}
      >
        {imagesSupported() ? (
          <Pressable
            onPress={chooseImage}
            disabled={offline || sendingImage}
            accessibilityRole="button"
            accessibilityLabel={t('remoteTerminal.image.title')}
            style={({ pressed }) => [
              styles.attach,
              {
                borderRadius: radius.md,
                backgroundColor: pressed
                  ? colors.primarySoft
                  : colors.surfaceMuted,
                opacity: offline ? 0.5 : 1,
              },
            ]}
            testID="terminal-image"
          >
            {sendingImage ? (
              <ActivityIndicator color={colors.primary} />
            ) : (
              <Icon name="image" size={20} color={colors.primary} />
            )}
          </Pressable>
        ) : null}
        <TextInput
          value={text}
          onChangeText={setText}
          scrollEnabled
          textAlignVertical="top"
          placeholder={t('remoteTerminal.terminal.inputPlaceholder')}
          placeholderTextColor={colors.placeholder}
          accessibilityLabel={t('remoteTerminal.terminal.inputPlaceholder')}
          autoCapitalize="none"
          autoCorrect={false}
          multiline
          style={[
            typography.body,
            styles.input,
            {
              color: colors.textPrimary,
              borderColor: colors.border,
              borderRadius: radius.md,
              paddingHorizontal: spacing.md,
            },
          ]}
          testID="terminal-input"
        />
        <Pressable
          onPress={submit}
          accessibilityRole="button"
          accessibilityLabel={t('remoteTerminal.terminal.send')}
          disabled={!text || offline}
          style={[
            styles.send,
            {
              borderRadius: radius.md,
              backgroundColor:
                !text || offline ? colors.disabled : colors.primary,
            },
          ]}
          testID="terminal-send"
        >
          <Text
            style={[
              typography.label,
              {
                color:
                  !text || offline
                    ? colors.disabledForeground
                    : colors.primaryForeground,
              },
            ]}
          >
            {t('remoteTerminal.terminal.send')}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  keyBar: { flexGrow: 0 },
  row: { flexDirection: 'row', alignItems: 'center' },
  headerRow: { gap: 2 },
  key: {
    minWidth: 44,
    height: 38,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: { flex: 1, borderWidth: 1, minHeight: 42, maxHeight: 140 },
  attach: {
    width: 42,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  send: {
    height: 42,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
