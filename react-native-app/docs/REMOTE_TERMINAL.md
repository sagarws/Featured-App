# Remote Terminal

Drawer → **Remote Terminal**: use a computer's terminals and Claude Code from
this phone, over any network. The computer runs Featured App (Sidebar → Remote
Terminal) next to the `remote-terminal` agent. **No sign-in**: the phone pairs
once with a QR code (or ID + code), then its own key identifies it.

## Screens

| Route | Screen |
|---|---|
| `RemoteTerminal` | paired computers as cards (name, ID, online/offline from the relay; **Terminals** / **Remove** buttons), Add computer, this phone's name / ID / key fingerprint |
| `TerminalPair` | scan the QR code (`utilityNative.scanBarcode`) or type the 8-digit ID and 8-character code |
| `TerminalSessions` | one computer: its terminals as cards (same as the IDE's Shared Terminals; status / Claude state; **Open**, **New here** = a new terminal in the same folder, **End** / **Clear**), New terminal / New Claude (folder, saved folders as quick picks), **Recent folders** cards (every folder a terminal was started in, named after the folder by default; **Terminal**, **Claude**, **Rename**, **Remove**), **Turn off remote access** |
| `TerminalSession` | one terminal, or **two split** one above the other (header ⧉: a new terminal in the same folder below; tap a pane to select it, ✕ closes the pane, the terminal keeps running). Header: **New terminal in this folder** (opens it on its own screen), Split, Fit to screen. Key bar (to the selected pane): **⇅ Terminal / Input** scroll switch, keyboard, Esc, Tab, Ctrl, Alt, arrows, 1/2/3 for Claude, Enter, ^C/^D with confirmation, A−/A+. Input box (bracketed paste when the program asks) |

### Touch and keyboard (terminal screen)

- **Drag on the terminal:** scrolls its history, with momentum; **↓ Latest** returns to the newest output. Full-screen programs have no history: those that take the mouse get wheel events, others ↑/↓ (less, man, vim).
- **Drag on the input box:** scrolls only the input text (up to 140 dp tall).
- **Long press:** selects the word under the finger; keep dragging to extend (the view scrolls at the edges). The bar on top: **Copy** (clipboard, marked sensitive), **To input** (adds it to the input box), **Select all**, ✕.
- **Pinch:** text size 8–28, saved. **Tap:** opens the keyboard and selects that pane.
- **Keyboard:** the screen is padded by exactly the part the keyboard covers (`useKeyboardInset`; Android 15+ no longer resizes for it). Each pane is re-fitted to the space left (applied at once while this phone is the active viewer), and the view follows the cursor line.

### Images in prompts

🖼 next to the input box: **Paste image** (from the clipboard) or **Choose photo** (system picker). The native helper (`src/specs/NativeRemoteTerminal.ts`, `remoteterminal/RemoteTerminalModule.kt`) reads it: PNG/JPEG/GIF/WebP up to 5 MB as is, anything else (HEIC, huge photos) as a JPEG of at most 2560 px. It is sent over the encrypted link in 512 KB binary chunks (`TerminalConnection.uploadImage`); Featured App checks the bytes, saves it in a private temp folder and returns the path, which goes into the input box. Claude Code reads images by path. Android only.

## Layers

- `src/services/remoteTerminal/`: protocol and crypto, no React. `crypto.ts`
  (Ed25519 / X25519 / HKDF / AES-GCM via `@noble/*`, same formats as Featured
  App's Node crypto), `relay.ts` (WebSocket to the relay), `channel.ts`
  (framing + counters), `handshake.ts`, `pairing.ts` (QR / ID / code parsing),
  `client.ts` (`TerminalConnection`: reconnect with backoff, re-attach from the
  last offset, resend unacked input in order, refuse input while offline).
- `src/features/remoteTerminal/`: `store/` (MMKV `app.remoteTerminal`: identity
  key, computers, prefs), `services/connections.ts` (one shared connection per
  computer, 30 s grace), `hooks/`, `components/TerminalView.tsx`, `screens/`,
  `utils/keys.ts`.
- `components/terminalHtml.generated.ts`: xterm.js + fit addon inlined by
  `node scripts/build-terminal-html.mjs` (run after updating `@xterm/*`). The
  page has a CSP with no network access and cannot navigate.

## Security notes

- The private key never leaves the app's storage (`android:allowBackup="false"`).
- A computer is pinned by key fingerprint at pairing. A different key is refused
  (`key-changed`) instead of silently trusted.
- Cleartext is allowed only to the relay host (`res/xml/network_security_config.xml`);
  the traffic over it is end-to-end encrypted. Debug builds allow cleartext for Metro.
- `react-native-get-random-values` (pinned, imported first in `index.js`, mocked
  in `jest.setup.js`) provides `crypto.getRandomValues` for key generation.

## Tests

`src/features/remoteTerminal/__tests__/`: crypto cross-checked against Node's
`crypto` (what Featured App uses), QR/ID/code parsing, key sequences, screens.
The full phone ⇄ relay ⇄ Featured App ⇄ agent path was tested with a real agent
and the real relay (see `remote-terminal/TEST_REPORT.md`).
