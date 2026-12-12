# MobileCode — a mobile code editor for your server (Android)

A VS Code–style workspace on an Android phone that works **directly on a remote machine over
SSH**: browse and edit files, run a real terminal, use git, search the project, and run the real
**Claude Code CLI** in a terminal on the server — with Claude's own permission prompts.

Nothing is stored on a middle server: the phone talks SSH to your VPS/Mac/Linux box.

| Spec & status | |
| --- | --- |
| [`plane.md`](plane.md) | Original brief |
| [`PROJECT_REQUIREMENTS.md`](PROJECT_REQUIREMENTS.md) | Decisions and requirements |
| [`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md) | Architecture and phases |
| [`progress.md`](progress.md) | What is done **and how it was tested**, known issues |

## Features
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

Layout:

```
android/app/src/main/java/com/mobilecode/ssh/   Kotlin SSH/SFTP/PTY module (sshj) + Keystore secrets
src/specs/NativeSsh.ts                           TurboModule spec
src/services/ssh, src/services/remote            typed SSH facade, remote fs/git/search, path checks
src/features/<feature>/                          connections, projects, workspace, explorer, editor,
                                                 terminal, claude, git, search, settings
scripts/                                         builds of the offline editor/terminal pages, icon map
```

iOS is not supported (the SSH module is Android-only). Release builds are signed with the
template debug key: replace it before distributing.

Third-party: CodeMirror (MIT), xterm.js (MIT), sshj (Apache-2.0), Bouncy Castle (MIT),
Codicons font (CC-BY-4.0).
