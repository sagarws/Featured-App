package com.mobilecode.ssh

import android.content.ContentValues
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.net.ConnectException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.NoRouteToHostException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.security.MessageDigest
import java.security.PublicKey
import java.security.Security
import java.util.Base64 as JBase64
import java.util.EnumSet
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import net.schmizz.keepalive.KeepAliveProvider
import net.schmizz.sshj.DefaultConfig
import net.schmizz.sshj.SSHClient
import net.schmizz.sshj.common.Buffer
import net.schmizz.sshj.common.DisconnectReason
import net.schmizz.sshj.common.KeyType
import net.schmizz.sshj.connection.channel.direct.LocalPortForwarder
import net.schmizz.sshj.connection.channel.direct.Parameters
import net.schmizz.sshj.connection.channel.direct.Session
import net.schmizz.sshj.connection.channel.direct.SessionChannel
import net.schmizz.sshj.sftp.FileMode
import net.schmizz.sshj.sftp.OpenMode
import net.schmizz.sshj.sftp.Response
import net.schmizz.sshj.sftp.SFTPClient
import net.schmizz.sshj.sftp.SFTPException
import net.schmizz.sshj.transport.DisconnectListener
import net.schmizz.sshj.transport.verification.HostKeyVerifier
import net.schmizz.sshj.userauth.UserAuthException
import net.schmizz.sshj.userauth.method.AuthKeyboardInteractive
import net.schmizz.sshj.userauth.method.AuthPassword
import net.schmizz.sshj.userauth.method.PasswordResponseProvider
import net.schmizz.sshj.userauth.password.PasswordFinder
import net.schmizz.sshj.userauth.password.Resource
import org.bouncycastle.jce.provider.BouncyCastleProvider
import org.json.JSONArray
import org.json.JSONObject

/**
 * The SSH engine: one sshj client per connection id, used for exec channels,
 * SFTP and PTY shells. Every blocking call runs on a worker pool; results go
 * back as JSON strings, errors as stable codes. Secrets are read from
 * [SecretStore] by id and never returned or logged.
 */
class SshModule(context: ReactApplicationContext) : NativeSshSpec(context) {
  private val io: ExecutorService = Executors.newCachedThreadPool()
  private val secrets = SecretStore(context)
  private val conns = ConcurrentHashMap<String, Conn>()
  private val shells = ConcurrentHashMap<String, Shell>()

  private class Forward(val server: ServerSocket, val forwarder: LocalPortForwarder)

  private class Conn(val client: SSHClient) {
    var sftp: SFTPClient? = null
    /** Local port forwards by remote port (phone 127.0.0.1:<random> → server 127.0.0.1:<port>). */
    val forwards = ConcurrentHashMap<Int, Forward>()
    @Volatile var closing = false

    @Synchronized
    fun sftp(): SFTPClient = sftp ?: client.newSFTPClient().also { sftp = it }
  }

  private class Shell(
    val connId: String,
    val session: Session,
    val channel: SessionChannel,
    val output: OutputStream,
    val writer: ExecutorService,
  )

  override fun getName() = NAME

  override fun invalidate() {
    shells.keys.toList().forEach { closeShell(it) }
    conns.keys.toList().forEach { closeConn(it) }
    io.shutdownNow()
    super.invalidate()
  }

  // ── secrets ──────────────────────────────────────────────────────────────

  override fun saveSecret(id: String, value: String, promise: Promise) = run(promise) {
    secrets.put(id, value)
    null
  }

  override fun hasSecret(id: String, promise: Promise) = run(promise) { secrets.has(id) }

  override fun deleteSecret(id: String, promise: Promise) = run(promise) {
    secrets.delete(id)
    null
  }

  override fun generateKeyPair(id: String, comment: String, promise: Promise) = run(promise) {
    val pair = KeyGen.ed25519(comment)
    secrets.put(id, pair.privatePem)
    pair.publicLine
  }

  // ── connection ───────────────────────────────────────────────────────────

  override fun connect(connId: String, options: String, promise: Promise) = run(promise) {
    val o = JSONObject(options)
    val host = o.getString("host")
    val port = o.optInt("port", 22)
    val user = o.getString("username")
    val pinned = o.optString("hostKey", "").ifEmpty { null }
    val timeout = o.optInt("timeoutMs", 15000)

    closeConn(connId)
    val verifier = PinningVerifier(pinned)
    val config = DefaultConfig().apply { keepAliveProvider = KeepAliveProvider.KEEP_ALIVE }
    val client = SSHClient(config)
    client.addHostKeyVerifier(verifier)
    client.connectTimeout = timeout
    try {
      client.connect(host, port)
    } catch (e: Exception) {
      safeClose(client)
      verifier.failure?.let { throw it }
      throw e
    }
    try {
      client.connection.keepAlive.keepAliveInterval = 15
      authenticate(client, user, o)
    } catch (e: Exception) {
      safeClose(client)
      throw e
    }
    val conn = Conn(client)
    client.transport.disconnectListener = object : DisconnectListener {
      override fun notifyDisconnect(reason: DisconnectReason, message: String?) {
        if (conns[connId] === conn) conns.remove(connId)
        if (!conn.closing) emitDisconnected(connId, message ?: reason.name)
      }
    }
    conns[connId] = conn
    JSONObject().put("fingerprint", verifier.seen).put("keyType", verifier.keyType).toString()
  }

  private fun authenticate(client: SSHClient, user: String, o: JSONObject) {
    val secretId = o.getString("secretId")
    val secret = secrets.get(secretId) ?: throw SshError("NO_SECRET", "The saved credential is missing. Edit the connection and enter it again.")
    when (o.getString("auth")) {
      "password" -> client.auth(
        user,
        AuthPassword(staticPassword(secret)),
        AuthKeyboardInteractive(PasswordResponseProvider(staticPassword(secret))),
      )
      "key" -> {
        val passphrase = o.optString("passphraseSecretId", "").ifEmpty { null }?.let { secrets.get(it) }
        val keys = try {
          client.loadKeys(secret, null, passphrase?.let { staticPassword(it) })
        } catch (e: Exception) {
          throw SshError("BAD_KEY", "The private key could not be read (wrong format or passphrase).")
        }
        client.authPublickey(user, keys)
      }
      else -> throw SshError("BAD_OPTIONS", "Unknown authentication method")
    }
  }

  override fun disconnect(connId: String, promise: Promise) = run(promise) {
    closeConn(connId)
    null
  }

  override fun isConnected(connId: String, promise: Promise) = run(promise) {
    conns[connId]?.client?.let { it.isConnected && it.isAuthenticated } ?: false
  }

  // ── exec ─────────────────────────────────────────────────────────────────

  override fun exec(
    connId: String,
    command: String,
    stdin: String,
    timeoutMs: Double,
    maxBytes: Double,
    promise: Promise,
  ) = run(promise) {
    val client = conn(connId).client
    val limit = maxBytes.toInt().coerceAtLeast(1024)
    client.startSession().use { session ->
      val cmd = session.exec(command)
      val err = io.submit<Pair<ByteArray, Boolean>> { readCapped(cmd.errorStream, 64 * 1024) }
      if (stdin.isNotEmpty()) cmd.outputStream.write(stdin.toByteArray(Charsets.UTF_8))
      cmd.outputStream.close()
      val out = readCapped(cmd.inputStream, limit)
      val wait = if (timeoutMs > 0) timeoutMs.toLong() else 120_000L
      cmd.join(wait, TimeUnit.MILLISECONDS)
      val (errBytes, _) = err.get(5, TimeUnit.SECONDS)
      JSONObject()
        .put("code", cmd.exitStatus ?: -1)
        .put("stdout", String(out.first, Charsets.UTF_8))
        .put("stderr", String(errBytes, Charsets.UTF_8))
        .put("truncated", out.second)
        .toString()
    }
  }

  // ── SFTP ─────────────────────────────────────────────────────────────────

  override fun sftpList(connId: String, path: String, promise: Promise) = run(promise) {
    val sftp = conn(connId).sftp()
    val out = JSONArray()
    for (item in sftp.ls(path)) {
      if (item.name == "." || item.name == "..") continue
      val a = item.attributes
      val type = typeOf(a.type)
      val entry = JSONObject()
        .put("name", item.name)
        .put("type", type)
        .put("size", a.size)
        .put("mtime", a.mtime)
        .put("mode", a.mode.permissionsMask)
      if (type == "link") {
        val target = try { typeOf(sftp.stat(item.path).type) } catch (_: Exception) { "broken" }
        entry.put("linkType", target)
      }
      out.put(entry)
    }
    out.toString()
  }

  override fun sftpStat(connId: String, path: String, promise: Promise) = run(promise) {
    val a = conn(connId).sftp().stat(path)
    JSONObject()
      .put("type", typeOf(a.type))
      .put("size", a.size)
      .put("mtime", a.mtime)
      .put("mode", a.mode.permissionsMask)
      .toString()
  }

  override fun sftpRead(connId: String, path: String, maxBytes: Double, promise: Promise) = run(promise) {
    val sftp = conn(connId).sftp()
    val attrs = sftp.stat(path)
    if (attrs.type == FileMode.Type.DIRECTORY) throw SshError("IS_DIRECTORY", "This is a folder")
    if (attrs.size > maxBytes.toLong()) {
      throw SshError("TOO_LARGE", "The file is ${attrs.size} bytes, more than the ${maxBytes.toLong()} byte limit")
    }
    val bytes = ByteArrayOutputStream(attrs.size.toInt().coerceAtLeast(16))
    sftp.open(path, EnumSet.of(OpenMode.READ)).use { file ->
      val buf = ByteArray(32 * 1024)
      var offset = 0L
      while (offset <= maxBytes.toLong()) {
        val n = file.read(offset, buf, 0, buf.size)
        if (n <= 0) break
        bytes.write(buf, 0, n)
        offset += n
      }
    }
    val data = bytes.toByteArray()
    val sniff = data.size.coerceAtMost(8000)
    val binary = (0 until sniff).any { data[it] == 0.toByte() }
    JSONObject()
      .put("binary", binary)
      .put("content", if (binary) "" else String(data, Charsets.UTF_8))
      .put("size", data.size)
      .put("mtime", attrs.mtime)
      .toString()
  }

  override fun sftpWrite(
    connId: String,
    path: String,
    content: String,
    expectedMtime: Double,
    promise: Promise,
  ) = run(promise) {
    val sftp = conn(connId).sftp()
    if (expectedMtime >= 0) {
      val current = try { sftp.stat(path).mtime } catch (e: SFTPException) {
        if (e.statusCode == Response.StatusCode.NO_SUCH_FILE) -1L else throw e
      }
      if (current >= 0 && current != expectedMtime.toLong()) {
        throw SshError("CONFLICT", "The file was changed on the server after it was opened")
      }
    }
    val data = content.toByteArray(Charsets.UTF_8)
    // In place (like VS Code remote): keeps owner, permissions and symlinks.
    sftp.open(path, EnumSet.of(OpenMode.WRITE, OpenMode.CREAT, OpenMode.TRUNC)).use { file ->
      var offset = 0
      while (offset < data.size) {
        val len = (data.size - offset).coerceAtMost(32 * 1024)
        file.write(offset.toLong(), data, offset, len)
        offset += len
      }
    }
    val a = sftp.stat(path)
    JSONObject().put("size", a.size).put("mtime", a.mtime).toString()
  }

  override fun sftpMkdir(connId: String, path: String, promise: Promise) = run(promise) {
    conn(connId).sftp().mkdir(path)
    null
  }

  override fun sftpRename(connId: String, from: String, to: String, promise: Promise) = run(promise) {
    val sftp = conn(connId).sftp()
    if (sftp.statExistence(to) != null) throw SshError("EXISTS", "Something with that name already exists")
    sftp.rename(from, to)
    null
  }

  override fun sftpRemove(connId: String, path: String, promise: Promise) = run(promise) {
    val sftp = conn(connId).sftp()
    if (sftp.lstat(path).type == FileMode.Type.DIRECTORY) sftp.rmdir(path) else sftp.rm(path)
    null
  }

  override fun sftpRealpath(connId: String, path: String, promise: Promise) = run(promise) {
    conn(connId).sftp().canonicalize(path)
  }

  /**
   * Streams a remote file into the phone's public Download folder (no size cap,
   * nothing held in memory). Android 10+: MediaStore, no permission; the system
   * picks "name (1).ext" when the name is taken. Android 8–9: the legacy folder
   * (JS asks for the storage permission first). Resolves JSON { name, size }.
   */
  override fun sftpDownload(connId: String, path: String, promise: Promise) = run(promise) {
    val sftp = conn(connId).sftp()
    val attrs = sftp.stat(path)
    if (attrs.type == FileMode.Type.DIRECTORY) throw SshError("IS_DIRECTORY", "Folders cannot be downloaded, only files")
    val name = path.trimEnd('/').substringAfterLast('/').ifEmpty { "download" }
    val copy = { out: OutputStream ->
      sftp.open(path, EnumSet.of(OpenMode.READ)).use { file ->
        val buf = ByteArray(64 * 1024)
        var offset = 0L
        while (true) {
          val n = file.read(offset, buf, 0, buf.size)
          if (n <= 0) break
          out.write(buf, 0, n)
          offset += n
        }
        offset
      }
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      val resolver = reactApplicationContext.contentResolver
      val values = ContentValues().apply {
        put(MediaStore.Downloads.DISPLAY_NAME, name)
        put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
        put(MediaStore.Downloads.IS_PENDING, 1)
      }
      val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
        ?: throw SshError("FAILED", "Could not create the file in Downloads")
      try {
        val size = (resolver.openOutputStream(uri) ?: throw SshError("FAILED", "Could not open the file in Downloads")).use(copy)
        resolver.update(uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
        var saved = name
        resolver.query(uri, arrayOf(MediaStore.Downloads.DISPLAY_NAME), null, null, null)?.use {
          if (it.moveToFirst()) saved = it.getString(0) ?: name
        }
        JSONObject().put("name", saved).put("size", size).toString()
      } catch (e: Throwable) {
        try { resolver.delete(uri, null, null) } catch (_: Exception) {}
        throw e
      }
    } else {
      @Suppress("DEPRECATION")
      val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS).apply { mkdirs() }
      val dot = name.lastIndexOf('.').takeIf { it > 0 } ?: name.length
      var target = File(dir, name)
      var i = 1
      while (target.exists()) target = File(dir, "${name.substring(0, dot)} (${i++})${name.substring(dot)}")
      try {
        val size = FileOutputStream(target).use(copy)
        JSONObject().put("name", target.name).put("size", size).toString()
      } catch (e: Throwable) {
        target.delete()
        throw e
      }
    }
  }

  // ── port forwarding ──────────────────────────────────────────────────────

  /**
   * Forwards a phone loopback port to 127.0.0.1:[remotePort] on the server through
   * this connection (like `ssh -L`). Used to reach the server's own loopback-only
   * services, such as the Remote Terminal agent. Reuses a live forward for the same
   * port; closed with the connection. Resolves the phone port.
   */
  override fun forwardLocal(connId: String, remotePort: Double, promise: Promise) = run(promise) {
    val c = conn(connId)
    val port = remotePort.toInt()
    if (port !in 1..65535) throw SshError("BAD_OPTIONS", "Invalid port $port")
    synchronized(c) {
      c.forwards[port]?.let { f ->
        if (!f.server.isClosed && f.forwarder.isRunning) return@run f.server.localPort
        safeClose(f.server)
        c.forwards.remove(port)
      }
      val server = ServerSocket()
      server.reuseAddress = true
      server.bind(InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0))
      val forwarder = c.client.newLocalPortForwarder(
        Parameters("127.0.0.1", server.localPort, "127.0.0.1", port),
        server,
      )
      val f = Forward(server, forwarder)
      c.forwards[port] = f
      Thread({
        try { forwarder.listen() } catch (_: Exception) {}
        c.forwards.remove(port, f)
        safeClose(server)
      }, "mc-forward-$port").apply { isDaemon = true }.start()
      server.localPort
    }
  }

  override fun closeForward(connId: String, remotePort: Double, promise: Promise) = run(promise) {
    conns[connId]?.forwards?.remove(remotePort.toInt())?.let { f ->
      safeClose(f.server)
      try { f.forwarder.close() } catch (_: Exception) {}
    }
    null
  }

  // ── shells ───────────────────────────────────────────────────────────────

  override fun shellOpen(
    connId: String,
    shellId: String,
    cols: Double,
    rows: Double,
    command: String,
    promise: Promise,
  ) = run(promise) {
    closeShell(shellId)
    val session = conn(connId).client.startSession()
    try {
      session.allocatePTY("xterm-256color", cols.toInt(), rows.toInt(), 0, 0, emptyMap())
      if (command.isEmpty()) session.startShell() else session.exec(command)
    } catch (e: Exception) {
      safeClose(session)
      throw e
    }
    val channel = session as SessionChannel
    val shell = Shell(connId, session, channel, channel.outputStream, Executors.newSingleThreadExecutor())
    shells[shellId] = shell
    io.execute { pump(shellId, shell, channel.inputStream) }
    null
  }

  override fun shellWrite(shellId: String, data: String) {
    val shell = shells[shellId] ?: return
    shell.writer.execute {
      try {
        shell.output.write(data.toByteArray(Charsets.UTF_8))
        shell.output.flush()
      } catch (_: Exception) {
        // The reader reports the end of the session.
      }
    }
  }

  override fun shellResize(shellId: String, cols: Double, rows: Double) {
    val shell = shells[shellId] ?: return
    shell.writer.execute {
      try {
        shell.channel.changeWindowDimensions(cols.toInt(), rows.toInt(), 0, 0)
      } catch (_: Exception) {
      }
    }
  }

  override fun shellClose(shellId: String) {
    io.execute { closeShell(shellId) }
  }

  override fun addListener(eventName: String) {}

  override fun removeListeners(count: Double) {}

  private fun pump(shellId: String, shell: Shell, input: InputStream) {
    val decoder = Utf8Stream()
    val buf = ByteArray(16 * 1024)
    try {
      while (true) {
        val n = input.read(buf)
        if (n < 0) break
        if (n == 0) continue
        val text = decoder.decode(buf, n)
        if (text.isNotEmpty()) emitShellData(shellId, text)
      }
    } catch (_: Exception) {
      // Channel or transport closed.
    }
    val code = try {
      shell.channel.join(2, TimeUnit.SECONDS)
      shell.channel.exitStatus ?: -1
    } catch (_: Exception) {
      -1
    }
    if (shells[shellId] === shell) {
      shells.remove(shellId)
      shell.writer.shutdown()
      safeClose(shell.session)
    }
    val map = Arguments.createMap()
    map.putString("shellId", shellId)
    map.putInt("code", code)
    emit("ssh:shellExit", map)
  }

  // ── helpers ──────────────────────────────────────────────────────────────

  private fun conn(connId: String): Conn {
    val c = conns[connId] ?: throw SshError("NOT_CONNECTED", "Not connected")
    if (!c.client.isConnected) {
      conns.remove(connId)
      throw SshError("NOT_CONNECTED", "The connection was lost")
    }
    return c
  }

  private fun closeConn(connId: String) {
    val c = conns.remove(connId) ?: return
    c.closing = true
    shells.filterValues { it.connId == connId }.keys.forEach { closeShell(it) }
    c.sftp?.let { safeClose(it) }
    c.forwards.values.forEach { f -> safeClose(f.server); try { f.forwarder.close() } catch (_: Exception) {} }
    c.forwards.clear()
    safeClose(c.client)
  }

  private fun closeShell(shellId: String) {
    val s = shells.remove(shellId) ?: return
    s.writer.shutdownNow()
    safeClose(s.session)
  }

  private fun emitShellData(shellId: String, data: String) {
    val map = Arguments.createMap()
    map.putString("shellId", shellId)
    map.putString("data", data)
    emit("ssh:shellData", map)
  }

  private fun emitDisconnected(connId: String, reason: String) {
    val map = Arguments.createMap()
    map.putString("connId", connId)
    map.putString("reason", reason)
    emit("ssh:disconnected", map)
  }

  private fun emit(event: String, payload: Any) {
    if (reactApplicationContext.hasActiveReactInstance()) {
      reactApplicationContext.emitDeviceEvent(event, payload)
    }
  }

  private fun run(promise: Promise, block: () -> Any?) {
    io.execute {
      try {
        promise.resolve(block())
      } catch (e: Throwable) {
        val err = classify(e)
        if (err.fingerprint != null) {
          val info = Arguments.createMap()
          info.putString("fingerprint", err.fingerprint)
          info.putString("keyType", err.keyType)
          promise.reject(err.code, err.message, info)
        } else {
          promise.reject(err.code, err.message)
        }
      }
    }
  }

  private fun classify(e: Throwable): SshError {
    if (e is SshError) return e
    var cause: Throwable? = e
    while (cause != null) {
      when (cause) {
        is SshError -> return cause
        is UserAuthException -> return SshError("AUTH_FAILED", "Authentication failed: check the username and credential")
        is UnknownHostException -> return SshError("UNREACHABLE", "Host not found: ${cause.message}")
        is NoRouteToHostException, is ConnectException -> return SshError("UNREACHABLE", "Cannot reach the server: ${cause.message}")
        is SocketTimeoutException -> return SshError("TIMEOUT", "The server did not answer in time")
        is SFTPException -> return when (cause.statusCode) {
          Response.StatusCode.NO_SUCH_FILE -> SshError("NOT_FOUND", "No such file or folder")
          Response.StatusCode.PERMISSION_DENIED -> SshError("PERMISSION_DENIED", "Permission denied")
          Response.StatusCode.FILE_ALREADY_EXISTS -> SshError("EXISTS", "Already exists")
          Response.StatusCode.NO_CONNECTION, Response.StatusCode.CONNECITON_LOST -> SshError("DISCONNECTED", "The connection was lost")
          else -> SshError("FAILED", cause.message ?: "The server refused the operation")
        }
      }
      cause = cause.cause
    }
    val msg = e.message ?: e.javaClass.simpleName
    if (msg.contains("closed", true) || msg.contains("disconnect", true) || msg.contains("broken pipe", true)) {
      return SshError("DISCONNECTED", "The connection was lost")
    }
    return SshError("FAILED", msg)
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

  private fun typeOf(t: FileMode.Type): String = when (t) {
    FileMode.Type.DIRECTORY -> "dir"
    FileMode.Type.REGULAR -> "file"
    FileMode.Type.SYMLINK -> "link"
    else -> "other"
  }

  private fun safeClose(c: AutoCloseable?) {
    try { c?.close() } catch (_: Exception) {}
  }

  /** Accepts only the pinned key; records what the server presented. */
  private class PinningVerifier(private val pinned: String?) : HostKeyVerifier {
    var seen: String = ""
    var keyType: String = ""
    var failure: SshError? = null

    override fun verify(hostname: String, port: Int, key: PublicKey): Boolean {
      val blob = Buffer.PlainBuffer().putPublicKey(key).compactData
      val digest = MessageDigest.getInstance("SHA-256").digest(blob)
      seen = "SHA256:" + JBase64.getEncoder().withoutPadding().encodeToString(digest)
      keyType = KeyType.fromKey(key).toString()
      if (pinned == null) {
        failure = SshError("HOSTKEY_UNKNOWN", "New server key $keyType $seen", seen, keyType)
        return false
      }
      if (pinned != seen) {
        failure = SshError("HOSTKEY_MISMATCH", "The server key changed: expected $pinned, got $seen", seen, keyType)
        return false
      }
      return true
    }

    override fun findExistingAlgorithms(hostname: String, port: Int): List<String> = emptyList()
  }

  companion object {
    const val NAME = "Ssh"

    init {
      // Android ships a reduced "BC"; sshj needs the full provider under that name.
      Security.removeProvider("BC")
      Security.addProvider(BouncyCastleProvider())
    }

    private fun staticPassword(value: String) = object : PasswordFinder {
      override fun reqPassword(resource: Resource<*>?): CharArray = value.toCharArray()
      override fun shouldRetry(resource: Resource<*>?): Boolean = false
    }
  }
}

/** Rejection with a stable code; fingerprint/keyType only for host-key errors. */
class SshError(
  val code: String,
  override val message: String,
  val fingerprint: String? = null,
  val keyType: String? = null,
) : Exception(message)

/** Streams UTF-8 bytes to text without splitting multi-byte characters. */
internal class Utf8Stream {
  private val decoder = Charsets.UTF_8.newDecoder()
    .onMalformedInput(java.nio.charset.CodingErrorAction.REPLACE)
    .onUnmappableCharacter(java.nio.charset.CodingErrorAction.REPLACE)
  private var pending = java.nio.ByteBuffer.allocate(0)

  fun decode(bytes: ByteArray, len: Int): String {
    val input = java.nio.ByteBuffer.allocate(pending.remaining() + len)
    input.put(pending).put(bytes, 0, len).flip()
    val out = java.nio.CharBuffer.allocate(input.remaining() + 1)
    decoder.decode(input, out, false)
    pending = java.nio.ByteBuffer.allocate(input.remaining()).put(input).also { it.flip() }
    out.flip()
    return out.toString()
  }
}

class SshPackage : BaseReactPackage() {
  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
    when (name) {
      SshModule.NAME -> SshModule(reactContext)
      com.mobilecode.local.LocalDevModule.NAME -> com.mobilecode.local.LocalDevModule(reactContext)
      else -> null
    }

  override fun getReactModuleInfoProvider(): ReactModuleInfoProvider = ReactModuleInfoProvider {
    listOf(SshModule.NAME, com.mobilecode.local.LocalDevModule.NAME).associateWith {
      ReactModuleInfo(it, it, false, false, false, true)
    }
  }
}
