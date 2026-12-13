# MobileCode — a mobile code editor for Android (local and over SSH)

A VS Code–style workspace on an Android phone with two modes:

* **Local workspace.** Projects live on the phone. MobileCode bundles its own Linux environment (Alpine Linux, run by proot inside the app; no Termux app needed), which provides:
  * a real terminal;
  * Git, Node.js, npm, Python and pip from Alpine's signed repositories;
  * dev servers you can open in the phone's browser.
* **Remote workspace.** Works directly on a VPS/Mac/Linux box over SSH: files, terminal, git and the real **Claude Code CLI** on the server.

Nothing goes through a middle server. Local projects never leave the phone unless you push them.

| Spec & status | |
| --- | --- |
| [`plane.md`](plane.md) | Original brief |
| [`PROJECT_REQUIREMENTS.md`](PROJECT_REQUIREMENTS.md) | Decisions and requirements |
| [`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md) | Architecture and phases |
| [`progress.md`](progress.md) | What is done **and how it was tested**, known issues |
| [`ANDROID_RUNTIME_LIMITATIONS.md`](ANDROID_RUNTIME_LIMITATIONS.md) | Embedded Linux runtime: feasibility, architecture, licensing, limits |
| [`LOCAL_DEVELOPMENT_SETUP.md`](LOCAL_DEVELOPMENT_SETUP.md) | Using the local workspace on the phone |

## Features
- **Local workspace.**
  * Clone over https into app storage (JGit, with progress and cancel); private repositories with a GitHub token stored in the Android Keystore.
  * New/open/delete projects; Git panel on local repositories.
  * **Linux environment** screen with verified tools and an `apk` package manager with live logs.
  * Terminals run in the runtime, in the project folder; a foreground service keeps them running in the background.
  * The official Claude CLI runs in the runtime: install it under Tools, then start it from a local project.
- **Connections** — password, imported private key, or an ed25519 key generated on the phone
  (copy its public key into `~/.ssh/authorized_keys`). Host keys are pinned by SHA-256
  fingerprint after you confirm them. Secrets are encrypted with an Android Keystore key.
- **Explorer** — SFTP tree, quick file filter, new/rename/copy/move/delete, all confined to the
  project folder.
- **Editor** — CodeMirror 6 (offline), tabs, syntax highlighting, search/replace in file,
  coding key bar, unsaved edits kept on the phone across restarts, conflict detection when the
  file changes on the server.
- **Terminal** — real PTY shell (xterm.js) in the project folder, several sessions, key bar
  (Esc, Tab, Ctrl, Alt, arrows). If `tmux` is installed on the server, sessions survive
  dropped connections and app restarts.
- **Claude CLI** — starts the real `claude` executable in a terminal on the server (login
  shell, so your PATH applies) and shows which files changed since the session started.
- **Git** — status, diff, stage/unstage, discard, commit, pull/push, branches.
- **Search** — project-wide text search (ripgrep if present, else grep) and replace.
- **Settings** — dark/light/system theme, editor font/size/wrap/auto-save, terminal options.
- Phone portrait, phone landscape (side rail) and wide screens (split view).

## Server requirements
- OpenSSH with SFTP (standard on Linux/macOS).
- Optional: `tmux` (persistent sessions), `git`, `rg`, and Claude Code (`claude`) installed for
  the SSH user.

## Development
Requires Node ≥ 22, JDK 17 and the Android SDK (`android/local.properties` → `sdk.dir`).

```sh
npm install
npm start                      # Metro
npm run android                # debug build on a device/emulator
npm run typecheck && npx eslint src App.tsx && npx jest
npm run build:web              # rebuild the editor/terminal WebView pages after changing scripts/
npm run apk:release            # android/app/build/outputs/apk/release/app-release.apk
```

The embedded runtime's binaries (proot, talloc, libandroid-shmem and the Alpine minirootfs) are vendored into `android/app/src/main/{jniLibs,assets}`. Every file is pinned to a SHA-256 taken from signature-verified sources. To refresh them, update the pins and run:

```sh
node scripts/fetch-runtime.mjs
```

Debug builds include an instrumentation probe that runs checks inside the app process without UI:

```sh
adb shell am instrument -w -e step env,wx,install com.mobilecode/.RuntimeProbe
```

Layout:

```
android/app/src/main/java/com/mobilecode/ssh/   Kotlin SSH/SFTP/PTY module (sshj) + Keystore secrets
android/app/src/main/java/com/mobilecode/local/ LocalDev module: app-storage files, JGit, PTY, LinuxRuntime, RuntimeService
android/runtime-shim/                         guard-page preload for the runtime (lets OpenJDK start; see ANDROID_RUNTIME_LIMITATIONS.md)
android/pty/                                     JNI forkpty library
src/services/host, src/services/local, src/services/runtime   Local/Remote host abstraction, runtime + apk layer
src/specs/NativeSsh.ts                           TurboModule spec
src/services/ssh, src/services/remote            typed SSH facade, remote fs/git/search, path checks
src/features/<feature>/                          connections, projects, workspace, explorer, editor,
                                                 terminal, claude, git, search, settings
scripts/                                         builds of the offline editor/terminal pages, icon map
```

iOS is not supported (the SSH module is Android-only). Release builds are signed with the
template debug key: replace it before distributing.

Third-party: CodeMirror (MIT), xterm.js (MIT), sshj (Apache-2.0), Bouncy Castle (MIT),
Codicons font (CC-BY-4.0), Eclipse JGit (EDL-1.0), proot (GPL-2.0), talloc (LGPL-3.0),
libandroid-shmem (BSD-3-Clause), Alpine Linux minirootfs (various). Sources for the GPL/LGPL parts are listed in ANDROID_RUNTIME_LIMITATIONS.md §4.
