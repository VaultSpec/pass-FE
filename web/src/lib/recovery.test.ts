import { describe, expect, it } from 'vitest'
import * as V from '../crypto/vsp'
import * as Org from '../crypto/org'
import type { RecoveryVault, RemoteOrg } from './api'
import { createOrgBody, orgVaultKeys, prepareOrg } from './orgs'
import type { Me } from './orgs'
import { appRules, everySigner, lockAfter, newRecoveryKey, NO_POLICIES, openWithRecoveryKey, withheldText } from './recovery'
import { ApiError } from './api'
import { PassStore } from './store'

const someone = (): Me => {
  const priv: V.PrivateKeys = { xwing: V.random(32), ed25519: V.random(32), mldsa65: V.random(32) }
  return { userId: V.uuid(), keyVersion: 1, priv, pub: V.publicKeysOf(priv) }
}
const keysOf = (...people: Me[]) => Object.fromEntries(people.map((p) => [Org.keyHash(p.pub), V.keysToJSON(p.pub)]))

describe('policies', () => {
  const org = (id: string, policies: object, status = 'active') => ({ id, status, policies: { ...NO_POLICIES, ...policies } }) as RemoteOrg
  it('takes the strictest of several organisations, and ignores ones you aren’t active in', () => {
    expect(appRules([])).toEqual({ autoLock: null, clearClipboard: null, secondPasswordLength: 10, noExport: [], pinUnlock: 'allowed' })
    expect(appRules([org('a', { auto_lock: 15, export: false }), org('b', { auto_lock: 5, clear_clipboard: 30, second_password: true, second_password_length: 16 }),
      org('c', { auto_lock: 1, export: false }, 'suspended')])).toEqual({ autoLock: 5, clearClipboard: 30, secondPasswordLength: 16, noExport: ['a'], pinUnlock: 'allowed' })
    expect(appRules([org('a', { pin_unlock: 'while_open' }), org('b', {}), org('c', { pin_unlock: 'off' }, 'suspended')]).pinUnlock).toBe('while_open')
    expect(appRules([org('a', { pin_unlock: 'while_open' }), org('b', { pin_unlock: 'off' })]).pinUnlock).toBe('off')
    // A server from before policies sends none
    expect(appRules([{ id: 'x', status: 'active' }]).autoLock).toBeNull()
  })
  it('never waits longer than the policy to lock, even for “never”', () => {
    expect([lockAfter(0, null), lockAfter(0, 5), lockAfter(60, 5), lockAfter(1, 5)]).toEqual([0, 5, 5, 1])
  })
  it('says what to do', () => {
    expect(withheldText(['two_step', 'second_password'])).toBe('turn on two-step sign-in and set a second password')
  })
})

describe('the recovery key', () => {
  async function acme() {
    const owner = someone(), made = prepareOrg()
    const { state, body } = await createOrgBody(made, owner, 'Acme', null)
    const org = { id: made.id, recovery_epoch: 1, recovery_public: body.recovery_public } as RemoteOrg
    const log = { entries: body.log, keys: keysOf(owner) }
    return { owner, made, state, org, log }
  }
  const vaultOf = async (a: Awaited<ReturnType<typeof acme>>, me: Me, key: Uint8Array): Promise<RecoveryVault> => {
    const id = V.uuid(), { fields } = await orgVaultKeys(a.org, a.state, me, id, key, 'private')
    return { vault_id: id, kind: 'private', key_epoch: 1, metadata: {} as V.Envelope, recovery_key: fields.recovery_key }
  }

  it('opens a vault made by someone who has since left', async () => {
    const a = await acme(), dana = someone(), key = V.random(32)
    const keys = new Map([[Org.keyHash(a.owner.pub), a.owner.pub], [Org.keyHash(dana.pub), dana.pub]])
    const joined = Org.newEntry(a.owner.priv, a.org.id, a.state, a.owner.userId, 'member', [dana.userId, 'member', 1, Org.keyHash(dana.pub)])
    const during = Org.applyEntry(a.state, joined, keys)
    const left = Org.newEntry(a.owner.priv, a.org.id, during, a.owner.userId, 'remove', [dana.userId])
    const after = Org.applyEntry(during, left, keys)
    const signers = everySigner({ entries: [...a.log.entries, joined, left], keys: keysOf(a.owner, dana) }, a.org.id, after)
    const vault = await vaultOf(a, dana, key)
    expect(await openWithRecoveryKey(a.made.seed, a.org.id, vault, signers)).toEqual(key)
  })
  it('refuses a key the server made up, and a record that isn’t the one this device checked', async () => {
    const a = await acme(), server = someone()
    const signers = everySigner(a.log, a.org.id, a.state)
    await expect(openWithRecoveryKey(a.made.seed, a.org.id, await vaultOf(a, server, V.random(32)), signers)).rejects.toThrow('vouched')
    expect(() => everySigner(a.log, a.org.id, { ...a.state, head: '0'.repeat(64) })).toThrow('changed')
  })
  it('is replaced: the new one opens everything, the old one nothing', async () => {
    const a = await acme(), key = V.random(32), teamSeed = V.random(32), team = V.uuid(), made = prepareOrg(), vault = V.uuid()
    const body = await newRecoveryKey(made, a.org, a.state, a.owner, [{ ...a.owner, keys: a.owner.pub }], [{ id: vault, epoch: 3, key }], [{ id: team, seeds: { 2: teamSeed } }])
    const next = Org.applyEntry(a.state, body.entry, new Map([[Org.keyHash(a.owner.pub), a.owner.pub]]))
    expect(next.recovery).toEqual({ epoch: 2, key_hash: Org.xwingKeyHash(V.unb64(body.public)), stale: false })
    const seed = await Org.openRecoveryKit(V.recoveryKeyFromText(made.kitText), body.kit, a.org.id, 2)
    const remote: RecoveryVault = { vault_id: vault, kind: 'shared', key_epoch: 3, metadata: {} as V.Envelope, recovery_key: { ...body.vaults[vault], epoch: 2 } }
    const signers = everySigner(a.log, a.org.id, a.state)
    expect(await openWithRecoveryKey(seed, a.org.id, remote, signers)).toEqual(key)
    await expect(openWithRecoveryKey(a.made.seed, a.org.id, remote, signers)).rejects.toThrow()
    expect(await Org.unwrapKey(seed, body.teams[team][2], { what: 'team-key', keyId: team, epoch: 2, kind: 'recovery', recipientId: a.org.id, recipientEpoch: 2 })).toEqual(teamSeed)
  })
})

describe('keys another device changed meanwhile', () => {
  const setUp = (codes: string[]) => {
    const none = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
    const store = new PassStore({ local: none, session: none } as never) as any
    const seen = { syncs: 0, sends: 0 }
    store.syncAfterChange = async () => { seen.syncs++ }
    const send = async () => { seen.sends++; const code = codes.shift(); if (code) throw new ApiError(409, code, code); return 'sent' }
    return { seen, run: () => store.withCurrentKeys(send) as Promise<string> }
  }
  it('syncs and sends again', async () => {
    const { seen, run } = setUp(['key_changed', 'team_keys_mismatch'])
    expect(await run()).toBe('sent'); expect(seen).toEqual({ syncs: 2, sends: 3 })
  })
  it('gives up after three, and never repeats a refusal', async () => {
    const often = setUp(['key_changed', 'key_changed', 'key_changed', 'key_changed'])
    await expect(often.run()).rejects.toThrow('key_changed'); expect(often.seen.sends).toBe(3)
    const refused = setUp(['confirm_password'])
    await expect(refused.run()).rejects.toThrow('confirm_password'); expect(refused.seen).toEqual({ syncs: 0, sends: 1 })
  })
})
