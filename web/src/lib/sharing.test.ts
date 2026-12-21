import { describe, expect, it } from 'vitest'
import * as O from '../crypto/org'
import * as V from '../crypto/vsp'
import { checkGrant, grant, person } from './sharing'
import type { UserKeys } from './api'

const newPerson = () => {
  const priv: V.PrivateKeys = { xwing: V.random(32), ed25519: V.random(32), mldsa65: V.random(32) }
  return { priv, pub: V.publicKeysOf(priv), id: V.uuid() }
}
const found = (p: ReturnType<typeof newPerson>, keyVersion = 1, email = 'bob@example.com'): UserKeys => ({
  user_id: p.id, email, key_version: keyVersion,
  public_keys: V.keysToJSON(p.pub), public_keys_signature: V.sign(p.priv, V.bundleMessage(p.pub)),
})

describe('sharing', () => {
  const alice = newPerson(), bob = newPerson()
  const vault = V.uuid(), key = V.random(32)

  it('checks bundles and remembers keys', () => {
    const first = person(found(bob), {})
    expect(first.keyStatus).toBe('new')
    expect(first.fingerprint).toBe(V.fingerprint(bob.pub))
    expect(person(found(bob), { [bob.id]: { hash: first.keyHash, email: 'bob@example.com' } }).keyStatus).toBe('same')
    expect(person(found(bob), { [bob.id]: { hash: '0'.repeat(64), email: 'bob@example.com' } }).keyStatus).toBe('changed')
    // A bundle signed by someone else is refused
    const forged = { ...found(bob), public_keys_signature: V.sign(alice.priv, V.bundleMessage(bob.pub)) }
    expect(() => person(forged, {})).toThrow(/signed/)
  })

  it('verifies grants, also after the recipient reset their keys', () => {
    const to = person(found(bob, 2), {})
    const g = grant(vault, 1, to, 'editor', alice.id)
    const sig = V.sign(alice.priv, O.grantMessage(g, key))
    const base = { orgId: null, vaultId: vault, epoch: 1, kind: 'user' as const, recipientId: bob.id, role: 'editor', signerId: alice.id }
    expect(checkGrant(sig, alice.pub, key, base, 2)).toBe('verified')
    expect(checkGrant(sig, alice.pub, key, base, 5)).toBe('verified')         // they've reset keys three times since
    expect(checkGrant(sig, alice.pub, key, base, 1)).toBe('failed')           // signed for a version they never had
    expect(checkGrant(sig, alice.pub, key, { ...base, role: 'admin' }, 2)).toBe('failed')   // the server changed the role
    expect(checkGrant(sig, alice.pub, V.random(32), base, 2)).toBe('failed')  // a different key than the signed one
    expect(checkGrant(sig, bob.pub, key, base, 2)).toBe('failed')             // not signed by who the server says
    expect(checkGrant(null, alice.pub, key, base, 2)).toBe('unverified')
    expect(checkGrant(sig, alice.pub, key, { ...base, role: 'owner' }, 2)).toBe('unverified')
  })
})
