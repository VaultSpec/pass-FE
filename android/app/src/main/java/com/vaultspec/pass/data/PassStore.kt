package com.vaultspec.pass.data

import android.content.Context
import android.os.Build
import com.vaultspec.pass.crypto.VSP
import com.vaultspec.pass.net.ApiClient
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import java.util.UUID
import javax.crypto.Cipher

/**
 * The app's state: who is signed in, whether the vault is unlocked, and the decrypted items.
 * Keys exist in memory only while unlocked; on disk there is only ciphertext (LocalStore).
 */
class PassStore(context: Context) {
    sealed interface Phase {
        data object Welcome : Phase
        data object RecoveryKit : Phase
        data class VerifyEmail(val email: String) : Phase
        data object Locked : Phase
        data object Unlocked : Phase
    }

    class UserException(message: String) : Exception(message)

    companion object {
        const val MIN_PASSWORD = 10
        val wrongPassword get() = UserException("Incorrect password.")
        val conflict get() = UserException("This item was changed on another device. Your copy has been updated; make your edit again.")
    }

    private val local = LocalStore(context)
    val api = ApiClient(onRefreshTokenChange = { local.saveRefreshToken(it) })

    private var account: AccountKeys? = local.loadAccount()
    private var cache = LocalStore.Cache()
    private var accountKey: ByteArray? = null
    private var privateKeys: VSP.PrivateKeys? = null
    private var pendingSignUp: VSP.NewAccount? = null
    private var pendingMasterKey: ByteArray? = null
    private val syncLock = Mutex()
    /** Outlives any screen: the sign-in screen disappears as soon as the vault unlocks. */
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    private val _phase = MutableStateFlow<Phase>(if (account == null) Phase.Welcome else Phase.Locked)
    val phase: StateFlow<Phase> = _phase.asStateFlow()
    private val _vaults = MutableStateFlow<List<VaultInfo>>(emptyList())
    val vaults: StateFlow<List<VaultInfo>> = _vaults.asStateFlow()
    private val _items = MutableStateFlow<List<Item>>(emptyList())
    val items: StateFlow<List<Item>> = _items.asStateFlow()
    private val _syncError = MutableStateFlow<String?>(null)
    val syncError: StateFlow<String?> = _syncError.asStateFlow()
    private val _syncing = MutableStateFlow(false)
    val syncing: StateFlow<Boolean> = _syncing.asStateFlow()

    var email: String = account?.email ?: ""
        private set
    var pendingRecoveryKey: String? = null
        private set
    val fingerprint get() = account?.public_keys?.keys()?.fingerprint ?: ""
    val biometricsEnabled get() = local.biometricsEnabled
    var autoLockSeconds: Int
        get() = local.autoLockSeconds
        set(value) { local.autoLockSeconds = value }

    init { api.restore(local.loadRefreshToken()) }

    private val deviceName = "${Build.MANUFACTURER.replaceFirstChar { it.uppercase() }} ${Build.MODEL}"

    // ─── Sign up ─────────────────────────────────────────────────────────────

    /** Makes the keys on this device and shows the recovery kit; nothing is sent yet. */
    suspend fun beginSignUp(email: String, password: String, confirmation: String) {
        if (password.length < MIN_PASSWORD) throw UserException("Use at least $MIN_PASSWORD characters.")
        if (password != confirmation) throw UserException("The passwords don't match.")
        val clean = email.trim().lowercase()
        val created = withContext(Dispatchers.Default) { VSP.createAccount(clean, password) }
        this.email = clean
        pendingSignUp = created
        pendingRecoveryKey = VSP.recoveryKeyText(created.recoveryKey)
        _phase.value = Phase.RecoveryKit
    }

    suspend fun finishSignUp() {
        val pending = pendingSignUp ?: return
        api.register(pending.registration)
        pendingRecoveryKey = null
        _phase.value = Phase.VerifyEmail(email)
    }

    fun cancelSignUp() {
        pendingSignUp = null
        pendingRecoveryKey = null
        pendingMasterKey = null
        _phase.value = if (account == null) Phase.Welcome else Phase.Locked
    }

    suspend fun resendCode() = api.resendCode(email)

    suspend fun verify(code: String) {
        val session = api.verifyEmail(email, code, deviceName)
        api.adopt(session)
        val pending = pendingSignUp
        val master = pendingMasterKey
        when {
            pending != null -> { open(session.account, pending.accountKey, pending.privateKeys); pendingSignUp = null }
            master != null -> { unlockWith(session.account, master); pendingMasterKey = null }
        }
        syncAndPrepare()
    }

    // ─── Sign in, lock, unlock ───────────────────────────────────────────────

    suspend fun signIn(email: String, password: String) {
        val clean = email.trim().lowercase()
        val prelogin = api.prelogin(clean)
        val master = masterKey(password, prelogin.salt, prelogin.kdf)
        this.email = clean
        try {
            val session = api.login(clean, VSP.authKey(master), deviceName)
            api.adopt(session)
            unlockWith(session.account, master)
        } catch (e: ApiClient.ApiException) {
            if (e.code != "email_not_verified") throw e
            pendingMasterKey = master
            _phase.value = Phase.VerifyEmail(clean)
            return
        }
        syncAndPrepare()
    }

    /** Works offline: the password opens the account key saved on this device. */
    suspend fun unlock(password: String) {
        val saved = account ?: run { _phase.value = Phase.Welcome; return }
        val master = masterKey(password, saved.salt, saved.kdf)
        try { unlockWith(saved, master) } catch (e: VSP.DecryptionException) { throw wrongPassword }
        syncAndPrepare()
    }

    fun biometricUnlockCipher(): Cipher? = if (local.biometricsEnabled) local.biometricDecryptCipher() else null

    suspend fun unlockWithBiometrics(cipher: Cipher) {
        val saved = account ?: return
        val key = local.readBiometricKey(cipher)
        open(saved, key, VSP.decryptPrivateKeys(key, saved.private_keys))
        syncAndPrepare()
    }

    fun biometricEnrolCipher(): Cipher = local.biometricEncryptCipher()

    fun enableBiometrics(cipher: Cipher) { accountKey?.let { local.storeBiometricKey(cipher, it) } }

    fun disableBiometrics() = local.disableBiometrics()

    fun lock() {
        if (_phase.value != Phase.Unlocked) return
        accountKey = null
        privateKeys = null
        _vaults.value = emptyList()
        _items.value = emptyList()
        _phase.value = Phase.Locked
    }

    suspend fun signOut() {
        api.logout()
        local.eraseAll()
        account = null
        cache = LocalStore.Cache()
        accountKey = null
        privateKeys = null
        _vaults.value = emptyList()
        _items.value = emptyList()
        email = ""
        _phase.value = Phase.Welcome
    }

    private suspend fun masterKey(password: String, salt: String, kdf: VSP.KdfParams) =
        withContext(Dispatchers.Default) { VSP.masterKey(password, VSP.unb64(salt), kdf) }

    private fun unlockWith(keys: AccountKeys, master: ByteArray) {
        val (key, privates) = VSP.unlock(master, keys.account_key_password, keys.private_keys)
        open(keys, key, privates)
    }

    private fun open(keys: AccountKeys, key: ByteArray, privates: VSP.PrivateKeys) {
        local.saveAccount(keys)
        if (account?.user_id != keys.user_id) cache = LocalStore.Cache()
        account = keys
        email = keys.email
        accountKey = key
        privateKeys = privates
        if (cache.revision == 0L) cache = local.loadCache()
        rebuild()
        _phase.value = Phase.Unlocked
    }

    // ─── Sync ────────────────────────────────────────────────────────────────

    private fun syncAndPrepare() {
        scope.launch {
            sync()
            if (_syncError.value == null && _vaults.value.isEmpty()) runCatching { createVault("Personal") }
        }
    }

    suspend fun sync() {
        if (_phase.value != Phase.Unlocked) return
        syncLock.withLock {
            _syncing.value = true
            try {
                cache = cache.apply(api.sync(cache.revision))
                local.saveCache(cache)
                _syncError.value = null
                rebuild()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                _syncError.value = e.message
            } finally {
                _syncing.value = false
            }
        }
    }

    /** Decrypts the cache into vaults and items. Anything that doesn't open is skipped, not fatal. */
    private fun rebuild() {
        val keys = privateKeys ?: return
        val userId = account?.user_id ?: return
        val opened = cache.vaults.values.mapNotNull { vault ->
            val wrapped = vault.wrapped_key ?: return@mapNotNull null
            val key = runCatching { VSP.unwrapVaultKey(wrapped, keys, vault.id, userId) }.getOrNull() ?: return@mapNotNull null
            val name = vault.metadata?.let { m ->
                runCatching { VSP.decryptJson(key, m, VSP.AAD.vault(vault.id))["name"]?.jsonPrimitive?.contentOrNull }.getOrNull()
            }
            VaultInfo(vault.id, name ?: "Vault", vault.role, key)
        }.sortedWith(compareBy({ if (it.role == "owner") 0 else 1 }, { it.name.lowercase() }))
        _vaults.value = opened
        val vaultKeys = opened.associate { it.id to it.key }
        _items.value = cache.items.values.mapNotNull { remote ->
            val key = vaultKeys[remote.vault_id] ?: return@mapNotNull null
            val data = remote.data ?: return@mapNotNull null
            val payload = runCatching { VSP.decryptJson(key, data, VSP.AAD.item(remote.vault_id, remote.id)) }.getOrNull()
                ?: return@mapNotNull null
            Item(remote.id, remote.vault_id, remote.version, ItemPayload(payload))
        }.sortedBy { it.payload.displayTitle.lowercase() }
    }

    // ─── Editing ─────────────────────────────────────────────────────────────

    suspend fun createVault(name: String) {
        val keys = privateKeys ?: return
        val saved = account ?: return
        val id = UUID.randomUUID().toString()
        val key = VSP.randomBytes(32)
        val wrapped = withContext(Dispatchers.Default) { VSP.wrapVaultKey(key, keys.publicKeys(), id, saved.user_id) }
        api.createVault(id, VSP.encryptJson(key, JsonObject(mapOf("name" to JsonPrimitive(name))), VSP.AAD.vault(id)), wrapped)
        sync()
    }

    /** Creates or updates an item. A stale version syncs and throws [conflict]. */
    suspend fun save(payload: ItemPayload, existing: Item?, vaultId: String): Item {
        val vault = _vaults.value.firstOrNull { it.id == vaultId } ?: throw UserException("Choose a vault.")
        val id = existing?.id ?: UUID.randomUUID().toString()
        val envelope = VSP.encryptJson(vault.key, payload.fields, VSP.AAD.item(vaultId, id))
        try {
            val remote = api.putItem(vaultId, id, envelope, existing?.version ?: 0)
            cache = cache.copy(items = cache.items + (id to remote))
            local.saveCache(cache)
            rebuild()
            return Item(id, vaultId, remote.version, payload)
        } catch (e: ApiClient.ApiException) {
            if (e.code == "version_conflict") { sync(); throw conflict }
            throw e
        }
    }

    suspend fun delete(item: Item) {
        try {
            api.deleteItem(item.vaultId, item.id, item.version)
            cache = cache.copy(items = cache.items - item.id)
            local.saveCache(cache)
            rebuild()
        } catch (e: ApiClient.ApiException) {
            if (e.code == "version_conflict") { sync(); throw conflict }
            throw e
        }
    }

    // ─── Account ─────────────────────────────────────────────────────────────

    suspend fun changePassword(current: String, new: String, confirmation: String) {
        val saved = account ?: return
        val key = accountKey ?: return
        if (new.length < MIN_PASSWORD) throw UserException("Use at least $MIN_PASSWORD characters.")
        if (new != confirmation) throw UserException("The passwords don't match.")
        val currentMaster = masterKey(current, saved.salt, saved.kdf)
        runCatching { VSP.unlock(currentMaster, saved.account_key_password, saved.private_keys) }.getOrElse { throw wrongPassword }
        val credentials = withContext(Dispatchers.Default) { VSP.credentials(new, key) }
        api.changePassword(VSP.authKey(currentMaster), credentials)
        val updated = saved.copy(kdf = credentials.kdf, salt = credentials.salt, account_key_password = credentials.account_key_password)
        local.saveAccount(updated)
        account = updated
    }

    suspend fun deleteAccount(password: String) {
        val saved = account ?: return
        val master = masterKey(password, saved.salt, saved.kdf)
        api.deleteAccount(VSP.authKey(master))
        signOut()
    }
}
