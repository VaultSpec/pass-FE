import { describe, expect, it } from 'vitest'
import * as V from '../crypto/vsp'
import { BrowserLink, pairingCode, sealUnlock, type Ask, type AppState, type NativeChannel } from './browserLink'

// The same vector the Mac app and the extension test against (pass-ios spec/browser-unlock-vector.json)
const vector = {
  seed: 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA',
  email: 'alice@example.com',
  nonce: 'MzQ1Njc4OTo7PD0-P0BBQg',
  pairingCode: 'WTH-55W',
}

function memory() {
  const data = new Map<string, string>()
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v) }, removeItem: (k: string) => { data.delete(k) } }
}

function setup(opts: { approve?: boolean; state?: AppState; key?: Uint8Array | null } = {}) {
  const sent: { conn: number; m: Record<string, unknown> }[] = []
  let onMessage: (conn: number, m: unknown) => void = () => {}
  const channel: NativeChannel = {
    onMessage: (fn) => { onMessage = fn },
    onClosed: () => {},
    send: async (conn, m) => { sent.push({ conn, m: m as Record<string, unknown> }) },
  }
  const asks: Ask[] = []
  let state: AppState = opts.state ?? { signedIn: true, unlocked: true, email: vector.email }
  const accountKey = opts.key === undefined ? V.random(32) : opts.key
  const link = new BrowserLink(channel, {
    local: memory(), version: () => '1.3.0', state: () => state, accountKey: () => accountKey,
    approve: async (a) => { asks.push(a); return opts.approve ?? true },
  })
  const call = async (method: string, params: Record<string, unknown> = {}, conn = 1) => {
    const id = Math.floor(Math.random() * 1e6)
    onMessage(conn, { id, method, params })
    await new Promise((r) => setTimeout(r, 0))
    for (let i = 0; i < 50 && !sent.some((s) => s.m.id === id); i++) await new Promise((r) => setTimeout(r, 5))
    return sent.find((s) => s.m.id === id)!.m as { result?: Record<string, unknown>; error?: { code: string } }
  }
  return { link, call, asks, sent, accountKey, setState: (s: AppState) => { state = s } }
}

const extensionKey = () => V.b64(V.xwingPublicKey(V.unb64(vector.seed)))

describe('browser extension link', () => {
  it('shows the same pairing code as the extension and the Mac app', () => {
    expect(pairingCode(V.xwingPublicKey(V.unb64(vector.seed)))).toBe(vector.pairingCode)
  })

  it('seals the account key so only the paired extension opens it', async () => {
    const key = V.random(32)
    const answer = await sealUnlock(V.xwingPublicKey(V.unb64(vector.seed)), key, vector.email, vector.nonce)
    const ss = V.xwingDecapsulate(V.unb64(vector.seed), V.unb64(answer.ciphertext))
    const aad = `vsp:v1:browser-unlock:${vector.email}:${vector.nonce}`
    expect(await V.open(V.hkdf(ss, 'vsp:v1:browser-unlock'), answer.sealed, aad)).toEqual(key)
    await expect(V.open(V.hkdf(ss, 'vsp:v1:browser-unlock'), answer.sealed, aad + 'x')).rejects.toThrow()
  })

  it('pairs after approval, then unlocks after approval', async () => {
    const t = setup()
    const pk = extensionKey()
    expect((await t.call('hello', { browser: 'Chrome', publicKey: pk })).result).toMatchObject({ app: 'VaultSpec Pass', paired: false })
    expect((await t.call('unlock', { publicKey: pk, email: vector.email, nonce: vector.nonce })).error?.code).toBe('not_paired')
    expect((await t.call('pair', { browser: 'Chrome', publicKey: pk })).result).toEqual({ paired: true })
    expect(t.asks[0]).toEqual({ kind: 'pair', browser: 'Chrome', code: vector.pairingCode })
    const r = (await t.call('unlock', { browser: 'Chrome', publicKey: pk, email: 'Alice@Example.com', nonce: vector.nonce })).result!
    expect(t.asks[1]).toEqual({ kind: 'unlock', browser: 'Chrome' })
    const ss = V.xwingDecapsulate(V.unb64(vector.seed), V.unb64(r.ciphertext as string))
    expect(await V.open(V.hkdf(ss, 'vsp:v1:browser-unlock'), r.sealed as V.Envelope, `vsp:v1:browser-unlock:${vector.email}:${vector.nonce}`)).toEqual(t.accountKey)
    expect((await t.call('unpair', { publicKey: pk })).result).toEqual({})
    expect((await t.call('status', { publicKey: pk })).result).toMatchObject({ paired: false })
  })

  it('refuses another account, a declined request, and a locked app', async () => {
    const pk = extensionKey()
    const other = setup()
    await other.call('pair', { browser: 'Firefox', publicKey: pk })
    expect((await other.call('unlock', { publicKey: pk, email: 'bob@example.com', nonce: vector.nonce })).error?.code).toBe('other_account')
    expect((await other.call('unlock', { publicKey: pk, email: vector.email, nonce: 'short' })).error?.code).toBe('failed')
    other.setState({ signedIn: false, unlocked: false, email: null })
    expect((await other.call('unlock', { publicKey: pk, email: vector.email, nonce: vector.nonce })).error?.code).toBe('not_signed_in')

    const no = setup({ approve: false })
    expect((await no.call('pair', { browser: 'Chrome', publicKey: pk })).error?.code).toBe('declined')

    const locked = setup({ key: null })
    await locked.call('pair', { browser: 'Chrome', publicKey: pk })
    expect((await locked.call('unlock', { publicKey: pk, email: vector.email, nonce: vector.nonce })).error?.code).toBe('locked')
  })

  it('tells watchers when the app locks', async () => {
    const t = setup()
    await t.call('watch', {}, 7)
    await new Promise((r) => setTimeout(r, 5))
    t.setState({ signedIn: true, unlocked: false, email: vector.email })
    t.link.stateChanged()
    const events = t.sent.filter((s) => s.conn === 7 && s.m.event === 'state')
    expect(events.at(-1)!.m.state).toEqual({ signedIn: true, unlocked: false, email: vector.email })
  })
})
