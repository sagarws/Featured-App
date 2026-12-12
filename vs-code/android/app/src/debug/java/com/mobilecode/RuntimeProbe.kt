package com.mobilecode

import android.app.Activity
import android.app.Instrumentation
import android.os.Bundle
import com.mobilecode.local.LinuxRuntime
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * Debug-only test hook. Runs in the app's process (same uid and SELinux domain as the app),
 * so it measures what the app itself may do. Steps (comma-separated, -e step …):
 *   env       process domain, target SDK, native library dir
 *   wx        try to exec a copied binary from app storage (expected: denied) and from jniLibs
 *   install   unpack the runtime;  uninstall
 *   cmd       run -e cmd "<shell command>" inside the runtime (-e cwd <host path>, -e timeout <s>)
 */
class RuntimeProbe : Instrumentation() {
  private lateinit var args: Bundle
  private val out = StringBuilder()

  override fun onCreate(arguments: Bundle?) {
    args = arguments ?: Bundle()
    start()
  }

  private fun log(s: String) {
    out.append(s).append('\n')
  }

  override fun onStart() {
    val rt = LinuxRuntime(targetContext)
    try {
      for (step in (args.getString("step") ?: "env").split(',')) when (step.trim()) {
        "env" -> {
          log("domain=" + File("/proc/self/attr/current").readText().trim('\u0000', '\n'))
          log("uid=${android.os.Process.myUid()} targetSdk=${targetContext.applicationInfo.targetSdkVersion} sdk=${android.os.Build.VERSION.SDK_INT}")
          log("nativeDir=${rt.nativeDir} -> ${rt.nativeDir.list()?.sorted()?.filter { it.contains("proot") || it.contains("talloc") || it.contains("shmem") }}")
          log("supported=${rt.supported} installed=${rt.installed} version=${rt.installedVersion} bundled=${rt.bundledVersion}")
        }
        "wx" -> {
          val copy = File(targetContext.filesDir, "wx-probe").apply { rt.proot.copyTo(this, overwrite = true); setExecutable(true) }
          log("exec from app storage: " + runCatching { run(ProcessBuilder(copy.path, "--version")) }.getOrElse { "DENIED (${it.message})" })
          copy.delete()
          val pb = ProcessBuilder(rt.proot.path, "--version").apply { environment().putAll(rt.hostEnv()) }
          log("exec from jniLibs: " + runCatching { run(pb) }.getOrElse { "FAILED (${it.message})" })
        }
        "install" -> {
          val t = System.currentTimeMillis()
          rt.install { log("  install: $it") }
          log("installed in ${System.currentTimeMillis() - t} ms; rootfs=${rt.rootfs}")
        }
        "uninstall" -> { rt.uninstall(); log("uninstalled") }
        "cmd" -> {
          val cmd = args.getString("cmd") ?: "true"
          val t = System.currentTimeMillis()
          val r = run(rt.process(cmd, args.getString("cwd") ?: ""), (args.getString("timeout") ?: "120").toLong())
          log("$ $cmd\n$r\n(${System.currentTimeMillis() - t} ms)")
        }
        else -> log("unknown step $step")
      }
      finish(Activity.RESULT_OK, Bundle().apply { putString("stream", "\n" + out) })
    } catch (e: Throwable) {
      log("ERROR ${e.javaClass.simpleName}: ${e.message}")
      finish(Activity.RESULT_CANCELED, Bundle().apply { putString("stream", "\n" + out) })
    }
  }

  private fun run(pb: ProcessBuilder, timeoutS: Long = 30): String {
    val p = pb.redirectErrorStream(true).start()
    p.outputStream.close()
    val text = StringBuilder()
    val reader = Thread { text.append(p.inputStream.bufferedReader().readText()) }.apply { start() }
    val done = p.waitFor(timeoutS, TimeUnit.SECONDS)
    if (!done) p.destroyForcibly()
    reader.join(5000)
    return text.toString().trimEnd() + "\n[exit ${if (done) p.exitValue() else "timeout"}]"
  }
}
