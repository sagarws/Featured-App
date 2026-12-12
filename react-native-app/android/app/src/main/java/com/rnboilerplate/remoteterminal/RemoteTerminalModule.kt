package com.rnboilerplate.remoteterminal

import android.content.ClipboardManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.util.Base64
import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
import com.rnboilerplate.screenocr.ClipboardHelper
import com.rnboilerplate.screenocr.NativeRemoteTerminalSpec
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.util.concurrent.Executors
import org.json.JSONObject

/**
 * Remote Terminal's clipboard and image helper: copy terminal text, and read
 * an image (from the clipboard or a picked file) to send to the computer.
 * Images never touch disk here and nothing is logged.
 */
class RemoteTerminalModule(context: ReactApplicationContext) : NativeRemoteTerminalSpec(context) {
  private val io = Executors.newSingleThreadExecutor()

  override fun invalidate() {
    io.shutdown()
    super.invalidate()
  }

  override fun copyText(text: String, promise: Promise) {
    promise.resolve(ClipboardHelper.copy(reactApplicationContext, text, sensitive = true))
  }

  override fun readClipboardImage(promise: Promise) {
    val clipboard = reactApplicationContext.getSystemService(ClipboardManager::class.java)
    val clip = try {
      clipboard?.primaryClip
    } catch (_: SecurityException) {
      null
    }
    val resolver = reactApplicationContext.contentResolver
    val uri = clip?.let { c ->
      (0 until c.itemCount)
        .mapNotNull { c.getItemAt(it).uri }
        .firstOrNull { (resolver.getType(it) ?: "").startsWith("image/") }
    }
    if (uri == null) return promise.resolve("")
    io.execute { read(uri, promise) }
  }

  override fun readImage(uri: String, promise: Promise) {
    val parsed = Uri.parse(uri)
    if (parsed.scheme != "content" && parsed.scheme != "file") {
      return promise.reject(E_READ, "Unsupported location")
    }
    io.execute { read(parsed, promise) }
  }

  private fun read(uri: Uri, promise: Promise) {
    try {
      val bytes = reactApplicationContext.contentResolver.openInputStream(uri)?.use { input ->
        val out = ByteArrayOutputStream()
        val buf = ByteArray(64 * 1024)
        while (true) {
          val n = input.read(buf)
          if (n < 0) break
          out.write(buf, 0, n)
          if (out.size() > MAX_SOURCE_BYTES) {
            return promise.reject(E_TOO_LARGE, "Image is too large")
          }
        }
        out.toByteArray()
      } ?: return promise.reject(E_READ, "Could not open the image")

      val sniffed = sniff(bytes)
      val (data, mime) = if (sniffed != null && bytes.size <= MAX_PASS_THROUGH) {
        bytes to sniffed
      } else {
        (reencode(bytes) ?: return promise.reject(E_NOT_IMAGE, "Not an image")) to "image/jpeg"
      }
      promise.resolve(
        JSONObject()
          .put("data", Base64.encodeToString(data, Base64.NO_WRAP))
          .put("mime", mime)
          .toString(),
      )
    } catch (e: IOException) {
      promise.reject(E_READ, e.message ?: "Read failed", e)
    } catch (e: SecurityException) {
      promise.reject(E_READ, e.message ?: "Read failed", e)
    } catch (e: OutOfMemoryError) {
      promise.reject(E_TOO_LARGE, "Image is too large")
    }
  }

  /** PNG / JPEG / GIF / WebP by their first bytes. */
  private fun sniff(b: ByteArray): String? = when {
    b.size >= 8 && b[0] == 0x89.toByte() && b[1] == 'P'.code.toByte() && b[2] == 'N'.code.toByte() && b[3] == 'G'.code.toByte() -> "image/png"
    b.size >= 3 && b[0] == 0xFF.toByte() && b[1] == 0xD8.toByte() && b[2] == 0xFF.toByte() -> "image/jpeg"
    b.size >= 6 && String(b, 0, 6, Charsets.US_ASCII).let { it == "GIF87a" || it == "GIF89a" } -> "image/gif"
    b.size >= 12 && String(b, 0, 4, Charsets.US_ASCII) == "RIFF" && String(b, 8, 4, Charsets.US_ASCII) == "WEBP" -> "image/webp"
    else -> null
  }

  /** Anything the system decodes, as a JPEG no larger than MAX_SIDE. */
  private fun reencode(bytes: ByteArray): ByteArray? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= MAX_SIDE) sample *= 2
    val decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
      ?: return null
    val scale = MAX_SIDE.toFloat() / maxOf(decoded.width, decoded.height)
    val bitmap = if (scale < 1f) {
      Bitmap.createScaledBitmap(decoded, (decoded.width * scale).toInt(), (decoded.height * scale).toInt(), true)
        .also { if (it !== decoded) decoded.recycle() }
    } else decoded
    val out = ByteArrayOutputStream()
    bitmap.compress(Bitmap.CompressFormat.JPEG, 85, out)
    bitmap.recycle()
    return out.toByteArray()
  }

  companion object {
    const val NAME = "RemoteTerminal"
    private const val E_NOT_IMAGE = "not_image"
    private const val E_TOO_LARGE = "too_large"
    private const val E_READ = "read_failed"
    private const val MAX_SOURCE_BYTES = 40 * 1024 * 1024
    private const val MAX_PASS_THROUGH = 5 * 1024 * 1024
    private const val MAX_SIDE = 2560
  }
}

class RemoteTerminalPackage : BaseReactPackage() {
  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
    if (name == RemoteTerminalModule.NAME) RemoteTerminalModule(reactContext) else null

  override fun getReactModuleInfoProvider(): ReactModuleInfoProvider = ReactModuleInfoProvider {
    mapOf(
      // name, className, canOverrideExistingModule, needsEagerInit, isCxxModule, isTurboModule
      RemoteTerminalModule.NAME to
        ReactModuleInfo(RemoteTerminalModule.NAME, RemoteTerminalModule.NAME, false, false, false, true),
    )
  }
}
