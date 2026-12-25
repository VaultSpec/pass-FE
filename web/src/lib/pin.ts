/**
 * Unlock with a PIN, in the desktop apps.
 *
 * The account key is sealed under a key from the PIN (Argon2id, then AES-256-GCM). The password, masterKey and encKey
 * are never kept. Where the sealed key lives is the person's choice:
 * - "While Pass is open": in memory only. Quitting forgets it; the next password unlock seals it again.
 * - "Also when Pass starts": in the system keyring (Secret Service on Linux), which the login password protects.
 *
 * So that a password unlock can seal the key again without asking for the PIN, the PIN itself is kept sealed under the
 * account key (a key no weaker than the vault it opens). After PIN_TRIES wrong PINs the sealed key is dropped, and the
 * password is needed.
 */
import * as V from '../crypto/vsp'

export const PIN_MIN = 6
export const PIN_MAX = 12
export const PIN_TRIES = 5

export type PinMode = 'open' | 'start'

/** The account key, sealed under the PIN. */
export interface PinSeal { v: 1; salt: string; kdf: V.Kdf; sealed: V.Envelope; tries: number }

/** Kept with the app's other saved state: the choice, and the PIN sealed under the account key. */
export interface PinSaved { v: 1; mode: PinMode; box: V.Envelope; fingerprint?: boolean }

/**
 * The account key for fingerprint unlock, sealed under a random key kept beside it (in memory, or in the keyring with
 * "Also when Pass starts"). Unlike the PIN, nothing here needs guessing: what keeps it is the keyring and the app
 * asking fprintd first. That's why it can only be added to a PIN, which stays the fallback.
 */
export interface FingerprintSeal { v: 1; k: string; sealed: V.Envelope }

/** The system keyring, from the desktop app. */
export interface SecretStore {
  available(): Promise<boolean>
  get(name: string): Promise<string | null>
  set(name: string, value: string): Promise<void>
  delete(name: string): Promise<void>
}

const SEAL_AAD = (userId: string) => `vsp:v1:pin-unlock:${userId}`
const BOX_AAD = (userId: string) => `vsp:v1:pin:${userId}`

export const pinSavedKey = (userId: string) => `vsp.pin.${userId}`
export const pinSecretName = (userId: string) => `pin:${userId}`
export const fingerprintSecretName = (userId: string) => `fp:${userId}`
const FP_AAD = (userId: string) => `vsp:v1:fingerprint-unlock:${userId}`

export async function sealForFingerprint(accountKey: Uint8Array, userId: string): Promise<FingerprintSeal> {
  const k = V.random(32)
  return { v: 1, k: V.b64(k), sealed: await V.seal(k, accountKey, FP_AAD(userId)) }
}
export const openFingerprintSeal = (seal: FingerprintSeal, userId: string) => V.open(V.unb64(seal.k), seal.sealed, FP_AAD(userId))
export function parseFingerprintSeal(text: string | null): FingerprintSeal | null {
  try { const s = text ? JSON.parse(text) as FingerprintSeal : null; return s && s.v === 1 && typeof s.k === 'string' && s.sealed ? s : null } catch { return null }
}

export const validPin = (pin: string) => new RegExp(`^\\d{${PIN_MIN},${PIN_MAX}}$`).test(pin)

async function pinKey(pin: string, salt: Uint8Array, kdf: V.Kdf, argon2: V.Argon2) {
  return V.hkdf(await argon2(V.utf8(pin), salt, kdf), 'vsp:v1:pin-key')
}

export async function sealWithPin(pin: string, accountKey: Uint8Array, userId: string, argon2: V.Argon2, kdf: V.Kdf = V.DEFAULT_KDF): Promise<PinSeal> {
  const salt = V.random(16)
  const sealed = await V.seal(await pinKey(pin, salt, kdf, argon2), accountKey, SEAL_AAD(userId))
  return { v: 1, salt: V.b64(salt), kdf, sealed, tries: 0 }
}

/** Throws if the PIN is wrong. */
export async function openWithPin(pin: string, seal: PinSeal, userId: string, argon2: V.Argon2): Promise<Uint8Array> {
  return V.open(await pinKey(pin, V.unb64(seal.salt), seal.kdf, argon2), seal.sealed, SEAL_AAD(userId))
}

export const boxPin = (accountKey: Uint8Array, userId: string, pin: string) =>
  V.seal(V.hkdf(accountKey, BOX_AAD(userId)), V.utf8(pin), BOX_AAD(userId))

export const unboxPin = async (accountKey: Uint8Array, userId: string, box: V.Envelope) =>
  V.fromUtf8(await V.open(V.hkdf(accountKey, BOX_AAD(userId)), box, BOX_AAD(userId)))

export function parseSeal(text: string | null): PinSeal | null {
  try {
    const s = text ? JSON.parse(text) as PinSeal : null
    return s && s.v === 1 && typeof s.salt === 'string' && s.sealed && s.kdf && Number.isInteger(s.tries) ? s : null
  } catch { return null }
}
