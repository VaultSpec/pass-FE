import { describe, expect, it } from 'vitest'
import type { Bill, Billing } from './api'
import { beforeTax, countries, daysLeft, isReadOnly, money, standing, STATES } from './billing'

const NOW = Date.parse('2026-12-20T12:00:00Z'), at = (days: number) => new Date(NOW + days * 86_400_000).toISOString()
const plan = (change: Partial<Billing>): Billing => ({
  enabled: true, can_change: true, state: 'trial', people: 3, seats: null, next_seats: null, prices: { INR: 29900, USD: 400 }, currency: null,
  ends_at: at(10), read_only_at: at(24), pay_url: null, details: null, bills: [], ...change,
})

describe('billing', () => {
  it('writes money the way people there do', () => {
    expect(money(29900, 'INR')).toBe('₹299')
    expect(money(12345650, 'INR')).toBe('₹1,23,456.50')
    expect(money(400, 'USD')).toBe('$4')
  })
  it('is read-only from the moment the server named', () => {
    expect(isReadOnly({ read_only_at: at(1) }, NOW)).toBe(false)
    expect(isReadOnly({ read_only_at: at(0) }, NOW)).toBe(true)
    expect(isReadOnly({ read_only_at: null }, NOW)).toBe(false)
    expect(isReadOnly({}, NOW)).toBe(false)
    expect(isReadOnly(undefined, NOW)).toBe(false)
  })
  it('says where things stand, and only nags when there’s something to do', () => {
    expect(standing(plan({}), NOW)).toMatchObject({ title: 'Free trial: 10 days left', urgent: false })
    expect(standing(plan({ ends_at: at(1) }), NOW)).toMatchObject({ title: 'Free trial: 1 day left', urgent: true })
    expect(standing(plan({ state: 'paying', read_only_at: null }), NOW)).toMatchObject({ title: 'Plan active', urgent: false })
    expect(standing(plan({ state: 'ended', ends_at: at(-1), read_only_at: at(13) }), NOW)).toMatchObject({ title: 'The free trial has ended', urgent: true })
    expect(standing(plan({ state: 'failed', ends_at: at(-20), read_only_at: at(-6) }), NOW).text).toContain('are read-only')
    expect(standing(plan({ state: 'ending', ends_at: at(20) }), NOW)).toMatchObject({ title: 'Plan cancelled', urgent: false })
    expect(daysLeft(at(-3), NOW)).toBe(0)
  })
  it('takes the tax out of an invoice', () => {
    expect(beforeTax({ total: 29900, taxes: [{ name: 'CGST', percent: 9, amount: 2281 }, { name: 'SGST', percent: 9, amount: 2281 }] } as Bill)).toBe(25338)
  })
  it('lists every state and country once', () => {
    expect(new Set(STATES.map(([c]) => c)).size).toBe(STATES.length)
    expect(STATES).toHaveLength(36)
    const codes = countries().map(([c]) => c)
    expect(new Set(codes).size).toBe(codes.length)
    expect(codes).toContain('IN')
  })
})
