# Embedded Linux runtime — feasibility, architecture and Android limitations

Goal: a self-contained local development environment inside MobileCode (no Termux app, no
server) able to clone, edit, run Git/Node/npm/Python and the real Claude CLI on the phone.

Status legend: **Verified** = run on a device by us, with the result recorded below.
**Untested** = implemented or planned but not yet run on a device.

## 1. Platform facts that decide the design (measured)

| Fact | How it was checked | Result |
|---|---|---|
| Apps targeting API ≥ 29 cannot `execve()` files in their own writable storage (W^X) | Debug probe in the app's own process (`untrusted_app_34`, targetSdk 36, Android SDK 37, Samsung SM-E566B): copied an ELF into `files/` and ran it | **Denied, EACCES** (Verified) |
| Executables inside the APK's extracted native-library dir may run | Same probe ran `lib/arm64/libproot.so --version` | **Runs** (Verified) |
| Native libs exist as files only with `useLegacyPackaging = true` | Before the change `lib/arm64` was empty (`extractNativeLibs=false`) | Fixed in `android/app/build.gradle` (Verified) |
| Android ships toybox + mksh only | `/system/bin` on OnePlus (Android 15) and Samsung | No git, node, python, bash (Verified) |
| Android hides some `/proc` files from apps (`/proc/stat`, …) | proot-distro and Termux document it; we bind stand-ins when unreadable | Implemented; Node `os.cpus()` returned 8 (Verified) |
| Android's seccomp kills `io_uring_setup` | libuv ≥ 1.45 would use it | `UV_USE_IO_URING=0` set; Node ran (Verified) |
| Termux packages hard-code `/data/data/com.termux/files/usr` | Inspected the debs (RUNPATH, prefixes) | Cannot be used under another package name without rebuilding or path faking |
| Android denies making the current thread's stack executable (SELinux `execstack`) | strace of `java -version` in the runtime (Samsung): HotSpot maps a page that the kernel merges into the guard-less JavaMain thread stack, then `mprotect(RWX)` → **EACCES**. The same calls from Python, away from a stack, succeed | OpenJDK could not start ("Failed to mark memory page as executable"). Fixed by `libmc-guardpage.so` (below) (Verified) |
| Pages that are writable and executable are otherwise allowed (`execmem`) | Python `ctypes` mmap/mprotect RW→RX, RWX, W→WX in the runtime | Allowed (Verified); `READ_IMPLIES_EXEC` is ignored for 64-bit arm64 processes |

## 2. Approaches compared

| Approach | Works with targetSdk 36? | Packages | Size | Notes |
|---|---|---|---|---|
| A. Android shell only (mksh + toybox) | Yes | None | 0 | Built in as the fallback terminal. No git/node/python. |
| B. Termux app + loopback SSH | Yes (Termux itself targets API 28) | Termux apt | 0 in our APK | Rejected by the product owner: needs a separate app; Play Protect flags Termux. |
| C. Bionic binaries (NDK-built or Termux debs) executed directly | **No** — every exec from app storage is denied (§1) | — | — | Would need every binary inside the APK as `lib*.so`; impossible for an open package set. |
| D. Termux bootstrap relocated (rebuilt with our package name) + exec hook (termux-exec "system linker exec") | Partly | Our own rebuild of termux-packages; we'd host a repo | ~30 MB bootstrap | LD_PRELOAD hook misses static binaries; a full package rebuild + hosting a signed repo is a large ongoing cost. |
| **E. proot + Alpine Linux minirootfs (chosen)** | **Yes** (Verified) | Alpine `apk`, signed official repos, ~28 000 packages | **+4.2 MB APK** | proot intercepts exec and loads guest ELFs via its loader; musl userspace; Claude CLI has an official linux-arm64-musl build. |
| F. proot + Debian/Ubuntu rootfs | Yes | apt | 30–60 MB rootfs | Heavier; glibc only matters for software without musl builds. Can be added later as an optional image. |

### Why E

* It is the only option that runs an open set of real Linux programs under targetSdk 36 without a second app.
* One package manager with signature verification built in (`apk` checks every index and package against `/etc/apk/keys`).
* Small: the rootfs is 4 MB compressed, about 9 MB unpacked, and unpacks in about 0.3 s.
* Claude Code publishes `@anthropic-ai/claude-code-linux-arm64-musl`. It is a single binary needing only `libc.musl-aarch64.so.1`, which Alpine provides.

### Costs of E

* proot uses ptrace, so every syscall of a guest process is intercepted.
* CPU-bound code runs at native speed. Syscall-heavy work (npm installs, `git status` on big trees) is slower.
* Example: `apk add git nodejs npm python3 py3-pip bash` took 309 s on mobile data. Network time and proot overhead were not separated.

## 3. Architecture (implemented)

```
React Native (JS)
  services/runtime        initializeRuntime, checkRuntimeStatus, executeCommand, runTask,
                          createTerminalSession / sendTerminalInput / resizeTerminal /
                          terminateTerminalSession, installPackage / removePackage /
                          upgradePackages / getInstalledPackages / searchPackages,
                          getEnvironmentVariables, checkTools / installTool
  services/host LocalHost terminal → runtime shell when set up, else Android shell
  features/runtime        Linux environment screen (status, tools, apk, logs)
        │ TurboModule LocalDev (runtime* methods, events 'runtime:output', 'ssh:shellData')
Kotlin
  LinuxRuntime            unpack + verify image, configure (DNS, hosts, /proc stand-ins,
                          profile), build proot argv/env, map project paths
  LocalDevModule          exec / streamed tasks / PTY sessions (JNI forkpty in :pty)
  RuntimeService          foreground service while a local session or task runs
APK
  lib/arm64-v8a/libproot.so, libproot-loader.so, libtalloc.so, libandroid-shmem.so
  assets/runtime/rootfs-aarch64.tgz.bin (+ .sha256, version)
Device (app-private)
  files/runtime/rootfs    Alpine "/" (home = /root, /root/projects → workspaces)
  files/runtime/tmp       proot scratch
  files/runtime/proc      /proc stand-ins
  files/workspaces/…      projects, bound into the runtime at the same absolute path
```

### Notes

* Projects are visible at the same path in the explorer, the editor, JGit (Git panel) and the terminal, so there is a single copy of every file.
* Guest processes get a clean environment (`env -i`). `LD_LIBRARY_PATH` for proot itself never leaks into the guest.
* `LD_PRELOAD=/usr/lib/mobilecode/libmc-guardpage.so` is set in the guest (only when the file exists, since musl refuses to start programs with a missing preload). Source: `android/runtime-shim/guardpage.c`, built by `scripts/fetch-runtime.mjs` with the NDK for the musl target and installed into the rootfs on every start. It only turns `pthread_attr_setguardsize(…, 0)` into one page, so no thread stack can absorb a neighbouring mapping; that lets OpenJDK start (see §1).
* Cancelling a task kills the whole process tree (proot and its guests). `apk` itself does not roll back when stopped (SIGINT or SIGKILL): its database stays consistent, but files of packages already unpacked remain unregistered until the package is installed (completes it) or installed and removed (cleans up). The log says so after a cancelled install. Unowned files are not deleted automatically, because npm/pip global installs (Claude CLI included) are unowned too.

## 4. Dependencies and licensing

| Component | Version | Source / integrity | License | Shipped as |
|---|---|---|---|---|
| proot (Termux fork) | 5.1.107.105 | packages.termux.dev. InRelease signature verified (key 5A897D96E57CF20C, "Termux Releases") → Packages SHA-256 → deb SHA-256, pinned in `scripts/fetch-runtime.mjs` | GPL-2.0-or-later | `libproot.so`, `libproot-loader.so` |
| talloc | 2.5.0 | same chain | LGPL-3.0-or-later | `libtalloc.so` (DT_NEEDED/SONAME renamed from `libtalloc.so.2`, same length, no code changes) |
| libandroid-shmem | 0.7 | same chain | BSD-3-Clause | `libandroid-shmem.so` |
| guard-page shim | ours | built from `android/runtime-shim/guardpage.c` | same as the app | asset `runtime/libmc-guardpage.so` |
| Alpine minirootfs | 3.25.0 aarch64 | dl-cdn.alpinelinux.org. Detached signature verified (Natanael Copa, 0482D84022F52DF1C4E7CD43293ACD0907D9495A), SHA-256 pinned, re-checked on the device before unpacking | Various (busybox GPL-2.0, musl MIT, apk-tools GPL-2.0, …) | asset |
| Packages installed by the user | current Alpine | `apk` verifies RSA signatures against the keys in the rootfs | per package | downloaded on demand, not in the APK |
| Claude CLI | npm `@anthropic-ai/claude-code` (2.1.346 at time of writing) | npm registry integrity (sha512) | Anthropic commercial terms | installed by the user on demand, not in the APK |

### Obligations

* GPL/LGPL components are shipped unmodified, apart from the talloc soname rename.
* We must offer their corresponding source:
  * proot: https://github.com/termux/proot (with Termux's build recipe in termux-packages);
  * talloc: https://www.samba.org/ftp/talloc/;
  * Alpine package sources: https://gitlab.alpinelinux.org/alpine/aports.
* Settings → About → "Open-source licenses" lists each bundled component with its license and source link.
* talloc is dynamically linked (LGPL relinking is satisfied by the separate `.so`).
* We do not bundle Claude CLI. The user installs it from npm and signs in with their own account.

## 5. Size, memory and CPU

### Size (measured)

| What | Size |
|---|---|
| APK growth | ~4.2 MB: 4.04 MB rootfs (stored) + 0.17 MB compressed binaries. Debug arm64 APK: 30.2 MB. |
| Installed rootfs | ~9 MB |
| rootfs + git, nodejs, npm, python3, py3-pip, bash | 152 MB (apk report) |
| Claude CLI binary (when installed) | 323 MB more |
| `useLegacyPackaging` (native libs extracted on install) | Adds the uncompressed size of all native libs (React Native's included) to the installed footprint; estimated 20–30 MB. |

### Runtime cost

* **Idle:** no processes; nothing runs until a terminal or task starts.
* **proot process:** a few MB RSS, plus the guest program (Node ~50–100 MB, Claude CLI typically 200–400 MB).
* **Command round-trip:** 115 ms for a short command (proot start + `sh -lc`), measured.
* **CPU:** syscall-heavy workloads run several times slower than native under ptrace; compute-heavy code runs at native speed.

## 6. Claude CLI compatibility

| Question | Answer |
|---|---|
| Does an official build fit? | Yes: `claude-code-linux-arm64-musl` (Bun-compiled ELF). Interpreter `/lib/ld-musl-aarch64.so.1`. Only NEEDED: `libc.musl-aarch64.so.1` (inspected with llvm-readelf). |
| Install path | `apk add nodejs npm git ripgrep bash && npm install -g --allow-scripts=@anthropic-ai/claude-code @anthropic-ai/claude-code`. npm 12 blocks install scripts by default; without the flag Claude's postinstall (which links the native binary) is skipped and `claude` fails with exit 126. npm selects the musl/arm64 optional dependency. Offered as the "Claude CLI" tool on the Linux environment screen. `USE_BUILTIN_RIPGREP=0` is set (Alpine's ripgrep). |
| Terminal | Real PTY (JNI forkpty), xterm.js, resize, Ctrl-C. Launched with `exec claude` in the project folder inside the runtime. |
| Authentication | Claude's own sign-in flow in the terminal (browser link / code). The token is stored in `/root/.claude` inside app-private storage. |
| Run on a device? | **Runs** (OnePlus, Android 15): `claude --version` → 2.1.346; the interactive TUI starts in the app's terminal and reaches login. Signing in and a real editing session are not verified yet. |
| Known risks | Bun under ptrace (proot) has not been tried on Android. A 323 MB binary on small-RAM phones. Phantom-process limits (§7). If it fails, the exact blocker will be recorded here. |
| Never | Local Claude sessions never fall back to a server. Without the runtime the app says "Set up the Linux environment first". |

## 7. Android limitations (apply to the embedded runtime)

* **No root, no system changes.**
  * `-0` makes programs believe they are root inside the runtime only.
  * Ports below 1024 cannot be bound.
  * `apk` works because the rootfs belongs to the app.
* **Background execution.**
  * A foreground service (type `specialUse`, with a notification) runs while any local terminal or task is open, so `npm run dev` keeps serving `localhost` while you use a browser.
  * Without it Android freezes cached apps (Android 14+).
  * Starting it is only allowed while the app is visible (when the session opens).
  * Android may still kill the app under memory pressure.
* **Phantom process killer (Android 12+).**
  * Android can kill child processes of apps when the device-wide total exceeds 32.
  * Large parallel builds may be killed.
  * On Android 14+ this is relaxed under Developer options → "Disable child process restrictions".
  * Not yet observed in our tests.
* **Storage.**
  * The runtime and projects live in app-private storage. Uninstalling the app deletes them; unpushed commits are lost.
  * Shared storage (`/sdcard`) is not mounted into the runtime.
* **Network.**
  * DNS servers come from the active network, or else from another internet-capable network that lists some, or else 1.1.1.1 / 8.8.8.8. The Samsung (SDK 37) reported its active network without DNS while its second mobile interface (`rmnet0`) listed the carrier's; it now uses those (verified: `/etc/resolv.conf` shows the carrier resolvers, `nslookup github.com` answers). The OnePlus uses its carrier resolvers.
  * `localhost` servers are reachable from the phone's browser. They are not exposed to the LAN unless bound to `0.0.0.0` and the network allows it.
* **ptrace.** proot emulates ptrace only partly: `strace -f` ran (with a "PTRACE_??? not supported" warning); gdb is not tested. `/proc` is partly faked.
* **Executable stacks** are denied (see §1); programs that need one cannot run.
* **16 KB pages.** All native libraries in the APK are linked with 16 KB LOAD alignment (Android 15+ devices, Google Play requirement); checked with `llvm-readelf`. They are stored compressed (`useLegacyPackaging`, needed so they exist as files to execute), which Android 16's debug-build checker reports as "Unknown error"; that does not affect the ELF alignment.
* **CPU.** Only arm64-v8a builds carry the runtime. On other ABIs the screen reports "not available".
* **Hard links** become symlinks (`--link2symlink`), because Android denies `link()`.

## 8. Verified on devices

Both devices ran the debug build with no Termux installed. Checks were done inside the app's own process: the debug instrumentation `RuntimeProbe` plus the app UI.

| Check | Samsung SM-E566B (SDK 37) | OnePlus CPH2619 (Android 15) |
|---|---|---|
| exec from app storage denied / from jniLibs allowed | ✅ / ✅ | ✅ / ✅ |
| Unpack bundled rootfs (checksum verified) | ✅ 0.30 s | ✅ 0.64 s |
| `pwd`, `ls`, `id`, `uname`, create a file | ✅ | ✅ |
| `apk add git nodejs npm python3 py3-pip bash` (signed repos) | ✅ 309 s | ✅ 113 s (+ ripgrep) |
| git 2.56.1 · node v26.15.0 · npm 12.2.3 · Python 3.14.11 · pip 26.2.1 · bash 5.3.9 | ✅ | ✅ |
| DNS from the phone's networks | ✅ carrier resolvers (after the fix; public fallback before) | ✅ (carrier resolvers) |
| In a project: `git init`/`commit`, `npm install express` (68 packages, 13 s), `node server.js`, HTTP GET from Node and Python | not run (device disconnected) | ✅ |
| Files created in the runtime visible in the app's file explorer, Git panel status (JGit) correct | — | ✅ |
| Interactive terminal in the app (PTY, prompt in project folder, Ctrl-C) | — | ✅ |
| Foreground service while a session runs (`isForeground=true`, type specialUse) | — | ✅ |
| `node server.js` in the app, app sent to background, Chrome opens `http://127.0.0.1:3000` | — | ✅ page served |
| Claude CLI: `npm install -g --allow-scripts=@anthropic-ai/claude-code @anthropic-ai/claude-code`, `claude --version` | — | ✅ `2.1.346 (Claude Code)` |
| Claude CLI interactive in the app ("Start Claude CLI", PTY in the project folder) | — | ✅ onboarding TUI renders, reaches the login-method screen; sign-in not done yet |
| Disk use: rootfs with git, node, npm, python, pip, bash, ripgrep and Claude CLI | — | 646 MB (Claude package 309 MB) |
| OpenJDK 21 (`openjdk21-jdk`): `java -version`, run `H.java` | ✅ 21.0.13.1 after the guard-page fix (failed before) | — |
| C toolchain (`build-base`): gcc 15.2 compiles a C file; the binary runs in the runtime | ✅ | — |
| Package manager UI: search, install, remove, update all, cancel | ✅ update all (apk-tools 3.0.11→3.0.12), cancel (process tree gone, `[cancelled]` in log) | ✅ search, install, remove |
| Remote workspace over SSH after the local refactor (explorer, edit/save, Git stash/pop/commit, terminal, host-key change detection) | ✅ | — |

Reproduce:

```
adb shell am instrument -w -e step env,wx,install com.mobilecode/.RuntimeProbe
adb shell "am instrument -w -e step cmd -e cmd 'git --version; node --version' com.mobilecode/.RuntimeProbe"
```
