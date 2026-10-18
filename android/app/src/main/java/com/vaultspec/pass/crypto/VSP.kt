package com.vaultspec.pass.crypto

import java.security.MessageDigest
import java.security.SecureRandom
import java.text.Normalizer
import java.util.Base64
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.bouncycastle.crypto.agreement.X25519Agreement
import org.bouncycastle.crypto.digests.SHA256Digest
import org.bouncycastle.crypto.digests.SHA3Digest
import org.bouncycastle.crypto.digests.SHAKEDigest
import org.bouncycastle.crypto.generators.Argon2BytesGenerator
import org.bouncycastle.crypto.generators.HKDFBytesGenerator
import org.bouncycastle.crypto.kems.MLKEMExtractor
import org.bouncycastle.crypto.kems.MLKEMGenerator
import org.bouncycastle.crypto.params.Argon2Parameters
import org.bouncycastle.crypto.params.Ed25519PrivateKeyParameters
import org.bouncycastle.crypto.params.Ed25519PublicKeyParameters
import org.bouncycastle.crypto.params.HKDFParameters
import org.bouncycastle.crypto.params.MLDSAParameters
import org.bouncycastle.crypto.params.MLDSAPrivateKeyParameters
import org.bouncycastle.crypto.params.MLDSAPublicKeyParameters
import org.bouncycastle.crypto.params.MLKEMParameters
import org.bouncycastle.crypto.params.MLKEMPrivateKeyParameters
import org.bouncycastle.crypto.params.MLKEMPublicKeyParameters
import org.bouncycastle.crypto.params.ParametersWithRandom
import org.bouncycastle.crypto.params.X25519PrivateKeyParameters
import org.bouncycastle.crypto.params.X25519PublicKeyParameters
import org.bouncycastle.crypto.signers.Ed25519Signer
import org.bouncycastle.crypto.signers.MLDSASigner

/**
 * VaultSpec Pass protocol v1, as specified in FE/spec/protocol.md.
 *
 * Mirrors the reference implementation (BE/shared/vaultspec_shared/protocol.py) step by step;
 * the unit tests check every value in FE/spec/test-vectors.json and the official X-Wing vectors.
 */
object VSP {
    const val VERSION = 1
    const val SALT_BYTES = 16

    class DecryptionException(message: String = "This data couldn't be decrypted.") : Exception(message)
    class UnsupportedException : Exception("This data was made by a newer version of VaultSpec Pass.")
    class InvalidRecoveryKeyException : Exception("That recovery key isn't valid. Check each group of four characters.")

    private val random = SecureRandom()
    val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    fun randomBytes(count: Int) = ByteArray(count).also { random.nextBytes(it) }

    // ─── Encoding ────────────────────────────────────────────────────────────

    fun b64(data: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(data)
    fun unb64(text: String): ByteArray = Base64.getUrlDecoder().decode(text)
    fun hex(data: ByteArray) = data.joinToString("") { "%02x".format(it) }
    fun unhex(text: String) = ByteArray(text.length / 2) { text.substring(it * 2, it * 2 + 2).toInt(16).toByte() }

    // ─── Password → keys ─────────────────────────────────────────────────────

    @Serializable
    data class KdfParams(val alg: String = "argon2id", val m: Int, val t: Int, val p: Int) {
        companion object { val DEFAULT = KdfParams(m = 65536, t = 3, p = 4) }
    }

    /** Unicode NFC, then UTF-8, so a password gives the same bytes on every platform. */
    fun normalize(password: String): ByteArray =
        Normalizer.normalize(password, Normalizer.Form.NFC).toByteArray(Charsets.UTF_8)

    /** Argon2id. Slow and memory-hard on purpose: call off the main thread. */
    fun masterKey(password: String, salt: ByteArray, params: KdfParams): ByteArray {
        if (params.alg != "argon2id") throw UnsupportedException()
        val generator = Argon2BytesGenerator()
        generator.init(
            Argon2Parameters.Builder(Argon2Parameters.ARGON2_id).withVersion(Argon2Parameters.ARGON2_VERSION_13)
                .withIterations(params.t).withMemoryAsKB(params.m).withParallelism(params.p).withSalt(salt).build()
        )
        return ByteArray(32).also { generator.generateBytes(normalize(password), it) }
    }

    /** HKDF-SHA256 with an empty salt (RFC 5869 then uses 32 zero bytes). */
    fun hkdf(ikm: ByteArray, info: String, length: Int = 32): ByteArray {
        val generator = HKDFBytesGenerator(SHA256Digest())
        generator.init(HKDFParameters(ikm, null, info.toByteArray()))
        return ByteArray(length).also { generator.generateBytes(it, 0, length) }
    }

    fun authKey(masterKey: ByteArray) = hkdf(masterKey, "vsp:v1:auth")
    fun encKey(masterKey: ByteArray) = hkdf(masterKey, "vsp:v1:enc")
    fun recoveryAuthKey(recoveryKey: ByteArray) = hkdf(recoveryKey, "vsp:v1:recovery-auth")

    // ─── Envelopes (AES-256-GCM) ─────────────────────────────────────────────

    @Serializable
    data class Envelope(val v: Int, val n: String, val c: String)

    fun seal(key: ByteArray, plaintext: ByteArray, aad: String, nonce: ByteArray = randomBytes(12)): Envelope {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
        cipher.updateAAD(aad.toByteArray())
        return Envelope(VERSION, b64(nonce), b64(cipher.doFinal(plaintext)))
    }

    fun open(key: ByteArray, envelope: Envelope, aad: String): ByteArray {
        if (envelope.v != VERSION) throw UnsupportedException()
        try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, unb64(envelope.n)))
            cipher.updateAAD(aad.toByteArray())
            return cipher.doFinal(unb64(envelope.c))
        } catch (e: AEADBadTagException) {
            throw DecryptionException()
        } catch (e: IllegalArgumentException) {
            throw DecryptionException()
        }
    }

    fun encryptJson(key: ByteArray, value: JsonObject, aad: String) =
        seal(key, json.encodeToString(JsonObject.serializer(), value).toByteArray(), aad)

    fun decryptJson(key: ByteArray, envelope: Envelope, aad: String): JsonObject =
        json.decodeFromString(JsonObject.serializer(), open(key, envelope, aad).decodeToString())

    object AAD {
        const val ACCOUNT_KEY_PASSWORD = "vsp:v1:account-key:password"
        const val ACCOUNT_KEY_RECOVERY = "vsp:v1:account-key:recovery"
        const val PRIVATE_KEYS = "vsp:v1:private-keys"
        fun vaultKey(vault: String, user: String) = "vsp:v1:vault-key:$vault:$user"
        fun vault(id: String) = "vsp:v1:vault:$id"
        fun item(vault: String, item: String) = "vsp:v1:item:$vault:$item"
    }

    // ─── X-Wing (draft-connolly-cfrg-xwing-kem-11), built from ML-KEM-768 and X25519 ──

    private val XWING_LABEL = byteArrayOf(0x5c, 0x2e, 0x2f, 0x2f, 0x5e, 0x5c)
    const val XWING_PK_BYTES = 1216
    const val XWING_CT_BYTES = 1120

    private class XWingKeys(val skM: MLKEMPrivateKeyParameters, val skX: X25519PrivateKeyParameters,
                            val pkM: ByteArray, val pkX: ByteArray)

    private fun xwingExpand(seed: ByteArray): XWingKeys {
        require(seed.size == 32)
        val expanded = ByteArray(96)
        SHAKEDigest(256).apply { update(seed, 0, seed.size) }.doFinal(expanded, 0, 96)
        val skM = MLKEMPrivateKeyParameters(MLKEMParameters.ml_kem_768, expanded.copyOfRange(0, 64))
        val skX = X25519PrivateKeyParameters(expanded, 64)
        return XWingKeys(skM, skX, skM.getPublicKeyParameters().encoded, skX.generatePublicKey().encoded)
    }

    private fun xwingCombine(ssM: ByteArray, ssX: ByteArray, ctX: ByteArray, pkX: ByteArray): ByteArray {
        val digest = SHA3Digest(256)
        for (part in listOf(ssM, ssX, ctX, pkX, XWING_LABEL)) digest.update(part, 0, part.size)
        return ByteArray(32).also { digest.doFinal(it, 0) }
    }

    private fun x25519(private: X25519PrivateKeyParameters, public: ByteArray): ByteArray =
        ByteArray(32).also { X25519Agreement().apply { init(private) }.calculateAgreement(X25519PublicKeyParameters(public, 0), it, 0) }

    /** The 32-byte seed is the private key; the public key is ML-KEM-768 pk ‖ X25519 pk. */
    fun xwingPublicKey(seed: ByteArray): ByteArray = xwingExpand(seed).let { it.pkM + it.pkX }

    /** Returns (shared secret, ciphertext). */
    fun xwingEncapsulate(publicKey: ByteArray): Pair<ByteArray, ByteArray> {
        require(publicKey.size == XWING_PK_BYTES) { "bad X-Wing public key" }
        val pkM = publicKey.copyOfRange(0, 1184)
        val pkX = publicKey.copyOfRange(1184, 1216)
        val ekX = X25519PrivateKeyParameters(random)
        val ctX = ekX.generatePublicKey().encoded
        val ssX = x25519(ekX, pkX)
        val encapsulated = MLKEMGenerator(random).generateEncapsulated(MLKEMPublicKeyParameters(MLKEMParameters.ml_kem_768, pkM))
        return xwingCombine(encapsulated.secret, ssX, ctX, pkX) to (encapsulated.encapsulation + ctX)
    }

    fun xwingDecapsulate(seed: ByteArray, ciphertext: ByteArray): ByteArray {
        if (ciphertext.size != XWING_CT_BYTES) throw DecryptionException()
        val keys = xwingExpand(seed)
        val ctX = ciphertext.copyOfRange(1088, 1120)
        val ssM = MLKEMExtractor(keys.skM).extractSecret(ciphertext.copyOfRange(0, 1088))
        return xwingCombine(ssM, x25519(keys.skX, ctX), ctX, keys.pkX)
    }

    // ─── User keys and hybrid signatures ─────────────────────────────────────

    /** Every private key is a 32-byte seed. */
    data class PrivateKeys(val xwing: ByteArray, val ed25519: ByteArray, val mldsa65: ByteArray) {
        fun toJson() = Serialized(VERSION, b64(xwing), b64(ed25519), b64(mldsa65))

        fun publicKeys() = PublicKeys(
            xwing = xwingPublicKey(xwing),
            ed25519 = Ed25519PrivateKeyParameters(ed25519, 0).generatePublicKey().encoded,
            mldsa65 = mldsaPrivate().getPublicKeyParameters().encoded,
        )

        internal fun mldsaPrivate() = MLDSAPrivateKeyParameters(MLDSAParameters.ml_dsa_65, mldsa65)

        override fun equals(other: Any?) = other is PrivateKeys &&
            xwing.contentEquals(other.xwing) && ed25519.contentEquals(other.ed25519) && mldsa65.contentEquals(other.mldsa65)
        override fun hashCode() = xwing.contentHashCode()

        @Serializable
        data class Serialized(val v: Int, val xwing: String, val ed25519: String, val mldsa65: String) {
            fun keys(): PrivateKeys {
                if (v != VERSION) throw UnsupportedException()
                return PrivateKeys(unb64(xwing), unb64(ed25519), unb64(mldsa65))
            }
        }

        companion object {
            fun generate() = PrivateKeys(randomBytes(32), randomBytes(32), randomBytes(32))
        }
    }

    data class PublicKeys(val xwing: ByteArray, val ed25519: ByteArray, val mldsa65: ByteArray) {
        /** Fixed-length concatenation used inside signed messages. */
        val encoded: ByteArray get() = xwing + ed25519 + mldsa65

        /** First 16 bytes of SHA-256, as 32 hex characters in groups of 4. */
        val fingerprint: String
            get() = hex(MessageDigest.getInstance("SHA-256").digest(encoded).copyOf(16)).chunked(4).joinToString(" ")

        fun toJson() = Serialized(VERSION, b64(xwing), b64(ed25519), b64(mldsa65))

        override fun equals(other: Any?) = other is PublicKeys && encoded.contentEquals(other.encoded)
        override fun hashCode() = encoded.contentHashCode()

        @Serializable
        data class Serialized(val v: Int, val xwing: String, val ed25519: String, val mldsa65: String) {
            fun keys(): PublicKeys {
                if (v != VERSION) throw UnsupportedException()
                val keys = PublicKeys(unb64(xwing), unb64(ed25519), unb64(mldsa65))
                require(keys.xwing.size == 1216 && keys.ed25519.size == 32 && keys.mldsa65.size == 1952) { "bad key sizes" }
                return keys
            }
        }
    }

    fun bundleMessage(keys: PublicKeys) = "vsp:v1:public-keys:".toByteArray() + keys.encoded

    fun rotationMessage(userId: String, newKeys: PublicKeys) = "vsp:v1:rotate:$userId:".toByteArray() + newKeys.encoded

    @Serializable
    data class Signature(val v: Int, val ed25519: String, val mldsa65: String)

    /** Hybrid signature: Ed25519 and ML-DSA-65 (empty context) over the same message. */
    fun sign(keys: PrivateKeys, message: ByteArray): Signature {
        val ed = Ed25519Signer().apply { init(true, Ed25519PrivateKeyParameters(keys.ed25519, 0)); update(message, 0, message.size) }
            .generateSignature()
        val ml = MLDSASigner().apply { init(true, ParametersWithRandom(keys.mldsaPrivate(), random)); update(message, 0, message.size) }
            .generateSignature()
        return Signature(VERSION, b64(ed), b64(ml))
    }

    /** True only when BOTH signatures are valid. */
    fun verify(keys: PublicKeys, message: ByteArray, signature: Signature): Boolean = runCatching {
        if (signature.v != VERSION) return false
        val edOk = Ed25519Signer().apply { init(false, Ed25519PublicKeyParameters(keys.ed25519, 0)); update(message, 0, message.size) }
            .verifySignature(unb64(signature.ed25519))
        val mlOk = MLDSASigner().apply {
            init(false, MLDSAPublicKeyParameters(MLDSAParameters.ml_dsa_65, keys.mldsa65)); update(message, 0, message.size)
        }.verifySignature(unb64(signature.mldsa65))
        edOk && mlOk
    }.getOrDefault(false)

    // ─── Vault keys ──────────────────────────────────────────────────────────

    @Serializable
    data class WrappedKey(val v: Int, val kem: String, val n: String, val c: String)

    /** X-Wing to the recipient, then AES-GCM under HKDF(shared secret), bound to vault and user. */
    fun wrapVaultKey(vaultKey: ByteArray, recipient: PublicKeys, vault: String, user: String): WrappedKey {
        val (secret, kem) = xwingEncapsulate(recipient.xwing)
        val sealed = seal(hkdf(secret, "vsp:v1:vault-key"), vaultKey, AAD.vaultKey(vault, user))
        return WrappedKey(VERSION, b64(kem), sealed.n, sealed.c)
    }

    fun unwrapVaultKey(wrapped: WrappedKey, keys: PrivateKeys, vault: String, user: String): ByteArray {
        val secret = runCatching { xwingDecapsulate(keys.xwing, unb64(wrapped.kem)) }.getOrElse { throw DecryptionException() }
        return open(hkdf(secret, "vsp:v1:vault-key"), Envelope(wrapped.v, wrapped.n, wrapped.c), AAD.vaultKey(vault, user))
    }

    // ─── Recovery key ────────────────────────────────────────────────────────

    private const val BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"

    /** 32 bytes → 52 base32 characters in groups of 4, e.g. "ABCD-EFGH-…". */
    fun recoveryKeyText(key: ByteArray): String {
        require(key.size == 32)
        val bits = key.flatMap { b -> (7 downTo 0).map { (b.toInt() shr it) and 1 } } + listOf(0, 0, 0, 0)
        val chars = bits.chunked(5).map { group -> BASE32[group.fold(0) { acc, bit -> acc shl 1 or bit }] }
        return chars.chunked(4).joinToString("-") { it.joinToString("") }
    }

    /** Accepts any case, spaces or dashes; rejects anything that isn't exactly 52 base32 characters. */
    fun recoveryKeyFromText(text: String): ByteArray {
        val chars = text.uppercase().filter { it != ' ' && it != '-' && it != '\n' }
        if (chars.length != 52 || chars.any { it !in BASE32 }) throw InvalidRecoveryKeyException()
        val bits = chars.flatMap { c -> val v = BASE32.indexOf(c); (4 downTo 0).map { (v shr it) and 1 } }
        if (bits.takeLast(4).any { it != 0 }) throw InvalidRecoveryKeyException()
        return ByteArray(32) { i -> bits.subList(i * 8, i * 8 + 8).fold(0) { acc, bit -> acc shl 1 or bit }.toByte() }
    }

    // ─── Accounts ────────────────────────────────────────────────────────────

    @Serializable
    data class Registration(
        val email: String,
        val kdf: KdfParams,
        val salt: String,
        val auth_key: String,
        val recovery_auth_key: String,
        val public_keys: PublicKeys.Serialized,
        val public_keys_signature: Signature,
        val account_key_password: Envelope,
        val account_key_recovery: Envelope,
        val private_keys: Envelope,
    )

    class NewAccount(val accountKey: ByteArray, val recoveryKey: ByteArray, val privateKeys: PrivateKeys,
                     val registration: Registration)

    /** Everything a new account needs. Slow (Argon2id): call off the main thread. */
    fun createAccount(email: String, password: String, params: KdfParams = KdfParams.DEFAULT): NewAccount {
        val salt = randomBytes(SALT_BYTES)
        val master = masterKey(password, salt, params)
        val accountKey = randomBytes(32)
        val recoveryKey = randomBytes(32)
        val privateKeys = PrivateKeys.generate()
        val publicKeys = privateKeys.publicKeys()
        val privateJson = json.encodeToString(PrivateKeys.Serialized.serializer(), privateKeys.toJson()).toByteArray()
        return NewAccount(
            accountKey, recoveryKey, privateKeys,
            Registration(
                email = email, kdf = params, salt = b64(salt),
                auth_key = b64(authKey(master)), recovery_auth_key = b64(recoveryAuthKey(recoveryKey)),
                public_keys = publicKeys.toJson(), public_keys_signature = sign(privateKeys, bundleMessage(publicKeys)),
                account_key_password = seal(encKey(master), accountKey, AAD.ACCOUNT_KEY_PASSWORD),
                account_key_recovery = seal(recoveryKey, accountKey, AAD.ACCOUNT_KEY_RECOVERY),
                private_keys = seal(accountKey, privateJson, AAD.PRIVATE_KEYS),
            )
        )
    }

    /** The password slot for a new password around the same accountKey (password change, recovery). */
    @Serializable
    data class NewCredentials(val kdf: KdfParams, val salt: String, val auth_key: String, val account_key_password: Envelope)

    fun credentials(password: String, accountKey: ByteArray, params: KdfParams = KdfParams.DEFAULT): NewCredentials {
        val salt = randomBytes(SALT_BYTES)
        val master = masterKey(password, salt, params)
        return NewCredentials(params, b64(salt), b64(authKey(master)), seal(encKey(master), accountKey, AAD.ACCOUNT_KEY_PASSWORD))
    }

    fun decryptPrivateKeys(accountKey: ByteArray, envelope: Envelope): PrivateKeys =
        json.decodeFromString(PrivateKeys.Serialized.serializer(), open(accountKey, envelope, AAD.PRIVATE_KEYS).decodeToString()).keys()

    /** After login: password → accountKey → private keys. */
    fun unlock(masterKey: ByteArray, accountKeyPassword: Envelope, privateKeys: Envelope): Pair<ByteArray, PrivateKeys> {
        val accountKey = open(encKey(masterKey), accountKeyPassword, AAD.ACCOUNT_KEY_PASSWORD)
        return accountKey to decryptPrivateKeys(accountKey, privateKeys)
    }
}
