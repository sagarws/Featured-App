# MobileCode — Implementation Plan

See [`PROJECT_REQUIREMENTS.md`](./PROJECT_REQUIREMENTS.md) for the requirements and
decisions, and [`progress.md`](./progress.md) for status.

## Architecture

```
┌──────────────────────── Android app (RN 0.85, TS) ─────────────────────────┐
│ Screens / components  (features/*/screens, components)                      │
│        ↓                                                                    │
│ Hooks + Zustand stores (features/*/store)  ── MMKV persistence              │
│        ↓                                                                    │
│ Services (services/ssh, services/remote: fs, git, search, terminal, claude) │
│        ↓                                                                    │
│ NativeSsh TurboModule (Kotlin, sshj + BouncyCastle)                         │
│   connections · exec · SFTP · PTY shells · Keystore secrets · keygen        │
│   events: shellData / shellExit / connectionLost                            │
│ WebViews: CodeMirror 6 editor page · xterm.js terminal page (both inlined)  │
└───────────────────────────────┬─────────────────────────────────────────────┘
                                │ SSH (host key pinned)
┌───────────────────────────────▼──────────────────────────────┐
│ VPS / dev machine: OpenSSH · sh · git · [tmux] · [claude] · [rg] │
└──────────────────────────────────────────────────────────────┘
```

## Folder layout

```
vs-code/
  android/app/src/main/java/com/mobilecode/ssh/   SshModule.kt, SshPackage.kt, SecretStore.kt, …
  scripts/build-editor-html.mjs                   CodeMirror bundle → editorHtml.generated.ts
  scripts/build-terminal-html.mjs                 xterm bundle → terminalHtml.generated.ts
  src/
    specs/NativeSsh.ts                            codegen spec (imported only by services/ssh)
    services/ssh/                                 typed wrapper, errors, events
    services/remote/                              shellQuote, paths, fs, git, search, terminal, claude
    store/mmkv.ts                                 all storage keys
    theme/                                        tokens + dark/light
    navigation/                                   stack + workspace shell
    features/
      connections/  projects/  explorer/  editor/  terminal/  claude/  git/  search/  settings/  workspace/
    shared/components, hooks, utils
```

## Milestones (plane.md §17)

| Phase | Scope | Exit test |
|---|---|---|
| 1 Foundation | scaffold, theme, navigation, workspace shell, connections CRUD, secret store | typecheck/lint/jest; app runs on device |
| 2 Remote explorer | native SSH connect/host keys/SFTP, project selection, tree + file ops | browse & modify files on a real sshd |
| 3 Editor | CodeMirror page, tabs, save/auto-save, drafts, find/replace | edit & save, verify on server |
| 4 Terminal | PTY shells, xterm page, key bar, multiple sessions, tmux attach | run git/npm/node on device |
| 5 Claude CLI | Claude sessions, detection, AI workspace, changed files | real `claude` edits a file, editor shows it |
| 6 Git | status, diff, stage/commit, branches, pull/push, log | operations against real repo |
| 7 Advanced | global search/replace, settings, recents, perf | — |
| 8 QA | e2e on device, release build, security review | release APK installs and passes acceptance list |

## Testing approach
- Unit (jest): shellQuote, path validation, git porcelain parser, grep parser, stores, key sequences.
- Native + integration: a user-level `sshd` on this Mac (own config, port 2299, pubkey only) exposed
  to the phone with `adb reverse tcp:2299 tcp:2299`; drive the app on the connected Samsung device.
