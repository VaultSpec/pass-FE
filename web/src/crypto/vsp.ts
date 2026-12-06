/**
 * VaultSpec Pass client protocol, version 1 (FE/spec/protocol.md).
 *
 * Same steps as the iOS and Android apps; checked against FE/spec/test-vectors.json and
 * xwing-vectors.json in vsp.test.ts. AES-GCM runs in WebCrypto, everything else in @noble.
 */
import { ed25519, x25519 } from '@noble/curves/ed25519.js'
import { hkdf as nobleHkdf } from '@noble/hashes/hkdf.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { sha3_256, shake256 } from '@noble/hashes/sha3.js'
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js'

export const VERSION = 1

// ─── Encoding ────────────────────────────────────────────────────────────────

export function b64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function unb64(text: string): Uint8Array {
  const s = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4))
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

export const utf8 = (s: string) => new TextEncoder().encode(s)
export const fromUtf8 = (b: Uint8Array) => new TextDecoder().decode(b)

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}

export function random(n: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(n))
}

export function uuid(): string {
  return crypto.randomUUID().toLowerCase()
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')

// ─── Password → keys ─────────────────────────────────────────────────────────

export interface Kdf { alg: 'argon2id'; m: number; t: number; p: number }
export const DEFAULT_KDF: Kdf = { alg: 'argon2id', m: 65536, t: 3, p: 4 }

export type Argon2 = (password: Uint8Array, salt: Uint8Array, kdf: Kdf) => Promise<Uint8Array>

export function normalizePassword(password: string): Uint8Array {
  return utf8(password.normalize('NFC'))
}

export function hkdf(ikm: Uint8Array, info: string, length = 32): Uint8Array {
  return nobleHkdf(sha256, ikm, undefined, utf8(info), length)
}

export const deriveAuthKey = (master: Uint8Array) => hkdf(master, 'vsp:v1:auth')
export const deriveEncKey = (master: Uint8Array) => hkdf(master, 'vsp:v1:enc')
export const deriveRecoveryAuthKey = (recovery: Uint8Array) => hkdf(recovery, 'vsp:v1:recovery-auth')

// ─── Envelopes ───────────────────────────────────────────────────────────────

export interface Envelope { v: number; n: string; c: string }

export class DecryptionError extends Error {
  constructor(message = 'Could not decrypt') { super(message) }
}

async function aesKey(key: Uint8Array, use: KeyUsage) {
  if (key.length !== 32) throw new DecryptionError('Bad key length')
  return crypto.subtle.importKey('raw', key as BufferSource, 'AES-GCM', false, [use])
}

async function gcmEncrypt(key: Uint8Array, nonce: Uint8Array, data: Uint8Array, aad: string) {
  const k = await aesKey(key, 'encrypt')
  return new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce as BufferSource, additionalData: utf8(aad) as BufferSource }, k, data as BufferSource))
}

async function gcmDecrypt(key: Uint8Array, nonce: Uint8Array, data: Uint8Array, aad: string) {
  const k = await aesKey(key, 'decrypt')
  try {
    return new Uint8Array(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: nonce as BufferSource, additionalData: utf8(aad) as BufferSource }, k, data as BufferSource))
  } catch {
    throw new DecryptionError()
  }
}

export async function seal(key: Uint8Array, plaintext: Uint8Array, aad: string, nonce = random(12)): Promise<Envelope> {
  return { v: VERSION, n: b64(nonce), c: b64(await gcmEncrypt(key, nonce, plaintext, aad)) }
}

export async function open(key: Uint8Array, envelope: Envelope, aad: string): Promise<Uint8Array> {
  if (!envelope || envelope.v !== VERSION) throw new DecryptionError('Unsupported envelope version')
  return gcmDecrypt(key, unb64(envelope.n), unb64(envelope.c), aad)
}

export async function encryptJSON(key: Uint8Array, value: unknown, aad: string): Promise<Envelope> {
  return seal(key, utf8(JSON.stringify(value)), aad)
}

export async function decryptJSON<T = Record<string, unknown>>(key: Uint8Array, envelope: Envelope, aad: string): Promise<T> {
  return JSON.parse(fromUtf8(await open(key, envelope, aad))) as T
}

export const AAD = {
  accountKeyPassword: 'vsp:v1:account-key:password',
  accountKeyRecovery: 'vsp:v1:account-key:recovery',
  privateKeys: 'vsp:v1:private-keys',
  vaultKey: (vault: string, user: string) => `vsp:v1:vault-key:${vault}:${user}`,
  vault: (vault: string) => `vsp:v1:vault:${vault}`,
  item: (vault: string, item: string) => `vsp:v1:item:${vault}:${item}`,
  attachment: (id: string) => `vsp:v1:attachment:${id}`,
}

// ─── Attachments ─────────────────────────────────────────────────────────────

export const ATTACHMENT_OVERHEAD = 29
export const ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024

export async function encryptAttachment(fileKey: Uint8Array, data: Uint8Array, id: string, nonce = random(12)) {
  return concat(new Uint8Array([1]), nonce, await gcmEncrypt(fileKey, nonce, data, AAD.attachment(id)))
}

export async function decryptAttachment(fileKey: Uint8Array, blob: Uint8Array, id: string) {
  if (blob.length < ATTACHMENT_OVERHEAD || blob[0] !== 1) throw new DecryptionError('Unsupported file format')
  return gcmDecrypt(fileKey, blob.subarray(1, 13), blob.subarray(13), AAD.attachment(id))
}

// ─── X-Wing ──────────────────────────────────────────────────────────────────

const XWING_LABEL = new Uint8Array([0x5c, 0x2e, 0x2f, 0x2f, 0x5e, 0x5c])

function xwingExpand(seed: Uint8Array) {
  const e = shake256(seed, { dkLen: 96 })
  const { publicKey: pkM, secretKey: skM } = ml_kem768.keygen(e.slice(0, 64))
  const skX = e.slice(64, 96)
  const pkX = x25519.getPublicKey(skX)
  return { pkM, skM, skX, pkX }
}

const combine = (ssM: Uint8Array, ssX: Uint8Array, ctX: Uint8Array, pkX: Uint8Array) =>
  sha3_256(concat(ssM, ssX, ctX, pkX, XWING_LABEL))

export function xwingPublicKey(seed: Uint8Array): Uint8Array {
  const { pkM, pkX } = xwingExpand(seed)
  return concat(pkM, pkX)
}

export function xwingEncapsulate(pk: Uint8Array, eseed?: Uint8Array): { ss: Uint8Array; ct: Uint8Array } {
  if (pk.length !== 1216) throw new Error('Bad X-Wing public key')
  const pkM = pk.slice(0, 1184), pkX = pk.slice(1184)
  const ekX = eseed ? eseed.slice(32, 64) : random(32)
  const ctX = x25519.getPublicKey(ekX)
  const ssX = x25519.getSharedSecret(ekX, pkX)
  const { cipherText: ctM, sharedSecret: ssM } = ml_kem768.encapsulate(pkM, eseed ? eseed.slice(0, 32) : undefined)
  return { ss: combine(ssM, ssX, ctX, pkX), ct: concat(ctM, ctX) }
}

export function xwingDecapsulate(seed: Uint8Array, ct: Uint8Array): Uint8Array {
  if (ct.length !== 1120) throw new Error('Bad X-Wing ciphertext')
  const { skM, skX, pkX } = xwingExpand(seed)
  const ctM = ct.slice(0, 1088), ctX = ct.slice(1088)
  return combine(ml_kem768.decapsulate(ctM, skM), x25519.getSharedSecret(skX, ctX), ctX, pkX)
}

// ─── User keys ───────────────────────────────────────────────────────────────

export interface PrivateKeys { xwing: Uint8Array; ed25519: Uint8Array; mldsa65: Uint8Array }
export interface PublicKeys { xwing: Uint8Array; ed25519: Uint8Array; mldsa65: Uint8Array }
export interface KeysJSON { v: number; xwing: string; ed25519: string; mldsa65: string }
export interface Signature { v: number; ed25519: string; mldsa65: string }

export const keysToJSON = (k: PrivateKeys | PublicKeys): KeysJSON =>
  ({ v: VERSION, xwing: b64(k.xwing), ed25519: b64(k.ed25519), mldsa65: b64(k.mldsa65) })

export const keysFromJSON = (j: KeysJSON): PrivateKeys =>
  ({ xwing: unb64(j.xwing), ed25519: unb64(j.ed25519), mldsa65: unb64(j.mldsa65) })

export function publicKeysOf(priv: PrivateKeys): PublicKeys {
  return {
    xwing: xwingPublicKey(priv.xwing),
    ed25519: ed25519.getPublicKey(priv.ed25519),
    mldsa65: ml_dsa65.keygen(priv.mldsa65).publicKey,
  }
}

export const encodedPublic = (k: PublicKeys) => concat(k.xwing, k.ed25519, k.mldsa65)

export function fingerprint(k: PublicKeys): string {
  const h = hex(sha256(encodedPublic(k))).slice(0, 32)
  return h.match(/.{4}/g)!.join(' ')
}

export const bundleMessage = (k: PublicKeys) => concat(utf8('vsp:v1:public-keys:'), encodedPublic(k))

/** Signed to replace a forgotten second password from a device where the vault is open (protocol §5). */
export const resetUnlockMessage = (userId: string, salt: Uint8Array, authKey: Uint8Array) =>
  concat(utf8(`vsp:v1:reset-unlock:${userId}:`), salt, authKey)

export function sign(priv: PrivateKeys, message: Uint8Array): Signature {
  const ml = ml_dsa65.keygen(priv.mldsa65).secretKey
  return { v: VERSION, ed25519: b64(ed25519.sign(message, priv.ed25519)), mldsa65: b64(ml_dsa65.sign(message, ml)) }
}

export function verify(pub: PublicKeys, message: Uint8Array, sig: Signature): boolean {
  try {
    return ed25519.verify(unb64(sig.ed25519), message, pub.ed25519)
      && ml_dsa65.verify(unb64(sig.mldsa65), message, pub.mldsa65)
  } catch {
    return false
  }
}

// ─── Vault keys ──────────────────────────────────────────────────────────────

export interface WrappedKey { v: number; kem: string; n: string; c: string }

export async function wrapVaultKey(recipientXwing: Uint8Array, vaultKey: Uint8Array, vaultId: string, userId: string): Promise<WrappedKey> {
  const { ss, ct } = xwingEncapsulate(recipientXwing)
  const sealed = await seal(hkdf(ss, 'vsp:v1:vault-key'), vaultKey, AAD.vaultKey(vaultId, userId))
  return { v: VERSION, kem: b64(ct), n: sealed.n, c: sealed.c }
}

export async function unwrapVaultKey(priv: PrivateKeys, wrapped: WrappedKey, vaultId: string, userId: string) {
  let ss: Uint8Array
  try {
    ss = xwingDecapsulate(priv.xwing, unb64(wrapped.kem))
  } catch {
    throw new DecryptionError('Could not decapsulate')
  }
  return open(hkdf(ss, 'vsp:v1:vault-key'), { v: wrapped.v, n: wrapped.n, c: wrapped.c }, AAD.vaultKey(vaultId, userId))
}

// ─── Recovery key ────────────────────────────────────────────────────────────

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function recoveryKeyToText(key: Uint8Array): string {
  let bits = 0n
  for (const b of key) bits = (bits << 8n) | BigInt(b)
  bits <<= 4n
  let chars = ''
  for (let i = 51; i >= 0; i--) chars += B32[Number((bits >> BigInt(5 * i)) & 31n)]
  return chars.match(/.{4}/g)!.join('-')
}

export function recoveryKeyFromText(text: string): Uint8Array {
  const chars = text.toUpperCase().replace(/[ -]/g, '')
  if (chars.length !== 52 || [...chars].some((c) => !B32.includes(c))) throw new Error('Invalid recovery key')
  let bits = 0n
  for (const c of chars) bits = (bits << 5n) | BigInt(B32.indexOf(c))
  if (bits & 0xfn) throw new Error('Invalid recovery key')
  bits >>= 4n
  const out = new Uint8Array(32)
  for (let i = 31; i >= 0; i--) { out[i] = Number(bits & 0xffn); bits >>= 8n }
  return out
}

// ─── Accounts ────────────────────────────────────────────────────────────────

export interface Registration {
  kdf: Kdf
  salt: string
  auth_key: string
  recovery_auth_key: string
  public_keys: KeysJSON
  public_keys_signature: Signature
  account_key_password: Envelope
  account_key_recovery: Envelope
  private_keys: Envelope
}

export interface NewAccount {
  accountKey: Uint8Array
  recoveryKey: Uint8Array
  privateKeys: PrivateKeys
  registration: Registration
}

export async function createAccount(password: string, argon2: Argon2, kdf = DEFAULT_KDF): Promise<NewAccount> {
  const salt = random(16)
  const master = await argon2(normalizePassword(password), salt, kdf)
  const accountKey = random(32), recoveryKey = random(32)
  const privateKeys: PrivateKeys = { xwing: random(32), ed25519: random(32), mldsa65: random(32) }
  const pub = publicKeysOf(privateKeys)
  return {
    accountKey, recoveryKey, privateKeys,
    registration: {
      kdf, salt: b64(salt),
      auth_key: b64(deriveAuthKey(master)),
      recovery_auth_key: b64(deriveRecoveryAuthKey(recoveryKey)),
      public_keys: keysToJSON(pub),
      public_keys_signature: sign(privateKeys, bundleMessage(pub)),
      account_key_password: await seal(deriveEncKey(master), accountKey, AAD.accountKeyPassword),
      account_key_recovery: await seal(recoveryKey, accountKey, AAD.accountKeyRecovery),
      private_keys: await encryptJSON(accountKey, keysToJSON(privateKeys), AAD.privateKeys),
    },
  }
}

/** New password credentials sealing the same accountKey (for /auth/password). */
export async function newCredentials(password: string, accountKey: Uint8Array, argon2: Argon2, kdf = DEFAULT_KDF) {
  const salt = random(16)
  const master = await argon2(normalizePassword(password), salt, kdf)
  return {
    kdf, salt: b64(salt),
    auth_key: b64(deriveAuthKey(master)),
    account_key_password: await seal(deriveEncKey(master), accountKey, AAD.accountKeyPassword),
  }
}
