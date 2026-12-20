import { describe, expect, it } from 'vitest'
import * as V from '../crypto/vsp'
import * as Org from '../crypto/org'
import type { RemoteItem, RemoteOrg } from './api'
import { createOrgBody, prepareOrg, vaultBinding } from './orgs'
import type { Me } from './orgs'
import { checkVaultKey, newVaultKey } from './vaultKeys'

const someone = (keyVersion = 1): Me => {
  const priv: V.PrivateKeys = { xwing: V.random(32), ed25519: V.random(32), mldsa65: V.random(32) }
  return { userId: V.uuid(), keyVersion, priv, pub: V.publicKeysOf(priv) }
}
const person = (m: Me) => ({ userId: m.userId, keyVersion: m.keyVersion, keys: m.pub })

async function contents(vaultId: string, key: Uint8Array) {
  const item = async (n: number, data: (id: string) => Promise<RemoteItem['data']>): Promise<RemoteItem> => {
    const id = V.uuid()
    return { id, vault_id: vaultId, data: await data(id), version: n, revision: n, deleted: false, updated_at: '' }
  }
  return [
    await item(3, (id) => V.encryptJSON(key, { title: 'one' }, V.AAD.item(vaultId, id))),
    await item(5, (id) => Org.sealItem(key, 1, vaultId, id, V.utf8('{"title":"two"}'))),
  ]
}

describe('a new vault key', () => {
  it('opens everything for everyone, and the recovery key, and nothing with the old key', async () => {
    const owner = someone(), bob = someone(2), made = prepareOrg()
    const { state, body: created } = await createOrgBody(made, owner, 'Acme', null)
    const org = { id: made.id, recovery_epoch: 1, recovery_public: created.recovery_public } as RemoteOrg
    const id = V.uuid(), old = V.random(32), items = await contents(id, old)
    const vault = { id, orgId: made.id, key: old, epoch: 1 }
    const metadata = await V.encryptJSON(old, { name: 'Engineering' }, V.AAD.vault(id))
    const body = await newVaultKey(vault, metadata, items, [{ person: person(owner), role: 'admin' }, { person: person(bob), role: 'viewer' }],
      owner, { org, state })
    expect(body.from_epoch).toBe(1)

    const mine = body.members[bob.userId]
    const key = await Org.unwrapKey(bob.priv.xwing, mine.wrapped_key, vaultBinding(id, 2, bob))
    const given = { ...vault, key, epoch: 2, role: 'viewer' }
    expect(checkVaultKey(given, mine.grant_signature, person(owner), bob)).toBe('verified')
    // A key the server made, another role, or another signer isn't what was signed
    expect(checkVaultKey({ ...given, key: V.random(32) }, mine.grant_signature, person(owner), bob)).toBe('failed')
    expect(checkVaultKey({ ...given, role: 'admin' }, mine.grant_signature, person(owner), bob)).toBe('failed')
    expect(checkVaultKey(given, mine.grant_signature, person(someone()), bob)).toBe('failed')
    expect(checkVaultKey(given, null, person(owner), bob)).toBe('unverified')

    expect(await V.decryptJSON(key, body.metadata, V.AAD.vault(id))).toEqual({ name: 'Engineering' })
    const [one, two] = items.map((i) => ({ i, sent: body.items[i.id] }))
    expect([one.sent.version, two.sent.version]).toEqual([3, 5])
    expect(two.sent.data).toBeUndefined()
    const two2 = { ...(two.i.data as Org.ItemV2), e: 2, k: two.sent.k! }
    expect(V.fromUtf8(await Org.openItem(key, 2, id, one.i.id, one.sent.data!))).toBe('{"title":"one"}')
    expect(V.fromUtf8(await Org.openItem(key, 2, id, two.i.id, two2))).toBe('{"title":"two"}')
    await expect(Org.openItem(old, 2, id, two.i.id, two2)).rejects.toThrow()

    const recovered = await Org.unwrapKey(made.seed, body.recovery_key!.wrapped,
      { what: 'vault-key', keyId: id, epoch: 2, kind: 'recovery', recipientId: made.id, recipientEpoch: 1 })
    expect(recovered).toEqual(key)
  })

  it('a personal vault’s owner signs for themselves', async () => {
    const me = someone(), id = V.uuid(), key = V.random(32)
    const body = await newVaultKey({ id, orgId: null, key, epoch: 4 }, await V.encryptJSON(key, {}, V.AAD.vault(id)), [],
      [{ person: person(me), role: 'owner' }], me, null)
    const { wrapped_key, grant_signature } = body.members[me.userId]
    const next = await Org.unwrapKey(me.priv.xwing, wrapped_key, vaultBinding(id, 5, me))
    expect(body.recovery_key).toBeNull()
    expect(checkVaultKey({ id, orgId: null, key: next, epoch: 5, role: 'owner' }, grant_signature, person(me), me)).toBe('verified')
  })

  it('stops if an item doesn’t open, instead of losing it', async () => {
    const me = someone(), id = V.uuid(), key = V.random(32)
    const items = await contents(id, key)
    items[1].data = { ...(items[1].data as Org.ItemV2), k: (await contents(id, V.random(32)))[1].data!['k' as never] }
    await expect(newVaultKey({ id, orgId: null, key, epoch: 1 }, await V.encryptJSON(key, {}, V.AAD.vault(id)), items, [], me, null))
      .rejects.toThrow(V.DecryptionError)
  })
})
