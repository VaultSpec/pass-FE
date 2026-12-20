import { describe, expect, it } from 'vitest'
import * as V from '../crypto/vsp'
import * as Org from '../crypto/org'
import type { RemoteOrg } from './api'
import { advanceLog, checkHead, cleanDomain, createOrgBody, mayManage, orgVaultKeys, parseInvites, prepareOrg, recoveryBinding, vaultBinding, workSiteOrg } from './orgs'
import type { Me } from './orgs'

const someone = (): Me => {
  const priv: V.PrivateKeys = { xwing: V.random(32), ed25519: V.random(32), mldsa65: V.random(32) }
  return { userId: V.uuid(), keyVersion: 1, priv, pub: V.publicKeysOf(priv) }
}
const keysOf = (...people: Me[]) => Object.fromEntries(people.map((p) => [Org.keyHash(p.pub), V.keysToJSON(p.pub)]))

describe('invite lists', () => {
  it('reads a CSV with a header, wherever the columns are', () => {
    const r = parseInvites('\uFEFFName,Role,Email\r\n"Rao, Priya",admin,Priya@Acme.com\r\nSam,,sam@acme.com\r\n')
    expect(r).toEqual({ rows: [{ email: 'priya@acme.com', role: 'admin' }, { email: 'sam@acme.com', role: 'member' }], problems: [] })
  })
  it('reads a pasted list, and semicolons', () => {
    expect(parseInvites('a@acme.com\n\nb@acme.com', 'auditor').rows).toEqual([{ email: 'a@acme.com', role: 'auditor' }, { email: 'b@acme.com', role: 'auditor' }])
    expect(parseInvites('a@acme.com;billing\nB;b@acme.com').rows).toEqual([{ email: 'a@acme.com', role: 'billing' }, { email: 'b@acme.com', role: 'member' }])
  })
  it('reports lines it can’t use instead of dropping them', () => {
    const r = parseInvites('email,role\na@acme.com,boss\nnot-an-email,member\nb@acme.com,member\nB@acme.com,member')
    expect(r.rows).toEqual([{ email: 'b@acme.com', role: 'member' }])
    expect(r.problems.map((p) => [p.line, p.reason])).toEqual([[2, 'Unknown role “boss”'], [3, 'No email address'], [5, 'Listed twice']])
  })
})

describe('work sites', () => {
  const acme = { domains: ['acme.com'] }
  it('matches the domain, its subdomains and work usernames, not lookalikes', () => {
    expect(workSiteOrg([acme], ['https://acme.com/login'])).toBe(acme)
    expect(workSiteOrg([acme], ['mail.acme.com'])).toBe(acme)
    expect(workSiteOrg([acme], ['https://github.com'], 'sam@acme.com')).toBe(acme)
    expect(workSiteOrg([acme], ['https://notacme.com', 'https://acme.com.evil.io'], 'sam')).toBeNull()
  })
  it('cleans typed domains', () => {
    expect(cleanDomain(' https://www.Acme.com/x ')).toBe('acme.com')
    expect(cleanDomain('@acme.co.in')).toBe('acme.co.in')
    expect(cleanDomain('acme')).toBeNull()
  })
})

it('roles manage only below themselves', () => {
  expect(mayManage('owner', 'owner')).toBe(true)
  expect(mayManage('admin', 'member')).toBe(true)
  expect(mayManage('admin', 'admin')).toBe(false)
  expect(mayManage('auditor', 'member')).toBe(false)
})

describe('an organisation', () => {
  it('is created, checked from entry 1, and its vault opens for its maker and the recovery kit', async () => {
    const owner = someone(), made = prepareOrg()
    const { state, body } = await createOrgBody(made, owner, ' Acme ', null)
    expect(body.name).toBe('Acme')
    const log = { entries: body.log, keys: keysOf(owner) }
    expect(advanceLog(null, log, made.id, Org.entryHash(body.log[0]))).toEqual(state)
    expect(() => advanceLog(null, log, made.id, '1'.repeat(64))).toThrow(Org.OrgLogError)
    expect(() => advanceLog(null, log, V.uuid())).toThrow('another organisation')

    const org = { id: made.id, recovery_epoch: 1, recovery_public: body.recovery_public } as RemoteOrg
    const vault = V.uuid(), key = V.random(32)
    const { wrapped, fields } = await orgVaultKeys(org, state, owner, vault, key, 'private')
    expect(await Org.unwrapKey(owner.priv.xwing, wrapped, vaultBinding(vault, 1, owner))).toEqual(key)

    // The kit the owner saved opens the recovery key, which opens the vault
    const seed = await Org.openRecoveryKit(V.recoveryKeyFromText(made.kitText), body.recovery_kit, made.id, 1)
    expect(await Org.unwrapKey(owner.priv.xwing, body.recovery_wrapped, recoveryBinding(made.id, 1, owner))).toEqual(seed)
    expect(await Org.unwrapKey(seed, fields.recovery_key.wrapped,
      { what: 'vault-key', keyId: vault, epoch: 1, kind: 'recovery', recipientId: made.id, recipientEpoch: 1 })).toEqual(key)

    // A server offering its own recovery key is refused
    const swapped = { ...org, recovery_public: V.b64(V.xwingPublicKey(V.random(32))) }
    await expect(orgVaultKeys(swapped, state, owner, vault, key, 'shared')).rejects.toThrow('recovery key')
  })

  it('moves forward from what it knows, and notices rollbacks', async () => {
    const owner = someone(), bob = someone(), made = prepareOrg()
    const { state, body } = await createOrgBody(made, owner, 'Acme', null)
    const add = Org.newEntry(owner.priv, made.id, state, owner.userId, 'member', [bob.userId, 'member', 1, Org.keyHash(bob.pub)])
    const next = advanceLog(state, { entries: [add], keys: keysOf(owner, bob) }, made.id)
    expect(next.members[bob.userId].role).toBe('member')
    expect(() => checkHead(next, { log_seq: 3, log_head: next.head })).not.toThrow()
    expect(() => checkHead(next, { log_seq: 9, log_head: 'x' })).not.toThrow()
    expect(() => checkHead(next, { log_seq: 2, log_head: body.log[1].prev })).toThrow('older')
    expect(() => checkHead(next, { log_seq: 3, log_head: '0'.repeat(64) })).toThrow('older')
  })
})
