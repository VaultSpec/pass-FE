import { describe as group, expect, it, vi } from 'vitest'
import type { OrgEvent } from './api'
import { activityCSV, actorOf, dayStart, describe, Reporter } from './activity'

const names = { vault: (id: string) => (id === 'v1' ? 'Servers' : null), item: (id: string) => (id === 'i1' ? 'Root login' : null) }
const event = (type: string, detail: Record<string, unknown> = {}, more: Partial<OrgEvent> = {}): OrgEvent => ({
  id: 1, type, actor_id: 'a', actor_email: 'maya@example.com', target_id: null, target_email: null, detail, device: 'Chrome on Mac',
  created_at: '2026-12-20T10:00:00+00:00', ...more,
})
const said = (type: string, detail = {}, more = {}) => describe(event(type, detail, more), names)

group('the activity log in words', () => {
  it('names vaults and items only if this device can open them', () => {
    expect(said('item.copied', { vault: 'v1', item: 'i1', reported: true })).toBe('copied a secret from “Root login” in “Servers”')
    expect(said('item.copied', { vault: 'v2', item: 'i2' })).toBe('copied a secret from an item in a vault you can’t open')
    expect(said('vault.member_added', { vault: 'v1', role: 'editor' }, { target_email: 'ben@example.com' })).toBe('shared “Servers” with ben@example.com, who can edit')
  })
  it('uses the right article for a role', () => {
    expect(said('invite.sent', { email: 'x@example.com', role: 'admin' })).toBe('invited x@example.com as an admin')
    expect(said('member.role_changed', { role: 'member', previous: 'owner' }, { target_email: 'x@example.com' })).toBe('changed x@example.com from an owner to a member')
  })
  it('has words for everything the server records', () => {
    const types = ['member.signed_in', 'member.accepted', 'member.confirmed', 'member.role_changed', 'member.removed', 'member.left', 'member.suspended', 'member.unsuspended',
      'member.signed_out', 'member.account_deleted', 'member.started_again', 'member.restored', 'member.offboarding', 'invite.sent', 'invite.resent', 'invite.cancelled',
      'invite.declined', 'org.created', 'org.updated', 'org.policies_changed', 'org.frozen', 'org.deletion_asked', 'org.deletion_stopped', 'recovery.requested', 'recovery.approved', 'recovery.cancelled', 'recovery.used',
      'recovery.finished', 'recovery.key_changed', 'team.created', 'team.updated', 'team.removed', 'team.key_changed', 'team.member_added', 'team.member_role',
      'team.member_removed', 'team.member_left', 'vault.created', 'vault.deleted', 'vault.member_added', 'vault.member_role', 'vault.member_removed', 'vault.member_left',
      'vault.team_added', 'vault.team_role', 'vault.team_removed', 'vault.key_changed', 'vault.exported', 'item.viewed', 'item.copied', 'item.filled', 'item.deleted',
      'item.moved_out', 'item.link_created', 'item.link_opened', 'item.link_revoked', 'file.downloaded', 'billing.subscribed', 'billing.seats_changed', 'billing.cancelled', 'billing.details_changed', 'billing.paid', 'billing.failed']
    for (const t of types) { const words = said(t, { seats: 4, previous: 3 }); expect(words, t).not.toBe(t); expect(words, t).not.toMatch(/undefined|null|NaN/) }
    expect(said('something.new')).toBe('something.new')
  })
  it('says who, or nobody', () => {
    expect(actorOf(event('x'))).toBe('maya@example.com')
    expect(actorOf(event('x', {}, { actor_email: null }))).toBe('Someone who deleted their account')
    expect(actorOf(event('x', {}, { actor_id: null, actor_email: null }))).toBeNull()
  })
})

group('the CSV', () => {
  it('can’t run as a formula, and quotes what needs it', () => {
    const csv = activityCSV([event('team.created', { name: 'A "B", C' }, { device: '=HYPERLINK("http://evil")' }), event('item.viewed', { vault: 'v2', item: 'i1', reported: true })], names)
    const [head, first, second] = csv.trim().split('\r\n')
    expect(head).toBe('time,who,what,about,vault,item,device,recorded by,type')
    expect(first).toContain('"made the team “A ""B"", C”"')
    expect(first).toContain(`"'=HYPERLINK(""http://evil"")"`)
    expect(second).toContain(',v2,Root login,Chrome on Mac,app,item.viewed')
  })
  it('starts days at local midnight, also across a clock change', () => {
    expect(new Date(dayStart('2026-12-20')).toString()).toContain('00:00:00')
    expect(new Date(dayStart('2026-12-31', 1)).getDate()).toBe(1)
  })
})

group('reporting', () => {
  const view = (item: string) => ({ type: 'item.viewed' as const, vault_id: 'v1', item_id: item })
  it('counts the same thing once in five minutes, and sends together', async () => {
    let now = 0
    const send = vi.fn(async () => {}), r = new Reporter(send, () => now)
    r.add('o', view('a')); r.add('o', view('a')); r.add('o', view('b'))
    await r.flush()
    expect(send.mock.calls).toEqual([['o', [view('a'), view('b')]]])
    now = 4 * 60_000; r.add('o', view('a')); now = 6 * 60_000; r.add('o', view('a'))
    await r.flush()
    expect(send).toHaveBeenCalledTimes(2)
    await r.flush()
    expect(send).toHaveBeenCalledTimes(2)
  })
  it('keeps what couldn’t be sent, and drops what was refused', async () => {
    const answers: (Error & { status?: number } | null)[] = [Object.assign(new Error(), { status: 0 }), null, Object.assign(new Error(), { status: 404 })]
    const send = vi.fn(async () => { const e = answers.shift(); if (e) throw e }), r = new Reporter(send)
    r.add('o', view('a')); await r.flush()
    r.add('o', view('b')); await r.flush()
    expect(send.mock.calls[1]).toEqual(['o', [view('a'), view('b')]])
    r.add('o', view('c')); await r.flush(); await r.flush()
    expect(send).toHaveBeenCalledTimes(3)
    r.clear()
  })
})
