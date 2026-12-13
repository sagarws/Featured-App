#!/usr/bin/env node
/**
 * Vendors the embedded Linux runtime (arm64) into the Android app:
 *
 *   jniLibs/arm64-v8a/libproot.so          proot 5.1.107 (Termux build, GPL-2.0)  — runs as an executable
 *   jniLibs/arm64-v8a/libproot-loader.so   proot's loader (static)
 *   jniLibs/arm64-v8a/libtalloc.so         talloc 2.5.0 (LGPL-3.0), proot dependency
 *   jniLibs/arm64-v8a/libandroid-shmem.so  libandroid-shmem 0.7 (BSD-3-Clause), proot dependency
 *   assets/runtime/rootfs-aarch64.tgz.bin  Alpine Linux minirootfs 3.25.0 (MIT + per-package licenses)
 *   assets/runtime/libmc-guardpage.so      built here from android/runtime-shim/guardpage.c (NDK clang,
 *                                          musl target); preloaded in the runtime so OpenJDK can start
 *
 * Executables live in jniLibs because Android (targetSdk ≥ 29) only lets apps execute files
 * from the installed APK's native library directory, never from their writable data.
 *
 * Every file is checked against a pinned SHA-256. The pins were taken from indexes whose
 * signatures were verified: Termux's InRelease (key 5A897D96E57CF20C, "Termux Releases")
 * → Packages → .deb, and Alpine's detached signature (Natanael Copa,
 * 0482D84022F52DF1C4E7CD43293ACD0907D9495A). See ANDROID_RUNTIME_LIMITATIONS.md.
 *
 *   node scripts/fetch-runtime.mjs          (needs `tar` with xz support, and the NDK for the shim)
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const JNI = join(root, 'android/app/src/main/jniLibs/arm64-v8a');
const ASSETS = join(root, 'android/app/src/main/assets/runtime');
const TERMUX = 'https://packages.termux.dev/apt/termux-main/';
const DEBS = [
  { file: 'pool/main/p/proot/proot_5.1.107.105_aarch64.deb', sha256: 'da329490a50b9708d3be17357013cb3cd1c20b84c1849b51d437cb19ea2b1439',
    take: { 'usr/bin/proot': 'libproot.so', 'usr/libexec/proot/loader': 'libproot-loader.so' } },
  { file: 'pool/main/libt/libtalloc/libtalloc_2.5.0_aarch64.deb', sha256: '556591f43bb773ad8777e1a29522640866a55f95dab71914418b94a8c58ad5a7',
    take: { 'usr/lib/libtalloc.so.2.5.0': 'libtalloc.so' } },
  { file: 'pool/main/liba/libandroid-shmem/libandroid-shmem_0.7_aarch64.deb', sha256: '0da3a24d558b93c92bcf8d611e0826a99ff96e396b148e6cdf33b47c47c57ff6',
    take: { 'usr/lib/libandroid-shmem.so': 'libandroid-shmem.so' } },
];
const ROOTFS = {
  url: 'https://dl-cdn.alpinelinux.org/alpine/v3.25/releases/aarch64/alpine-minirootfs-3.25.0-aarch64.tar.gz',
  sha256: 'd5b86450b26f7c28fd3a9384615e5b7054d1fb16addcabd8444478598dfb7672',
};

const sha = b => createHash('sha256').update(b).digest('hex');
async function get(url, want) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status} (Termux keeps only the newest version: update the pins)`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (sha(buf) !== want) throw new Error(`${url}: SHA-256 mismatch (got ${sha(buf)})`);
  return buf;
}

/** Minimal `ar` reader for .deb files. */
function arMembers(buf) {
  if (buf.subarray(0, 8).toString() !== '!<arch>\n') throw new Error('not an ar archive');
  const out = {};
  for (let off = 8; off + 60 <= buf.length; ) {
    const name = buf.subarray(off, off + 16).toString().trim().replace(/\/$/, '');
    const size = Number(buf.subarray(off + 48, off + 58).toString().trim());
    out[name] = buf.subarray(off + 60, off + 60 + size);
    off += 60 + size + (size % 2);
  }
  return out;
}

/** Same-length in-place rename of a NUL-terminated string in an ELF's string tables. */
function renameString(buf, from, to) {
  const a = Buffer.from(`${from}\0`);
  const b = Buffer.concat([Buffer.from(to), Buffer.alloc(a.length - to.length)]);
  let n = 0;
  for (let i = buf.indexOf(a); i !== -1; i = buf.indexOf(a, i + 1)) {
    if (buf[i - 1] !== 0) continue; // only whole strings
    b.copy(buf, i);
    n++;
  }
  return n;
}

mkdirSync(JNI, { recursive: true });
mkdirSync(ASSETS, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'mc-runtime-'));
try {
  for (const deb of DEBS) {
    const members = arMembers(await get(TERMUX + deb.file, deb.sha256));
    const data = Object.keys(members).find(k => k.startsWith('data.tar'));
    const dir = join(tmp, deb.sha256);
    mkdirSync(dir);
    writeFileSync(join(dir, data), members[data]);
    execFileSync('tar', ['-xf', join(dir, data), '-C', dir]);
    for (const [from, to] of Object.entries(deb.take)) {
      const elf = readFileSync(join(dir, 'data/data/com.termux/files', from));
      // jniLibs must be named lib*.so: proot links against libtalloc.so.2.
      renameString(elf, 'libtalloc.so.2', 'libtalloc.so');
      writeFileSync(join(JNI, to), elf);
      console.log(`${to.padEnd(22)} ${sha(elf)}  (${from} from ${deb.file.split('/').pop()})`);
    }
  }
  const rootfs = await get(ROOTFS.url, ROOTFS.sha256);
  writeFileSync(join(ASSETS, 'rootfs-aarch64.tgz.bin'), rootfs);
  writeFileSync(join(ASSETS, 'rootfs-aarch64.tgz.bin.sha256'), `${ROOTFS.sha256}\n`);
  writeFileSync(join(ASSETS, 'rootfs.version'), 'alpine-3.25.0\n');
  console.log(`rootfs-aarch64.tgz.bin ${ROOTFS.sha256}  (${ROOTFS.url.split('/').pop()})`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
buildGuardShim();

/** Compiles the guard-page shim (see android/runtime-shim/guardpage.c) with the project's NDK. */
function buildGuardShim() {
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || join(process.env.HOME, 'Library/Android/sdk');
  const ndkVersion = /ndkVersion\s*=\s*"([^"]+)"/.exec(readFileSync(join(root, 'android/build.gradle'), 'utf8'))?.[1];
  const host = process.platform === 'darwin' ? 'darwin-x86_64' : process.platform === 'win32' ? 'windows-x86_64' : 'linux-x86_64';
  const clang = join(sdk, 'ndk', ndkVersion ?? '', 'toolchains/llvm/prebuilt', host, 'bin', process.platform === 'win32' ? 'clang.exe' : 'clang');
  if (!ndkVersion || !existsSync(clang)) throw new Error(`NDK ${ndkVersion} not found at ${clang}`);
  const out = join(ASSETS, 'libmc-guardpage.so');
  execFileSync(clang, ['--target=aarch64-linux-musl', '-O2', '-fPIC', '-shared', '-nostdlib', '-fuse-ld=lld',
    '-Wl,-z,max-page-size=16384', '-Wl,-soname,libmc-guardpage.so', '-Wl,--build-id=none', '-o', out,
    join(root, 'android/runtime-shim/guardpage.c')]);
  console.log(`libmc-guardpage.so     ${sha(readFileSync(out))}  (built from android/runtime-shim/guardpage.c)`);
}
if (!existsSync(join(JNI, 'libproot.so'))) process.exit(1);
