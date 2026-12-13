#!/usr/bin/env node
/**
 * Builds the terminal WebView page (adapted from react-native-app's Remote Terminal): xterm.js (+ fit addon)
 * and its CSS inlined into one HTML string, so the terminal works offline and
 * loads nothing from the network. Run after updating @xterm/*:
 *
 *   node scripts/build-terminal-html.mjs
 *
 * Output: src/features/terminal/components/terminalHtml.generated.ts
 *
 * Page ⇄ app messages (JSON):
 *   app → page   window.rt({type:'reset'|'write', data}) · {type:'ended', text}
 *                {type:'resize', cols, rows} · {type:'font', size} · {type:'focus'|'blur'}
 *                {type:'bottom'} · {type:'selectAll'} · {type:'clearSelection'} · {type:'clear'}
 *                {type:'theme', bg, fg, cursor, selection}
 *   page → app   {type:'ready'} · {type:'input', data} · {type:'fit', cols, rows}
 *                {type:'modes', bracketedPaste} · {type:'zoom', size} (pinch ended)
 *                {type:'away', away} (scrolled up from / back to the latest output)
 *                {type:'touch'} (the user touched this terminal)
 *                {type:'selection', text} ('' when cleared)
 *
 * Touch: a one-finger drag scrolls the terminal's history (with momentum).
 * Full-screen programs have none: those that take the mouse get wheel
 * events, others ↑/↓ (less, man, vim). A long press selects the word under
 * the finger, dragging on extends the selection (scrolling at the edges).
 * Two fingers pinch the text size; a tap focuses the terminal. When the terminal is taller
 * than the view (keyboard open, another device sized it), the view follows
 * the cursor so the line being typed stays visible.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = path => readFileSync(join(root, 'node_modules', path), 'utf8');
const symbolsFont = readFileSync(join(root, 'scripts/terminal-fonts/mc-symbols.woff2')).toString('base64');
const xtermVersion = JSON.parse(read('@xterm/xterm/package.json')).version;

const pageScript = `
(function () {
  var post = function (m) { window.ReactNativeWebView.postMessage(JSON.stringify(m)); };
  var term = new Terminal({
    cursorBlink: true,
    scrollback: 10000,
    fontSize: 13,
    // System monospace, then bundled symbols it lacks (Claude Code's ⏵⏵, ⏸, ✻ …).
    fontFamily: 'monospace, MCSymbols',
    allowProposedApi: true,
    // Programs pick colours for one background (Claude Code's dark theme draws white
    // text): adjust any colour too faint to read on the current background.
    minimumContrastRatio: 4.5,
    theme: { background: '#0b0d12', foreground: '#e6e6e6', cursor: '#e6e6e6' }
  });
  var fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  term.open(document.getElementById('t'));
  var xtermSentAt = 0;
  term.onData(function (d) { xtermSentAt = performance.now(); post({ type: 'input', data: d }); });
  term.onBinary(function (d) { post({ type: 'input', data: d }); });

  // ── Android soft keyboards ──
  // IMEs compose words in xterm's hidden textarea and fire composition and
  // input events that xterm turns into duplicated text. Intercept them in the
  // capture phase (before xterm's own listeners) and send the difference
  // between the textarea's previous and current value instead. Real key
  // presses (hardware keys, Enter/Backspace keydowns) still go to xterm.
  var ta = term.textarea;
  var last = '';
  var composing = false;
  var resetBox = function () { ta.value = ''; last = ''; };
  var sendDiff = function () {
    var cur = ta.value;
    var p = 0;
    while (p < last.length && p < cur.length && last.charCodeAt(p) === cur.charCodeAt(p)) p++;
    var out = '';
    for (var i = p; i < last.length; i++) out += '\\x7f';
    out += cur.slice(p).replace(/\\n/g, '\\r');
    last = cur;
    if (out) post({ type: 'input', data: out });
    if (!composing && (cur.length > 64 || /\\s$/.test(cur))) resetBox();
  };
  var stop = function (e) { e.stopImmediatePropagation(); };
  ta.setAttribute('autocapitalize', 'off');
  ta.setAttribute('autocorrect', 'off');
  ta.setAttribute('spellcheck', 'false');
  var imeKey = function (e) { return e.keyCode === 229 || e.key === 'Unidentified'; };
  // 229 / Unidentified: the IME reports the text through input events (handled below);
  // xterm must not see these keys, or it reads the textarea itself and sends the text twice.
  term.element.addEventListener('keydown', function (e) {
    if (e.target !== ta) return;
    if (imeKey(e)) { stop(e); return; }
    if (e.key === 'Enter') resetBox();
  }, true);
  term.element.addEventListener('keyup', function (e) { if (e.target === ta && imeKey(e)) stop(e); }, true);
  term.element.addEventListener('compositionstart', function (e) { composing = true; stop(e); }, true);
  term.element.addEventListener('compositionupdate', stop, true);
  term.element.addEventListener('compositionend', function (e) { composing = false; stop(e); sendDiff(); }, true);
  term.element.addEventListener('beforeinput', stop, true);
  term.element.addEventListener('input', function (e) {
    if (e.target !== ta) return;
    stop(e);
    // A real key press xterm already turned into data (hardware keys, Backspace, Enter): just resync.
    if (performance.now() - xtermSentAt < 80) { last = ta.value; return; }
    var t = e.inputType || '';
    if (t === 'insertLineBreak' || t === 'insertParagraph') { post({ type: 'input', data: '\\r' }); resetBox(); return; }
    sendDiff();
  }, true);

  var bracketed = false;
  var modes = function () {
    var b = !!term.modes.bracketedPasteMode;
    if (b !== bracketed) { bracketed = b; post({ type: 'modes', bracketedPaste: b }); }
  };
  var propose = function () {
    var p = fit.proposeDimensions();
    if (p && isFinite(p.cols) && isFinite(p.rows) && p.cols >= 2 && p.rows >= 1)
      post({ type: 'fit', cols: Math.min(p.cols, 500), rows: Math.min(p.rows, 300) });
  };
  var timer = 0;
  window.addEventListener('resize', function () { clearTimeout(timer); timer = setTimeout(propose, 150); follow(); });

  // ── keep the cursor line visible when the terminal is taller than the view ──
  var box = document.getElementById('t');
  var cellHeight = function () {
    var screen = term.element && term.element.querySelector('.xterm-screen');
    return screen && term.rows ? screen.offsetHeight / term.rows : 0;
  };
  var followFrame = 0;
  var follow = function () {
    if (followFrame) return;
    followFrame = requestAnimationFrame(function () {
      followFrame = 0;
      var el = term.element;
      if (!el) return;
      // Wider than the view (another device sized the pty): shrink to fit the width.
      // The .xterm box spans the view; the drawn width is the screen element's.
      var screenEl = el.querySelector('.xterm-screen');
      var w = screenEl ? screenEl.offsetWidth : el.offsetWidth;
      var scale = w > box.clientWidth + 1 ? box.clientWidth / w : 1;
      var over = el.offsetHeight * scale - box.clientHeight;
      var shift = 0;
      if (over > 0) {
        var ch = cellHeight() * scale;
        var b = term.buffer.active;
        var cursorRow = b.cursorY + b.baseY - b.viewportY;
        var need = (cursorRow + 1) * ch + ch * 0.5 - box.clientHeight;
        // A scrolled-back view shows its top; the live view follows the cursor.
        shift = b.viewportY < b.baseY ? 0 : Math.max(0, Math.min(over, need));
      }
      var tf = (shift ? 'translateY(' + (-shift) + 'px)' : '') + (scale < 1 ? ' scale(' + scale + ')' : '');
      el.style.transform = tf.trim();
    });
  };
  term.onRender(follow);
  term.onResize(follow);
  term.onScroll(follow);

  // ── touch: drag to scroll (with momentum), pinch to zoom ──
  var MIN_FONT = 8, MAX_FONT = 28;
  var drag = null, pinch = null, glide = 0;
  var sgrMouse = false;
  var away = false;
  var reportAway = function () {
    var b = term.buffer.active;
    var now = b.viewportY < b.baseY;
    if (now !== away) { away = now; post({ type: 'away', away: now }); }
  };
  term.onScroll(reportAway);
  term.onRender(reportAway);
  var cellWidth = function () {
    var screen = term.element && term.element.querySelector('.xterm-screen');
    return screen && term.cols ? screen.offsetWidth / term.cols : 8;
  };
  var arrows = function (lines) {
    var app = term.modes.applicationCursorKeysMode;
    var seq = lines < 0 ? (app ? '\x1bOA' : '\x1b[A') : (app ? '\x1bOB' : '\x1b[B');
    var n = Math.min(Math.abs(lines), 10), out = '';
    for (var i = 0; i < n; i++) out += seq;
    post({ type: 'input', data: out });
  };
  var wheel = function (lines, x, y) {
    var rect = term.element.querySelector('.xterm-screen').getBoundingClientRect();
    var col = Math.max(1, Math.min(term.cols, Math.floor((x - rect.left) / cellWidth()) + 1));
    var row = Math.max(1, Math.min(term.rows, Math.floor((y - rect.top) / (cellHeight() || 16)) + 1));
    var button = lines < 0 ? 64 : 65;
    var n = Math.min(Math.abs(lines), 10), out = '';
    for (var i = 0; i < n; i++) {
      out += sgrMouse
        ? '\x1b[<' + button + ';' + col + ';' + row + 'M'
        : '\x1b[M' + String.fromCharCode(32 + button, 32 + Math.min(col, 223), 32 + Math.min(row, 223));
    }
    post({ type: 'input', data: out });
  };
  var dist = function (t) {
    var dx = t[0].clientX - t[1].clientX, dy = t[0].clientY - t[1].clientY;
    return Math.sqrt(dx * dx + dy * dy);
  };
  var lastX = 0, lastY = 0;
  var scrollBy = function (lines) {
    if (!lines) return;
    if (term.buffer.active.type === 'alternate') {
      // No history on the alternate screen: programs that take the mouse
      // scroll themselves on wheel events; others move with ↑/↓.
      if (term.modes.mouseTrackingMode !== 'none') wheel(lines, lastX, lastY);
      else arrows(lines);
      return;
    }
    term.scrollLines(lines);
  };
  var canGlide = function () {
    return term.buffer.active.type !== 'alternate';
  };

  // ── selection: long press, then drag ──
  var LONG_PRESS_MS = 450;
  var selecting = null, pressTimer = 0;
  var cellAt = function (x, y) {
    var rect = term.element.querySelector('.xterm-screen').getBoundingClientRect();
    var col = Math.max(0, Math.min(term.cols - 1, Math.floor((x - rect.left) / cellWidth())));
    var viewRow = Math.max(0, Math.min(term.rows - 1, Math.floor((y - rect.top) / (cellHeight() || 16))));
    return { col: col, row: term.buffer.active.viewportY + viewRow };
  };
  var wordAt = function (cell) {
    var line = term.buffer.active.getLine(cell.row);
    var text = line ? line.translateToString(false) : '';
    var isWord = function (ch) { return !!ch && !/\\s/.test(ch); };
    if (!isWord(text.charAt(cell.col))) return { start: cell.col, end: cell.col };
    var a = cell.col, b = cell.col;
    while (a > 0 && isWord(text.charAt(a - 1))) a--;
    while (b < term.cols - 1 && isWord(text.charAt(b + 1))) b++;
    return { start: a, end: b };
  };
  var selectRange = function (from, to) {
    var a = from, b = to;
    if (b.row < a.row || (b.row === a.row && b.col < a.col)) { a = to; b = from; }
    term.select(a.col, a.row, (b.row - a.row) * term.cols + (b.col - a.col) + 1);
  };
  var startSelecting = function (x, y) {
    pressTimer = 0;
    if (!drag || drag.moving) return;
    var cell = cellAt(x, y);
    var word = wordAt(cell);
    selecting = { anchor: { col: word.start, row: cell.row }, wordEnd: { col: word.end, row: cell.row } };
    drag = null;
    stopGlide();
    term.blur();
    selectRange(selecting.anchor, selecting.wordEnd);
  };
  var extendSelection = function (x, y) {
    var rect = box.getBoundingClientRect();
    if (y < rect.top + 24) term.scrollLines(-1);
    else if (y > rect.bottom - 24) term.scrollLines(1);
    var cell = cellAt(x, y);
    var a = selecting.anchor;
    var before = cell.row < a.row || (cell.row === a.row && cell.col < a.col);
    selectRange(before ? selecting.wordEnd : a, cell);
  };
  var endSelecting = function () {
    selecting = null;
    post({ type: 'selection', text: term.getSelection() });
  };
  term.onSelectionChange(function () {
    if (!selecting && !term.hasSelection()) post({ type: 'selection', text: '' });
  });
  var stopGlide = function () { if (glide) cancelAnimationFrame(glide); glide = 0; };
  var startGlide = function (velocity) {
    var ch = cellHeight() || 16, acc = 0, last = performance.now();
    var step = function (now) {
      var dt = now - last; last = now;
      velocity *= Math.pow(0.995, dt);
      if (Math.abs(velocity) < 0.05) { glide = 0; return; }
      acc += velocity * dt;
      var lines = acc > 0 ? Math.floor(acc / ch) : Math.ceil(acc / ch);
      if (lines) { acc -= lines * ch; scrollBy(-lines); }
      glide = requestAnimationFrame(step);
    };
    if (canGlide()) glide = requestAnimationFrame(step);
  };
  box.addEventListener('touchstart', function (e) {
    stopGlide();
    post({ type: 'touch' });
    if (e.touches.length > 1) { clearTimeout(pressTimer); pressTimer = 0; }
    if (e.touches[0]) { lastX = e.touches[0].clientX; lastY = e.touches[0].clientY; }
    if (e.touches.length === 2) {
      drag = null;
      pinch = { d: dist(e.touches), size: term.options.fontSize };
      e.preventDefault();
      e.stopPropagation();
    } else if (e.touches.length === 1) {
      var x0 = e.touches[0].clientX, y = e.touches[0].clientY;
      drag = { x: x0, y: y, lastY: y, lastT: performance.now(), v: 0, acc: 0, moving: false };
      clearTimeout(pressTimer);
      pressTimer = setTimeout(function () { startSelecting(x0, y); }, LONG_PRESS_MS);
    }
  }, { capture: true, passive: false });
  box.addEventListener('touchmove', function (e) {
    if (selecting && e.touches.length === 1) {
      extendSelection(e.touches[0].clientX, e.touches[0].clientY);
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (pinch && e.touches.length === 2) {
      var size = Math.round(pinch.size * dist(e.touches) / pinch.d);
      size = Math.max(MIN_FONT, Math.min(MAX_FONT, size));
      if (size !== term.options.fontSize) term.options.fontSize = size;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (!drag || e.touches.length !== 1) return;
    var t = e.touches[0];
    lastX = t.clientX; lastY = t.clientY;
    if (!drag.moving) {
      if (Math.abs(t.clientY - drag.y) < 8 && Math.abs(t.clientX - drag.x) < 8) return;
      drag.moving = true;
      clearTimeout(pressTimer);
      pressTimer = 0;
    }
    e.preventDefault();
    e.stopPropagation();
    var now = performance.now();
    var dy = t.clientY - drag.lastY;
    var dt = Math.max(1, now - drag.lastT);
    drag.v = 0.8 * (dy / dt) + 0.2 * drag.v;
    drag.lastY = t.clientY;
    drag.lastT = now;
    drag.acc += dy;
    var ch = cellHeight() || 16;
    var lines = drag.acc > 0 ? Math.floor(drag.acc / ch) : Math.ceil(drag.acc / ch);
    if (lines) { drag.acc -= lines * ch; scrollBy(-lines); }
  }, { capture: true, passive: false });
  var end = function (e) {
    clearTimeout(pressTimer);
    pressTimer = 0;
    if (selecting) {
      // No click after a long press: it would open the keyboard.
      e.preventDefault();
      e.stopPropagation();
      endSelecting();
      return;
    }
    if (pinch && e.touches.length < 2) {
      pinch = null;
      post({ type: 'zoom', size: term.options.fontSize });
      propose();
      e.stopPropagation();
      return;
    }
    if (drag && drag.moving) {
      e.preventDefault();
      e.stopPropagation();
      if (performance.now() - drag.lastT < 80) startGlide(drag.v);
    }
    drag = null;
  };
  box.addEventListener('touchend', end, { capture: true, passive: false });
  box.addEventListener('touchcancel', end, { capture: true, passive: false });

  // xterm does not expose the mouse encoding: follow SGR (1006) mode switches.
  var track = function (data) {
    var i = data.lastIndexOf('\x1b[?1006');
    if (i >= 0) sgrMouse = data.charAt(i + 7) === 'h';
  };
  term.textarea && term.textarea.addEventListener('focus', function () { post({ type: 'touch' }); });

  window.rt = function (m) {
    switch (m.type) {
      case 'reset': term.reset(); sgrMouse = false; track(m.data); term.write(m.data, modes); break;
      case 'write': track(m.data); term.write(m.data, modes); break;
      case 'selectAll': term.selectAll(); post({ type: 'selection', text: term.getSelection() }); break;
      case 'clearSelection': term.clearSelection(); break;
      case 'bottom': stopGlide(); term.scrollToBottom(); break;
      case 'ended': term.write('\\r\\n\\x1b[2m[' + m.text + ']\\x1b[0m\\r\\n'); break;
      case 'resize': if (m.cols !== term.cols || m.rows !== term.rows) term.resize(m.cols, m.rows); follow(); break;
      case 'font': if (term.options.fontSize !== m.size) term.options.fontSize = m.size; propose(); break;
      case 'focus': term.focus(); break;
      case 'blur': term.blur(); break;
      case 'clear': term.clear(); break;
      case 'theme':
        term.options.theme = { background: m.bg, foreground: m.fg, cursor: m.cursor, selectionBackground: m.selection };
        document.body.style.background = m.bg;
        break;
    }
  };
  post({ type: 'ready' });
  setTimeout(propose, 50);
})();
`;

const html = `<!doctype html>
<html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:">
<style>${read('@xterm/xterm/css/xterm.css')}
@font-face { font-family: MCSymbols; src: url(data:font/woff2;base64,${symbolsFont}) format('woff2'); }
html, body { margin: 0; height: 100%; background: #0b0d12; overflow: hidden; }
#t { position: absolute; inset: 4px; overflow: hidden; touch-action: none; }
.xterm { will-change: transform; transform-origin: 0 0; }
</style></head>
<body><div id="t"></div>
<script>${read('@xterm/xterm/lib/xterm.js')}</script>
<script>${read('@xterm/addon-fit/lib/addon-fit.js')}</script>
<script>${pageScript}</script>
</body></html>`;

const out = join(root, 'src/features/terminal/components/terminalHtml.generated.ts');
writeFileSync(
  out,
  `// Generated by scripts/build-terminal-html.mjs from @xterm/xterm ${xtermVersion}. Do not edit.\nexport const TERMINAL_HTML: string = ${JSON.stringify(html)};\n`,
);
console.log(`wrote ${out} (${Math.round(html.length / 1024)} KB)`);
