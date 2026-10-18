package com.vaultspec.pass.net

import com.vaultspec.pass.BuildConfig
import com.vaultspec.pass.crypto.VSP
import com.vaultspec.pass.data.Prelogin
import com.vaultspec.pass.data.RemoteItem
import com.vaultspec.pass.data.SessionResponse
import com.vaultspec.pass.data.SyncResult
import com.vaultspec.pass.data.Tokens
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.serializer
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

/** Client for the VaultSpec Pass API (FE/spec/api.md). Refreshes the access token once on 401. */
class ApiClient(
    private val baseUrl: String = BuildConfig.API_BASE_URL.trimEnd('/'),
    private val onRefreshTokenChange: (String?) -> Unit,
) {
    class ApiException(val status: Int, val code: String, message: String, val currentVersion: Int? = null) : Exception(message) {
        companion object {
            val offline = ApiException(0, "offline", "Can't reach VaultSpec Pass. Check your connection and try again.")
            val signedOut = ApiException(401, "unauthorized", "Your session has ended. Sign in again.")
        }
    }

    @Serializable private data class ErrorBody(val error: String, val message: String)

    private val http = OkHttpClient.Builder().callTimeout(30, TimeUnit.SECONDS).build()
    private val json = VSP.json
    private val refreshLock = Mutex()
    private var accessToken: String? = null
    @Volatile var refreshToken: String? = null
        private set

    fun restore(refreshToken: String?) { this.refreshToken = refreshToken }

    fun adopt(session: SessionResponse) {
        accessToken = session.access_token
        setRefresh(session.refresh_token)
    }

    fun clear() {
        accessToken = null
        setRefresh(null)
    }

    private fun setRefresh(token: String?) {
        refreshToken = token
        onRefreshTokenChange(token)
    }

    // ─── Accounts ────────────────────────────────────────────────────────────

    suspend fun prelogin(email: String): Prelogin = call("POST", "/auth/prelogin", buildJsonObject { put("email", email) })

    suspend fun register(registration: VSP.Registration) {
        send("POST", "/auth/register", json.encodeToString(VSP.Registration.serializer(), registration), null)
    }

    suspend fun resendCode(email: String) {
        send("POST", "/auth/resend-code", json.encodeToString(JsonObject.serializer(), buildJsonObject { put("email", email) }), null)
    }

    suspend fun verifyEmail(email: String, code: String, device: String): SessionResponse =
        call("POST", "/auth/verify-email", buildJsonObject { put("email", email); put("code", code); put("device_name", device) })

    suspend fun login(email: String, authKey: ByteArray, device: String): SessionResponse =
        call("POST", "/auth/login", buildJsonObject { put("email", email); put("auth_key", VSP.b64(authKey)); put("device_name", device) })

    suspend fun logout() {
        runCatching { authorized("POST", "/auth/logout", null) }
        clear()
    }

    @Serializable private data class ChangePassword(val current_auth_key: String, val new: VSP.NewCredentials)

    suspend fun changePassword(currentAuthKey: ByteArray, new: VSP.NewCredentials) {
        authorized("POST", "/auth/password", json.encodeToString(ChangePassword.serializer(), ChangePassword(VSP.b64(currentAuthKey), new)))
    }

    suspend fun deleteAccount(authKey: ByteArray) {
        authorized("DELETE", "/auth/account", json.encodeToString(JsonObject.serializer(), buildJsonObject { put("auth_key", VSP.b64(authKey)) }))
        clear()
    }

    // ─── Vaults ──────────────────────────────────────────────────────────────

    suspend fun sync(since: Long): SyncResult = decode(serializer(), authorized("GET", "/sync?since=$since", null))

    @Serializable private data class CreateVault(val id: String, val metadata: VSP.Envelope, val wrapped_key: VSP.WrappedKey)

    suspend fun createVault(id: String, metadata: VSP.Envelope, wrappedKey: VSP.WrappedKey) {
        authorized("POST", "/vaults", json.encodeToString(CreateVault.serializer(), CreateVault(id, metadata, wrappedKey)))
    }

    @Serializable private data class PutItem(val data: VSP.Envelope, val expected_version: Int)

    suspend fun putItem(vault: String, item: String, data: VSP.Envelope, expectedVersion: Int): RemoteItem =
        decode(serializer(), authorized("PUT", "/vaults/$vault/items/$item", json.encodeToString(PutItem.serializer(), PutItem(data, expectedVersion))))

    suspend fun deleteItem(vault: String, item: String, expectedVersion: Int) {
        authorized("DELETE", "/vaults/$vault/items/$item?expected_version=$expectedVersion", null)
    }

    // ─── Transport ───────────────────────────────────────────────────────────

    private suspend inline fun <reified T> call(method: String, path: String, body: JsonObject): T =
        decode(serializer(), send(method, path, json.encodeToString(JsonObject.serializer(), body), null))

    private fun <T> decode(serializer: KSerializer<T>, text: String): T = try {
        json.decodeFromString(serializer, text)
    } catch (e: Exception) {
        throw ApiException(200, "bad_response", "VaultSpec Pass sent a response this version can't read.")
    }

    private suspend fun authorized(method: String, path: String, body: String?): String {
        if (accessToken == null) refresh(null)
        return try {
            send(method, path, body, accessToken)
        } catch (e: ApiException) {
            if (e.code != "unauthorized") throw e
            refresh(accessToken)
            send(method, path, body, accessToken)
        }
    }

    private suspend fun refresh(stale: String?) = refreshLock.withLock {
        if (accessToken != null && accessToken != stale) return@withLock  // another call already refreshed
        val token = refreshToken ?: throw ApiException.signedOut
        try {
            val tokens: Tokens = decode(serializer(), send("POST", "/auth/refresh",
                json.encodeToString(JsonObject.serializer(), buildJsonObject { put("refresh_token", token) }), null))
            accessToken = tokens.access_token
            setRefresh(tokens.refresh_token)
        } catch (e: ApiException) {
            if (e.status == 401) { clear(); throw ApiException.signedOut }
            throw e
        }
    }

    private suspend fun send(method: String, path: String, body: String?, token: String?): String = withContext(Dispatchers.IO) {
        val requestBody = body?.toRequestBody("application/json".toMediaType())
        val request = Request.Builder().url(baseUrl + path)
            .method(method, requestBody ?: if (method in setOf("POST", "PUT", "PATCH")) "".toRequestBody() else null)
            .header("Accept", "application/json")
            .apply { token?.let { header("Authorization", "Bearer $it") } }
            .build()
        val response = try { http.newCall(request).execute() } catch (e: IOException) { throw ApiException.offline }
        response.use {
            val text = it.body?.string().orEmpty()
            if (!it.isSuccessful) {
                val parsed = runCatching { json.decodeFromString(ErrorBody.serializer(), text) }.getOrNull()
                throw ApiException(it.code, parsed?.error ?: "http_${it.code}",
                    parsed?.message ?: "Something went wrong (${it.code}). Try again.",
                    it.header("X-Current-Version")?.toIntOrNull())
            }
            text
        }
    }
}
