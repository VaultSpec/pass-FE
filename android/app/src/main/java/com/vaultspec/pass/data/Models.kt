package com.vaultspec.pass.data

import com.vaultspec.pass.crypto.VSP
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import java.net.URI
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import kotlin.math.pow

// ─── API bodies (FE/spec/api.md) ─────────────────────────────────────────────

@Serializable
data class Prelogin(val kdf: VSP.KdfParams, val salt: String)

@Serializable
data class AccountKeys(
    val user_id: String,
    val email: String,
    val kdf: VSP.KdfParams,
    val salt: String,
    val public_keys: VSP.PublicKeys.Serialized,
    val account_key_password: VSP.Envelope,
    val private_keys: VSP.Envelope,
    val key_version: Int,
)

@Serializable
data class SessionResponse(val access_token: String, val refresh_token: String, val account: AccountKeys)

@Serializable
data class Tokens(val access_token: String, val refresh_token: String)

@Serializable
data class RemoteVault(
    val id: String,
    val role: String,
    val metadata: VSP.Envelope? = null,
    val wrapped_key: VSP.WrappedKey? = null,
    val revision: Long,
    val deleted: Boolean,
)

@Serializable
data class RemoteItem(
    val id: String,
    val vault_id: String,
    val data: VSP.Envelope? = null,
    val version: Int,
    val revision: Long,
    val deleted: Boolean,
)

@Serializable
data class SyncResult(val revision: Long, val full: Boolean, val vaults: List<RemoteVault>, val items: List<RemoteItem>)

// ─── Decrypted model ─────────────────────────────────────────────────────────

/** The decrypted contents of an item (protocol §6). Fields this version doesn't know are kept. */
data class ItemPayload(val fields: JsonObject) {
    enum class Kind { LOGIN, NOTE }

    private fun text(key: String) = fields[key]?.let { runCatching { it.jsonPrimitive.contentOrNull }.getOrNull() } ?: ""

    val kind: Kind get() = if (text("type") == "login") Kind.LOGIN else Kind.NOTE
    val title get() = text("title")
    val username get() = text("username")
    val password get() = text("password")
    val notes get() = text("notes")
    val totp get() = text("totp")
    val favorite get() = fields["favorite"]?.let { runCatching { it.jsonPrimitive.booleanOrNull }.getOrNull() } ?: false
    val urls: List<String>
        get() = (fields["urls"] as? JsonArray)?.mapNotNull { runCatching { it.jsonPrimitive.contentOrNull }.getOrNull() } ?: emptyList()

    val displayTitle: String
        get() = title.ifBlank { urls.firstOrNull()?.let { host(it) } ?: "Untitled" }

    val subtitle: String
        get() = when (kind) {
            Kind.LOGIN -> username.ifBlank { urls.firstOrNull()?.let { host(it) } ?: "" }
            Kind.NOTE -> notes.take(60).replace('\n', ' ')
        }

    /** A copy with these fields changed; blank optional fields are removed. */
    fun with(title: String, username: String, password: String, urls: List<String>, totp: String, notes: String,
             favorite: Boolean): ItemPayload {
        val map = fields.toMutableMap()
        fun put(key: String, value: String) { if (value.isBlank() && key != "title") map.remove(key) else map[key] = JsonPrimitive(value) }
        put("title", title); put("username", username); put("password", password); put("totp", totp); put("notes", notes)
        map["favorite"] = JsonPrimitive(favorite)
        val clean = urls.map { it.trim() }.filter { it.isNotEmpty() }
        if (clean.isEmpty()) map.remove("urls") else map["urls"] = JsonArray(clean.map(::JsonPrimitive))
        return ItemPayload(JsonObject(map))
    }

    companion object {
        fun new(kind: Kind) = ItemPayload(JsonObject(mapOf(
            "type" to JsonPrimitive(if (kind == Kind.LOGIN) "login" else "note"),
            "title" to JsonPrimitive(""), "favorite" to JsonPrimitive(false),
        )))

        fun host(url: String): String? = runCatching {
            URI(if ("://" in url) url else "https://$url").host?.removePrefix("www.")
        }.getOrNull()
    }
}

data class Item(val id: String, val vaultId: String, val version: Int, val payload: ItemPayload)

data class VaultInfo(val id: String, val name: String, val role: String, val key: ByteArray) {
    val canEdit get() = role in setOf("editor", "admin", "owner")
    override fun equals(other: Any?) = other is VaultInfo && id == other.id && name == other.name && role == other.role
    override fun hashCode() = id.hashCode()
}

/** Time-based codes for the item's "totp" field, which holds an otpauth:// link or a bare secret. */
class OneTimeCode private constructor(private val secret: ByteArray, val digits: Int, val period: Int, private val algorithm: String) {
    fun code(now: Long = System.currentTimeMillis()): String {
        val counter = now / 1000 / period
        val mac = Mac.getInstance(algorithm).apply { init(SecretKeySpec(secret, algorithm)) }
            .doFinal(java.nio.ByteBuffer.allocate(8).putLong(counter).array())
        val offset = mac.last().toInt() and 0x0F
        val binary = ((mac[offset].toInt() and 0x7F) shl 24) or ((mac[offset + 1].toInt() and 0xFF) shl 16) or
            ((mac[offset + 2].toInt() and 0xFF) shl 8) or (mac[offset + 3].toInt() and 0xFF)
        return (binary % 10.0.pow(digits).toInt()).toString().padStart(digits, '0')
    }

    fun secondsRemaining(now: Long = System.currentTimeMillis()) = period - ((now / 1000) % period).toInt()

    companion object {
        fun parse(text: String): OneTimeCode? {
            val trimmed = text.trim()
            if (trimmed.isEmpty()) return null
            return if (trimmed.startsWith("otpauth://", ignoreCase = true)) {
                val query = runCatching { URI(trimmed).rawQuery }.getOrNull() ?: return null
                val params = query.split("&").mapNotNull { part ->
                    part.split("=", limit = 2).takeIf { it.size == 2 }?.let { it[0].lowercase() to java.net.URLDecoder.decode(it[1], "UTF-8") }
                }.toMap()
                val secret = params["secret"]?.let(Base32::decode) ?: return null
                val digits = params["digits"]?.toIntOrNull()?.takeIf { it in 6..8 } ?: 6
                val period = params["period"]?.toIntOrNull()?.takeIf { it > 0 } ?: 30
                val algorithm = when (params["algorithm"]?.uppercase()) { "SHA256" -> "HmacSHA256"; "SHA512" -> "HmacSHA512"; else -> "HmacSHA1" }
                OneTimeCode(secret, digits, period, algorithm)
            } else {
                Base32.decode(trimmed)?.takeIf { it.isNotEmpty() }?.let { OneTimeCode(it, 6, 30, "HmacSHA1") }
            }
        }

        fun formatted(code: String) = if (code.length >= 6) code.substring(0, code.length / 2) + " " + code.substring(code.length / 2) else code
    }
}

object Base32 {
    private const val ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"

    fun decode(text: String): ByteArray? {
        val clean = text.uppercase().filter { it !in " -=\n\t" }
        if (clean.any { it !in ALPHABET }) return null
        var buffer = 0
        var bits = 0
        val out = java.io.ByteArrayOutputStream()
        for (c in clean) {
            buffer = (buffer shl 5) or ALPHABET.indexOf(c)
            bits += 5
            if (bits >= 8) { out.write((buffer shr (bits - 8)) and 0xFF); bits -= 8 }
        }
        return out.toByteArray()
    }
}
