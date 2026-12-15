import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as O from './org'
import * as V from './vsp'

const data = JSON.parse(readFileSync(new URL('../../../spec/org-vectors.json', import.meta.url), 'utf8'))
const h = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16))
const hx = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')

const people: V.PublicKeys[] = data.log.people.map((p: { seeds: Record<string, string> }) =>
  V.publicKeysOf({ xwing: h(p.seeds.xwing), ed25519: h(p.seeds.ed25519), mldsa65: h(p.seeds.mldsa65) }))
const byHash = new Map(people.map((k) => [O.keyHash(k), k]))
const code = (run: () => unknown) => {
  try { run() } catch (e) { return e instanceof O.OrgLogError ? e.code : String(e) }
  return 'accepted'
}

describe('organisation vectors', () => {
  it('wrapped keys', async () => {
    for (const v of data.wrapped_keys) {
      const binding: O.Binding = {
        what: v.what, keyId: v.key_id, epoch: v.epoch, kind: v.kind, recipientId: v.recipient_id, recipientEpoch: v.recipient_epoch,
      }
      const seed = h(v.recipient_seed)
      expect(O.wrappedAAD(binding)).toBe(v.aad)
      expect(hx(await O.unwrapKey(seed, v.wrapped, binding))).toBe(v.key)
      const again = await O.wrapKey(V.xwingPublicKey(seed), h(v.key), binding)
      expect(hx(await O.unwrapKey(seed, again, binding))).toBe(v.key)
      await expect(O.unwrapKey(seed, v.wrapped, { ...binding, epoch: v.epoch + 1 })).rejects.toThrow()
      await expect(O.unwrapKey(seed, v.wrapped, { ...binding, recipientEpoch: v.recipient_epoch + 1 })).rejects.toThrow()
    }
    expect(() => O.wrappedAAD({
      what: 'org-recovery-key', keyId: data.item.vault_id, epoch: 1, kind: 'team', recipientId: data.item.vault_id, recipientEpoch: 1,
    })).toThrow()
  })

  it('recovery kit', async () => {
    const v = data.recovery_kit
    const kit = V.recoveryKeyFromText(v.kit_text)
    expect(hx(kit)).toBe(v.kit_key)
    expect(await O.sealRecoveryKit(kit, h(v.recovery_seed), v.org_id, v.epoch, h(v.nonce))).toEqual(v.envelope)
    expect(hx(await O.openRecoveryKit(kit, v.envelope, v.org_id, v.epoch))).toBe(v.recovery_seed)
  })

  it('items', async () => {
    const v = data.item, key = h(v.vault_key), next = h(v.next_vault_key)
    const open = async (k: Uint8Array, epoch: number, item: V.Envelope | O.ItemV2) => hx(await O.openItem(k, epoch, v.vault_id, v.item_id, item))
    expect(await open(key, 1, v.version_1)).toBe(v.plaintext)
    expect(await O.sealItem(key, 1, v.vault_id, v.item_id, h(v.plaintext), h(v.item_key), h(v.key_nonce), h(v.nonce))).toEqual(v.version_2)
    expect(await open(key, 1, v.version_2)).toBe(v.plaintext)
    expect(await O.rewrapItem(key, 1, next, v.vault_id, v.item_id, v.version_2, h(v.rewrap_nonce))).toEqual(v.rewrapped)
    for (const item of [v.rewrapped, await O.rewrapItem(key, 1, next, v.vault_id, v.item_id, v.version_1)]) {
      expect(await open(next, 2, item)).toBe(v.plaintext)
      await expect(open(key, 1, item)).rejects.toThrow()
    }
    await expect(open(key, 2, v.version_1)).rejects.toThrow()
  })

  it('grants', () => {
    for (const v of data.grants) {
      const grant: O.Grant = {
        orgId: v.org_id, vaultId: v.vault_id, epoch: v.epoch, kind: v.kind, recipientId: v.recipient_id,
        recipientEpoch: v.recipient_epoch, role: v.role, signerId: v.signer_id,
      }
      expect(O.keyCommitment(h(v.vault_key))).toBe(v.commitment)
      const message = O.grantMessage(grant, h(v.vault_key))
      expect(V.fromUtf8(message)).toBe(v.message)
      expect(V.verify(V.keysFromJSON(v.public_keys), message, v.signature)).toBe(true)
    }
  })

  it('log: every state', () => {
    let state: O.OrgState | null = null
    data.log.entries.forEach((entry: O.LogEntry, i: number) => {
      state = O.applyEntry(state, entry, byHash)
      expect(state).toEqual(data.log.states[i])
    })
    for (const seq of [1, 9, data.log.entries.length]) {
      expect(O.verifyLog(data.log.entries, people, { seq, hash: data.log.states[seq - 1].head })).toEqual(state)
    }
  })

  it('log: rejects what the reference rejects', () => {
    const base: O.OrgState = data.log.states[data.log.invalid_after - 1]
    const before = JSON.stringify(base)
    for (const v of data.log.invalid) expect([v.name, code(() => O.applyEntry(base, v.entry, byHash))]).toEqual([v.name, v.code])
    expect(JSON.stringify(base)).toBe(before)
  })

  it('log: rollback, forks and missing keys', () => {
    const { entries, states } = data.log
    expect(code(() => O.verifyLog(entries.slice(0, 5), people, { seq: 9, hash: states[8].head }))).toBe('rollback')
    expect(code(() => O.verifyLog(entries, people, { seq: 9, hash: 'ab'.repeat(32) }))).toBe('rollback')
    expect(code(() => O.verifyLog([], people))).toBe('chain')
    expect(code(() => O.verifyLog(entries, people.slice(1)))).toBe('signature')
  })

  it('writes entries the rules accept', () => {
    const seeds = data.log.people[0].seeds
    const priv = { xwing: h(seeds.xwing), ed25519: h(seeds.ed25519), mldsa65: h(seeds.mldsa65) }
    const { org, signer } = data.log.entries[0]
    const entry = O.newEntry(priv, org, null, signer, 'create', [1, data.log.people[0].key_hash])
    expect(O.entryHash(entry)).toBe(data.log.states[0].head)
    expect(O.applyEntry(null, entry, byHash)).toEqual(data.log.states[0])
  })
})
