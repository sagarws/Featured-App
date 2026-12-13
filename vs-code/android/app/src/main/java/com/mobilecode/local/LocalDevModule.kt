package com.mobilecode.local

import android.os.ParcelFileDescriptor
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.mobilecode.pty.Pty
import com.mobilecode.ssh.NativeLocalDevSpec
import com.mobilecode.ssh.SecretStore
import com.mobilecode.ssh.SshError
import com.mobilecode.ssh.Utf8Stream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.json.JSONArray
import org.json.JSONObject

/**
 * On-device development: files in the app's private storage, the device shell
 * (exec and a real PTY) and Git through JGit. Every path is resolved (symlinks
 * included) and must stay inside the app's files folder, so nothing here can
 * touch another app's data or shared storage.
 */
class LocalDevModule(context: ReactApplicationContext) : NativeLocalDevSpec(context) {
  private val io: ExecutorService = Executors.newCachedThreadPool()
  private val files: File = context.filesDir.canonicalFile
  private val workspaces = File(files, "workspaces").apply { mkdirs() }
  private val home = File(files, "home").apply { mkdirs() }
  private val tmp = File(context.cacheDir, "tmp").apply { mkdirs() }
  private val shells = ConcurrentHashMap<String, LocalShell>()
  private val git = LocalGit(home, SecretStore(context), ::emitProgress)
  private val runtime = LinuxRuntime(context)
  private val tasks = ConcurrentHashMap<String, Process>()

  private class LocalShell(
    val pid: Int,
    val fd: ParcelFileDescriptor,
    val output: FileOutputStream,
    val writer: ExecutorService,
  )

  override fun getName() = NAME

  override fun invalidate() {
    shells.keys.toList().forEach { closeShell(it) }
    git.cancelAll()
    tasks.values.forEach { it.destroyForcibly() }
    tasks.clear()
    io.shutdownNow()
    super.invalidate()
  }

  override fun paths(promise: Promise) = run(promise) {
    writeShellProfile()
    JSONObject()
      .put("workspaces", workspaces.path)
      .put("home", home.path)
      .put("tmp", tmp.path)
      .put("shell", SHELL)
      .toString()
  }

  // ── files ────────────────────────────────────────────────────────────────

  override fun list(path: String, promise: Promise) = run(promise) {
    val dir = inside(path, mustExist = true)
    if (!dir.isDirectory) throw SshError("NOT_A_DIRECTORY", "This is not a folder")
    val out = JSONArray()
    for (child in dir.listFiles() ?: throw SshError("PERMISSION_DENIED", "Cannot read this folder")) {
      val st = lstat(child) ?: continue
      val type = typeOf(st.st_mode)
      val entry = JSONObject()
        .put("name", child.name)
        .put("type", type)
        .put("size", st.st_size)
        .put("mtime", st.st_mtime)
        .put("mode", st.st_mode and 0xfff)
      if (type == "link") entry.put("linkType", try { typeOf(Os.stat(child.path).st_mode) } catch (_: ErrnoException) { "broken" })
      out.put(entry)
    }
    out.toString()
  }

  override fun stat(path: String, promise: Promise) = run(promise) {
    val f = inside(path, mustExist = true)
    val st = Os.stat(f.path)
    JSONObject()
      .put("type", typeOf(st.st_mode))
      .put("size", st.st_size)
      .put("mtime", st.st_mtime)
      .put("mode", st.st_mode and 0xfff)
      .toString()
  }

  override fun read(path: String, maxBytes: Double, promise: Promise) = run(promise) {
    val f = inside(path, mustExist = true)
    if (f.isDirectory) throw SshError("IS_DIRECTORY", "This is a folder")
    val size = f.length()
    if (size > maxBytes.toLong()) throw SshError("TOO_LARGE", "The file is $size bytes, more than the ${maxBytes.toLong()} byte limit")
    val data = f.readBytes()
    val sniff = data.size.coerceAtMost(8000)
    val binary = (0 until sniff).any { data[it] == 0.toByte() }
    JSONObject()
      .put("binary", binary)
      .put("content", if (binary) "" else String(data, Charsets.UTF_8))
      .put("size", data.size)
      .put("mtime", Os.stat(f.path).st_mtime)
      .toString()
  }

  override fun write(path: String, content: String, expectedMtime: Double, promise: Promise) = run(promise) {
    val f = inside(path, mustExist = false)
    if (f.isDirectory) throw SshError("IS_DIRECTORY", "This is a folder")
    if (expectedMtime >= 0 && f.exists() && Os.stat(f.path).st_mtime != expectedMtime.toLong()) {
      throw SshError("CONFLICT", "The file was changed after it was opened")
    }
    if (f.parentFile?.isDirectory != true) throw SshError("NOT_FOUND", "The folder does not exist")
    // In place, then fsync: the text is on disk before we report success.
    FileOutputStream(f, false).use { out ->
      out.write(content.toByteArray(Charsets.UTF_8))
      out.fd.sync()
    }
    val st = Os.stat(f.path)
    JSONObject().put("size", st.st_size).put("mtime", st.st_mtime).toString()
  }

  override fun mkdir(path: String, promise: Promise) = run(promise) {
    val f = inside(path, mustExist = false)
    if (f.exists()) throw SshError("EXISTS", "Already exists")
    if (!f.mkdirs()) throw SshError("FAILED", "Cannot create the folder")
    null
  }

  override fun rename(from: String, to: String, promise: Promise) = run(promise) {
    val src = inside(from, mustExist = true, followLast = false)
    val dest = inside(to, mustExist = false)
    if (src == workspaces) throw SshError("INVALID_PATH", "The workspaces folder cannot be moved")
    if (dest.exists()) throw SshError("EXISTS", "Something with that name already exists")
    try {
      Os.rename(src.path, dest.path)
    } catch (e: ErrnoException) {
      throw SshError("FAILED", "Cannot rename: ${e.message}")
    }
    null
  }

  override fun remove(path: String, promise: Promise) = run(promise) {
    val f = inside(path, mustExist = true, followLast = false)
    if (f == workspaces || f == files || f == home) throw SshError("INVALID_PATH", "This folder cannot be deleted")
    if (!deleteTree(f)) throw SshError("FAILED", "Some files could not be deleted")
    null
  }

  override fun copy(from: String, to: String, promise: Promise) = run(promise) {
    val src = inside(from, mustExist = true)
    val dest = inside(to, mustExist = false)
    if (dest.exists()) throw SshError("EXISTS", "Something with that name already exists")
    if (dest.path.startsWith(src.path + "/")) throw SshError("INVALID_PATH", "A folder cannot be copied into itself")
    if (!src.copyRecursively(dest, overwrite = false)) throw SshError("FAILED", "Copy failed")
    null
  }

  override fun realpath(path: String, promise: Promise) = run(promise) { inside(path, mustExist = true).path }

  // ── search ───────────────────────────────────────────────────────────────

  override fun search(root: String, options: String, promise: Promise) = run(promise) {
    val base = inside(root, mustExist = true)
    val o = JSONObject(options)
    val query = o.getString("query")
    val excludes = o.optJSONArray("excludes").toStrings().toSet() + ".git"
    val max = o.optInt("maxResults", 2000)
    val source = if (o.optBoolean("regex")) query else Regex.escape(query)
    val pattern = if (o.optBoolean("wholeWord")) "\\b(?:$source)\\b" else source
    val re = try {
      Regex(pattern, if (o.optBoolean("caseSensitive")) emptySet() else setOf(RegexOption.IGNORE_CASE))
    } catch (e: Exception) {
      throw SshError("COMMAND_FAILED", "Invalid regular expression: ${e.message}")
    }
    val out = JSONArray()
    var total = 0
    walk(base, excludes) { f, rel ->
      if (total >= max || f.length() > 2 * 1024 * 1024) return@walk total < max
      val bytes = try { f.readBytes() } catch (_: Exception) { return@walk true }
      if (bytes.take(8000).any { it == 0.toByte() }) return@walk true
      val matches = JSONArray()
      String(bytes, Charsets.UTF_8).lineSequence().forEachIndexed { i, line ->
        if (total < max && re.containsMatchIn(line)) {
          total++
          matches.put(JSONObject().put("line", i + 1).put("text", if (line.length > 300) line.take(300) + "…" else line.trimEnd('\r')))
        }
      }
      if (matches.length() > 0) out.put(JSONObject().put("path", rel).put("matches", matches))
      total < max
    }
    out.toString()
  }

  override fun findFiles(root: String, pattern: String, excludes: String, max: Double, promise: Promise) = run(promise) {
    val base = inside(root, mustExist = true)
    val glob = if (pattern.any { it == '*' || it == '?' }) pattern else "*$pattern*"
    val re = Regex(
      glob.map { c -> when (c) { '*' -> ".*"; '?' -> "."; else -> Regex.escape(c.toString()) } }.joinToString(""),
      RegexOption.IGNORE_CASE,
    )
    val out = JSONArray()
    walk(base, JSONArray(excludes).toStrings().toSet() + ".git") { f, rel ->
      if (re.matches(f.name)) out.put(rel)
      out.length() < max.toInt()
    }
    out.toString()
  }

  /** Depth-first over regular files, not following links; stops when visit() returns false. */
  private fun walk(base: File, excludes: Set<String>, visit: (File, String) -> Boolean) {
    val stack = ArrayDeque<File>().apply { add(base) }
    val prefix = base.path.length + 1
    while (stack.isNotEmpty()) {
      val dir = stack.removeLast()
      val children = dir.listFiles()?.sortedBy { it.name } ?: continue
      for (c in children.reversed()) {
        val st = lstat(c) ?: continue
        if (OsConstants.S_ISDIR(st.st_mode)) {
          if (c.name !in excludes) stack.add(c)
        }
      }
      for (c in children) {
        val st = lstat(c) ?: continue
        if (OsConstants.S_ISREG(st.st_mode) && !visit(c, c.path.substring(prefix))) return
      }
    }
  }

  private fun JSONArray?.toStrings(): List<String> = if (this == null) emptyList() else (0 until length()).map { getString(it) }

  // ── exec ─────────────────────────────────────────────────────────────────

  override fun exec(command: String, cwd: String, stdin: String, timeoutMs: Double, maxBytes: Double, promise: Promise) =
    run(promise) {
      val dir = if (cwd.isEmpty()) home else inside(cwd, mustExist = true)
      val pb = ProcessBuilder(SHELL, "-c", command).directory(dir)
      pb.environment().apply { clear(); putAll(environment(dir)) }
      collect(pb.start(), stdin, timeoutMs, maxBytes)
    }

  private fun collect(p: Process, stdin: String, timeoutMs: Double, maxBytes: Double): String {
    val limit = maxBytes.toInt().coerceAtLeast(1024)
    val err = io.submit<Pair<ByteArray, Boolean>> { readCapped(p.errorStream, 64 * 1024) }
    val out = io.submit<Pair<ByteArray, Boolean>> { readCapped(p.inputStream, limit) }
    try {
      if (stdin.isNotEmpty()) p.outputStream.write(stdin.toByteArray(Charsets.UTF_8))
    } catch (_: Exception) {
      // The command did not read its input.
    }
    try { p.outputStream.close() } catch (_: Exception) {}
    val wait = if (timeoutMs > 0) timeoutMs.toLong() else 120_000L
    val finished = p.waitFor(wait, TimeUnit.MILLISECONDS)
    if (!finished) p.destroyForcibly()
    val o = out.get(5, TimeUnit.SECONDS)
    val e = err.get(5, TimeUnit.SECONDS)
    return JSONObject()
      .put("code", if (finished) p.exitValue() else 124)
      .put("stdout", String(o.first, Charsets.UTF_8))
      .put("stderr", stripProotNoise(String(e.first, Charsets.UTF_8)) + if (finished) "" else "\n(timed out)")
      .put("truncated", o.second)
      .toString()
  }

  // ── PTY shells ───────────────────────────────────────────────────────────

  override fun shellOpen(shellId: String, cols: Double, rows: Double, command: String, cwd: String, promise: Promise) =
    run(promise) {
      if (shells.containsKey(shellId)) throw SshError("EXISTS", "Shell already open")
      val dir = if (cwd.isEmpty()) home else inside(cwd, mustExist = true)
      writeShellProfile()
      val argv = if (command.isEmpty()) arrayOf("sh") else arrayOf("sh", "-c", command)
      val env = environment(dir).map { (k, v) -> "$k=$v" }.toTypedArray()
      startPty(shellId, SHELL, argv, env, dir.path, cols, rows)
    }

  private fun startPty(shellId: String, path: String, argv: Array<String>, env: Array<String>, cwd: String, cols: Double, rows: Double) {
    val r = Pty.open(path, argv, env, cwd, rows.toInt(), cols.toInt())
    val pfd = ParcelFileDescriptor.adoptFd(r[1])
    val shell = LocalShell(r[0], pfd, FileOutputStream(pfd.fileDescriptor), Executors.newSingleThreadExecutor())
    shells[shellId] = shell
    RuntimeService.hold(reactApplicationContext, "pty:$shellId")
    Thread({ pump(shellId, shell) }, "pty-$shellId").start()
  }

  override fun shellWrite(shellId: String, data: String) {
    val s = shells[shellId] ?: return
    s.writer.execute {
      try {
        s.output.write(data.toByteArray(Charsets.UTF_8))
      } catch (_: Exception) {
        // The process has exited; pump() reports it.
      }
    }
  }

  override fun shellResize(shellId: String, cols: Double, rows: Double) {
    val s = shells[shellId] ?: return
    try {
      Pty.resize(s.fd.fd, rows.toInt(), cols.toInt())
    } catch (_: Exception) {}
  }

  override fun shellClose(shellId: String) = closeShell(shellId)

  private fun pump(shellId: String, shell: LocalShell) {
    val decoder = Utf8Stream()
    val buf = ByteArray(16 * 1024)
    try {
      FileInputStream(shell.fd.fileDescriptor).use { input ->
        while (true) {
          val n = input.read(buf)
          if (n < 0) break
          if (n == 0) continue
          val text = decoder.decode(buf, n)
          if (text.isNotEmpty()) {
            val map = Arguments.createMap()
            map.putString("shellId", shellId)
            map.putString("data", text)
            emit("ssh:shellData", map)
          }
        }
      }
    } catch (_: Exception) {
      // EIO: every process on the terminal has exited (or it was closed).
    }
    val code = Pty.waitFor(shell.pid)
    RuntimeService.release(reactApplicationContext, "pty:$shellId")
    if (shells.remove(shellId, shell)) {
      shell.writer.shutdown()
      try { shell.fd.close() } catch (_: Exception) {}
    }
    val map = Arguments.createMap()
    map.putString("shellId", shellId)
    map.putInt("code", code)
    emit("ssh:shellExit", map)
  }

  private fun closeShell(shellId: String) {
    val s = shells.remove(shellId) ?: return
    RuntimeService.release(reactApplicationContext, "pty:$shellId")
    Pty.hangup(s.pid)
    s.writer.shutdownNow()
    try { s.fd.close() } catch (_: Exception) {}
  }

  // ── git ──────────────────────────────────────────────────────────────────

  override fun git(taskId: String, repo: String, op: String, args: String, promise: Promise) = run(promise) {
    val dir = inside(repo, mustExist = op != "clone")
    if (op == "clone" && !dir.path.startsWith(workspaces.path + "/")) {
      throw SshError("INVALID_PATH", "Repositories are cloned into the workspaces folder")
    }
    git.run(taskId, dir, op, JSONObject(args.ifEmpty { "{}" }))
  }

  override fun gitCancel(taskId: String) = git.cancel(taskId)

  // ── Linux runtime (Alpine + proot, see LinuxRuntime) ─────────────────────

  override fun runtimeStatus(promise: Promise) = run(promise) {
    JSONObject()
      .put("supported", runtime.supported)
      .put("installed", runtime.installed)
      .put("version", runtime.installedVersion)
      .put("bundledVersion", runtime.bundledVersion)
      .put("root", runtime.rootfs.path)
      .put("abi", android.os.Build.SUPPORTED_ABIS.firstOrNull() ?: "")
      .toString()
  }

  override fun runtimeInstall(taskId: String, promise: Promise) = run(promise) {
    runtime.install { emitRuntime(taskId, "progress", it) }
    null
  }

  override fun runtimeUninstall(promise: Promise) = run(promise) {
    tasks.values.forEach { it.destroyForcibly() }
    runtime.uninstall()
    null
  }

  override fun runtimeExec(command: String, cwd: String, stdin: String, timeoutMs: Double, maxBytes: Double, promise: Promise) =
    run(promise) {
      if (cwd.isNotEmpty()) inside(cwd, mustExist = true)
      collect(runtime.process(command, cwd).start(), stdin, timeoutMs, maxBytes)
    }

  /** Long-running command with streamed output ('runtime:output'); resolves the exit code. */
  override fun runtimeTask(taskId: String, command: String, cwd: String, promise: Promise) = run(promise) {
    if (cwd.isNotEmpty()) inside(cwd, mustExist = true)
    val p = runtime.process(command, cwd).redirectErrorStream(true).start()
    tasks[taskId] = p
    RuntimeService.hold(reactApplicationContext, "task:$taskId")
    try {
      p.outputStream.close()
      val decoder = Utf8Stream()
      val buf = ByteArray(16 * 1024)
      try {
        p.inputStream.use { input ->
          while (true) {
            val n = input.read(buf)
            if (n < 0) break
            val text = stripProotNoise(decoder.decode(buf, n))
            if (text.isNotEmpty()) emitRuntime(taskId, "output", text)
          }
        }
      } catch (e: java.io.IOException) {
        // runtimeCancel closed the pipe.
        if (!tasks.containsKey(taskId)) throw SshError("CANCELLED", "Cancelled")
        throw e
      }
      val code = p.waitFor()
      if (tasks.remove(taskId) == null) throw SshError("CANCELLED", "Cancelled")
      code
    } finally {
      tasks.remove(taskId)
      RuntimeService.release(reactApplicationContext, "task:$taskId")
    }
  }

  override fun runtimeCancel(taskId: String) {
    val p = tasks.remove(taskId) ?: return
    // The whole tree: Process.destroy only signals proot, and its guest (apk, npm, …) would keep running.
    LinuxRuntime.pidOf(p)?.let(LinuxRuntime::killTree)
    p.destroyForcibly()
  }

  override fun runtimeShellOpen(shellId: String, cols: Double, rows: Double, command: String, cwd: String, promise: Promise) =
    run(promise) {
      if (shells.containsKey(shellId)) throw SshError("EXISTS", "Shell already open")
      if (cwd.isNotEmpty()) inside(cwd, mustExist = true)
      runtime.configure()
      val guest = runtime.guestCwd(cwd)
      val argv = runtime.argv(command, guest)
      val env = runtime.hostEnv().map { (k, v) -> "$k=$v" }.toTypedArray()
      startPty(shellId, argv[0], argv, env, runtime.hostCwd(guest).path, cols, rows)
    }

  override fun runtimeEnv(promise: Promise) = run(promise) { JSONObject(runtime.guestEnv("/root") as Map<*, *>).toString() }

  private fun emitRuntime(taskId: String, kind: String, data: String) {
    val map = Arguments.createMap()
    map.putString("taskId", taskId)
    map.putString("kind", kind)
    map.putString("data", data)
    emit("runtime:output", map)
  }

  override fun addListener(eventName: String) {}

  override fun removeListeners(count: Double) {}

  // ── helpers ──────────────────────────────────────────────────────────────

  /**
   * Resolves `path` (symlinks included) and checks it is inside the app's files
   * folder. With followLast = false the last component is not resolved (to
   * rename or delete a link itself, not its target).
   */
  private fun inside(path: String, mustExist: Boolean, followLast: Boolean = true): File {
    if (path.isEmpty() || !path.startsWith("/") || path.contains('\u0000')) throw SshError("INVALID_PATH", "Invalid path")
    val raw = File(path)
    val resolved = if (followLast || raw.parentFile == null) raw.canonicalFile else File(raw.parentFile!!.canonicalFile, raw.name)
    if (resolved != files && !resolved.path.startsWith(files.path + "/")) {
      throw SshError("INVALID_PATH", "Local projects can only use the app's own storage")
    }
    if (mustExist && lstat(resolved) == null) throw SshError("NOT_FOUND", "No such file or folder")
    return resolved
  }

  private fun lstat(f: File) = try { Os.lstat(f.path) } catch (_: ErrnoException) { null }

  private fun typeOf(mode: Int): String = when {
    OsConstants.S_ISDIR(mode) -> "dir"
    OsConstants.S_ISREG(mode) -> "file"
    OsConstants.S_ISLNK(mode) -> "link"
    else -> "other"
  }

  /** Deletes without following links out of the tree. */
  private fun deleteTree(f: File): Boolean {
    val st = lstat(f) ?: return true
    if (OsConstants.S_ISDIR(st.st_mode)) f.listFiles()?.forEach { deleteTree(it) }
    return f.delete() || lstat(f) == null
  }

  private fun environment(cwd: File): Map<String, String> = linkedMapOf(
    "HOME" to home.path,
    "PWD" to cwd.path,
    "TMPDIR" to tmp.path,
    "SHELL" to SHELL,
    "PATH" to "/system/bin:/system/xbin:/vendor/bin",
    "TERM" to "xterm-256color",
    "COLORTERM" to "truecolor",
    "LANG" to "en_US.UTF-8",
    "ENV" to File(home, ".mkshrc").path,
    "HISTFILE" to File(home, ".sh_history").path,
    "HISTSIZE" to "2000",
    "WORKSPACES" to workspaces.path,
    "ANDROID_ROOT" to (System.getenv("ANDROID_ROOT") ?: "/system"),
    "ANDROID_DATA" to (System.getenv("ANDROID_DATA") ?: "/data"),
  )

  /** Interactive-shell profile: prompt with the folder name and a few aliases. Kept if the user edited it. */
  private fun writeShellProfile() {
    val rc = File(home, ".mkshrc")
    if (rc.exists()) return
    rc.writeText(
      """
      # MobileCode local shell (Android's mksh + toybox). Edit freely.
      PS1='${'$'}{PWD##*/} ${'$'} '
      alias ll='ls -la'
      alias la='ls -A'
      alias ..='cd ..'
      cdw() { cd "${'$'}WORKSPACES/${'$'}1"; }
      """.trimIndent() + "\n",
    )
  }

  private fun readCapped(input: InputStream, limit: Int): Pair<ByteArray, Boolean> {
    val out = ByteArrayOutputStream()
    val buf = ByteArray(16 * 1024)
    var truncated = false
    while (true) {
      val n = input.read(buf)
      if (n < 0) break
      val room = limit - out.size()
      if (room > 0) out.write(buf, 0, n.coerceAtMost(room))
      if (n > room) truncated = true
    }
    return out.toByteArray() to truncated
  }

  private fun emitProgress(taskId: String, task: String, done: Int, total: Int) {
    val map = Arguments.createMap()
    map.putString("taskId", taskId)
    map.putString("task", task)
    map.putInt("done", done)
    map.putInt("total", total)
    emit("git:progress", map)
  }

  private fun emit(event: String, payload: Any) {
    if (reactApplicationContext.hasActiveReactInstance()) reactApplicationContext.emitDeviceEvent(event, payload)
  }

  private fun run(promise: Promise, block: () -> Any?) {
    io.execute {
      try {
        // Unit (a block ending in a call without a value) cannot cross the bridge.
        promise.resolve(block().takeUnless { it is Unit })
      } catch (e: Throwable) {
        val err = LocalGit.classify(e)
        promise.reject(err.code, err.message)
      }
    }
  }

  companion object {
    const val NAME = "LocalDev"
    const val SHELL = "/system/bin/sh"

    /** proot warns about the optional bindings it skips; not useful to the user. */
    fun stripProotNoise(text: String): String =
      if (!text.contains("proot warning")) text else text.lines().filterNot { it.startsWith("proot warning: can't sanitize binding") }.joinToString("\n")
  }
}
