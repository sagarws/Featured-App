import React, {
  forwardRef,
  useCallback,
  useImperativeHandle,
  useRef,
} from 'react';
import { StyleSheet, View } from 'react-native';
import WebView, { type WebViewMessageEvent } from 'react-native-webview';
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';
import { TERMINAL_HTML } from './terminalHtml.generated';

/** What the screen can do to the terminal. */
export interface TerminalViewHandle {
  reset(data: string): void;
  write(data: string): void;
  ended(text: string): void;
  resize(cols: number, rows: number): void;
  setFontSize(size: number): void;
  /** Back to the latest output. */
  toBottom(): void;
  selectAll(): void;
  clearSelection(): void;
  focus(): void;
  clear(): void;
  setTheme(t: { bg: string; fg: string; cursor: string; selection: string }): void;
}

export interface TerminalViewProps {
  onReady: () => void;
  onInput: (data: string) => void;
  /** The size that fits the view (characters). */
  onFit: (cols: number, rows: number) => void;
  onModes: (modes: { bracketedPaste: boolean }) => void;
  /** A pinch ended at this text size. */
  onZoom: (size: number) => void;
  /** Scrolled up from the latest output (true) or back to it (false). */
  onAway?: (away: boolean) => void;
  /** The user touched or focused this terminal. */
  onTouch?: () => void;
  /** Text selected with a long press ('' when the selection is cleared). */
  onSelection?: (text: string) => void;
}

/** Only the inline page: the terminal never navigates anywhere. */
const onShouldStart = (r: ShouldStartLoadRequest) =>
  r.url === 'about:blank' || r.url.startsWith('data:');

/** Output is batched into one injection per frame: a busy terminal stays smooth. */
const FLUSH_MS = 16;

/**
 * xterm.js (inlined, scripts/build-terminal-html.mjs) inside a WebView
 * (from react-native-app's Remote Terminal, plus clear/theme). The
 * page only draws and reports keys; offsets, input and the connection are
 * handled outside it.
 */
export const TerminalView = forwardRef<TerminalViewHandle, TerminalViewProps>(
  function TerminalViewInner(
    { onReady, onInput, onFit, onModes, onZoom, onAway, onTouch, onSelection },
    ref,
  ) {
    const web = useRef<WebView>(null);
    const queue = useRef<string[]>([]);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const flush = useCallback(() => {
      timer.current = null;
      if (!queue.current.length) return;
      const calls = queue.current.join('');
      queue.current = [];
      web.current?.injectJavaScript(`${calls}true;`);
    }, []);

    const send = useCallback(
      (msg: Record<string, unknown>, now = false) => {
        queue.current.push(`window.rt(${JSON.stringify(msg)});`);
        if (now) flush();
        else if (!timer.current) timer.current = setTimeout(flush, FLUSH_MS);
      },
      [flush],
    );

    useImperativeHandle(
      ref,
      () => ({
        // A reset drops anything queued before it.
        reset: data => {
          queue.current = [];
          send({ type: 'reset', data });
        },
        write: data => send({ type: 'write', data }),
        ended: text => send({ type: 'ended', text }),
        resize: (cols, rows) => send({ type: 'resize', cols, rows }),
        setFontSize: size => send({ type: 'font', size }, true),
        focus: () => send({ type: 'focus' }, true),
        toBottom: () => send({ type: 'bottom' }, true),
        selectAll: () => send({ type: 'selectAll' }, true),
        clearSelection: () => send({ type: 'clearSelection' }, true),
        clear: () => send({ type: 'clear' }, true),
        setTheme: t => send({ type: 'theme', ...t }, true),
      }),
      [send],
    );

    const onMessage = (event: WebViewMessageEvent) => {
      let m: Record<string, unknown>;
      try {
        m = JSON.parse(event.nativeEvent.data) as Record<string, unknown>;
      } catch {
        return;
      }
      if (m.type === 'ready') onReady();
      else if (m.type === 'input' && typeof m.data === 'string')
        onInput(m.data);
      else if (
        m.type === 'fit' &&
        typeof m.cols === 'number' &&
        typeof m.rows === 'number'
      )
        onFit(m.cols, m.rows);
      else if (m.type === 'zoom' && typeof m.size === 'number') onZoom(m.size);
      else if (m.type === 'away') onAway?.(m.away === true);
      else if (m.type === 'touch') onTouch?.();
      else if (m.type === 'selection' && typeof m.text === 'string')
        onSelection?.(m.text);
      else if (m.type === 'modes')
        onModes({ bracketedPaste: m.bracketedPaste === true });
    };

    return (
      <View style={styles.box}>
        <WebView
          ref={web}
          source={{ html: TERMINAL_HTML }}
          originWhitelist={['about:*', 'data:*']}
          onShouldStartLoadWithRequest={onShouldStart}
          onMessage={onMessage}
          javaScriptEnabled
          domStorageEnabled={false}
          allowFileAccess={false}
          allowsLinkPreview={false}
          setSupportMultipleWindows={false}
          keyboardDisplayRequiresUserAction={false}
          hideKeyboardAccessoryView
          scrollEnabled={false}
          overScrollMode="never"
          textZoom={100}
          onRenderProcessGone={() => web.current?.reload()}
          style={styles.web}
          testID="terminal-webview"
        />
      </View>
    );
  },
);

const styles = StyleSheet.create({
  box: { flex: 1, backgroundColor: '#0b0d12' },
  web: { flex: 1, backgroundColor: '#0b0d12' },
});
