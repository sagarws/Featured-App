# MobileCode — Progress

Rule: a feature is ✅ only after it was implemented **and** tested (say how). 🟡 = built but not
(fully) verified. ⬜ = pending.

Test rig used for every ✅ below: Samsung SM-E566B (Android 13), debug build over Metro and a
release build (arm64), connected through `adb reverse` to a real OpenSSH server (macOS
`/usr/sbin/sshd`, public-key auth only) serving a real git repository. Nothing is mocked.

## Overall: 88 % for the remote workspace (below); the local workspace is tracked in its own section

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

## Local workspace + embedded Linux runtime (2026-12-12)

Architecture: see [ANDROID_RUNTIME_LIMITATIONS.md](./ANDROID_RUNTIME_LIMITATIONS.md) (feasibility,
comparison, licensing, size, Claude CLI assessment). No Termux app: an Alpine Linux userspace runs
inside MobileCode through proot shipped in the APK. Devices: OnePlus CPH2619 (Android 15) and
Samsung SM-E566B (SDK 37), debug build.

| Feature | Status | Evidence |
|---|---|---|
| W^X analysis (exec from app storage denied, from jniLibs allowed) | ✅ | probe in the app's own SELinux domain, both phones |
| Runtime initialise (bundled, checksum-verified Alpine 3.25 rootfs) | ✅ | 0.3–0.64 s, both phones |
| `pwd`, `ls`, create file in runtime | ✅ | both phones |
| Package manager (apk): install from signed repos | ✅ | git, nodejs, npm, python3, py3-pip, bash, ripgrep installed on both |
| Package manager UI: installed list, search, install/remove, live log | ✅ | OnePlus: Installed (13) list correct with versions/descriptions; base-system packages show "System" (removal refused); search `tree` → exact match first (ranking added); Install → live `apk add tree` log, `exit 0`, button turns to Remove; Remove → `apk del tree`, `exit 0` |
| Package manager: Update all, Cancel | ✅ | Samsung: Update all → apk-tools 3.0.11→3.0.12, `exit 0`. Cancel was broken: the UI said ended but `proot`/`apk add chromium` kept running and chromium got fully installed; now kills the whole process tree, log ends `[cancelled]` with a note that apk keeps already-unpacked files, no processes left (ps). Leftovers on the test phone cleaned with install+remove |
| Tool verification (shown only when the executable ran) | ✅ | Tools list on OnePlus; fixed a false "installed" for Java found on device |
| git / node / npm / python / pip / bash versions | ✅ | 2.56.1 / v26.15.0 / 12.2.3 / 3.14.11 / 26.2.1 / 5.3.9 |
| Project in runtime: git init+commit, `npm install express`, run server, HTTP from Node+Python | ✅ | OnePlus |
| Files created in runtime appear in file explorer; Git panel (JGit) reads the repo | ✅ | OnePlus UI |
| Integrated terminal on the runtime (PTY, project cwd, Ctrl-C) | ✅ | OnePlus UI |
| Background: dev server keeps serving while the browser is in front (foreground service) | ✅ | Chrome opened `127.0.0.1:3000` from the server started in the app |
| Claude CLI (official musl arm64 build inside the runtime) | ✅ runs · 🟡 sign-in | OnePlus: `claude --version` → `2.1.346 (Claude Code)`; "Start Claude CLI" in a local project opens the real TUI in the app (theme picker, then login-method screen). Signing in and an edit session not yet done (needs the owner's account) |
| Clone GitHub repo on the phone (JGit, progress) | ✅ | OnePlus: Clone screen → `sagarws/Featured-App` (12 MB) cloned in ~30 s over LTE and opened; remote URL stored without credentials. Cancel not pressed yet |
| GitHub token sign-in (Keystore-encrypted), commit + push to GitHub | ✅ | OnePlus: Settings → GitHub signed in as @sagarws (token masked, checked with api.github.com); no plaintext token in app storage (grep); explorer New file `test.md`, editor save, Git panel stage → commit → push; GitHub shows commit `bf8a5d5` "Add test.md from the MobileCode Android app" by sagarws (noreply email) with the file content |
| New / Open local project, delete-from-phone with typed confirmation | ✅ | OnePlus: New → `demo-app` created with `.git` (HEAD → main), opened, Git panel "Working tree clean"; Delete with wrong name → "Type the project name exactly", nothing deleted; correct name → folder removed from disk and list |
| Offline (edit, save, commit; push fails cleanly) | ✅ | OnePlus with mobile data off (Wi-Fi off, ping failed): edited `test.md`, saved (checked on disk), staged and committed (`main ↑1`); Push → "No internet connection" message, commit kept. The message text was then tidied (needs the new build to show). Terminal offline not separately captured |
| Remote SSH regression after the Host/Git refactor | ✅ | Samsung → test sshd on the Mac (127.0.0.1:2299 via adb reverse, key-only): new host key blocked with "The server's identity changed (SHA256:cm74Xu…)" (matches the server), Forget pinned key → Trust → `Accepted publickey`; explorer lists the folder over SFTP; README edit saved (checked with cat on the Mac); Git stash/pop and commit `880b0b5` (checked with git log on the Mac); terminal shows `Darwin arm64` and the commit; close dialog says "on the server" |
| Java (OpenJDK 21) in the runtime | ✅ | Samsung: failed with "Failed to mark memory page as executable" (SELinux execstack, see ANDROID_RUNTIME_LIMITATIONS.md §1); fixed with the guard-page preload; `java -version` 21.0.13.1, `java H.java` runs; Tools list shows it (tool check also fixed: it discarded versions printed on stderr) |
| C/C++ toolchain | ✅ | Samsung: gcc 15.2.0 compiled a C file and the binary ran |
| Runtime DNS on the Samsung | ✅ | was falling back to public resolvers: the active network listed no DNS while `rmnet0` had the carrier's; now taken from any internet-capable network; `nslookup github.com` OK |
| Clone cancel | ✅ | Samsung, microsoft/vscode: Cancel did nothing while GitHub prepared the pack (stuck "Connecting" > 40 s); now drops JGit's HTTP connections, stops in < 2 s with no error. Clones now go to a hidden `.name.cloning` folder renamed on success (a clone cut short by Android left a half-cloned folder before) |
| Open-source license notices in the app (GPL/LGPL components) | ✅ | Samsung: Settings → About → Open-source licenses lists all 11 components with license and source link (versions match the pinned files) |
| Git panel: merge, stash (save/pop), set remote | ✅ | Samsung, remote project (CLI git): Stash → `stash@{0}: On main: wip readme` on the server, tree clean; Pop → change back, stash list empty. Local project (JGit, cloned `octocat/Hello-World`): Remote… shows origin, change saved to `.git/config` and restored; Stash asks for a commit identity when none is set, then stash/pop work (`refs/stash` created and removed); new branch `feature` + commit, switch to master, Merge feature → fast-forward (both at `aeca764`). Apply-keep and Delete stash not pressed |
| Successful clone through the staging folder | ✅ | Samsung: `octocat/Hello-World` cloned, renamed into place (no `.cloning` left), opened |
| 16 KB page-size compatibility (Google Play) | ✅ | Samsung (Android 16) warned that `libmcpty.so` had 4 KB LOAD alignment; fixed with `-z max-page-size=16384`; all arm64 libs in the APK verified 0x4000 with llvm-readelf; warning gone on relaunch |
| Release build | 🟡 | `assembleRelease` builds (39.5 MB, bundled JS); installed over the debug build on the Samsung (data kept), starts without Metro, Linux environment Tools all verified (git, node, npm, python, pip, bash, Java 21, gcc). Signed with the debug key because no release key is set (`MOBILECODE_RELEASE_*`): not for distribution yet |

Bugs found on device and fixed: commit-message box let the keyboard autocorrect "MobileCode" to "Mobile code" (autocorrect now off); Claude install failed with exit 126 because npm 12 blocks install scripts (now `--allow-scripts=@anthropic-ai/claude-code`); installed-package list misparsed apk-tools 3 output; PTY promise rejected with `kotlin.Unit` (terminal showed an error
while running); Home stacked twice after restoring the last project (Projects button now pops back); local projects said "on the server" in dialogs (now "on this phone"); `.gz` asset renamed by aapt (asset now `.tgz.bin`); workspaces bind missing on first
run; Java tool shown as installed from its "command not found" output.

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
- ⏳ "Download to phone" (remote files only): streams the file over SFTP into the phone's public
  Download folder (MediaStore on Android 10+, legacy folder + storage permission on 8–9; a taken
  name becomes "name (1).ext"). Builds; **not yet verified on device**.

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

- ✅ Terminals through the computer's Remote Terminal agent (Settings → "Use the computer's
  terminal agent", on by default). Remote projects whose server has `~/.remote-terminal/admin.token`
  open terminals and Claude through the agent (SSH port forward to its 127.0.0.1:7420 WebSocket),
  so on a Mac Claude uses the login Keychain instead of saying "Not logged in" over SSH; sessions
  survive disconnects and app restarts. Falls back to a plain SSH terminal when the agent can't be
  reached. Mac side: login item `~/Library/LaunchAgents/com.featuredapp.terminal-agent.plist`.
  Verified on the office Mac: a launchd-started agent's terminal reports `claude auth status` →
  `"loggedIn": true`; the agent accepts the Origin header React Native sends. ✅ Samsung
  (2026-12-13): new terminal in the vs-code project runs through the agent (`$RT_SESSION_ID` =
  `E83zPuh2TaPr`); `claude --resume` there lists this folder's saved conversations.
- ✅ Open a running terminal (Terminal → + → "Open a running terminal"): lists the agent's running
  sessions not open in the app (IDE, Featured App, other phones) and attaches as a shared session;
  Close only detaches, the terminal keeps running. Size changes only once you type there (or when
  nobody else is watching). Checked list → attach → replay → detach against the office Mac's agent
  from Node. ✅ Samsung: "Terminal 1" (started on the Mac, Claude running) attached from the phone;
  Claude shows Opus 5.5 · Claude Ultra (Keychain login) and answered "hi".

- ✅ Terminal UI fixes (2026-12-13, verified on the Samsung):
  - the on-screen terminal now takes the PTY's real size (it stayed 80×24: only the top half of
    the screen was used, full-screen programs and Claude's prompt were cut off);
  - an agent terminal sized by another screen is drawn at that size, shrunk to fit the width, with
    a "Sized by another screen · Fit to phone" bar; layout changes no longer steal the size;
    the bar shows only if the difference lasts 2 s (it flashed on every tap that opened or closed
    the keyboard). ✅ Samsung: screen recording of 3 keyboard open/close taps, bar never shown;
  - minimum contrast 4.5 (Claude's dark-theme white text was invisible on the light terminal);
  - Claude detected in any terminal: message box, ⇧Tab and 1/2/3 keys; ⇧Tab always on the key bar;
  - ^C is sent without a confirmation (^D still asks at a shell prompt);
  - agent terminals re-attach with backoff after a drop and when shown; the screen is kept;
  - the tab strip scrolls to the active terminal.
  - a terminal silent for 6 s shows "No prompt yet… shell startup may be stuck" with Send Ctrl+C
    (Home Mac: zsh sometimes hangs in /etc/zprofile's path_helper; typed keys then wait). ⏳ the
    bar itself not yet seen on the device.
- ✅ Active work (2026-12-13): project ⋮ → "Keep active & open another" adds the project to an
  "Active work" list (top of Home, persisted) and to a ⇄ N switcher in the project header.
  Leaving a project never stops terminals or disconnects; each project reopens on the view it was
  left on. ✅ Samsung: Algo-Trading (Home Mac, Claude working via the agent) kept active, opened
  vs-code (Office Pc), switched back with ⇄: Claude still running (timer 21m→26m), screen intact.
  Not verified: a plain-SSH (non-agent) terminal surviving the switch; Office Pc was unreachable
  (relay port 2299 accepts TCP but no SSH banner).

## Known issues
- ✅ (fixed 2026-12-13) Claude Code's status-line symbols (`⏵⏵`) rendered as boxes: a Noto Sans
  Symbols 2 subset is now bundled as the terminal's fallback font (`scripts/terminal-fonts/`).
- Release builds fall back to the template debug key unless `MOBILECODE_RELEASE_*` properties
  point at your own keystore (see `android/app/build.gradle`); create one before distributing.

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
