package com.mobilecode.ssh

import java.security.SecureRandom
import java.util.Base64
import org.bouncycastle.crypto.generators.Ed25519KeyPairGenerator
import org.bouncycastle.crypto.params.Ed25519KeyGenerationParameters
import org.bouncycastle.crypto.params.Ed25519PrivateKeyParameters
import org.bouncycastle.crypto.params.Ed25519PublicKeyParameters
import org.bouncycastle.crypto.util.OpenSSHPrivateKeyUtil
import org.bouncycastle.crypto.util.OpenSSHPublicKeyUtil

/** ed25519 key pairs in OpenSSH formats (private: openssh-key-v1 PEM, public: authorized_keys line). */
object KeyGen {
  class Pair(val privatePem: String, val publicLine: String)

  fun ed25519(comment: String): Pair {
    val gen = Ed25519KeyPairGenerator()
    gen.init(Ed25519KeyGenerationParameters(SecureRandom()))
    val kp = gen.generateKeyPair()
    val priv = OpenSSHPrivateKeyUtil.encodePrivateKey(kp.private as Ed25519PrivateKeyParameters)
    val pub = OpenSSHPublicKeyUtil.encodePublicKey(kp.public as Ed25519PublicKeyParameters)
    val body = Base64.getEncoder().encodeToString(priv).chunked(70).joinToString("\n")
    val pem = "-----BEGIN OPENSSH PRIVATE KEY-----\n$body\n-----END OPENSSH PRIVATE KEY-----\n"
    val safeComment = comment.replace(Regex("[\\r\\n]"), " ").trim()
    val line = "ssh-ed25519 " + Base64.getEncoder().encodeToString(pub) +
      (if (safeComment.isNotEmpty()) " $safeComment" else "")
    return Pair(pem, line)
  }
}
