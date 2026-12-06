import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ed25519 } from '@noble/curves/ed25519.js'
import { argon2Direct } from './argon2'
import * as V from './vsp'

const spec = (f: string) => JSON.parse(readFileSync(new URL(`../../../spec/${f}`, import.meta.url), 'utf8'))
const vectors = spec('test-vectors.json')
const xw = spec('xwing-vectors.json')
const h = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16))
const hx = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')

describe('protocol vectors', () => {
  it('kdf', async () => {
    for (const v of vectors.kdf) {
      const master = await argon2Direct(V.normalizePassword(v.password), h(v.salt), v.kdf)
      expect(hx(master)).toBe(v.master_key)
      expect(hx(V.deriveAuthKey(master))).toBe(v.auth_key)
      expect(hx(V.deriveEncKey(master))).toBe(v.enc_key)
    }
  })

  it('envelopes', async () => {
    for (const v of vectors.envelopes) {
      const env = await V.seal(h(v.key), h(v.plaintext), v.aad, V.unb64(v.envelope.n))
      expect(env).toEqual(v.envelope)
      expect(hx(await V.open(h(v.key), v.envelope, v.aad))).toBe(v.plaintext)
      await expect(V.open(h(v.key), v.envelope, v.aad + 'x')).rejects.toThrow()
    }
  })

  it('accounts and vaults', async () => {
    for (const a of vectors.accounts) {
      const master = await argon2Direct(V.normalizePassword(a.password), h(a.salt), a.kdf)
      const accountKey = await V.open(V.deriveEncKey(master), a.account_key_password, V.AAD.accountKeyPassword)
      expect(hx(accountKey)).toBe(a.account_key)
      expect(hx(await V.open(h(a.recovery_key), a.account_key_recovery, V.AAD.accountKeyRecovery))).toBe(a.account_key)
      expect(V.recoveryKeyToText(h(a.recovery_key))).toBe(a.recovery_key_text)
      expect(hx(V.deriveRecoveryAuthKey(h(a.recovery_key)))).toBe(a.recovery_auth_key)
      const privJSON = await V.decryptJSON<V.KeysJSON>(accountKey, a.private_keys, V.AAD.privateKeys)
      const priv = V.keysFromJSON(privJSON)
      const pub = V.publicKeysOf(priv)
      expect(V.keysToJSON(pub)).toEqual(a.public_keys)
      expect(V.fingerprint(pub)).toBe(a.fingerprint)
      expect(V.verify(pub, V.bundleMessage(pub), a.public_keys_signature)).toBe(true)
      expect(V.verify(pub, V.bundleMessage(pub), V.sign(priv, V.bundleMessage(pub)))).toBe(true)
      const vault = a.vault
      const vk = await V.unwrapVaultKey(priv, vault.wrapped_vault_key, vault.vault_id, vault.user_id)
      expect(hx(vk)).toBe(vault.vault_key)
      const item = await V.decryptJSON(vk, vault.item_envelope, V.AAD.item(vault.vault_id, vault.item_id))
      expect(item).toEqual(vault.item)
      const rewrapped = await V.wrapVaultKey(pub.xwing, vk, vault.vault_id, vault.user_id)
      expect(hx(await V.unwrapVaultKey(priv, rewrapped, vault.vault_id, vault.user_id))).toBe(vault.vault_key)
    }
  })

  it('ed25519', () => {
    const e = vectors.ed25519
    expect(hx(ed25519.getPublicKey(h(e.seed)))).toBe(e.public_key)
    expect(hx(ed25519.sign(h(e.message), h(e.seed)))).toBe(e.signature)
  })

  it('recovery keys', () => {
    for (const r of vectors.recovery_keys) {
      expect(V.recoveryKeyToText(h(r.key))).toBe(r.text)
      expect(hx(V.recoveryKeyFromText(r.text.toLowerCase()))).toBe(r.key)
    }
    for (const bad of vectors.recovery_key_invalid) expect(() => V.recoveryKeyFromText(bad)).toThrow()
  })

  it('attachments', async () => {
    for (const a of vectors.attachments) {
      const blob = await V.encryptAttachment(h(a.file_key), h(a.plaintext), a.attachment_id, h(a.nonce))
      expect(hx(blob)).toBe(a.blob)
      expect(hx(await V.decryptAttachment(h(a.file_key), h(a.blob), a.attachment_id))).toBe(a.plaintext)
    }
  })

  it('x-wing', () => {
    for (const v of xw.vectors) {
      expect(hx(V.xwingPublicKey(h(v.sk)))).toBe(v.pk)
      const { ss, ct } = V.xwingEncapsulate(h(v.pk), h(v.eseed))
      expect(hx(ct)).toBe(v.ct)
      expect(hx(ss)).toBe(v.ss)
      expect(hx(V.xwingDecapsulate(h(v.sk), h(v.ct)))).toBe(v.ss)
    }
  })
})

it('reset-unlock message matches the server', () => {
  // From vaultspec_shared.protocol.reset_unlock_message with the same inputs
  const msg = V.resetUnlockMessage('5d0c2f1e-0000-4000-8000-000000000001',
    Uint8Array.from({ length: 16 }, (_, i) => i), Uint8Array.from({ length: 32 }, (_, i) => i))
  expect(V.b64(msg)).toBe('dnNwOnYxOnJlc2V0LXVubG9jazo1ZDBjMmYxZS0wMDAwLTQwMDAtODAwMC0wMDAwMDAwMDAwMDE6AAECAwQFBgcICQoLDA0ODwABAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhscHR4f')
})
