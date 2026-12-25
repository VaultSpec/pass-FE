import { describe, expect, it } from 'vitest'
import { ed25519 } from '@noble/curves/ed25519.js'
import * as V from '../crypto/vsp'
import { SshAgent, type AgentChannel, type AgentRequest, type SshAnswer, type SshAsk } from './sshAgent'
import { readPrivateKey } from './sshKeys'
import type { Item } from './store'
import { hasSshKeygen, makeKeys, makeOtherFormats } from './sshTestKeys'

const keys = hasSshKeygen ? makeKeys() : ({} as ReturnType<typeof makeKeys>)
const other = hasSshKeygen ? makeOtherFormats() : {}

function memory() {
  const data = new Map<string, string>()
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v) }, removeItem: (k: string) => { data.delete(k) } }
}

function setup(answers: SshAnswer[], extra: Item[] = [], startLocked = false) {
  let onRequest: (r: AgentRequest) => void = () => {}
  const replies = new Map<number, unknown>()
  const channel: AgentChannel = { onRequest: (fn) => { onRequest = fn }, reply: async (id, r) => { replies.set(id, r) } }
  const item: Item = { id: 'i1', vaultId: 'v1', version: 1, updatedAt: '', payload: { type: 'ssh_key', title: 'Build box', private_key: keys.ed25519.priv } }
  let unlocked = !startLocked
  let waits = 0
  const asks: SshAsk[] = []
  const agent = new SshAgent(channel, {
    local: memory(), unlocked: () => unlocked, items: () => unlocked ? [item, { ...item, id: 'i2', payload: { type: 'login', title: 'x' } }, ...extra] : [],
    waitForUnlock: async () => { waits++; unlocked = true; return true },
    approve: async (a) => { asks.push(a); const answer = answers.shift() ?? null; if (answer) unlocked = true; return answer },
  })
  let next = 1
  const call = async (req: { kind: 'list' } | Omit<Extract<AgentRequest, { kind: 'sign' }>, 'id'>) => {
    const id = next++
    onRequest({ ...req, id } as AgentRequest)
    for (let i = 0; i < 200 && !replies.has(id); i++) await new Promise((r) => setTimeout(r, 5))
    return replies.get(id)
  }
  return { agent, call, asks, lock: () => { unlocked = false; agent.locked() }, waits: () => waits }
}

const client = (appKey = '100:1') => ({ name: 'ssh', app: 'konsole', appKey })

describe.skipIf(!hasSshKeygen)('SSH agent', () => {
  it('lists keys, also while locked, and signs after approval', async () => {
    const t = setup(['once', 'once'])
    const key = await readPrivateKey(keys.ed25519.priv)
    const list = await t.call({ kind: 'list' }) as { blob: string; comment: string }[]
    expect(list).toEqual([{ blob: V.b64(key.blob), comment: 'test-ed25519' }])
    t.lock()
    expect(await t.call({ kind: 'list' })).toEqual(list)

    const data = V.utf8('session data')
    const sig = await t.call({ kind: 'sign', blob: list[0].blob, data: V.b64(data), flags: 0, client: client() }) as string
    expect(t.asks[0]).toEqual({ kind: 'ssh', key: 'Build box', client: client() })
    const raw = V.unb64(sig)
    expect(ed25519.verify(raw.subarray(raw.length - 64), data, key.blob.subarray(key.blob.length - 32))).toBe(true)
    // "Once" asks again
    await t.call({ kind: 'sign', blob: list[0].blob, data: V.b64(data), flags: 0, client: client() })
    expect(t.asks).toHaveLength(2)
  })

  it('"until locked" covers that app only, until the vault locks', async () => {
    const t = setup(['locked', 'once', 'once'])
    const [{ blob }] = await t.call({ kind: 'list' }) as { blob: string }[]
    const ask = () => t.call({ kind: 'sign', blob, data: V.b64(V.utf8('x')), flags: 0, client: client() })
    expect(await ask()).toBeTypeOf('string')
    expect(await ask()).toBeTypeOf('string')
    expect(t.asks).toHaveLength(1)
    await t.call({ kind: 'sign', blob, data: V.b64(V.utf8('x')), flags: 0, client: client('200:5') })
    expect(t.asks).toHaveLength(2)
    t.lock()
    await ask()
    expect(t.asks).toHaveLength(3)
  })

  it('answers nothing when declined or for an unknown key', async () => {
    const t = setup([null])
    const [{ blob }] = await t.call({ kind: 'list' }) as { blob: string }[]
    expect(await t.call({ kind: 'sign', blob, data: V.b64(V.utf8('x')), flags: 0, client: client() })).toBeNull()
    expect(await t.call({ kind: 'sign', blob: V.b64(V.random(51)), data: '', flags: 0, client: client() })).toBeNull()
  })

  it('lists PEM keys, and says why an item can’t be used', async () => {
    const broken: Item = { id: 'i3', vaultId: 'v1', version: 1, updatedAt: '', payload: { type: 'ssh_key', title: 'Old key', private_key: '-----BEGIN ENCRYPTED PRIVATE KEY-----\nAAAA\n-----END ENCRYPTED PRIVATE KEY-----' } }
    const pem: Item = { id: 'i4', vaultId: 'v1', version: 1, updatedAt: '', payload: { type: 'ssh_key', title: 'PEM key', private_key: Object.values(other)[0].priv } }
    const t = setup([], [broken, pem])
    expect(await t.call({ kind: 'list' })).toHaveLength(2)
    const statuses = await t.agent.statuses()
    expect(statuses.map((k) => [k.title, k.problem ? 'problem' : 'ok'])).toEqual([['Build box', 'ok'], ['Old key', 'problem'], ['PEM key', 'ok']])
    expect(statuses[1].problem).toMatch(/passphrase/)
  })

  it('locked with nothing remembered: asks to unlock, then lists', async () => {
    const t = setup([], [], true)
    expect(await t.call({ kind: 'list' })).toHaveLength(1)
    expect(t.waits()).toBe(1)
    // Remembered now: a later list while locked answers at once
    t.lock()
    expect(await t.call({ kind: 'list' })).toHaveLength(1)
    expect(t.waits()).toBe(1)
  })
})
