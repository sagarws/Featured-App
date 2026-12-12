/**
 * The editor WebView page: CodeMirror 6, bundled by scripts/build-editor-html.mjs.
 *
 * One EditorView; one EditorState per open file (each keeps its own undo
 * history, selection and scroll position), swapped when the active tab changes.
 *
 * app → page   window.ed(msg)
 *   {type:'config', fontSize, lineHeight, fontFamily, wrap, tabSize, dark}
 *   {type:'open', id, text, lang, readOnly, dirtyFrom?}   (dirtyFrom: baseline text when restoring a draft)
 *   {type:'show', id} · {type:'close', id}
 *   {type:'replace', id, text}          reload from disk (keeps cursor line)
 *   {type:'markSaved', id, text}        new clean baseline
 *   {type:'getContent', id, req}        → {type:'content', id, req, text}
 *   {type:'cmd', name}                  undo redo find replace selectAll indent outdent gotoLine blur focus
 *   {type:'insert', text} · {type:'key', key} (ArrowLeft…) · {type:'goto', line}
 *   {type:'getSelection', req, cut}     → {type:'selection', req, text}
 * page → app   ReactNativeWebView.postMessage(JSON)
 *   {type:'ready'} · {type:'dirty', id, dirty} · {type:'draft', id, text}
 *   {type:'cursor', id, line, col, sel} · {type:'content', …} · {type:'selection', …}
 */
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentLess, indentMore, redo, selectAll, undo } from '@codemirror/commands';
import {
  bracketMatching,
  defaultHighlightStyle,
  foldGutter,
  foldKeymap,
  indentOnInput,
  indentUnit,
  StreamLanguage,
  syntaxHighlighting,
} from '@codemirror/language';
import { highlightSelectionMatches, openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { Compartment, EditorSelection, EditorState } from '@codemirror/state';
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from '@codemirror/view';
import { oneDark } from '@codemirror/theme-one-dark';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { sass } from '@codemirror/lang-sass';
import { python } from '@codemirror/lang-python';
import { java } from '@codemirror/lang-java';
import { php } from '@codemirror/lang-php';
import { rust } from '@codemirror/lang-rust';
import { go } from '@codemirror/lang-go';
import { markdown } from '@codemirror/lang-markdown';
import { yaml } from '@codemirror/lang-yaml';
import { xml } from '@codemirror/lang-xml';
import { sql } from '@codemirror/lang-sql';
import { shell } from '@codemirror/legacy-modes/mode/shell';
import { kotlin, c as cLang, cpp, csharp, dart } from '@codemirror/legacy-modes/mode/clike';
import { properties } from '@codemirror/legacy-modes/mode/properties';
import { toml } from '@codemirror/legacy-modes/mode/toml';
import { dockerFile } from '@codemirror/legacy-modes/mode/dockerfile';
import { ruby } from '@codemirror/legacy-modes/mode/ruby';
import { swift } from '@codemirror/legacy-modes/mode/swift';
import { lua } from '@codemirror/legacy-modes/mode/lua';
import { diff } from '@codemirror/legacy-modes/mode/diff';

const post = m => window.ReactNativeWebView.postMessage(JSON.stringify(m));

const LANGS = {
  js: () => javascript({ jsx: true }),
  jsx: () => javascript({ jsx: true }),
  ts: () => javascript({ typescript: true }),
  tsx: () => javascript({ typescript: true, jsx: true }),
  json: () => json(),
  html: () => html(),
  css: () => css(),
  scss: () => sass(),
  sass: () => sass({ indented: true }),
  py: () => python(),
  java: () => java(),
  kt: () => StreamLanguage.define(kotlin),
  php: () => php(),
  rs: () => rust(),
  go: () => go(),
  md: () => markdown(),
  yaml: () => yaml(),
  xml: () => xml(),
  sql: () => sql(),
  sh: () => StreamLanguage.define(shell),
  env: () => StreamLanguage.define(properties),
  properties: () => StreamLanguage.define(properties),
  toml: () => StreamLanguage.define(toml),
  dockerfile: () => StreamLanguage.define(dockerFile),
  rb: () => StreamLanguage.define(ruby),
  swift: () => StreamLanguage.define(swift),
  lua: () => StreamLanguage.define(lua),
  c: () => StreamLanguage.define(cLang),
  cpp: () => StreamLanguage.define(cpp),
  cs: () => StreamLanguage.define(csharp),
  dart: () => StreamLanguage.define(dart),
  diff: () => StreamLanguage.define(diff),
};

const config = { fontSize: 14, lineHeight: 1.5, fontFamily: 'monospace', wrap: false, tabSize: 2, dark: true };
const themeC = new Compartment();
const wrapC = new Compartment();
const tabC = new Compartment();
const roC = new Compartment();
const fontC = new Compartment();

const docs = new Map(); // id → { state, baseline, dirty, lang, readOnly, scroll }
let activeId = null;
let draftTimer = 0;
let dirtyTimer = 0;

const fontTheme = () =>
  EditorView.theme({
    '&': { fontSize: config.fontSize + 'px', height: '100%' },
    '.cm-content': { fontFamily: config.fontFamily, lineHeight: String(config.lineHeight) },
    '.cm-gutters': { fontFamily: config.fontFamily, lineHeight: String(config.lineHeight) },
    '.cm-scroller': { overflow: 'auto' },
  });

const lightTheme = EditorView.theme(
  {
    '&': { backgroundColor: '#ffffff', color: '#1f1f1f' },
    '.cm-gutters': { backgroundColor: '#f7f7f7', color: '#9e9e9e', border: 'none' },
    '.cm-activeLine': { backgroundColor: '#f0f4ff' },
    '.cm-activeLineGutter': { backgroundColor: '#e8eefc' },
  },
  { dark: false },
);

const themeExt = () => (config.dark ? oneDark : [lightTheme, syntaxHighlighting(defaultHighlightStyle, { fallback: true })]);

const updateListener = EditorView.updateListener.of(u => {
  if (!activeId) return;
  const d = docs.get(activeId);
  if (!d) return;
  if (u.docChanged) {
    clearTimeout(dirtyTimer);
    const id = activeId;
    dirtyTimer = setTimeout(() => checkDirty(id), 120);
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      const cur = docs.get(id);
      if (cur && cur.dirty) post({ type: 'draft', id, text: currentState(id).doc.toString() });
    }, 800);
  }
  if (u.selectionSet || u.docChanged) {
    const sel = u.state.selection.main;
    const line = u.state.doc.lineAt(sel.head);
    post({ type: 'cursor', id: activeId, line: line.number, col: sel.head - line.from + 1, sel: Math.abs(sel.to - sel.from) });
  }
});

function currentState(id) {
  return id === activeId ? view.state : docs.get(id).state;
}

function checkDirty(id) {
  const d = docs.get(id);
  if (!d) return;
  const doc = currentState(id).doc;
  const dirty = doc.length !== d.baseline.length || doc.toString() !== d.baseline;
  if (dirty !== d.dirty) {
    d.dirty = dirty;
    post({ type: 'dirty', id, dirty });
  }
}

function extensions(d) {
  return [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    history(),
    foldGutter(),
    drawSelection(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    indentOnInput(),
    bracketMatching(),
    closeBrackets(),
    autocompletion({ activateOnTyping: false }),
    rectangularSelection(),
    crosshairCursor(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    search({ top: true }),
    keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap, { key: 'Tab', run: indentMore, shift: indentLess }]),
    themeC.of(themeExt()),
    fontC.of(fontTheme()),
    wrapC.of(config.wrap ? EditorView.lineWrapping : []),
    tabC.of([EditorState.tabSize.of(config.tabSize), indentUnit.of(' '.repeat(config.tabSize))]),
    roC.of([EditorState.readOnly.of(!!d.readOnly), EditorView.editable.of(!d.readOnly)]),
    EditorView.contentAttributes.of({ autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' }),
    d.lang && LANGS[d.lang] ? LANGS[d.lang]() : [],
    updateListener,
  ];
}

const view = new EditorView({ parent: document.getElementById('editor'), state: EditorState.create({ doc: '' }) });
view.dom.style.display = 'none';

function reconfigureAll() {
  const effects = [
    themeC.reconfigure(themeExt()),
    fontC.reconfigure(fontTheme()),
    wrapC.reconfigure(config.wrap ? EditorView.lineWrapping : []),
    tabC.reconfigure([EditorState.tabSize.of(config.tabSize), indentUnit.of(' '.repeat(config.tabSize))]),
  ];
  document.body.style.background = config.dark ? '#282c34' : '#ffffff';
  for (const [id, d] of docs) {
    if (id === activeId) view.dispatch({ effects });
    else d.state = d.state.update({ effects }).state;
  }
}

function saveActive() {
  if (!activeId) return;
  const d = docs.get(activeId);
  if (!d) return;
  d.state = view.state;
  d.scroll = view.scrollDOM.scrollTop;
}

function show(id) {
  const d = docs.get(id);
  if (!d) return;
  if (activeId !== id) {
    saveActive();
    activeId = id;
    view.setState(d.state);
    requestAnimationFrame(() => {
      view.scrollDOM.scrollTop = d.scroll || 0;
    });
  }
  view.dom.style.display = '';
  const sel = view.state.selection.main;
  const line = view.state.doc.lineAt(sel.head);
  post({ type: 'cursor', id, line: line.number, col: sel.head - line.from + 1, sel: 0 });
}

function keepCursorVisible() {
  if (!activeId) return;
  view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head, { y: 'nearest', yMargin: 48 }) });
}

window.addEventListener('resize', () => requestAnimationFrame(keepCursorVisible));

const ARROWS = { ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight', ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown', Home: 'Home', End: 'End' };

function runKey(key) {
  const sel = view.state.selection.main;
  const doc = view.state.doc;
  let pos = sel.head;
  const line = doc.lineAt(pos);
  if (key === 'ArrowLeft') pos = Math.max(0, pos - 1);
  else if (key === 'ArrowRight') pos = Math.min(doc.length, pos + 1);
  else if (key === 'Home') pos = line.from;
  else if (key === 'End') pos = line.to;
  else if (key === 'ArrowUp' || key === 'ArrowDown') {
    const target = key === 'ArrowUp' ? line.number - 1 : line.number + 1;
    if (target < 1 || target > doc.lines) return;
    const t = doc.line(target);
    pos = Math.min(t.from + (pos - line.from), t.to);
  }
  view.dispatch({ selection: EditorSelection.cursor(pos), scrollIntoView: true });
}

window.ed = function (m) {
  switch (m.type) {
    case 'config':
      Object.assign(config, m);
      reconfigureAll();
      break;
    case 'open': {
      const d = { baseline: m.dirtyFrom != null ? m.dirtyFrom : m.text, dirty: m.dirtyFrom != null && m.dirtyFrom !== m.text, lang: m.lang, readOnly: m.readOnly, scroll: 0 };
      d.state = EditorState.create({ doc: m.text, extensions: extensions(d) });
      if (docs.has(m.id) && activeId === m.id) activeId = null;
      docs.set(m.id, d);
      post({ type: 'dirty', id: m.id, dirty: d.dirty });
      break;
    }
    case 'show':
      show(m.id);
      break;
    case 'close':
      docs.delete(m.id);
      if (activeId === m.id) {
        activeId = null;
        view.setState(EditorState.create({ doc: '' }));
        view.dom.style.display = 'none';
      }
      break;
    case 'replace': {
      const d = docs.get(m.id);
      if (!d) break;
      const st = currentState(m.id);
      const lineNo = st.doc.lineAt(st.selection.main.head).number;
      const lines = m.text.split('\n');
      let pos = 0;
      for (let i = 0; i < Math.min(lineNo, lines.length) - 1; i++) pos += lines[i].length + 1;
      const spec = { changes: { from: 0, to: st.doc.length, insert: m.text }, selection: EditorSelection.cursor(pos) };
      if (m.id === activeId) view.dispatch(spec);
      else d.state = st.update(spec).state;
      d.baseline = m.text;
      d.dirty = false;
      post({ type: 'dirty', id: m.id, dirty: false });
      break;
    }
    case 'markSaved': {
      const d = docs.get(m.id);
      if (!d) break;
      d.baseline = m.text;
      checkDirty(m.id);
      break;
    }
    case 'getContent':
      post({ type: 'content', id: m.id, req: m.req, text: docs.has(m.id) ? currentState(m.id).doc.toString() : null });
      break;
    case 'getSelection': {
      const sel = view.state.selection.main;
      const text = view.state.sliceDoc(sel.from, sel.to);
      if (m.cut && text && !view.state.readOnly) view.dispatch({ changes: { from: sel.from, to: sel.to, insert: '' } });
      post({ type: 'selection', req: m.req, text });
      break;
    }
    case 'insert':
      if (!activeId || view.state.readOnly) break;
      view.dispatch(view.state.replaceSelection(m.text), { scrollIntoView: true });
      view.focus();
      break;
    case 'key':
      if (ARROWS[m.key]) runKey(m.key);
      break;
    case 'goto': {
      const n = Math.max(1, Math.min(view.state.doc.lines, m.line | 0));
      const line = view.state.doc.line(n);
      view.dispatch({ selection: EditorSelection.cursor(line.from), effects: EditorView.scrollIntoView(line.from, { y: 'center' }) });
      view.focus();
      break;
    }
    case 'cmd':
      if (m.name === 'undo') undo(view);
      else if (m.name === 'redo') redo(view);
      else if (m.name === 'find' || m.name === 'replace') openSearchPanel(view);
      else if (m.name === 'selectAll') selectAll(view);
      else if (m.name === 'indent') indentMore(view);
      else if (m.name === 'outdent') indentLess(view);
      else if (m.name === 'blur') view.contentDOM.blur();
      else if (m.name === 'focus') view.focus();
      break;
  }
};

post({ type: 'ready' });
