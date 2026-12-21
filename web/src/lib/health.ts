/** Password health (protocol.md §10). Mirrors VaultHealth.swift and Health.kt. Nothing leaves the device but the breach check. */
import { sha1 } from '@noble/hashes/legacy.js'
import { strength, text, typeOf } from './items'
import type { ItemType, Payload } from './items'

export interface Checked { id: string; payload: Payload }
export interface Problem { id: string; breached: number; reusedWith: string[]; weak: boolean }
export interface Expiring { id: string; date: Date }

const TYPES: (ItemType | null)[] = ['login', 'password', 'email_account', 'wifi', 'database', 'server']
/** The password a person chose for this item. Keys and tokens are made by services. */
export const passwordOf = (p: Payload) => (TYPES.includes(typeOf(p)) ? text(p, 'password') : '')

export interface Health {
  /** Items with a password. */
  checked: number
  /** Share of them that need nothing, 0–100; null with none to check. */
  score: number | null
  problems: Problem[]
  expiring: Expiring[]
}

/** Worst first: found in a breach, then reused, then weak. */
const order = (p: Problem) => (p.breached ? 0 : p.reusedWith.length ? 1 : 2)

export function healthOf(items: Checked[], breached: Record<string, number> = {}, now = Date.now()): Health {
  const byPassword = new Map<string, string[]>()
  const withPassword = items.filter((i) => passwordOf(i.payload))
  for (const i of withPassword) byPassword.set(passwordOf(i.payload), [...(byPassword.get(passwordOf(i.payload)) ?? []), i.id])
  const problems = withPassword.map((i) => {
    const password = passwordOf(i.payload)
    return { id: i.id, breached: breached[i.id] ?? 0, reusedWith: byPassword.get(password)!.filter((id) => id !== i.id), weak: strength(password).score === 1 }
  }).filter((p) => p.breached || p.reusedWith.length || p.weak).sort((a, b) => order(a) - order(b))
  const soon = now + 30 * 86_400_000
  const expiring = items.flatMap((i): Expiring[] => {
    if (typeOf(i.payload) !== 'api_credential' && typeOf(i.payload) !== 'software_license') return []
    const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(text(i.payload, 'expires'))
    const date = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null
    return date && date.getTime() <= soon ? [{ id: i.id, date }] : []
  }).sort((a, b) => a.date.getTime() - b.date.getTime())
  const checked = withPassword.length
  return { checked, score: checked ? Math.floor(((checked - problems.length) / checked) * 100) : null, problems, expiring }
}

export const scoreWord = (score: number) => (score === 100 ? 'Excellent' : score >= 80 ? 'Good' : score >= 50 ? 'Needs work' : 'At risk')

type Fetch = (url: string, init: RequestInit) => Promise<Response>

/**
 * Item id → how often its password was seen in breaches. Have I Been Pwned gets the first five characters of each
 * password's SHA-1; its answer, padded to hide its size, is compared here.
 */
export async function checkBreaches(items: Checked[], progress: (done: number) => void = () => {}, get: Fetch = (u, i) => fetch(u, i)): Promise<Record<string, number>> {
  const byPrefix = new Map<string, { suffix: string; id: string }[]>()
  for (const i of items) {
    const password = passwordOf(i.payload)
    if (!password) continue
    const hash = Array.from(sha1(new TextEncoder().encode(password)), (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase()
    byPrefix.set(hash.slice(0, 5), [...(byPrefix.get(hash.slice(0, 5)) ?? []), { suffix: hash.slice(5), id: i.id }])
  }
  // Shuffled, so the order doesn't follow the vault's
  const all = [...byPrefix].map((e) => [crypto.getRandomValues(new Uint32Array(1))[0], e] as const).sort((a, b) => a[0] - b[0]).map((e) => e[1])
  const found: Record<string, number> = {}
  let next = 0, done = 0
  const worker = async () => {
    while (next < all.length) {
      const [prefix, wants] = all[next++]
      const r = await get(`https://api.pwnedpasswords.com/range/${prefix}`, { headers: { 'Add-Padding': 'true' }, referrerPolicy: 'no-referrer', credentials: 'omit' }).catch(() => null)
      if (!r?.ok) throw new Error('Couldn’t reach Have I Been Pwned. Try again in a moment.')
      for (const line of (await r.text()).split(/\r?\n/)) {
        const [suffix, count] = line.split(':')
        if (Number(count) > 0) for (const w of wants) if (w.suffix === suffix.toUpperCase()) found[w.id] = Math.max(found[w.id] ?? 0, Number(count))
      }
      progress(++done / all.length)
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  return found
}
