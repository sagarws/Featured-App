import React, { memo, useCallback, useEffect, useRef } from 'react';
import { StyleSheet } from 'react-native';
import WebView, { type WebViewMessageEvent } from 'react-native-webview';
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';
import { useTheme } from '../../../theme';
import { useSettings } from '../../settings/store';
import { editorBridge } from '../bridge';
import { onDirty, onDraft, onPageReset } from '../service';
import { useEditor } from '../store';
import { EDITOR_HTML } from './editorHtml.generated';

const onShouldStart = (r: ShouldStartLoadRequest) => r.url === 'about:blank' || r.url.startsWith('data:');

interface Props {
  onReadyChange?: (ready: boolean) => void;
}

/** The single CodeMirror page shared by every tab (see scripts/editor/page.js). */
export const EditorWebView = memo(function EditorWebView({ onReadyChange }: Props) {
  const web = useRef<WebView>(null);
  const { dark } = useTheme();
  const fontSize = useSettings(s => s.editorFontSize);
  const lineHeight = useSettings(s => s.editorLineHeight);
  const fontFamily = useSettings(s => s.editorFontFamily);
  const wrap = useSettings(s => s.wordWrap);
  const tabSize = useSettings(s => s.tabSize);

  const send = useCallback((msg: Record<string, unknown>) => {
    web.current?.injectJavaScript(`window.ed(${JSON.stringify(msg)});true;`);
  }, []);

  useEffect(() => {
    editorBridge.attach(send);
    return () => editorBridge.detach();
  }, [send]);

  useEffect(() => {
    editorBridge.post({ type: 'config', fontSize, lineHeight, fontFamily, wrap, tabSize, dark });
  }, [fontSize, lineHeight, fontFamily, wrap, tabSize, dark]);

  const onMessage = (e: WebViewMessageEvent) => {
    let m: Record<string, unknown>;
    try {
      m = JSON.parse(e.nativeEvent.data) as Record<string, unknown>;
    } catch {
      return;
    }
    const id = typeof m.id === 'string' ? m.id : '';
    switch (m.type) {
      case 'ready': {
        // A fresh page (first load or after a renderer crash): buffers must be re-sent.
        onPageReset();
        const st = useSettings.getState();
        send({ type: 'config', fontSize: st.editorFontSize, lineHeight: st.editorLineHeight, fontFamily: st.editorFontFamily, wrap: st.wordWrap, tabSize: st.tabSize, dark });
        editorBridge.onReady();
        onReadyChange?.(true);
        break;
      }
      case 'dirty':
        onDirty(id, m.dirty === true);
        break;
      case 'draft':
        if (typeof m.text === 'string') onDraft(id, m.text);
        break;
      case 'cursor':
        if (typeof m.line === 'number' && typeof m.col === 'number') {
          useEditor.getState().setMeta(id, { cursor: { line: m.line, col: m.col, sel: Number(m.sel) || 0 } });
        }
        break;
      case 'content':
      case 'selection':
        editorBridge.resolve(Number(m.req), typeof m.text === 'string' ? m.text : null);
        break;
    }
  };

  return (
    <WebView
      ref={web}
      source={{ html: EDITOR_HTML }}
      originWhitelist={['about:*', 'data:*']}
      onShouldStartLoadWithRequest={onShouldStart}
      onMessage={onMessage}
      onRenderProcessGone={() => {
        onReadyChange?.(false);
        web.current?.reload();
      }}
      javaScriptEnabled
      domStorageEnabled={false}
      allowFileAccess={false}
      setSupportMultipleWindows={false}
      keyboardDisplayRequiresUserAction={false}
      hideKeyboardAccessoryView
      overScrollMode="never"
      textZoom={100}
      style={[styles.web, { backgroundColor: dark ? '#282c34' : '#ffffff' }]}
      testID="editor-webview"
    />
  );
});

const styles = StyleSheet.create({ web: { flex: 1 } });
