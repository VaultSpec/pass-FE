import { describe, expect, it } from 'vitest'
import * as L from '../crypto/links'
import * as V from '../crypto/vsp'
import vectors from '../../../spec/item-link-vectors.json'
import strengths from '../../../spec/strength-vectors.json'
import { checkBreaches, healthOf } from './health'
import { guessLength, strength } from './items'
import type { Payload } from './items'
import { asksAboutCodes, emailsIn, endOf, sharedCopy, timeLeft } from './links'

const secret = V.unb64(vectors.secret), accountKey = V.unb64(vectors.account_key)
const TOTP = 'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP'

describe('links to one item', () => {
  it('matches the reference', async () => {
    expect(V.b64(L.linkAccess(secret))).toBe(vectors.access)
    expect(L.accessHash(secret)).toBe(vectors.access_hash)
    expect(await L.openItem(secret, vectors.link_id, vectors.data)).toEqual(vectors.payload)
    expect(await L.openOwner(accountKey, vectors.link_id, vectors.owner_box)).toEqual(vectors.owner)
    expect(L.linkURL('https://pass.vaultspec.me', vectors.link_id, vectors.secret)).toBe(vectors.url)
  })
  it('opens only with its own secret and id', async () => {
    const other = crypto.randomUUID()
    await expect(L.openItem(secret, other, vectors.data)).rejects.toThrow()
    await expect(L.openItem(V.random(32), vectors.link_id, vectors.data)).rejects.toThrow()
    expect(await L.openItem(secret, other, await L.sealItem(secret, other, { a: 1 }))).toEqual({ a: 1 })
  })
  it('reads a link, and notices a broken one', () => {
    const { pathname, hash } = new URL(vectors.url)
    expect(L.parseLink(pathname, hash)).toEqual({ id: vectors.link_id, secret })
    expect(L.parseLink(`${pathname}/`, hash)?.id).toBe(vectors.link_id)
    for (const h of ['', '#', '#abc', hash.slice(0, -4)]) expect(L.parseLink(pathname, h), h).toBeNull()
    expect(L.parseLink('/s/', hash)).toBeNull()
  })
  it('leaves out passkeys, files and codes', () => {
    const p = { type: 'login', title: 'X', password: 'p', totp: TOTP, favorite: true, passkeys: [{ rp_id: 'x' }], attachments: [{ id: 'a' }],
      fields: [{ id: '1', label: 'Backup', kind: 'totp', value: TOTP }, { id: '2', label: 'Hint', kind: 'text', value: 'h' }] } as unknown as Payload
    expect(sharedCopy(p, false)).toEqual({ type: 'login', title: 'X', password: 'p', fields: [p.fields![1]] })
    expect(sharedCopy(p, true)).toEqual({ type: 'login', title: 'X', password: 'p', totp: TOTP, fields: p.fields })
    expect(asksAboutCodes(p)).toBe(true)
    const code = { type: 'one_time_code', title: 'X', totp: TOTP } as Payload
    expect([asksAboutCodes(code), sharedCopy(code, false).totp]).toEqual([false, TOTP])
  })
  it('knows when a period ends', () => {
    const now = new Date(2026, 11, 21, 10).getTime(), day = 86_400_000
    expect(endOf('once', '', now)).toEqual({ once: true, expiresAt: new Date(now + 30 * day) })
    expect(endOf('14', '', now)).toEqual({ once: false, expiresAt: new Date(now + 14 * day) })
    expect(endOf('custom', '2026-12-25', now).expiresAt).toEqual(new Date(2026, 11, 25, 23, 59, 59))
    expect(endOf('custom', '2028-01-01', now).expiresAt).toEqual(new Date(now + 90 * day))
    expect([timeLeft(new Date(now + 7 * day).toISOString(), now), timeLeft(new Date(now + 5400_000).toISOString(), now), timeLeft(new Date(now).toISOString(), now)])
      .toEqual(['in 7 days', 'in 1 hour', 'ended'])
  })
  it('reads addresses', () => {
    expect(emailsIn('A@x.com, b@y.com\na@x.com')).toEqual(['a@x.com', 'b@y.com'])
    expect([emailsIn(''), emailsIn('sam')]).toEqual([[], null])
  })
})

describe('password health', () => {
  const login = (id: string, password: string) => ({ id, payload: { type: 'login', title: id, password } as Payload })
  it('scores passwords like the other apps', () => {
    for (const v of strengths) expect([guessLength(v.password), strength(v.password).label.toLowerCase()], v.password).toEqual([v.length, v.strength])
  })
  it('finds what to change, worst first', () => {
    const now = new Date(2026, 11, 21).getTime()
    const h = healthOf([login('weak', 'hunter2'), login('a', 'kX9$mQ2vLpzz!'), login('b', 'kX9$mQ2vLpzz!'), login('ok', 'vN8!rQe4#Lw2Yp6T'), login('seen', 'Tr0ub4dor&3xy'),
      { id: 'key', payload: { type: 'api_credential', title: 'k', expires: '2027-01-05' } as Payload }, { id: 'far', payload: { type: 'api_credential', title: 'k', expires: '2027-06-05' } as Payload },
      { id: 'note', payload: { type: 'note', title: 'n', password: 'x' } as Payload }], { seen: 12 }, now)
    expect(h.problems.map((p) => p.id)).toEqual(['seen', 'a', 'b', 'weak'])
    expect(h.problems[1].reusedWith).toEqual(['b'])
    expect([h.checked, h.score, h.expiring.map((e) => e.id)]).toEqual([5, 20, ['key']])
    expect(healthOf([]).score).toBeNull()
  })
  it('sends five characters and ignores padding', async () => {
    const asked: string[] = []
    const found = await checkBreaches([login('a', 'password'), login('b', 'unseen')], undefined, async (url, init) => {
      asked.push(url)
      expect((init.headers as Record<string, string>)['Add-Padding']).toBe('true')
      return new Response('1E4C9B93F3F0682250B6CF8331B7EE68FD8:42\r\n0000000000000000000000000000000000A:0')
    })
    expect(asked.every((u) => /\/range\/[0-9A-F]{5}$/.test(u))).toBe(true)
    expect(found).toEqual({ a: 42 })
    await expect(checkBreaches([login('a', 'x')], undefined, async () => new Response('', { status: 503 }))).rejects.toThrow('Have I Been Pwned')
  })
})
