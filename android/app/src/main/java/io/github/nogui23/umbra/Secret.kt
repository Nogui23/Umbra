package io.github.nogui23.umbra

import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.annotation.RequiresApi
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Passwords and tokens are encrypted with a key of the Android Keystore that never leaves the device, as the Windows
 * version does with DPAPI (Android 6 and later). Stored text: "k1:" + base64(iv + ciphertext).
 */
object Secret {
    private const val ALIAS = "umbra.accounts.v1"
    private const val PREFIX = "k1:"

    @RequiresApi(23)
    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build())
        return gen.generateKey()
    }

    @Synchronized
    fun protect(value: String): String {
        if (value.isEmpty()) return ""
        // Fire OS 5 (Android 5.1) has no AES keys in the Keystore: kept in the app's private storage, as on Tizen.
        if (Build.VERSION.SDK_INT < 23) return value
        return try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key())
            val data = cipher.iv + cipher.doFinal(value.toByteArray(Charsets.UTF_8))
            PREFIX + Base64.encodeToString(data, Base64.NO_WRAP)
        } catch (e: Exception) {
            AppLog.write("secret", "No se pudo cifrar: $e")
            value
        }
    }

    /** Text that was not encrypted by this app (older data, a failure above) is returned as it is. */
    @Synchronized
    fun unprotect(value: String): String {
        if (!value.startsWith(PREFIX)) return value
        // Encrypted on Android 6 or later: the key does not exist on an older system.
        if (Build.VERSION.SDK_INT < 23) return ""
        return try {
            val data = Base64.decode(value.substring(PREFIX.length), Base64.NO_WRAP)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, data, 0, 12))
            String(cipher.doFinal(data, 12, data.size - 12), Charsets.UTF_8)
        } catch (e: Exception) {
            AppLog.write("secret", "No se pudo descifrar: $e")
            ""
        }
    }
}
