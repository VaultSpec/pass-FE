/** Sharing one item: what goes into the copy, and how long a link lasts. Without React, so it can be tested alone. */
import { totpsOf, typeOf } from './items'
import type { Payload } from './items'

export type Period = 'once' | '7' | '14' | '21' | 'custom'
export const PERIODS: { id: Period; label: string }[] = [
  { id: 'once', label: 'View once' }, { id: '7', label: '7 days' }, { id: '14', label: '2 weeks' }, { id: '21', label: '3 weeks' },
  { id: 'custom', label: 'Custom' },
]
export const MAX_DAYS = 90
/** A "view once" link nobody opens ends after this many days. */
export const ONCE_DAYS = 30
const DAY = 86_400_000

/** When a link ends. [date] (yyyy-mm-dd) is for a custom period, and lasts until the end of that day here. */
export function endOf(period: Period, date: string, now = Date.now()): { once: boolean; expiresAt: Date } {
  if (period !== 'custom') return { once: period === 'once', expiresAt: new Date(now + (period === 'once' ? ONCE_DAYS : Number(period)) * DAY) }
  const [y, m, d] = date.split('-').map(Number)
  return { once: false, expiresAt: new Date(Math.min(new Date(y, m - 1, d, 23, 59, 59).getTime(), now + MAX_DAYS * DAY)) }
}

export const dayText = (t: number | Date) => {
  const d = new Date(t)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Holds a one-time code setup key someone sharing may want to leave out. A code item is nothing without its own. */
export const asksAboutCodes = (p: Payload) => typeOf(p) !== 'one_time_code' && totpsOf(p).length > 0

/** The copy that goes into a link: no passkeys, files or favorite, and one-time codes only if asked. */
export function sharedCopy(p: Payload, codes: boolean): Payload {
  const { passkeys: _p, attachments: _a, favorite: _f, ...rest } = p
  if (codes || typeOf(p) === 'one_time_code') return rest as Payload
  const { totp: _t, ...plain } = rest
  if (p.fields) plain.fields = p.fields.filter((f) => f.kind !== 'totp')
  return plain as Payload
}

/** "a@x.com, b@y.com" (or on lines) as addresses; null if one of them isn't an address. */
export function emailsIn(text: string): string[] | null {
  const all = [...new Set(text.split(/[\s,;]+/).filter(Boolean).map((e) => e.toLowerCase()))]
  return all.every((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) ? all : null
}

/** "in 6 days", "in 5 hours", "today": how long a link has left. */
export function timeLeft(expiresAt: string, now = Date.now()): string {
  const ms = new Date(expiresAt).getTime() - now
  if (ms <= 0) return 'ended'
  const hours = Math.floor(ms / 3_600_000)
  if (hours < 1) return 'in less than an hour'
  if (hours < 24) return `in ${hours} hour${hours === 1 ? '' : 's'}`
  // Calendar days: one that ends on the 28th ends "in 7 days" all through the 21st
  const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0)
  const days = Math.max(1, Math.round((midnight(new Date(expiresAt).getTime()) - midnight(now)) / DAY))
  return `in ${days} day${days === 1 ? '' : 's'}`
}
