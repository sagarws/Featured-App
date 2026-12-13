# CONTEXT — hand-off for a new conversation

Snapshot: 2026-12-13. Read this first; details live in the files it points to.
No passwords, tokens or private keys are recorded here, by design. Never add them.

## 1. What this repo is

**MobileCode**: a React Native Android app (VS Code–style IDE) in `vs-code/`. It works in two modes:

- **Remote:** SSH/SFTP to a VPS or Mac (sshj, host-key pinning, Android Keystore secrets).
- **Local:** an embedded Termux-like Linux runtime inside the app (no Termux app needed). It runs proot plus an Alpine 3.25 rootfs in app storage and includes:
  - a PTY;
  - the real `apk` package manager;
  - JGit;
  - the Claude CLI.

Key docs (keep them current):

- `progress.md`: feature status table, what is device-verified, known issues.
- `ANDROID_RUNTIME_LIMITATIONS.md`: W^X, SELinux, execstack, 16 KB pages, DNS, what works and what doesn't.
- `README.md`, `LOCAL_DEVELOPMENT_SETUP.md`, `REMOTE_DEVELOPMENT_SETUP.md`, `PROJECT_REQUIREMENTS.md`, `IMPLEMENTATION_PLAN.md`, `plane.md` (original spec).

Rules from the spec: never mark an untested feature complete; never silently use a remote VPS for local execution.

## 2. Status of the phone app: done and device-verified

Verified on a Samsung SM-E566B (adb serial `RZGYC1A0C3K`, Android SDK 37, 16 KB pages).

- **Runtime**
  - proot ships as jniLibs (`useLegacyPackaging=true`); the rootfs ships as asset `rootfs-aarch64.tgz.bin`.
  - Built with `scripts/fetch-runtime.mjs`, which also compiles the guard-page shim.
- **Java (OpenJDK 21)** works, via the LD_PRELOAD shim `android/runtime-shim/guardpage.c` → `libmc-guardpage.so`.
  - The shim forces pthread guard pages ≥4096.
  - Without it, HotSpot's `mprotect(RWX)` hits a page the kernel merged into the thread stack VMA, and SELinux execstack denies it.
- **Toolchains and packages**
  - gcc 15.2 (build-base) compiles and runs C.
  - Package UI: install, remove, Update all, Cancel. Core packages are protected.
- **Cancel kills the whole process tree** (`LinuxRuntime.killTree` via `/proc/*/stat`; the pid is read by reflection).
  - apk does not roll back a cancelled install, so the log shows a note about it.
- **JGit**
  - clone uses a `.name.cloning` staging folder;
  - cancelling disconnects HTTP (`CancellableHttp` in `LocalGit.kt`);
  - Git menu: merge, stash save/pop/apply/delete, set remote.
- **DNS** uses the active network's servers, else any internet network's (carrier rmnet), else 1.1.1.1.
- **16 KB alignment:** `-Wl,-z,max-page-size=16384` on all native libraries.
- **Licenses screen** in Settings → About (`src/features/settings/licenses.ts`).
- **Remote regression passed:** host-key change, SFTP, editing, terminal, commit.
- **Checks:** `tsc` clean, eslint 0 errors, jest 26/26.
  - `assembleDebug` ≈61 MB; `assembleRelease` ≈39.5 MB.
- **Installed:** the release APK from 2026-12-13 06:37 is on the Samsung. Nothing in the app source changed after it.

**Open items**

- **Release signing:** set the gradle properties `MOBILECODE_RELEASE_STORE_FILE`/`_STORE_PASSWORD`/`_KEY_ALIAS`/`_KEY_PASSWORD`. Without them the build falls back to the debug key with a warning. The user hasn't decided yet.
- **Claude CLI** sign-in and an edit session on the phone still need the user.
- **OnePlus** (adb `88f71306`) has an older debug build and an unpushed local commit, "Offline edit of test.md". To do: install the new build and re-check the offline push message.
- **Samsung:** Java and build-base are installed from tests (~600 MB); the user can remove them.
- **Samsung test entries:** "Mac test" server and "testproj" project are stale and can be deleted.

Device-testing notes:

- Scratch helper scripts lived in the session scratchpad; recreate them if needed.
- Coordinates: screenshot px × 2.34 = device px.
- Never tap while the user is using the phone. An accidental tap once landed in WhatsApp.
- `am instrument` restarts the app, and doesn't work on the non-debuggable release build.

## 3. Reaching the Macs from any network (reverse SSH tunnels), live

**VPS (Hostinger):** `89.116.32.17`, Ubuntu 24.04, ufw active.

- Host key ed25519 `SHA256:qQrEwsjKwE/EEqBYQFx7DrpsueyPjDv9TPeJpXG9B9s`.
- Admin access from the office Mac (`apple`): `ssh -i ~/.ssh/featured_vps_setup -o IdentitiesOnly=yes root@89.116.32.17`. The public key is in root's `authorized_keys`.
- Account `mactunnel` (system user, nologin), configured in `/etc/ssh/sshd_config.d/60-featured-mac-tunnel.conf`:
  - `Match User mactunnel`
  - `AllowTcpForwarding remote`
  - `GatewayPorts clientspecified`
  - no TTY, no password
- `/home/mactunnel/.ssh/authorized_keys` has one line per Mac:
  - `restrict,port-forwarding,permitlisten="0.0.0.0:<port>",command="/bin/false" <mac tunnel key>`
- ufw allows 2299 and 2300 (and 22000–22999 for the desktop app's relay).
- The Featured App relay (desktop app) listens on `89.116.32.17:47900`.

| Mac | User | Public address | Mac SSH host key | Tunnel key comment |
|---|---|---|---|---|
| Office Mac (this one) | `apple` | `89.116.32.17:2299` | `SHA256:XVRAa07/LkWy22YIi5y8lqIn+zlhrTJ5BvTjul2o2lo` | `featured_tunnel@Mac` |
| Home Mac (new) | `Smile` | `89.116.32.17:2300` | `SHA256:g1NAp3xcKkmLdO9xnKyT9oNA/vaflAwrDpqZJr3oFEA` | `featured_tunnel@smile` |

On each Mac:

- **Tunnel service:** launchd agent `~/Library/LaunchAgents/com.featuredapp.reverse-tunnel.plist`.
  - Command: `ssh -N -R 0.0.0.0:<port>:localhost:22 mactunnel@89.116.32.17`, using key `~/.ssh/featured_tunnel` and known_hosts `~/.ssh/known_hosts_featured_tunnel`.
  - Options: KeepAlive, ExitOnForwardFailure, ServerAliveInterval 30.
  - Log: `~/Library/Logs/featured-reverse-tunnel.log`.
- **Keys only through the tunnel:** `/etc/ssh/sshd_config.d/200-relay-keys-only.conf` has `Match Address 127.0.0.1,::1` → `PasswordAuthentication no`, `KbdInteractiveAuthentication no`.
  - Verified: passwords are refused through the tunnel and still accepted on the LAN.
- **Phone keys** are in `~/.ssh/authorized_keys` (comment `mobilecode@android`). The office Mac has 3, of which only `SHA256:rVsoP+…gV8` is used by "Office Pc (internet)"; the other 2 are unused and can be removed.
- **Turn off:** `launchctl bootout gui/$(id -u)/com.featuredapp.reverse-tunnel`.
- **Add another Mac:**
  1. Use the next port (2301).
  2. Run `ufw allow 2301/tcp` on the VPS.
  3. Run the setup on the new Mac (the template is `~/Desktop/featured-new-mac-setup.md` on the office Mac; change the user, port and phone key).
  4. Append its tunnel key with `permitlisten="0.0.0.0:2301"`.

**Phone connections (Samsung)**

- "Office Pc": `apple@89.116.32.17:2299`, key auth. Verified on 5G with Wi-Fi off: connected, Darwin arm64.
- "Office Pc": `apple@192.168.1.16:22` (LAN).
- "Home Mac": should be set to `Smile@89.116.32.17:2300` with its existing key (`…/Ipvc`). The tunnel itself is verified from the internet; the phone edit is up to the user.
- "Hostinger": `root@89.116.32.17:22`, plus project "Algo-Trading".

The office Mac's Remote Login access group includes `apple` (added by the user), `vpsnlcse` and `root1`. Security notes:

- The user's Mac password is weak; that is why internet logins are key-only.
- Never store it, and tell the user not to paste passwords in chat.

## 4. Desktop app (sibling repo `../electron-app`): option B, uncommitted

VPS Manager → Internet (relay) gained a **"Log in as"** switch: App account (`vps…`, own sshd on 2222–2232) or **My account**, which tunnels to the system SSH on port 22.

- Types: `VpsRelayTarget = 'app' | 'system'`; `VpsManifest.relayTarget?`; `status.server.relayTarget`; `status.systemLogin { username, port, listening }`.
- Utils: `isRelayTarget`, `SYSTEM_SSH_PORT=22`.
- IPC: `VPS_IPC.setRelayTarget` (`vps:set-relay-target`) and the preload method `setRelayTarget`.
- `manager.ts`: `setRelayTarget` and `syncTunnel` choose the target port; probes port 22.
- `tunnel.ts`: `startTunnel(sshPort, serverDir | null, …)`; there is no log follower or ban for the system target, and it restarts when the target changes.
- UI: `SshConfigCard.tsx` (switch plus warnings) and `VpsManagerPage.tsx`.
- Tests: a new tunnel-switch test and a relay-target test. vitest 316 passed (1 skipped); both tsc configs clean; eslint clean.
- Docs: `docs/VPS_MANAGER.md` → "Logging in as your own account".
- Not committed, not rebuilt. The reverse tunnels in §3 made it unnecessary for now.

## 5. Working agreements

- Commit only when asked. Nothing from this session is committed: the electron-app changes are uncommitted, and this file is new.
- Stop only processes you started; don't touch the user's Metro (8081) or sshd.
- Ask before outward-facing changes (VPS config, firewall, exposing logins).
- Never write the old GitHub token (it was shown once in chat; the user was told to revoke it) or any password anywhere.
- Don't interact with the phone while it's in use, during calls or alarms.
