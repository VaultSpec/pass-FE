import { describe, expect, it, vi } from 'vitest'
import * as V from '../crypto/vsp'
import { argon2Direct } from '../crypto/argon2'
import * as Pin from './pin'
import type { SecretStore } from './pin'
import type { Account } from './api'
import { Failure, PassStore, type KeyValue } from './store'

const fast = { alg: 'argon2id' as const, m: 1024, t: 2, p: 1 }
const quick: V.Argon2 = (p, s) => argon2Direct(p, s, fast)

function memory(): KeyValue & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v) }, removeItem: (k) => { data.delete(k) } }
}
function keyring(available = true): SecretStore & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    available: async () => available,
    get: async (n) => data.get(n) ?? null,
    set: async (n, v) => { data.set(n, v) },
    delete: async (n) => { data.delete(n) },
  }
}

describe('PIN sealing', () => {
  it('opens the account key with the right PIN only', async () => {
    const key = V.random(32)
    const seal = await Pin.sealWithPin('123456', key, 'u1', quick, fast)
    expect(await Pin.openWithPin('123456', seal, 'u1', quick)).toEqual(key)
    await expect(Pin.openWithPin('123457', seal, 'u1', quick)).rejects.toThrow()
    // Bound to the account
    await expect(Pin.openWithPin('123456', seal, 'u2', quick)).rejects.toThrow()
    expect(Pin.parseSeal(JSON.stringify(seal))).toEqual(seal)
    expect(Pin.parseSeal('{"v":2}')).toBeNull()
    expect(Pin.parseSeal('nope')).toBeNull()
  })
  it('keeps the PIN itself under the account key', async () => {
    const key = V.random(32)
    const box = await Pin.boxPin(key, 'u1', '9876543')
    expect(await Pin.unboxPin(key, 'u1', box)).toBe('9876543')
    await expect(Pin.unboxPin(V.random(32), 'u1', box)).rejects.toThrow()
  })
  it('takes 6 to 12 digits', () => {
    expect(['123456', '123456789012'].every(Pin.validPin)).toBe(true)
    expect(['12345', '1234567890123', '12345a', ' 123456'].some(Pin.validPin)).toBe(false)
  })
})

async function signedIn(opts: { pin?: boolean; secrets?: SecretStore | null; local?: KeyValue; same?: { accountKey: Uint8Array; account: Account }; finger?: { available(): Promise<boolean>; verify(): Promise<boolean> } } = {}) {
  const local = opts.local ?? memory()
  const desktop = opts.finger ? { secrets: opts.secrets ?? keyring(), fingerprint: opts.finger } : null
  const store = new PassStore({ local, session: memory(), argon2: quick, pin: opts.pin ?? true, secrets: opts.secrets ?? null, desktop })
  const accountKey = opts.same?.accountKey ?? V.random(32)
  const priv: V.PrivateKeys = { xwing: V.random(32), ed25519: V.random(32), mldsa65: V.random(32) }
  const account = opts.same?.account ?? {
    user_id: 'user-1', email: 'a@example.com', unlock_mode: 'account',
    private_keys: await V.encryptJSON(accountKey, V.keysToJSON(priv), V.AAD.privateKeys),
  } as unknown as Account
  const s = store as unknown as { account: Account; accountKey: Uint8Array | null; phase: PassStore['phase']; ready: () => Promise<void>; armPin: () => Promise<void> }
  s.account = account
  s.phase = { name: 'unlocked' }
  s.accountKey = accountKey
  // Unlocking without the network: what ready() does for the PIN
  vi.spyOn(s, 'ready').mockImplementation(async () => { s.phase = { name: 'unlocked' }; await s.armPin() })
  return { store, accountKey, account, local, unlockWithPassword: async () => { s.accountKey = accountKey; await s.ready() } }
}

describe('unlock with a PIN', () => {
  it('while open: works after a lock, gone after a restart until the password is used once', async () => {
    const local = memory()
    const a = await signedIn({ local })
    expect(a.store.pinOffered).toBe(true)
    await a.store.setPin('246810', 'open')
    expect(a.store.pinMode).toBe('open')
    a.store.lock()
    expect(a.store.pinReady).toBe(true)
    await a.store.unlockWithPin('246810')
    expect(a.store.phase.name).toBe('unlocked')

    // A restart: nothing in memory, so the password first
    const b = await signedIn({ local, same: a })
    b.store.lock()
    expect(b.store.pinReady).toBe(false)
    await b.unlockWithPassword()
    await vi.waitFor(() => expect((b.store as unknown as { pinSeal: unknown }).pinSeal).not.toBeNull())
    b.store.lock()
    await b.store.unlockWithPin('246810')
    expect(b.store.phase.name).toBe('unlocked')
  })

  it('also at start: the sealed key waits in the keyring', async () => {
    const local = memory(), secrets = keyring()
    const a = await signedIn({ local, secrets })
    expect(await a.store.pinAtStartPossible()).toBe(true)
    await a.store.setPin('135791', 'start')
    expect(secrets.data.has('pin:user-1')).toBe(true)
    // Switching back takes it out
    await a.store.setPin('135791', 'open')
    expect(secrets.data.size).toBe(0)
    await a.store.setPin('135791', 'start')

    const b = await signedIn({ local, secrets, same: a })
    b.store.lock()
    await (b.store as unknown as { loadPinAtStart: () => Promise<void> }).loadPinAtStart()
    expect(b.store.pinReady).toBe(true)
    await b.store.unlockWithPin('135791')
    expect(b.store.phase.name).toBe('unlocked')
  })

  it('refuses at start without a keyring', async () => {
    const a = await signedIn({ secrets: keyring(false) })
    expect(await a.store.pinAtStartPossible()).toBe(false)
    await expect(a.store.setPin('135791', 'start')).rejects.toBeInstanceOf(Failure)
    const web = await signedIn({ pin: false })
    expect(web.store.pinOffered).toBe(false)
    await expect(web.store.setPin('135791', 'open')).rejects.toBeInstanceOf(Failure)
  })

  it('five wrong PINs drop it until the password is used, and the count survives a restart', async () => {
    const local = memory(), secrets = keyring()
    const a = await signedIn({ local, secrets })
    await a.store.setPin('111111', 'start')
    a.store.lock()
    for (let i = 4; i >= 2; i--) await expect(a.store.unlockWithPin('000000')).rejects.toThrow(`${i} tries left`)
    expect(Pin.parseSeal(secrets.data.get('pin:user-1')!)!.tries).toBe(3)

    const b = await signedIn({ local, secrets, same: a })
    b.store.lock()
    await (b.store as unknown as { loadPinAtStart: () => Promise<void> }).loadPinAtStart()
    await expect(b.store.unlockWithPin('000000')).rejects.toThrow('1 try left')
    await expect(b.store.unlockWithPin('000000')).rejects.toThrow('Too many wrong PINs')
    expect(b.store.pinReady).toBe(false)
    expect(secrets.data.size).toBe(0)
    await expect(b.store.unlockWithPin('111111')).rejects.toBeInstanceOf(Failure)

    await b.unlockWithPassword()
    await vi.waitFor(() => expect(secrets.data.has('pin:user-1')).toBe(true))
    b.store.lock()
    await b.store.unlockWithPin('111111')
    expect(b.store.phase.name).toBe('unlocked')
  })

  it('is forgotten on sign-out and on a key change', async () => {
    const local = memory(), secrets = keyring()
    const a = await signedIn({ local, secrets })
    await a.store.setPin('222222', 'start')
    await a.store.clearPin()
    expect(a.store.pinMode).toBeNull()
    expect(secrets.data.size).toBe(0)

    await a.store.setPin('222222', 'open')
    // Saved under an earlier account key
    const s = a.store as unknown as { accountKey: Uint8Array; pinSeal: unknown; armPin: () => Promise<void> }
    s.pinSeal = null
    s.accountKey = V.random(32)
    await s.armPin()
    expect(a.store.pinMode).toBeNull()
  })

  it('fingerprint: added to a PIN, opens with a matched finger, kept in the keyring at start', async () => {
    const local = memory(), secrets = keyring()
    let match = true
    const finger = { available: async () => true, verify: async () => match }
    const a = await signedIn({ local, secrets, finger })
    await expect(a.store.setFingerprint(true)).rejects.toThrow('PIN first')
    await a.store.setPin('135791', 'start')
    await a.store.setFingerprint(true)
    expect(a.store.fingerprintOn).toBe(true)
    expect(secrets.data.has('fp:user-1')).toBe(true)
    a.store.lock()
    expect(a.store.fingerprintReady).toBe(true)
    match = false
    await expect(a.store.unlockWithFingerprint()).rejects.toThrow('not recognised')
    match = true
    await a.store.unlockWithFingerprint()
    expect(a.store.phase.name).toBe('unlocked')

    // After a restart, from the keyring
    const b = await signedIn({ local, secrets, finger, same: a })
    b.store.lock()
    await (b.store as unknown as { loadPinAtStart: () => Promise<void> }).loadPinAtStart()
    expect(b.store.fingerprintReady).toBe(true)
    await b.store.unlockWithFingerprint()
    expect(b.store.phase.name).toBe('unlocked')

    // Off, and gone with the PIN
    await b.store.setFingerprint(false)
    expect(secrets.data.has('fp:user-1')).toBe(false)
    await b.store.setFingerprint(true)
    await b.store.clearPin()
    expect(secrets.data.size).toBe(0)
    expect(b.store.fingerprintReady).toBe(false)
  })
})
