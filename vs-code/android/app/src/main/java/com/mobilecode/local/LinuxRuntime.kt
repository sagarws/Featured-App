package com.mobilecode.local

import android.content.Context
import android.net.ConnectivityManager
import android.os.Build
import android.system.ErrnoException
import android.system.Os
import java.io.BufferedInputStream
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.security.MessageDigest
import java.util.zip.GZIPInputStream
import com.mobilecode.ssh.SshError

/**
 * The embedded Linux userspace: Alpine Linux (musl) run through proot.
 *
 * Why this shape (see ANDROID_RUNTIME_LIMITATIONS.md):
 *  - Apps targeting API 29+ cannot execve() files in their writable storage (W^X).
 *    The only executables an app may start are system binaries and the APK's extracted
 *    native libraries, so proot and its loader ship as jniLibs (lib*.so).
 *  - proot (ptrace) intercepts every execve() inside the guest and starts the program
 *    through its loader, which maps the guest ELF instead of exec'ing it: that is what lets
 *    git, node or python from the rootfs run at all. It also maps the rootfs onto "/".
 *  - Alpine's own package manager (apk, signed repositories) installs real packages.
 *
 * Layout under filesDir/runtime/:
 *   rootfs/    Alpine root filesystem ("/" inside the runtime; /root is the home folder)
 *   tmp/       proot's scratch space
 *   proc/      stand-ins for /proc files Android hides from apps (stat, loadavg, …)
 * Projects stay in filesDir/workspaces and appear at the same absolute path inside.
 */
class LinuxRuntime(private val context: Context) {
  val nativeDir = File(context.applicationInfo.nativeLibraryDir)
  val files: File = context.filesDir.canonicalFile
  val base = File(files, "runtime")
  val rootfs = File(base, "rootfs")
  val workspaces = File(files, "workspaces")
  private val tmp = File(base, "tmp")
  private val fakeProc = File(base, "proc")
  private val marker = File(base, "installed")

  val proot get() = File(nativeDir, "libproot.so")
  private val loader get() = File(nativeDir, "libproot-loader.so")

  /** This build carries the runtime for this CPU (arm64 only). */
  val supported get() = proot.canExecute() && loader.exists() && Build.SUPPORTED_ABIS.contains("arm64-v8a")
  val installed get() = marker.exists() && File(rootfs, "bin/busybox").exists()
  val installedVersion get() = if (marker.exists()) marker.readText().trim() else ""
  val bundledVersion get() = context.assets.open("runtime/rootfs.version").use { it.readBytes().decodeToString().trim() }

  // ── install ──────────────────────────────────────────────────────────────

  /** Unpacks the bundled, checksum-verified rootfs. Idempotent; never touches projects. */
  @Synchronized
  fun install(progress: (String) -> Unit) {
    if (!supported) throw SshError("UNSUPPORTED", "The Linux runtime is only available on 64-bit ARM phones (arm64-v8a).")
    if (installed) return configure()
    base.mkdirs()
    val staging = File(base, "rootfs.partial")
    deleteTree(staging)
    staging.mkdirs()
    progress("Verifying the bundled Alpine Linux image")
    val want = context.assets.open("runtime/rootfs-aarch64.tgz.bin.sha256").use { it.readBytes().decodeToString().trim() }
    val got = context.assets.open("runtime/rootfs-aarch64.tgz.bin").use { sha256(it) }
    if (got != want) throw SshError("FAILED", "The bundled runtime image is damaged (checksum mismatch). Reinstall the app.")
    progress("Unpacking Alpine Linux")
    context.assets.open("runtime/rootfs-aarch64.tgz.bin").use { untar(GZIPInputStream(BufferedInputStream(it, 64 * 1024)), staging) }
    deleteTree(rootfs)
    if (!staging.renameTo(rootfs)) throw SshError("FAILED", "Could not move the runtime into place")
    progress("Configuring")
    configure()
    marker.writeText("$bundledVersion\n")
  }

  @Synchronized
  fun uninstall() {
    deleteTree(rootfs)
    deleteTree(File(base, "rootfs.partial"))
    marker.delete()
  }

  /** Per-start setup: DNS, hosts, /tmp, /proc stand-ins, shell profile. Cheap. */
  fun configure() {
    tmp.mkdirs()
    workspaces.mkdirs()
    File(rootfs, "tmp").apply { mkdirs(); chmod(this, "1777".toInt(8)) }
    File(rootfs, "root").mkdirs()
    File(rootfs, "etc/resolv.conf").writeText(dnsServers().joinToString("") { "nameserver $it\n" })
    File(rootfs, "etc/hosts").writeText("127.0.0.1 localhost\n::1 localhost ip6-localhost ip6-loopback\n")
    File(rootfs, "etc/profile.d").mkdirs()
    File(rootfs, "etc/profile.d/mobilecode.sh").writeText(
      """
      # MobileCode runtime (Alpine Linux in proot). Generated: edit ~/.profile instead.
      export PS1='\[\e[32m\]\W\[\e[0m\] \$ '
      alias ll='ls -la'
      alias ..='cd ..'
      projects() { cd "${'$'}WORKSPACES/${'$'}1"; }
      """.trimIndent() + "\n",
    )
    val link = File(rootfs, "root/projects")
    if (lstat(link) == null) try { Os.symlink(workspaces.path, link.path) } catch (_: ErrnoException) {}
    writeFakeProc()
    installGuardShim()
  }

  /** Preloaded in the guest: keeps a guard page under thread stacks so OpenJDK can start (see guardpage.c). */
  private val guardShim get() = File(rootfs, "usr/lib/mobilecode/libmc-guardpage.so")

  private fun installGuardShim() {
    val bytes = try { context.assets.open("runtime/libmc-guardpage.so").use { it.readBytes() } } catch (_: java.io.IOException) { return }
    val f = guardShim
    if (f.exists() && f.readBytes().contentEquals(bytes)) return
    f.parentFile?.mkdirs()
    File(f.path + ".tmp").apply { writeBytes(bytes); renameTo(f) }
  }

  // ── commands ─────────────────────────────────────────────────────────────

  /** Environment of the proot process itself (not the guest). */
  fun hostEnv(): Map<String, String> = linkedMapOf(
    "PROOT_TMP_DIR" to tmp.path,
    "PROOT_LOADER" to loader.path,
    "LD_LIBRARY_PATH" to nativeDir.path,
    "HOME" to File(rootfs, "root").path,
    "PATH" to "/system/bin",
  )

  /** Environment inside the runtime. */
  fun guestEnv(cwd: String): Map<String, String> = linkedMapOf(
    "HOME" to "/root",
    "USER" to "root",
    "LOGNAME" to "root",
    "PWD" to cwd,
    "SHELL" to shell(),
    "PATH" to "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/root/.local/bin",
    "TERM" to "xterm-256color",
    "COLORTERM" to "truecolor",
    "LANG" to "C.UTF-8",
    "TMPDIR" to "/tmp",
    "WORKSPACES" to workspaces.path,
    // Android's seccomp policy kills processes that call io_uring_setup; libuv (Node) would.
    "UV_USE_IO_URING" to "0",
    // Claude CLI on musl: use Alpine's ripgrep package (its bundled one is glibc-only).
    "USE_BUILTIN_RIPGREP" to "0",
    "MOBILECODE_RUNTIME" to "1",
  ).apply {
    // Only when present: musl refuses to start any program whose LD_PRELOAD library is missing.
    if (guardShim.exists()) put("LD_PRELOAD", "/usr/lib/mobilecode/libmc-guardpage.so")
  }

  fun shell(): String = if (File(rootfs, "bin/bash").exists()) "/bin/bash" else "/bin/sh"

  /** argv that runs [command] (or an interactive login shell when empty) in [cwd] inside the runtime. */
  fun argv(command: String, cwd: String): Array<String> {
    val args = mutableListOf(
      proot.path,
      "--kill-on-exit",
      "--link2symlink",
      "-0",
      "-r", rootfs.path,
      "-b", "/dev",
      "-b", "/proc",
      "-b", "/sys",
      "-b", "/dev/urandom:/dev/random",
      "-b", "/proc/self/fd:/dev/fd",
      "-b", "/proc/self/fd/0:/dev/stdin",
      "-b", "/proc/self/fd/1:/dev/stdout",
      "-b", "/proc/self/fd/2:/dev/stderr",
      "-b", "${File(rootfs, "tmp").path}:/dev/shm",
      "-b", workspaces.path,
    )
    for (name in FAKE_PROC) {
      if (!File("/proc/$name").canRead()) args += listOf("-b", "${File(fakeProc, name).path}:/proc/$name")
    }
    args += listOf("-w", cwd, "/usr/bin/env", "-i")
    args += guestEnv(cwd).map { (k, v) -> "$k=$v" }
    val sh = shell()
    args += if (command.isEmpty()) listOf(sh, "-l") else listOf(sh, "-lc", command)
    return args.toTypedArray()
  }

  /** Guest working directory for a host path: projects map 1:1, anything else → /root. */
  fun guestCwd(hostCwd: String): String {
    if (hostCwd.isEmpty()) return "/root"
    val f = File(hostCwd).canonicalFile
    return if (f.path == workspaces.path || f.path.startsWith(workspaces.path + "/")) f.path else "/root"
  }

  /** Host directory the proot process starts in. */
  fun hostCwd(guestCwd: String): File = if (guestCwd.startsWith(workspaces.path)) File(guestCwd) else File(rootfs, "root")

  fun process(command: String, hostCwd: String): ProcessBuilder {
    if (!installed) throw SshError("NOT_INSTALLED", "The Linux runtime is not set up yet")
    configure()
    val cwd = guestCwd(hostCwd)
    val pb = ProcessBuilder(*argv(command, cwd)).directory(hostCwd(cwd))
    pb.environment().apply { clear(); putAll(hostEnv()) }
    return pb
  }

  // ── helpers ──────────────────────────────────────────────────────────────

  private fun dnsServers(): List<String> {
    val cm = context.getSystemService(ConnectivityManager::class.java) ?: return listOf("1.1.1.1", "8.8.8.8")
    fun dnsOf(n: android.net.Network?) =
      n?.let { cm.getLinkProperties(it) }?.dnsServers?.mapNotNull { it.hostAddress?.substringBefore('%') }.orEmpty()
    // The active network first. Some phones report it without DNS servers while another
    // internet-capable network (e.g. a second mobile interface) lists the carrier's; use those.
    // Offline or none reported: public resolvers (only used for names the user looks up).
    @Suppress("DEPRECATION")
    val others = cm.allNetworks.asSequence()
      .filter { cm.getNetworkCapabilities(it)?.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET) == true }
      .map(::dnsOf)
    return (sequenceOf(dnsOf(cm.activeNetwork)) + others).firstOrNull { it.isNotEmpty() } ?: listOf("1.1.1.1", "8.8.8.8")
  }

  /** Android hides these from apps; programs (top, os.cpus(), ps) expect them. */
  private fun writeFakeProc() {
    fakeProc.mkdirs()
    val cpus = Runtime.getRuntime().availableProcessors()
    val stat = StringBuilder("cpu  1957 0 2877 93280 262 342 254 87 0 0\n")
    for (i in 0 until cpus) stat.append("cpu$i 31 0 226 12027 82 10 4 9 0 0\n")
    stat.append("intr 0\nctxt 0\nbtime 0\nprocesses 0\nprocs_running 1\nprocs_blocked 0\nsoftirq 0 0 0 0 0 0 0 0 0 0 0\n")
    File(fakeProc, "stat").writeText(stat.toString())
    File(fakeProc, "loadavg").writeText("0.12 0.07 0.02 2/165 765\n")
    File(fakeProc, "uptime").writeText("${android.os.SystemClock.elapsedRealtime() / 1000}.00 0.00\n")
    File(fakeProc, "version").writeText("Linux version ${System.getProperty("os.version")} (android) #1 SMP PREEMPT\n")
    File(fakeProc, "vmstat").writeText("nr_free_pages 100000\n")
  }

  /**
   * Minimal tar reader (ustar + GNU long names + pax paths): files, directories, symlinks,
   * hard links (copied: Android denies link() to apps). Paths are confined to [dest].
   */
  private fun untar(input: InputStream, dest: File) {
    val root = dest.canonicalPath
    val header = ByteArray(512)
    var longName: String? = null
    var longLink: String? = null
    val links = mutableListOf<Pair<File, String>>()
    while (true) {
      if (!readFully(input, header)) break
      if (header.all { it.toInt() == 0 }) break
      val type = header[156].toInt().toChar()
      val size = octal(header, 124, 12)
      var name = longName ?: run {
        val prefix = cstr(header, 345, 155)
        val n = cstr(header, 0, 100)
        if (prefix.isNotEmpty() && cstr(header, 257, 5) == "ustar") "$prefix/$n" else n
      }
      val linkName = longLink ?: cstr(header, 157, 100)
      longName = null
      longLink = null
      when (type) {
        'L', 'K' -> {
          val v = readString(input, size)
          if (type == 'L') longName = v else longLink = v
          continue
        }
        'x' -> {
          val pax = readString(input, size)
          Regex("""\d+ (\w+)=(.*)\n""").findAll(pax).forEach { m ->
            if (m.groupValues[1] == "path") longName = m.groupValues[2]
            if (m.groupValues[1] == "linkpath") longLink = m.groupValues[2]
          }
          continue
        }
        'g' -> { skip(input, padded(size)); continue }
      }
      name = name.trimStart('/').removePrefix("./")
      if (name.isEmpty() || name == ".") { skip(input, padded(size)); continue }
      if (name.split('/').any { it == ".." }) throw SshError("FAILED", "Unsafe path in runtime image: $name")
      val out = File(dest, name)
      val parent = out.parentFile!!
      parent.mkdirs()
      if (!parent.canonicalPath.let { it == root || it.startsWith("$root/") }) throw SshError("FAILED", "Unsafe path in runtime image: $name")
      val mode = (octal(header, 100, 8) and 0x1FF).toInt()
      when (type) {
        '5' -> { out.mkdirs(); chmod(out, mode or "700".toInt(8)) }
        '2' -> { if (lstat(out) != null) out.delete(); Os.symlink(linkName, out.path); skip(input, padded(size)) }
        '1' -> { links += out to linkName.trimStart('/').removePrefix("./"); skip(input, padded(size)) }
        '0', '\u0000', '7' -> {
          if (lstat(out) != null) out.delete()
          FileOutputStream(out).use { o -> copyN(input, o, size) }
          skip(input, padded(size) - size)
          chmod(out, mode or "600".toInt(8))
        }
        else -> skip(input, padded(size)) // devices and fifos are not needed
      }
    }
    for ((out, target) in links) {
      val src = File(dest, target)
      if (src.isFile) { src.copyTo(out, overwrite = true); chmod(out, Os.stat(src.path).st_mode and 0x1FF) }
    }
  }

  private fun padded(size: Long) = (size + 511) / 512 * 512
  private fun cstr(b: ByteArray, off: Int, len: Int): String {
    var end = off
    while (end < off + len && b[end].toInt() != 0) end++
    return String(b, off, end - off, Charsets.UTF_8)
  }
  private fun octal(b: ByteArray, off: Int, len: Int): Long {
    if (b[off].toInt() and 0x80 != 0) { // base-256
      var v = 0L
      for (i in off + 1 until off + len) v = (v shl 8) or (b[i].toLong() and 0xFF)
      return v
    }
    val s = cstr(b, off, len).trim()
    return if (s.isEmpty()) 0 else s.toLong(8)
  }
  private fun readFully(input: InputStream, buf: ByteArray): Boolean {
    var n = 0
    while (n < buf.size) {
      val r = input.read(buf, n, buf.size - n)
      if (r < 0) {
        if (n == 0) return false
        throw SshError("FAILED", "Truncated runtime image")
      }
      n += r
    }
    return true
  }
  private fun readString(input: InputStream, size: Long): String {
    val b = ByteArray(size.toInt())
    readFully(input, b)
    skip(input, padded(size) - size)
    return String(b, Charsets.UTF_8).trimEnd('\u0000')
  }
  private fun skip(input: InputStream, n: Long) {
    var left = n
    val buf = ByteArray(8192)
    while (left > 0) {
      val r = input.read(buf, 0, minOf(buf.size.toLong(), left).toInt())
      if (r < 0) throw SshError("FAILED", "Truncated runtime image")
      left -= r
    }
  }
  private fun copyN(input: InputStream, out: FileOutputStream, size: Long) {
    var left = size
    val buf = ByteArray(64 * 1024)
    while (left > 0) {
      val r = input.read(buf, 0, minOf(buf.size.toLong(), left).toInt())
      if (r < 0) throw SshError("FAILED", "Truncated runtime image")
      out.write(buf, 0, r)
      left -= r
    }
  }

  companion object {
    private val FAKE_PROC = listOf("stat", "loadavg", "uptime", "version", "vmstat")

    /** PID of a started process: Android's java.lang.Process implementation keeps it in a private `pid` field. */
    fun pidOf(p: Process): Int? {
      var c: Class<*>? = p.javaClass
      while (c != null) {
        try {
          return c.getDeclaredField("pid").apply { isAccessible = true }.getInt(p)
        } catch (_: NoSuchFieldException) {
          c = c.superclass
        } catch (_: Throwable) {
          return null
        }
      }
      return null
    }

    /**
     * SIGKILLs [root] and every descendant (proot's guests are its children; killing proot alone
     * leaves e.g. `apk` running). Children are found from /proc/<pid>/stat; deepest first.
     */
    fun killTree(root: Int) {
      val parent = HashMap<Int, Int>()
      File("/proc").listFiles()?.forEach { d ->
        val pid = d.name.toIntOrNull() ?: return@forEach
        val stat = try { File(d, "stat").readText() } catch (_: Exception) { return@forEach }
        // pid (comm) state ppid …  — comm may contain spaces/parentheses, so parse after the last ')'.
        stat.substringAfterLast(')').trim().split(' ').getOrNull(1)?.toIntOrNull()?.let { parent[pid] = it }
      }
      val order = ArrayList<Int>()
      fun walk(pid: Int) {
        parent.filterValues { it == pid }.keys.forEach(::walk)
        order += pid
      }
      walk(root)
      for (pid in order) try { Os.kill(pid, android.system.OsConstants.SIGKILL) } catch (_: ErrnoException) {}
    }

    fun sha256(input: InputStream): String {
      val md = MessageDigest.getInstance("SHA-256")
      val buf = ByteArray(64 * 1024)
      while (true) {
        val n = input.read(buf)
        if (n < 0) break
        md.update(buf, 0, n)
      }
      return md.digest().joinToString("") { "%02x".format(it) }
    }

    fun lstat(f: File) = try { Os.lstat(f.path) } catch (_: ErrnoException) { null }

    fun chmod(f: File, mode: Int) = try { Os.chmod(f.path, mode) } catch (_: ErrnoException) {}

    /** Deletes without following symlinks out of the tree. */
    fun deleteTree(f: File): Boolean {
      val st = lstat(f) ?: return true
      if (android.system.OsConstants.S_ISDIR(st.st_mode)) {
        chmod(f, "700".toInt(8))
        f.listFiles()?.forEach { deleteTree(it) }
      }
      return f.delete() || lstat(f) == null
    }
  }
}
