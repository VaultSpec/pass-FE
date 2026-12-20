/**
 * Sharing a vault (business plan B1; api.md "Sharing", protocol.md §8.3). Plain functions, so they can be
 * tested without a server; PassStore does the calls.
 */
import * as V from '../crypto/vsp'
import * as Org from '../crypto/org'
import type { MemberRole, UserKeys } from './api'

/** What this device remembers about someone's keys: the hash it saw first (protocol §8.4 key_hash). */
export type KeyPins = Record<string, { hash: string; email: string }>

/**
 * new: never shared with on this device · same: the key we saw before · changed: a different key, which is
 * normal after they reset their account but is also what an attack looks like, so it needs a fingerprint check.
 */
export type KeyStatus = 'new' | 'same' | 'changed'

export interface Person {
  userId: string
  email: string
  keys: V.PublicKeys
  keyVersion: number
  keyHash: string
  fingerprint: string
  keyStatus: KeyStatus
}

/** Checks the bundle signs itself (protocol §4), then compares it with what we remembered. */
export function person(found: UserKeys, pins: KeyPins): Person {
  const keys: V.PublicKeys = V.keysFromJSON(found.public_keys)   // same shape; these are public keys
  if (!V.verify(keys, V.bundleMessage(keys), found.public_keys_signature)) {
    throw new Error('Their keys aren’t signed correctly. Don’t share with this account, and contact VaultSpec support.')
  }
  const keyHash = Org.keyHash(keys)
  const pin = pins[found.user_id]
  return {
    userId: found.user_id, email: found.email, keys, keyVersion: found.key_version, keyHash,
    fingerprint: V.fingerprint(keys), keyStatus: !pin ? 'new' : pin.hash === keyHash ? 'same' : 'changed',
  }
}

export function grant(vaultId: string, epoch: number, recipient: Pick<Person, 'userId' | 'keyVersion'>, role: MemberRole, signerId: string,
  orgId: string | null = null): Org.Grant {
  return { orgId, vaultId, epoch, kind: 'user', recipientId: recipient.userId, recipientEpoch: recipient.keyVersion, role, signerId }
}

export type GrantStatus = 'verified' | 'unverified' | 'failed'

/**
 * Checks a grant signature. The server doesn't keep the recipient's key version from when it was signed, and
 * people reset their keys, so every version up to the current one is tried (newest first; a handful at most).
 * No signature, from an older app or a role change without one, is "unverified", never an error.
 */
export function checkGrant(signature: V.Signature | null | undefined, signer: V.PublicKeys, vaultKey: Uint8Array,
  g: Omit<Org.Grant, 'recipientEpoch' | 'role'> & { role: string }, recipientKeyVersion: number): GrantStatus {
  if (!signature) return 'unverified'
  const role = g.role
  if (role !== 'viewer' && role !== 'editor' && role !== 'admin') return 'unverified'   // the owner has no grant
  for (let e = Math.max(1, recipientKeyVersion); e >= 1; e--) {
    try {
      if (V.verify(signer, Org.grantMessage({ ...g, role, recipientEpoch: e }, vaultKey), signature)) return 'verified'
    } catch { /* bad role or kind: fall through to failed */ }
  }
  return 'failed'
}
