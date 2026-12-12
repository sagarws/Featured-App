# Remote Terminal

Use this computer's terminals and Claude Code from a phone (the Akshar mobile
app, `react-native-boiler-plate`), from any network, with no VPN, no Tailscale
and no sign-in.

Sidebar → **Remote Terminal**: allow phones on/off, this computer's ID, the
terminal agent's state, **Pair a phone** (QR code + 8-character code, 5 minutes),
paired phones (disconnect / remove), connected phones.

---

## 1. How it fits together

```
Phone app ──WebSocket──▶ relay 89.116.32.17:47900 ◀──TCP── Featured App ──ws://127.0.0.1──▶ remote-terminal agent
          (end-to-end encrypted: the relay only copies bytes)          (admin token)        (one pty per session)
```

- **Terminals** come from the existing `remote-terminal` agent (the one the
  Antigravity extension starts, `127.0.0.1:7420`, `~/.remote-terminal`). Featured
  App does not run shells itself, so the phone sees exactly the Shared Terminals
  the IDE shows, and offsets, input `seq`, replay and "pty size follows the
  active client" work as they do for the browser client.
- **Network**: the Remote Desktop relay. Featured App keeps its relay
  registration up while phone access is on (even when Remote Desktop itself is
  off; the LAN listener stays off in that case).
- **Security** reuses the Remote Desktop handshake (`electron/main/remote/core`):
  Ed25519 device identities, X25519 per connection, HKDF-SHA256, AES-256-GCM
  with strict counters, host signs the transcript. Purpose `terminal` is handled
  only by `electron/main/terminal/host.ts`.

## 2. Pairing and access

| Step | What happens |
|---|---|
| Pair a phone | A one-use code from `ABCDEFGHJKMNPQRSTUVWXYZ23456789` (8 chars), valid 5 min. 5 wrong tries cancel it. The QR code also carries the computer's ID, key fingerprint and relay address |
| Phone pairs | Proves the code with `HMAC(code, label ‖ "terminal-pair" ‖ transcript)` without sending it; the host answers with `"terminal-paired"` proof, so the phone knows it reached the computer that showed the code. With the QR code, the phone also checks the computer's key fingerprint before sending anything |
| Afterwards | The phone authenticates with its Ed25519 key (`device` method). The phone's public key and name are stored in `remote-terminal.json` (userData). No secrets are stored |
| Refused | `terminal-off`, `not-paired`, `wrong-code`, `no-pairing`, `rate-limited` (shared limiter), `agent-offline`, `too-many` (4 phones at once) |

Removing a phone disconnects it at once and refuses it from then on. The
**Allow phones** switch and the sidebar feature switch (`sidebarFeatures.json`
`terminal`) both close every phone connection when turned off.

## 3. What a phone may do (bridge filter)

Each phone gets its own admin WebSocket to the agent. `electron/main/terminal/protocol.ts`:

- `hello` is rewritten: client ID `fa-<phoneId>`, kind `web`.
- Allowed: session list/create/attach/detach/input/resize/rename/kill/forget, ping.
  `session.create` loses `shell` and `claudeArgs` (no custom binaries or Claude
  flags such as `--dangerously-skip-permissions`).
- `remote.set` only with `enabled: false` (emergency off). Only the computer
  turns it back on (button on the Remote Terminal page).
- Refused: pairing, devices, settings, URLs. Answers about them are not forwarded.
- When the agent reports remote access off, every phone gets `bye remote-disabled`.
- Slow phones (8 MB unsent) are disconnected (`slow`); idle links close after 45 s
  without traffic (the phone pings every 10 s).

## 4. Built-in terminal agent (no manual install)

Featured App carries the agent as a zip: `resources/terminal-agent/terminal-agent.zip` + `terminal-agent.json` (version, SHA-256, platforms). When **Allow phones** is on and no agent answers on its port, `electron/main/terminal/installer.ts`:

1. checks the zip against the SHA-256 in `terminal-agent.json` (refused if it differs);
2. unpacks it into `<userData>/terminal-agent/<version>/` (once per version; `zip.ts` refuses symlinks, absolute paths and `..`, and checks every CRC);
3. writes `<userData>/terminal-agent/bin/node`, a wrapper that runs this app's own Node (`ELECTRON_RUN_AS_NODE=1`), used for Claude Code's hook and by the IDE extension;
4. writes `~/.remote-terminal/install.json` (0600) so the IDE extension starts the same agent, unless it already points at another install that exists;
5. starts the agent detached with Electron's Node, so its terminals keep running when Featured App quits. Data stays in `~/.remote-terminal`; the agent binds 127.0.0.1 only, as always.

The target computer needs **no Node, npm, git or IDE extension**. An agent that is already running (started by the IDE or by hand) is used as it is. The page shows *Installing…* / *Starting…*, and **Install & start** / **Try again** when needed.

- Signed Mac builds run the agent in `<App> Helper (Plugin)`: helpers get `build/entitlements.mac.inherit.plist` (adds `disable-library-validation`) so they can load node-pty's ad-hoc signed `pty.node`; the app binary keeps library validation.
- The zip has macOS builds of node-pty (arm64 + x64). Windows/Linux show "not supported" and need the agent from the remote-terminal repo.
- Rebuild the zip after changing the agent: `npm run build` in `remote-terminal`, then `npm run terminal-agent` here (`RT_REPO=<path>` if the repo is not next to this one). Same input gives the same zip.

## 5. Images from the phone

A phone can paste an image into a prompt: `{t:'upload', id, seq, total, size, mime}` + binary chunk (≤ 1 MB each, ≤ 10 MB total, one upload at a time, 60 s idle limit). `electron/main/terminal/uploads.ts` accepts only real PNG / JPEG / GIF / WebP (checked by their bytes, whatever `mime` says), writes `<tmp>/featured-terminal-uploads/phone-<time>-<random>.<ext>` (folder 0700, file 0600, never overwritten), deletes files older than a day, and answers `{t:'uploaded', id, path}` or `{t:'upload-failed', id, code, message}`. The phone puts the path in its input box; Claude Code reads the image from there.

## 6. Files

| Path | What |
|---|---|
| `electron/main/terminal/protocol.ts` | codes, proofs, QR payload, message filter |
| `electron/main/terminal/agent.ts` | finds the agent (port, admin token), status monitor |
| `electron/main/terminal/bridge.ts` | one phone ⇄ one agent socket |
| `electron/main/terminal/host.ts` | pairing, auth, limits, connections |
| `electron/main/terminal/store.ts` | paired phones |
| `electron/main/terminal/uploads.ts` | images pasted on a phone (`tests/terminalUploads.test.ts`) |
| `electron/main/terminal/installer.ts`, `zip.ts` | install + start the built-in agent (`tests/terminalInstaller.test.ts`) |
| `scripts/build-terminal-agent.mjs` | builds `resources/terminal-agent/` from the remote-terminal repo |
| `electron/main/terminal/service.ts`, `ipc.ts` | wiring, status push, renderer API |
| `electron/main/remote/service.ts` | `setTerminalAccess`, relay status |
| `electron/renderer/terminal/` | Remote Terminal page |
| `tests/terminalHost.test.ts` | 17 tests: real handshake over TCP, fake agent |

## 7. Requirements

- macOS: nothing; the built-in agent is installed on **Allow phones** (section 4).
  Other systems: the `remote-terminal` agent running (Antigravity with the
  extension, or `npm run agent -- start` in that repo).
- The relay reachable from both sides: Remote Desktop's relay setting, or
  `REMOTE_SERVER.relay` (`shared/constants/remote.ts`) when none is set. The
  QR code tells the phone which relay to use.
