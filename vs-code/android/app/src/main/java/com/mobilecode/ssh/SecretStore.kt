package com.mobilecode.ssh

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Passwords, private keys and passphrases, encrypted with an AES-256-GCM key
 * that lives in the Android Keystore (never exportable). Only the ciphertext
 * (IV + data) is kept in private SharedPreferences; app backup is disabled in
 * the manifest. Values never leave native code except to authenticate.
 */
class SecretStore(context: Context) {
  private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  @Synchronized
  fun put(id: String, value: String) {
    val cipher = Cipher.getInstance(TRANSFORM)
    cipher.init(Cipher.ENCRYPT_MODE, key())
    val data = cipher.doFinal(value.toByteArray(Charsets.UTF_8))
    val blob = cipher.iv + data
    prefs.edit().putString(id, Base64.encodeToString(blob, Base64.NO_WRAP)).apply()
  }

  @Synchronized
  fun get(id: String): String? {
    val stored = prefs.getString(id, null) ?: return null
    val blob = Base64.decode(stored, Base64.NO_WRAP)
    if (blob.size <= IV_BYTES) return null
    val cipher = Cipher.getInstance(TRANSFORM)
    cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, blob, 0, IV_BYTES))
    return String(cipher.doFinal(blob, IV_BYTES, blob.size - IV_BYTES), Charsets.UTF_8)
  }

  @Synchronized
  fun has(id: String): Boolean = prefs.contains(id)

  @Synchronized
  fun delete(id: String) {
    prefs.edit().remove(id).apply()
  }

  private fun key(): SecretKey {
    val ks = KeyStore.getInstance(KEYSTORE).apply { load(null) }
    (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
    val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
    gen.init(
      KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .build(),
    )
    return gen.generateKey()
  }

  private companion object {
    const val PREFS = "mobilecode.secrets"
    const val KEYSTORE = "AndroidKeyStore"
    const val ALIAS = "mobilecode.secrets.v1"
    const val TRANSFORM = "AES/GCM/NoPadding"
    const val IV_BYTES = 12
  }
}
