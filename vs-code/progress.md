# MobileCode — Progress

Rule: a feature is ✅ only after it was implemented **and** tested (say how). 🟡 = built but not
(fully) verified. ⬜ = pending.

Test rig used for every ✅ below: Samsung SM-E566B (Android 13), debug build over Metro and a
release build (arm64), connected through `adb reverse` to a real OpenSSH server (macOS
`/usr/sbin/sshd`, public-key auth only) serving a real git repository. Nothing is mocked.

## Overall: 88 %

| Phase | % | Status |
|---|---|---|
| 1 Foundation | 100 | ✅ scaffold, theme, navigation, storage, native SSH module |
| 2 Remote explorer | 100 | ✅ verified on device |
| 3 Editor | 100 | ✅ verified on device |
| 4 Terminal | 90 | ✅ PTY verified; 🟡 tmux persistence not verified (no tmux on test server) |
| 5 Claude CLI | 90 | ✅ real `claude` session edited a file from the phone; 🟡 tmux re-attach not verified |
| 6 Git | 95 | ✅ status, diff, stage, commit verified; 🟡 push/pull/branches not exercised (no remote) |
| 7 Advanced | 85 | ✅ search/replace, settings, theme, landscape; 🟡 tablet split view not tried on a tablet |
| 8 QA & release | 70 | ✅ typecheck, lint, unit tests, release build runs; 🟡 no iOS; no long soak test |

## Completed (and how each was tested)

### Connections & security
- ✅ Connection form, ed25519 key generation on the phone; public key added to the server's
  `authorized_keys` → connect succeeded (sshd log: `Accepted publickey … ED25519 SHA256:+1z3…`).
- ✅ Host-key pinning: first connect shows the SHA-256 fingerprint (matched `ssh-keygen -lf` on
  the server); repeated "Test" keeps the pin (bug found and fixed on device).
- ✅ Wrong key → clear `AUTH_FAILED` message.
- ✅ Secrets: private key stored only as Android-Keystore AES-GCM ciphertext; checked with
  `run-as` that no plaintext key exists in SharedPreferences or MMKV.
- ✅ Path validation: `../escape.txt` in "New file" is rejected; nothing written outside the project.
- ✅ Auto-reconnect: killed the server-side SSH session → app shows "Reconnecting…", opens a new
  authenticated session within seconds, and the explorer re-lists by itself.

### Explorer
- ✅ Folder picker over SFTP; tree of the real project.
- ✅ New file (incl. `lib/util.ts` creating the folder), rename folder, delete folder — each
  checked with `ls` on the server.
- ✅ Long-press menu (new, rename, copy, cut, copy path, open terminal here, refresh, delete).

### Editor
- ✅ Syntax highlighting (TS, JSON, Markdown), multiple tabs, dirty dot, "N unsaved" counter.
- ✅ Save → file content verified with `cat` on the server.
- ✅ Unsaved edits survive force-stopping the app (restored with a banner).
- ✅ External change while clean → editor reloads by itself (file appended on the server).
- ✅ External change while dirty → warning banner; Save offers Overwrite / Discard & reload /
  Cancel; "Discard & reload" loaded the server copy.
- ✅ Keyboard: editor, key bar and status line sit exactly above the Samsung keyboard (fixed a
  status-bar offset bug in the keyboard inset).
- ✅ Settings apply live: light theme, word wrap.

### Terminal
- ✅ Real login shell (zsh) in the project folder over an SSH PTY.
- ✅ `git status --short`, `npm run hello`, `node -v`, `tput cols` (46 = phone width) all correct.
- ✅ Soft-keyboard input is exact (fixed duplicated characters from Android IME composition;
  `echo xyz⌫Q-OK` prints `xyQ-OK`).

### Claude CLI
- ✅ Claude panel detects the real CLI on the server (`/Users/apple/.local/bin/claude`, 2.1.346).
- ✅ "New Claude session" runs the real `claude` TUI in a PTY: its own workspace-trust prompt was
  answered with the ↓ key and Enter; a prompt sent from the phone made Claude add `sub()` to
  `src/math.ts` (verified on the server); the open editor tab reloaded it; the panel listed
  `src/math.ts` under "Files changed since …". Claude's own permission mode was left untouched.

### Git
- ✅ Changes list, diff view (correct hunks/line numbers), stage, commit → `git log` on the server
  shows `Add sub and mul from phone`.

### Search
- ✅ Project search (`number` → 3 lines, highlighted), replace all `3.14` → `3.1416` with a
  confirmation dialog → verified on the server.

### Layout
- ✅ Portrait phone layout with bottom navigation.
- ✅ Phone landscape: vertical activity rail replaces the bottom bar (added after testing showed
  only ~6 editor lines in landscape).

### Release
- ✅ `assembleRelease` (arm64) installs and runs: connects over native SSH and lists the project.

### Automated checks
- ✅ `npx tsc --noEmit` — clean. `npx eslint` — 0 errors. `npx jest` — 3 suites / 20 tests pass
  (path validation, git porcelain/grep parsers against a real repo, terminal keys/buffer and
  generated shell commands checked with `sh -n`).

## Not verified yet
- 🟡 tmux-backed persistent sessions (tmux was not installed on the test server). Without tmux the
  app correctly reports that sessions end when the connection drops.
- 🟡 Git push / pull / branch switching (test repo has no remote).
- 🟡 Wide (≥ 840 dp) split layout on a real tablet.
- 🟡 Password authentication and passphrase-protected imported keys (code path exists; tested
  only key auth with a phone-generated key).
- ⬜ iOS: the SSH module is Android-only (Kotlin/sshj). The `ios/` folder is template only.

## Known issues
- Two Unicode symbols Claude Code uses in its status line (`⏵⏵`) render as boxes in the terminal:
  Android's monospace font lacks those glyphs. Text and colours are otherwise correct.
- Release builds are signed with the template debug key (`android/app/debug.keystore`): fine for
  side-loading, replace before distributing.

## Bugs found and fixed during device testing
1. Host-key pin lost when "Test" was pressed twice on a new connection.
2. Keyboard inset too small by the status-bar height (key bar/status line hidden).
3. Terminal typed every character twice with Android IMEs (composition + keydown 229).
4. `useConnStatus` returned a new object per call → React "getSnapshot should be cached" warning.
5. Event watchers registered twice after Fast Refresh (now return cleanup functions).
6. Explorer kept a "connection lost" error after auto-reconnect.
7. Git section headers had no spacing; search/replace counters said "result(s)"; word-wrap hint
   didn't follow the toggle; unclear message for `.`/`..` names.

## Next steps
1. Install tmux on a test server and verify session re-attach (terminal + Claude) after a drop.
2. Exercise push/pull/branches against a repo with a remote.
3. Tablet run of the split layout.
4. Bundle a symbols fallback font for the terminal.
