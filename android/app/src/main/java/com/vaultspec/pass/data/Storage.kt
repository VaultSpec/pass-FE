package com.vaultspec.pass.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import com.vaultspec.pass.crypto.VSP
import kotlinx.serialization.Serializable
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * What the device keeps between launches. Nothing here opens without the vault password or
 * biometrics: the account file holds the server's encrypted envelopes, the cache holds the server's
 * encrypted sync data, and the two secrets are encrypted with Android Keystore keys.
 */
class LocalStore(private val context: Context) {
    @Serializable
    data class Cache(val revision: Long = 0, val vaults: Map<String, RemoteVault> = emptyMap(), val items: Map<String, RemoteItem> = emptyMap()) {
        fun apply(result: SyncResult): Cache {
            var vaults = if (result.full) emptyMap() else vaults
            var items = if (result.full) emptyMap() else items
            for (vault in result.vaults) {
                if (vault.deleted) {
                    vaults = vaults - vault.id
                    items = items.filterValues { it.vault_id != vault.id }
                } else {
                    vaults = vaults + (vault.id to vault)
                }
            }
            for (item in result.items) items = if (item.deleted) items - item.id else items + (item.id to item)
            return Cache(result.revision, vaults, items)
        }
    }

    private val dir get() = File(context.noBackupFilesDir, "vaultspec-pass").apply { mkdirs() }
    private val prefs get() = context.getSharedPreferences("vaultspec-pass", Context.MODE_PRIVATE)

    fun loadAccount(): AccountKeys? = read("account.json")?.let { runCatching { VSP.json.decodeFromString(AccountKeys.serializer(), it) }.getOrNull() }
    fun saveAccount(account: AccountKeys) = write("account.json", VSP.json.encodeToString(AccountKeys.serializer(), account))

    fun loadCache(): Cache = read("cache.json")?.let { runCatching { VSP.json.decodeFromString(Cache.serializer(), it) }.getOrNull() } ?: Cache()
    fun saveCache(cache: Cache) = write("cache.json", VSP.json.encodeToString(Cache.serializer(), cache))

    private fun read(name: String) = File(dir, name).takeIf { it.exists() }?.readText()
    private fun write(name: String, text: String) {
        val tmp = File(dir, "$name.tmp")
        tmp.writeText(text)
        tmp.renameTo(File(dir, name))
    }

    // ─── Refresh token: encrypted with a Keystore key that needs no authentication ──

    fun saveRefreshToken(token: String?) {
        if (token == null) { prefs.edit().remove(REFRESH).apply(); return }
        val cipher = Cipher.getInstance(AES_GCM).apply { init(Cipher.ENCRYPT_MODE, keystoreKey(TOKEN_KEY, requireAuth = false)) }
        val sealed = cipher.iv + cipher.doFinal(token.toByteArray())
        prefs.edit().putString(REFRESH, VSP.b64(sealed)).apply()
    }

    fun loadRefreshToken(): String? = runCatching {
        val sealed = VSP.unb64(prefs.getString(REFRESH, null) ?: return null)
        val cipher = Cipher.getInstance(AES_GCM)
        cipher.init(Cipher.DECRYPT_MODE, keystoreKey(TOKEN_KEY, requireAuth = false), GCMParameterSpec(128, sealed, 0, 12))
        cipher.doFinal(sealed, 12, sealed.size - 12).decodeToString()
    }.getOrNull()

    // ─── Biometric unlock: accountKey encrypted with a key that needs a fingerprint or face ──

    var biometricsEnabled: Boolean
        get() = prefs.getBoolean(BIOMETRICS, false) && prefs.contains(BIOMETRIC_BLOB)
        private set(value) { prefs.edit().putBoolean(BIOMETRICS, value).apply() }

    var autoLockSeconds: Int
        get() = prefs.getInt(AUTO_LOCK, 60)
        set(value) { prefs.edit().putInt(AUTO_LOCK, value).apply() }

    /** A cipher to authorise with BiometricPrompt before storing the accountKey. */
    fun biometricEncryptCipher(): Cipher {
        deleteKey(BIOMETRIC_KEY)
        return Cipher.getInstance(AES_GCM).apply { init(Cipher.ENCRYPT_MODE, keystoreKey(BIOMETRIC_KEY, requireAuth = true)) }
    }

    fun storeBiometricKey(cipher: Cipher, accountKey: ByteArray) {
        val sealed = cipher.iv + cipher.doFinal(accountKey)
        prefs.edit().putString(BIOMETRIC_BLOB, VSP.b64(sealed)).apply()
        biometricsEnabled = true
    }

    /** A cipher to authorise with BiometricPrompt before reading the accountKey, or null if it no longer works. */
    fun biometricDecryptCipher(): Cipher? {
        val sealed = prefs.getString(BIOMETRIC_BLOB, null)?.let(VSP::unb64) ?: return null
        return try {
            Cipher.getInstance(AES_GCM).apply {
                init(Cipher.DECRYPT_MODE, keystoreKey(BIOMETRIC_KEY, requireAuth = true), GCMParameterSpec(128, sealed, 0, 12))
            }
        } catch (e: KeyPermanentlyInvalidatedException) {
            // Fingerprints or face changed: the key is gone; fall back to the password
            disableBiometrics()
            null
        }
    }

    fun readBiometricKey(cipher: Cipher): ByteArray {
        val sealed = VSP.unb64(prefs.getString(BIOMETRIC_BLOB, null)!!)
        return cipher.doFinal(sealed, 12, sealed.size - 12)
    }

    fun disableBiometrics() {
        prefs.edit().remove(BIOMETRIC_BLOB).apply()
        biometricsEnabled = false
        deleteKey(BIOMETRIC_KEY)
    }

    /** Signing out removes everything this device stored. */
    fun eraseAll() {
        dir.deleteRecursively()
        prefs.edit().clear().apply()
        deleteKey(TOKEN_KEY)
        deleteKey(BIOMETRIC_KEY)
    }

    private fun keystoreKey(alias: String, requireAuth: Boolean): SecretKey {
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (keyStore.getKey(alias, null) as? SecretKey)?.let { return it }
        val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .apply {
                if (requireAuth) {
                    setUserAuthenticationRequired(true)
                    setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
                    setInvalidatedByBiometricEnrollment(true)
                }
            }
            .build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply { init(spec) }.generateKey()
    }

    private fun deleteKey(alias: String) {
        runCatching { KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.deleteEntry(alias) }
    }

    private companion object {
        const val AES_GCM = "AES/GCM/NoPadding"
        const val TOKEN_KEY = "vsp.refresh-token"
        const val BIOMETRIC_KEY = "vsp.biometric"
        const val REFRESH = "refresh"
        const val BIOMETRICS = "biometrics"
        const val BIOMETRIC_BLOB = "biometric-blob"
        const val AUTO_LOCK = "auto-lock"
    }
}
