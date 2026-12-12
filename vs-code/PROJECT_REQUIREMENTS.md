# MobileCode — Project Requirements

Source brief: [`plane.md`](./plane.md). This file is the condensed, testable form of it,
plus the architecture decisions taken while analysing the repository.

## Decisions (2026-12-12)

| Topic | Decision | Why |
|---|---|---|
| Location | New standalone RN app in `vs-code/` (monorepo sibling of `react-native-app/`, `electron-app/`) | Focused app, own APK; `react-native-app` is an OCR/utility app with strict network rules |
| Stack | React Native 0.85.3 · React 19 · TypeScript strict · react-navigation 7 · Zustand · MMKV | Same versions as `react-native-app` (proven on this machine and device) |
| Transport | **Native SSH on the phone** (Kotlin TurboModule on `sshj`) | Plain RN cannot speak SSH. Native SSH means nothing to install or expose on the VPS, real host-key checks, and SFTP/PTY/exec over one encrypted connection |
| Files | SFTP (list, stat, read, atomic write, mkdir, rename, remove) | Works on any OpenSSH server without an agent |
| Terminal | SSH PTY channel (`xterm-256color`) rendered with xterm.js in a WebView | Full ANSI / cursor / alternate-screen support: the real Claude CLI TUI works |
| Persistent sessions | `tmux` on the server when available (`tmux new -A -s …`); plain PTY otherwise | A Claude CLI session survives app restarts and network loss only when tmux holds it |
| Git / search | `exec` channel running `git` / `grep` (or `rg` if installed) on the server | Operates on the real repository; no data copied to the phone |
| Editor | **CodeMirror 6** inlined in a WebView (offline, CSP: no network) | Monaco has poor touch/IME support in Android WebView and is ~5 MB; plane.md allows a mobile-capable alternative |
| Secrets | Passwords / private keys encrypted with an Android Keystore AES-GCM key in native code; JS only holds a reference id | Credentials never sit in JS storage or logs |
| Host keys | SHA-256 fingerprint pinned on first connect after explicit user confirmation; mismatch is refused | MITM protection |

Not built: a Node.js/WebSocket backend. Native SSH replaces it (no server attack surface).
The only server requirements are OpenSSH, `git`, a POSIX shell, and optionally `tmux`
and the `claude` CLI.

## Decisions: local workspace (2026-12-12, second brief)

| Topic | Decision | Why |
|---|---|---|
| Modes | **Local** (this phone) and **Remote** (SSH). Projects carry `connectionId: 'local'` or a server id; a `Host` interface (LocalHost / RemoteHost) and a `GitService` interface (JGit / git CLI) sit under one shared explorer, editor and terminal | No duplicated editor; Remote is unchanged |
| Local storage | App-private `files/workspaces/` | No storage permission needed; scoped-storage safe |
| Local Git panel | Eclipse JGit 5.13 in Kotlin (https; GitHub token from the Keystore) | Works without the runtime and offline; real repository operations |
| Local execution | **Embedded runtime: Alpine Linux userspace run by proot, inside the app** (no Termux app) | Only design that runs real git/node/npm/python under targetSdk 36's W^X rule (measured); see ANDROID_RUNTIME_LIMITATIONS.md |
| Packages | Alpine `apk` from the official signed repositories | Real package manager with signature checks; nothing faked |
| Runtime binaries | proot + loader + talloc + libandroid-shmem as jniLibs; rootfs as an asset; all SHA-256-pinned from signature-verified sources (`scripts/fetch-runtime.mjs`) | Integrity and offline set-up |
| Claude CLI on the phone | Official `@anthropic-ai/claude-code` (musl arm64 build) installed in the runtime by the user; launched in the project folder in a PTY | Real CLI; never redirected to a server |
| Background | Foreground service (specialUse) while a local terminal/task runs | Keeps dev servers reachable from the browser |
| Termux app integration | Dropped | Product decision: no separate app |

## Functional requirements

### R1 Shell & navigation
- R1.1 Activity areas: Explorer, Search, Source Control, Terminal, Claude, Settings (+ Connections, Projects).
- R1.2 Phone: top bar (project, connection status, save state) + bottom navigation. Tablet/landscape ≥ 900 dp: side activity bar.
- R1.3 Android back button closes sheets/panels before leaving screens.
- R1.4 Dark and light themes (tokens only, no hardcoded colors in components).

### R2 Connections
- R2.1 CRUD: name, host, port, username, auth (password | private key [+ passphrase] | generated key), default directory.
- R2.2 Test, connect, disconnect, reconnect; status (idle/connecting/connected/error); recently connected.
- R2.3 Secrets stored encrypted (Keystore); never logged; deleting a connection deletes its secret.
- R2.4 Host key: first-use confirmation showing SHA-256 fingerprint; pinned; mismatch blocks with a clear error.
- R2.5 Generate an ed25519 key pair on the phone and show the public key to copy to `authorized_keys`.

### R3 Projects
- R3.1 A project = connection + root directory. Add, remove from recents, open, switch, reopen last.
- R3.2 Multiple projects per machine, multiple machines.

### R4 Explorer
- R4.1 Lazy tree (one directory per request), expand/collapse, virtualised list.
- R4.2 Create file/folder, rename, delete (with confirmation), copy, move, refresh, filename filter.
- R4.3 Icons per extension; hidden files toggle; project root shown.
- R4.4 All paths validated: must stay inside the project root (no `..` traversal, no NUL).

### R5 Editor
- R5.1 Syntax highlighting for js/jsx/ts/tsx/json/html/css/scss/py/java/kt/php/go/rs/md/yaml/xml/sql/sh/env.
- R5.2 Line numbers, active line, auto-indent, bracket matching, folding, find/replace, undo/redo, select all, copy/cut/paste.
- R5.3 Font size, line height, word wrap / horizontal scroll, tab size, theme from settings.
- R5.4 Keyboard-aware: the cursor line and editor toolbar stay above the Android keyboard.
- R5.5 Large-file guard: files above a limit open read-only or after confirmation; binary files are not opened as text.

### R6 Tabs
- R6.1 Multiple tabs, switch, close one / all, dirty indicator, confirm before discarding.
- R6.2 Restore open tabs and **unsaved buffers** after app restart or connection loss (drafts persisted locally).
- R6.3 Recent files list.
- R6.4 Save: manual and auto-save (off / after delay / on focus change). Conflict check: warn if the remote file changed since it was opened.

### R7 Terminal
- R7.1 Multiple sessions per project, switch, rename, close, restart, clear.
- R7.2 Real-time output, input via keyboard and key bar (Esc, Tab, Ctrl, Alt, arrows, ^C, ^D), paste, copy selection.
- R7.3 Resize follows the view (PTY window change).
- R7.4 Bounded scrollback buffer kept while navigating between screens.
- R7.5 Connection status and reconnect; tmux-backed sessions re-attach.

### R8 Claude CLI
- R8.1 Start `claude` (real executable) in the project root inside a PTY (tmux when available).
- R8.2 Full interactive TUI incl. approval prompts; image-free text input box with bracketed paste.
- R8.3 Stop / restart / reconnect; multiple project sessions; session list with status.
- R8.4 Detect `claude` missing / not authenticated and show a meaningful message.
- R8.5 Files Claude changes are visible in the editor (reload on focus / changed-on-disk detection).
- R8.6 Never bypass Claude CLI permissions (no `--dangerously-skip-permissions` added by the app).

### R9 Git
- R9.1 Status (staged / unstaged / untracked / deleted / conflicts), branch, ahead/behind.
- R9.2 Diff viewer per file (staged and unstaged).
- R9.3 Stage / unstage / discard (confirm), commit, pull, push, fetch.
- R9.4 Branch list, switch, create; merge-in-progress indicator; commit history.

### R10 Search
- R10.1 Text search across files, case-sensitive, whole word, regex; results grouped by file; open at line.
- R10.2 Filename search.
- R10.3 Exclusions: node_modules, .git, build, dist, configurable; result cap; debounced.
- R10.4 Replace in file(s) with preview and confirmation.

### R11 Settings
Theme, editor font size/family/line height/tab size/word wrap/auto-save, terminal font size/theme,
default shell, default connection, file exclusions, hidden files.

### R12 AI workspace
Claude tab: active sessions per project, start/attach, project shown, files changed (git status since
start) with jump-to-file, status.

## Non-functional

- Security: no secrets in JS/logs; host-key pinning; path validation; shell arguments always quoted
  with a single tested `shellQuote`; WebViews offline with CSP; `allowBackup=false`.
- Performance: lazy tree, virtualised lists, output batching per frame, scrollback caps, debounce,
  dispose WebViews/shells; never load a whole project.
- Errors: typed error codes from native (AUTH_FAILED, HOSTKEY_UNKNOWN, HOSTKEY_MISMATCH,
  UNREACHABLE, TIMEOUT, PERMISSION_DENIED, NOT_FOUND, DISCONNECTED, …) mapped to messages with a
  recovery action.
- Android: minSdk 26 (JGit needs java.nio.file), targetSdk 36, NDK r28, 16 KB page size.

## Acceptance (plane.md §19)
1 connect from phone · 2 browse real dirs · 3 open/edit · 4 save remote · 5 terminal · 6 real commands ·
7 claude CLI · 8 Claude modifies files · 9 changes visible in editor · 10 git · 11 mobile-comfortable ·
12 no unsaved-change loss on network drop · 13 stable in long sessions.

### R13 Local workspace (second brief)
- R13.1 Clone GitHub repositories (public; private with a token) over https with progress and cancel.
- R13.2 New / open / delete local projects; files stay on the phone and work offline.
- R13.3 Git panel works on local repositories (status, diff, stage, commit, pull, push, fetch,
  branches, merge, log, stash).
- R13.4 Linux environment inside the app: initialise, terminal (PTY, resize, Ctrl-C, several sessions),
  verified tools, apk package manager with logs and failures shown.
- R13.5 Claude CLI runs locally in the runtime, in the project folder; never silently on a server.
- R13.6 GitHub token stored encrypted (Android Keystore), only sent to github.com, never logged,
  sign-out and a link to revoke.
- R13.7 Home separates Local and Remote; the workspace shows which one is in use.

## Known technical limitations
- Without `tmux` on the server, a terminal/Claude session ends when the SSH connection drops.
- Android may suspend network for backgrounded apps; tmux sessions re-attach on return.
- Clipboard image paste into Claude CLI is not supported (text only).
