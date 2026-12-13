package com.mobilecode.local

import com.mobilecode.ssh.SecretStore
import com.mobilecode.ssh.SshError
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.net.ConnectException
import java.net.NoRouteToHostException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.util.concurrent.ConcurrentHashMap
import javax.net.ssl.SSLException
import org.eclipse.jgit.api.CreateBranchCommand
import org.eclipse.jgit.api.Git
import org.eclipse.jgit.api.ListBranchCommand
import org.eclipse.jgit.api.MergeResult
import org.eclipse.jgit.api.ResetCommand
import org.eclipse.jgit.api.TransportCommand
import org.eclipse.jgit.api.errors.CheckoutConflictException
import org.eclipse.jgit.api.errors.InvalidRemoteException
import org.eclipse.jgit.api.errors.NoHeadException
import org.eclipse.jgit.api.errors.RefAlreadyExistsException
import org.eclipse.jgit.api.errors.TransportException
import org.eclipse.jgit.api.errors.WrongRepositoryStateException
import org.eclipse.jgit.diff.DiffFormatter
import org.eclipse.jgit.diff.RawTextComparator
import org.eclipse.jgit.errors.NoRemoteRepositoryException
import org.eclipse.jgit.lib.BranchConfig
import org.eclipse.jgit.lib.Config
import org.eclipse.jgit.lib.BranchTrackingStatus
import org.eclipse.jgit.lib.Constants
import org.eclipse.jgit.lib.PersonIdent
import org.eclipse.jgit.lib.ProgressMonitor
import org.eclipse.jgit.lib.Repository
import org.eclipse.jgit.lib.RepositoryState
import org.eclipse.jgit.lib.StoredConfig
import org.eclipse.jgit.revwalk.RevCommit
import org.eclipse.jgit.revwalk.RevWalk
import org.eclipse.jgit.storage.file.FileBasedConfig
import org.eclipse.jgit.storage.file.FileRepositoryBuilder
import org.eclipse.jgit.transport.CredentialsProvider
import org.eclipse.jgit.transport.PushResult
import org.eclipse.jgit.transport.RefSpec
import org.eclipse.jgit.transport.RemoteRefUpdate
import org.eclipse.jgit.transport.URIish
import org.eclipse.jgit.transport.UsernamePasswordCredentialsProvider
import org.eclipse.jgit.treewalk.AbstractTreeIterator
import org.eclipse.jgit.treewalk.CanonicalTreeParser
import org.eclipse.jgit.treewalk.EmptyTreeIterator
import org.eclipse.jgit.treewalk.filter.PathFilter
import org.eclipse.jgit.util.FS
import org.eclipse.jgit.util.SystemReader
import org.json.JSONArray
import org.json.JSONObject

/**
 * Git on local repositories with JGit (no git executable on Android).
 * Results use the same JSON shapes as the CLI-based remote Git service.
 * Network credentials: a token stored in [SecretStore], referenced by id.
 */
class LocalGit(
  private val home: File,
  private val secrets: SecretStore,
  private val progress: (taskId: String, task: String, done: Int, total: Int) -> Unit,
) {
  private val cancelled = ConcurrentHashMap<String, Boolean>()

  init {
    // JGit reads ~/.gitconfig from user.home (unset on Android) and must not look for a system git.
    System.setProperty("user.home", home.path)
    val base = SystemReader.getInstance()
    SystemReader.setInstance(object : SystemReader() {
      override fun getHostname(): String = base.hostname
      override fun getenv(variable: String?): String? = if (variable == "HOME") home.path else base.getenv(variable)
      override fun getProperty(key: String?): String? = if (key == "user.home") home.path else base.getProperty(key)
      override fun getCurrentTime(): Long = base.currentTime
      override fun getTimezone(time: Long): Int = base.getTimezone(time)
      override fun openUserConfig(parent: Config?, fs: FS?) = FileBasedConfig(parent, File(home, ".gitconfig"), fs)
      override fun openJGitConfig(parent: Config?, fs: FS?) = FileBasedConfig(parent, File(home, ".config/jgit/config"), fs)

      // No system git on Android: an empty, file-less system config.
      override fun openSystemConfig(parent: Config?, fs: FS?) = object : FileBasedConfig(parent, null, fs) {
        override fun load() {}
        override fun isOutdated() = false
      }
    })
  }

  fun cancel(taskId: String) {
    cancelled[taskId] = true
    // JGit only checks the flag between progress steps; while it waits on the network
    // (e.g. GitHub preparing a large pack) nothing would stop it. Drop its connections.
    CancellableHttp.abort(taskId)
  }

  fun cancelAll() {
    cancelled.keys.forEach { cancel(it) }
  }

  fun run(taskId: String, dir: File, op: String, a: JSONObject): String? {
    cancelled.remove(taskId)
    CancellableHttp.task.set(taskId)
    try {
      return when (op) {
        "clone" -> clone(taskId, dir, a)
        "init" -> init(dir)
        else -> open(dir).use { r -> Git(r).use { g -> repoOp(taskId, g, prefixOf(r, dir), op, a) } }
      }
    } catch (e: Throwable) {
      // A dropped connection after Cancel surfaces as an I/O or transport error.
      if (cancelled[taskId] == true && !(e is SshError && e.code == "CANCELLED")) throw SshError("CANCELLED", "Cancelled")
      throw e
    } finally {
      CancellableHttp.task.remove()
      CancellableHttp.done(taskId)
      cancelled.remove(taskId)
    }
  }

  // ── repository operations ────────────────────────────────────────────────

  private fun repoOp(taskId: String, g: Git, prefix: String, op: String, a: JSONObject): String? {
    val r = g.repository
    fun p(path: String) = prefix + path
    fun paths() = a.getJSONArray("paths").let { arr -> (0 until arr.length()).map { p(arr.getString(it)) } }
    return when (op) {
      "status" -> status(g, prefix)
      "diff" -> diff(g, p(a.getString("path")), a.optBoolean("staged"), a.optBoolean("untracked"))
      "stage" -> {
        for (path in paths()) {
          if (File(r.workTree, path).exists()) g.add().addFilepattern(path).call()
          else g.rm().setCached(true).addFilepattern(path).call()
        }
        null
      }
      "unstage" -> {
        if (r.resolve(Constants.HEAD) == null) {
          val rm = g.rm().setCached(true)
          paths().forEach { rm.addFilepattern(it) }
          rm.call()
        } else {
          val reset = g.reset()
          paths().forEach { reset.addPath(it) }
          reset.call()
        }
        null
      }
      "discard" -> {
        val tracked = a.getJSONArray("tracked").let { arr -> (0 until arr.length()).map { p(arr.getString(it)) } }
        val untracked = a.getJSONArray("untracked").let { arr -> (0 until arr.length()).map { p(arr.getString(it)) } }
        if (tracked.isNotEmpty()) {
          val co = g.checkout()
          tracked.forEach { co.addPath(it) }
          co.call()
        }
        for (path in untracked) {
          val f = File(r.workTree, path).canonicalFile
          if (f.path.startsWith(r.workTree.canonicalPath + "/")) f.deleteRecursively()
        }
        null
      }
      "commit" -> {
        val ident = identity(r, a)
        val c = g.commit()
          .setMessage(a.getString("message"))
          .setAmend(a.optBoolean("amend"))
          .setAuthor(ident)
          .setCommitter(ident)
          .setSign(false)
          .call()
        c.name
      }
      "pull" -> {
        val res = auth(taskId, g.pull(), a).setProgressMonitor(monitor(taskId)).call()
        if (!res.isSuccessful) {
          val m = res.mergeResult
          if (m?.mergeStatus == MergeResult.MergeStatus.CONFLICTING) {
            throw SshError("CONFLICT", "Pulled with merge conflicts in ${m.conflicts?.keys?.size ?: 0} file(s): resolve them, then commit")
          }
          throw SshError("FAILED", "Pull did not complete (${m?.mergeStatus ?: res.rebaseResult?.status ?: "fetch failed"})")
        }
        summary(res.mergeResult)
      }
      "fetch" -> {
        val remotes = r.remoteNames
        if (remotes.isEmpty()) throw SshError("FAILED", "This repository has no remote")
        for (remote in remotes) {
          auth(taskId, g.fetch(), a).setRemote(remote).setRemoveDeletedRefs(true).setProgressMonitor(monitor(taskId)).call()
        }
        null
      }
      "push" -> push(taskId, g, a)
      "branches" -> branches(g)
      "checkout" -> {
        val name = a.getString("name")
        if (a.optBoolean("remote")) {
          g.checkout()
            .setCreateBranch(true)
            .setName(name.substringAfter('/'))
            .setUpstreamMode(CreateBranchCommand.SetupUpstreamMode.TRACK)
            .setStartPoint(name)
            .call()
        } else {
          g.checkout().setName(name).call()
        }
        null
      }
      "createBranch" -> {
        g.checkout().setCreateBranch(true).setName(a.getString("name")).call()
        null
      }
      "merge" -> {
        val ref = r.findRef(a.getString("name")) ?: throw SshError("NOT_FOUND", "No branch ${a.getString("name")}")
        val res = g.merge().include(ref).setCommit(true).call()
        if (res.mergeStatus == MergeResult.MergeStatus.CONFLICTING) {
          throw SshError("CONFLICT", "Merge conflicts in ${res.conflicts?.keys?.size ?: 0} file(s): resolve them, then commit")
        }
        if (!res.mergeStatus.isSuccessful) throw SshError("FAILED", "Merge failed: ${res.mergeStatus}")
        summary(res)
      }
      "log" -> log(g, a.optInt("limit", 100))
      "show" -> show(r, a.getString("hash"))
      "stashSave" -> {
        val ident = identity(r, a)
        val c = g.stashCreate()
          .setIncludeUntracked(a.optBoolean("untracked", true))
          .setPerson(ident)
          .setWorkingDirectoryMessage(a.optString("message").ifEmpty { "WIP" })
          .call() ?: throw SshError("FAILED", "No local changes to stash")
        c.name
      }
      "stashList" -> {
        val out = JSONArray()
        g.stashList().call().forEachIndexed { i, c ->
          out.put(JSONObject().put("index", i).put("message", c.fullMessage.trim()).put("date", relative(c.commitTime)))
        }
        out.toString()
      }
      "stashApply" -> {
        val i = a.getInt("index")
        g.stashApply().setStashRef("stash@{$i}").call()
        if (a.optBoolean("drop")) g.stashDrop().setStashRef(i).call()
        null
      }
      "stashDrop" -> {
        g.stashDrop().setStashRef(a.getInt("index")).call()
        null
      }
      "remotes" -> {
        val out = JSONArray()
        for (name in r.remoteNames) out.put(JSONObject().put("name", name).put("url", r.config.getString("remote", name, "url") ?: ""))
        out.toString()
      }
      "setRemote" -> {
        val name = a.optString("name").ifEmpty { "origin" }
        val url = a.getString("url")
        URIish(url) // validates
        val cfg: StoredConfig = r.config
        cfg.setString("remote", name, "url", url)
        cfg.setString("remote", name, "fetch", "+refs/heads/*:refs/remotes/$name/*")
        cfg.save()
        null
      }
      else -> throw SshError("FAILED", "Unknown git operation $op")
    }
  }

  private fun clone(taskId: String, dir: File, a: JSONObject): String {
    if (dir.exists() && (dir.list()?.isNotEmpty() == true)) {
      throw SshError("EXISTS", "${dir.name} already exists in your local projects")
    }
    val url = a.getString("url").trim()
    if (!url.startsWith("https://") && !url.startsWith("http://")) {
      throw SshError("INVALID_URL", "Use an https:// repository URL (SSH URLs are not supported for local clones)")
    }
    try {
      URIish(url)
    } catch (_: Exception) {
      throw SshError("INVALID_URL", "That is not a valid repository URL")
    }
    // Clone into a hidden staging folder and rename at the end, so that a clone cut short (cancel,
    // error, or Android ending the app) never leaves a half-cloned project under the real name.
    val staging = File(dir.parentFile, ".${dir.name}.cloning")
    staging.deleteRecursively()
    try {
      val cmd = Git.cloneRepository()
        .setURI(url)
        .setDirectory(staging)
        .setCloneSubmodules(a.optBoolean("submodules", true))
        .setProgressMonitor(monitor(taskId))
      val branch = a.optString("branch")
      if (branch.isNotEmpty()) cmd.setBranch(branch)
      auth(taskId, cmd, a).call().close()
      if (dir.exists()) dir.delete() // the empty folder the check above allowed
      if (!staging.renameTo(dir)) throw SshError("FAILED", "Could not move the clone into ${dir.name}")
      return dir.path
    } catch (e: Throwable) {
      staging.deleteRecursively()
      if (cancelled[taskId] == true) throw SshError("CANCELLED", "Clone cancelled")
      throw e
    }
  }

  private fun init(dir: File): String {
    if (File(dir, ".git").exists()) throw SshError("EXISTS", "Already a git repository")
    Git.init().setDirectory(dir).setInitialBranch("main").call().close()
    return dir.path
  }

  private fun status(g: Git, prefix: String): String {
    val r = g.repository
    val st = g.status().call()
    data class F(var index: Char = '.', var worktree: Char = '.', var untracked: Boolean = false, var conflict: Boolean = false)
    val files = sortedMapOf<String, F>()
    fun f(path: String) = files.getOrPut(path) { F() }
    st.added.forEach { f(it).index = 'A' }
    st.changed.forEach { f(it).index = 'M' }
    st.removed.forEach { f(it).index = 'D' }
    st.modified.forEach { f(it).worktree = 'M' }
    st.missing.forEach { f(it).worktree = 'D' }
    st.untracked.forEach { f(it).apply { untracked = true; worktree = '?' } }
    st.conflicting.forEach { f(it).apply { conflict = true; index = 'U'; worktree = 'U' } }

    val out = JSONArray()
    for ((path, v) in files) {
      if (!path.startsWith(prefix)) continue
      out.put(
        JSONObject()
          .put("path", path.removePrefix(prefix))
          .put("index", v.index.toString())
          .put("worktree", v.worktree.toString())
          .put("untracked", v.untracked)
          .put("conflict", v.conflict),
      )
    }
    val full = r.fullBranch
    val detached = full != null && !full.startsWith(Constants.R_HEADS)
    val branch = if (detached) null else r.branch
    var upstream: String? = null
    var ahead = 0
    var behind = 0
    if (branch != null) {
      try {
        BranchTrackingStatus.of(r, branch)?.let {
          upstream = Repository.shortenRefName(it.remoteTrackingBranch)
          ahead = it.aheadCount
          behind = it.behindCount
        }
      } catch (_: IOException) {}
    }
    return JSONObject()
      .put("isRepo", true)
      .put("branch", branch ?: JSONObject.NULL)
      .put("detached", detached)
      .put("upstream", upstream ?: JSONObject.NULL)
      .put("ahead", ahead)
      .put("behind", behind)
      .put("files", out)
      .put("merging", r.repositoryState == RepositoryState.MERGING || r.repositoryState == RepositoryState.MERGING_RESOLVED)
      .toString()
  }

  private fun diff(g: Git, path: String, staged: Boolean, untracked: Boolean): String {
    val r = g.repository
    if (untracked) return newFileDiff(File(r.workTree, path), path)
    val out = ByteArrayOutputStream()
    val cmd = g.diff().setCached(staged).setPathFilter(PathFilter.create(path)).setOutputStream(out)
    if (staged && r.resolve(Constants.HEAD) == null) cmd.setOldTree(EmptyTreeIterator())
    cmd.call()
    return out.toString(Charsets.UTF_8.name())
  }

  private fun newFileDiff(f: File, path: String): String {
    if (!f.isFile) return ""
    if (f.length() > 2 * 1024 * 1024) return "diff --git a/$path b/$path\nnew file\n(too large to show)\n"
    val bytes = f.readBytes()
    if (bytes.take(8000).any { it == 0.toByte() }) return "diff --git a/$path b/$path\nnew file mode 100644\nBinary files /dev/null and b/$path differ\n"
    val text = String(bytes, Charsets.UTF_8)
    val lines = if (text.isEmpty()) emptyList() else text.removeSuffix("\n").split("\n")
    val sb = StringBuilder("diff --git a/$path b/$path\nnew file mode 100644\n--- /dev/null\n+++ b/$path\n")
    if (lines.isNotEmpty()) {
      sb.append("@@ -0,0 +1,${lines.size} @@\n")
      lines.forEach { sb.append('+').append(it).append('\n') }
      if (!text.endsWith("\n")) sb.append("\\ No newline at end of file\n")
    }
    return sb.toString()
  }

  private fun push(taskId: String, g: Git, a: JSONObject): String {
    val r = g.repository
    val branch = r.branch ?: throw SshError("FAILED", "Check out a branch before pushing")
    if (r.resolve(Constants.HEAD) == null) throw SshError("FAILED", "Nothing to push: make a commit first")
    val cfg = BranchConfig(r.config, branch)
    val remote = cfg.remote ?: if (r.remoteNames.contains("origin")) "origin" else r.remoteNames.firstOrNull()
      ?: throw SshError("FAILED", "This repository has no remote: add one first")
    val target = cfg.merge ?: "refs/heads/$branch"
    val results: Iterable<PushResult> = auth(taskId, g.push(), a)
      .setRemote(remote)
      .setRefSpecs(RefSpec("refs/heads/$branch:$target"))
      .setProgressMonitor(monitor(taskId))
      .call()
    for (res in results) {
      for (u in res.remoteUpdates) {
        when (u.status) {
          RemoteRefUpdate.Status.OK, RemoteRefUpdate.Status.UP_TO_DATE -> {}
          RemoteRefUpdate.Status.REJECTED_NONFASTFORWARD ->
            throw SshError("REJECTED", "The remote has commits you don't have: pull first, then push")
          RemoteRefUpdate.Status.REJECTED_REMOTE_CHANGED -> throw SshError("REJECTED", "The remote branch changed: fetch and try again")
          else -> throw SshError("REJECTED", "Push rejected: ${u.message ?: u.status}")
        }
      }
    }
    if (cfg.remote == null || a.optBoolean("setUpstream")) {
      r.config.setString("branch", branch, "remote", remote)
      r.config.setString("branch", branch, "merge", target)
      r.config.save()
    }
    return "Pushed $branch to $remote"
  }

  private fun branches(g: Git): String {
    val r = g.repository
    val current = r.fullBranch
    val out = JSONArray()
    for (ref in g.branchList().setListMode(ListBranchCommand.ListMode.ALL).call()) {
      val remote = ref.name.startsWith(Constants.R_REMOTES)
      val name = Repository.shortenRefName(ref.name)
      if (remote && name.endsWith("/HEAD")) continue
      val upstream = if (remote) "" else BranchConfig(r.config, name).trackingBranch?.let { Repository.shortenRefName(it) } ?: ""
      out.put(JSONObject().put("name", name).put("current", ref.name == current).put("remote", remote).put("upstream", upstream))
    }
    return out.toString()
  }

  private fun log(g: Git, limit: Int): String {
    val out = JSONArray()
    try {
      for (c in g.log().setMaxCount(limit).call()) out.put(commitJson(c))
    } catch (_: NoHeadException) {}
    return out.toString()
  }

  private fun commitJson(c: RevCommit) = JSONObject()
    .put("hash", c.name)
    .put("short", c.name.substring(0, 7))
    .put("author", c.authorIdent.name)
    .put("date", relative(c.commitTime))
    .put("subject", c.shortMessage)

  private fun show(r: Repository, hash: String): String {
    if (!Regex("^[0-9a-f]{4,64}$").matches(hash)) throw SshError("FAILED", "Invalid commit")
    RevWalk(r).use { walk ->
      val c = walk.parseCommit(r.resolve(hash) ?: throw SshError("NOT_FOUND", "No such commit"))
      val sb = StringBuilder()
      sb.append("commit ${c.name}\nAuthor: ${c.authorIdent.name} <${c.authorIdent.emailAddress}>\nDate:   ${c.authorIdent.`when`}\n\n")
      c.fullMessage.trimEnd().lines().forEach { sb.append("    ").append(it).append('\n') }
      sb.append('\n')
      val out = ByteArrayOutputStream()
      DiffFormatter(out).use { fmt ->
        fmt.setRepository(r)
        fmt.setDiffComparator(RawTextComparator.DEFAULT)
        fmt.isDetectRenames = true
        val oldTree: AbstractTreeIterator = if (c.parentCount > 0) {
          CanonicalTreeParser().apply { reset(r.newObjectReader(), walk.parseCommit(c.getParent(0)).tree) }
        } else {
          EmptyTreeIterator()
        }
        val newTree = CanonicalTreeParser().apply { reset(r.newObjectReader(), c.tree) }
        fmt.format(oldTree, newTree)
      }
      sb.append(out.toString(Charsets.UTF_8.name()))
      return sb.toString()
    }
  }

  // ── helpers ──────────────────────────────────────────────────────────────

  private fun open(dir: File): Repository {
    val b = FileRepositoryBuilder().setMustExist(true).readEnvironment().findGitDir(dir)
    if (b.gitDir == null) throw SshError("NOT_A_REPO", "Not a git repository")
    return b.build()
  }

  /** Path of the project folder inside the work tree ('' or 'sub/dir/'). */
  private fun prefixOf(r: Repository, dir: File): String {
    val wt = r.workTree.canonicalPath
    val d = dir.canonicalPath
    return if (d == wt) "" else d.removePrefix("$wt/") + "/"
  }

  private fun identity(r: Repository, a: JSONObject): PersonIdent {
    val name = a.optString("authorName").ifEmpty { r.config.getString("user", null, "name") ?: "" }
    val email = a.optString("authorEmail").ifEmpty { r.config.getString("user", null, "email") ?: "" }
    if (name.isBlank() || email.isBlank()) {
      throw SshError("NO_IDENTITY", "Set your name and email for commits in Settings → Git")
    }
    return PersonIdent(name, email)
  }

  private fun <C : TransportCommand<C, *>> auth(taskId: String, cmd: C, a: JSONObject): C {
    val secretId = a.optString("secretId")
    val provider: CredentialsProvider? = if (secretId.isNotEmpty()) {
      val token = secrets.get(secretId) ?: throw SshError("AUTH_FAILED", "The saved token is missing: sign in again")
      UsernamePasswordCredentialsProvider(a.optString("username").ifEmpty { "x-access-token" }, token)
    } else {
      null
    }
    cmd.setCredentialsProvider(provider ?: CredentialsProvider.getDefault())
    cmd.setTimeout(60)
    if (cancelled[taskId] == true) throw SshError("CANCELLED", "Cancelled")
    return cmd
  }

  private fun monitor(taskId: String) = object : ProgressMonitor {
    private var task = ""
    private var total = 0
    private var done = 0
    private var last = 0L

    override fun start(totalTasks: Int) {}

    override fun beginTask(title: String?, totalWork: Int) {
      task = title ?: ""
      total = if (totalWork == ProgressMonitor.UNKNOWN) 0 else totalWork
      done = 0
      progress(taskId, task, 0, total)
    }

    override fun update(completed: Int) {
      done += completed
      val now = System.currentTimeMillis()
      if (now - last > 200) {
        last = now
        progress(taskId, task, done, total)
      }
    }

    override fun endTask() = progress(taskId, task, total, total)

    override fun isCancelled() = cancelled[taskId] == true

  }

  private fun summary(m: MergeResult?): String = when (m?.mergeStatus) {
    null -> "Up to date"
    MergeResult.MergeStatus.ALREADY_UP_TO_DATE -> "Already up to date"
    MergeResult.MergeStatus.FAST_FORWARD -> "Fast-forwarded"
    MergeResult.MergeStatus.MERGED -> "Merged"
    else -> m.mergeStatus.toString()
  }

  private fun relative(epochSeconds: Int): String {
    val s = System.currentTimeMillis() / 1000 - epochSeconds
    fun n(v: Long, unit: String) = "$v $unit${if (v == 1L) "" else "s"} ago"
    return when {
      s < 60 -> "just now"
      s < 3600 -> n(s / 60, "minute")
      s < 86400 -> n(s / 3600, "hour")
      s < 86400 * 30 -> n(s / 86400, "day")
      s < 86400 * 365 -> n(s / (86400 * 30), "month")
      else -> n(s / (86400 * 365), "year")
    }
  }

  companion object {
    /** Stable error codes for JavaScript (same family as the SSH module's). */
    fun classify(e: Throwable): SshError {
      var cause: Throwable? = e
      while (cause != null) {
        when (cause) {
          is SshError -> return cause
          is UnknownHostException -> {
            // Android's message: Unable to resolve host "github.com": No address associated with hostname
            val host = Regex("\"([^\"]+)\"").find(cause.message ?: "")?.groupValues?.get(1)
            return SshError("OFFLINE", "No internet connection: cannot reach ${host ?: "the server"}. Your commits stay on this phone; push again when you are online.")
          }
          is NoRouteToHostException, is ConnectException -> return SshError("OFFLINE", "Cannot reach the server: check your internet connection")
          is SocketTimeoutException -> return SshError("TIMEOUT", "The server did not answer in time")
          is SSLException -> return SshError("TLS", "Secure connection failed: ${cause.message}")
          is InvalidRemoteException, is NoRemoteRepositoryException ->
            return SshError("NOT_FOUND", "Repository not found. For a private repository, sign in with a token that can read it.")
          is CheckoutConflictException ->
            return SshError("CONFLICT", "Local changes would be overwritten: commit or stash them first")
          is RefAlreadyExistsException -> return SshError("EXISTS", "A branch with that name already exists")
          is WrongRepositoryStateException -> return SshError("FAILED", "Finish the merge in progress first (${cause.message})")
          is TransportException, is org.eclipse.jgit.errors.TransportException -> {
            val m = cause.message ?: ""
            when {
              m.contains("not authorized", true) || m.contains("Authentication is required", true) || m.contains("401") ||
                m.contains("403") || m.contains("no CredentialsProvider", true) ->
                return SshError("AUTH_FAILED", "Authentication failed. Private repositories need a GitHub token with access to this repository.")
              m.contains("not found", true) || m.contains("404") ->
                return SshError("NOT_FOUND", "Repository not found. For a private repository, sign in with a token that can read it.")
            }
          }
        }
        cause = cause.cause
      }
      val msg = e.message ?: e.javaClass.simpleName
      if (msg.contains("cancel", true)) return SshError("CANCELLED", "Cancelled")
      return SshError("FAILED", msg)
    }
  }
}

/**
 * JGit's HTTP connections, remembered per git task (the task runs on one thread) so that
 * [LocalGit.cancel] can disconnect them: on Android that closes the socket and the blocked
 * read fails at once.
 */
private object CancellableHttp : org.eclipse.jgit.transport.http.JDKHttpConnectionFactory() {
  val task = ThreadLocal<String?>()
  private val open = ConcurrentHashMap<String, MutableSet<java.net.HttpURLConnection>>()
  private val wrapped = org.eclipse.jgit.transport.http.JDKHttpConnection::class.java
    .getDeclaredField("wrappedUrlConnection").apply { isAccessible = true }

  init {
    org.eclipse.jgit.transport.HttpTransport.setConnectionFactory(this)
  }

  private class Conn : org.eclipse.jgit.transport.http.JDKHttpConnection {
    constructor(url: java.net.URL) : super(url)
    constructor(url: java.net.URL, proxy: java.net.Proxy) : super(url, proxy)
  }

  override fun create(url: java.net.URL): org.eclipse.jgit.transport.http.HttpConnection = track(Conn(url))

  override fun create(url: java.net.URL, proxy: java.net.Proxy?): org.eclipse.jgit.transport.http.HttpConnection =
    track(if (proxy == null) Conn(url) else Conn(url, proxy))

  private fun track(c: Conn): Conn {
    val id = task.get() ?: return c
    (wrapped.get(c) as? java.net.HttpURLConnection)?.let { open.getOrPut(id) { ConcurrentHashMap.newKeySet() }.add(it) }
    return c
  }

  fun abort(id: String) {
    open.remove(id)?.forEach { try { it.disconnect() } catch (_: Throwable) {} }
  }

  fun done(id: String) {
    open.remove(id)
  }
}
