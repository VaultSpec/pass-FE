/**
 * An organisation's activity log (business plan B5; api.md "Activity"): entries in words, the CSV, and telling the
 * server what only this app sees. Plain functions and one class without React, so they can be tested alone.
 */
import type { OrgEvent, ReportedEvent } from './api'
import { orgRoleLabel } from './orgs'

/** Names this device can read. The server only has ids, because names are encrypted. */
export interface Names { vault: (id: string) => string | null; item: (id: string) => string | null }

const s = (v: unknown) => (typeof v === 'string' ? v : '')
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

const ROLE: Record<string, string> = { viewer: 'can view', editor: 'can edit', admin: 'can manage', manager: 'manager', member: 'member' }
const role = (v: unknown) => ROLE[s(v)] ?? s(v)
const article = (word: string) => `${/^[aeiou]/i.test(word) ? 'an' : 'a'} ${word}`
const orgRole = (v: unknown) => article(orgRoleLabel(s(v)).toLowerCase())
const PURPOSE: Record<string, string> = {
  reopen: 'open vaults', restore: 'give someone their vaults back', new_key: 'replace the recovery key', one_owner: 'stop asking a second owner',
}

/** What happened, to follow the name of who did it. Types this version doesn't know are shown as they are. */
export function describe(e: OrgEvent, names: Names): string {
  const d = e.detail, who = e.target_email ?? (s(d.email) || 'someone who deleted their account')
  const vault = d.vault ? names.vault(s(d.vault)) : null, v = vault ? `“${vault}”` : 'a vault you can’t open'
  const item = d.item ? names.item(s(d.item)) : null, i = item ? `“${item}”` : 'an item'
  const team = d.name ? `the team “${s(d.name)}”` : 'a team'
  switch (e.type) {
    case 'member.signed_in': return 'signed in'
    case 'member.accepted': return `accepted the invitation to join as ${orgRole(d.role)}`
    case 'member.confirmed': return `confirmed ${who} as ${orgRole(d.role)}`
    case 'member.role_changed': return `changed ${who} from ${orgRole(d.previous)} to ${orgRole(d.role)}`
    case 'member.removed': return d.deleted_account ? 'cleared a deleted account from the signed record' : `removed ${who}`
    case 'member.left': return 'left the organisation'
    case 'member.suspended': return `suspended ${who}`
    case 'member.unsuspended': return `let ${who} back in`
    case 'member.signed_out': return `signed ${who} out on every device`
    case 'member.account_deleted': return `${who} deleted their VaultSpec account`
    case 'member.started_again': return 'started again with new keys'
    case 'member.restored': return `gave ${who} back what they had`
    case 'member.offboarding': return `started offboarding ${who}`
    case 'invite.sent': return `invited ${s(d.email)} as ${orgRole(d.role)}`
    case 'invite.resent': return `sent ${s(d.email)} the invitation again`
    case 'invite.cancelled': return `cancelled the invitation to ${s(d.email)}`
    case 'invite.declined': return 'declined the invitation'
    case 'org.created': return 'created the organisation'
    case 'org.updated': return `changed the organisation’s ${Array.isArray(d.fields) ? d.fields.join(' and ') : 'settings'}`
    case 'org.policies_changed': return 'changed the policies'
    case 'org.frozen': return 'The organisation was left without an owner'
    case 'org.deletion_asked': return 'asked to delete the organisation'
    case 'org.deletion_stopped': return 'stopped the organisation’s deletion'
    case 'recovery.requested': return `asked to use the recovery key${PURPOSE[s(d.purpose)] ? `, to ${PURPOSE[s(d.purpose)]}` : ''}`
    case 'recovery.approved': return 'approved using the recovery key'
    case 'recovery.cancelled': return 'stopped a recovery request'
    case 'recovery.used': return 'used the recovery key'
    case 'recovery.finished': return 'finished a recovery'
    case 'recovery.key_changed': return 'replaced the recovery key'
    case 'team.created': return `made ${team}`
    case 'team.updated': return `changed ${team}`
    case 'team.removed': return `deleted ${team}`
    case 'team.key_changed': return `changed the key of ${team}`
    case 'team.member_added': return `added ${who} to ${team} as ${article(role(d.role))}`
    case 'team.member_role': return `made ${who} ${article(role(d.role))} of ${team}`
    case 'team.member_removed': return `removed ${who} from ${team}`
    case 'team.member_left': return `left ${team}`
    case 'vault.created': return d.kind === 'private' ? 'got their private work vault' : `made ${v}`
    case 'vault.deleted': return vault ? `deleted ${v}` : 'deleted a vault'
    case 'vault.member_added': return `shared ${v} with ${who}, who ${role(d.role)}`
    case 'vault.member_role': return `changed ${who}’s access to ${v}: ${role(d.role)}`
    case 'vault.member_removed': return `took ${v} away from ${who}`
    case 'vault.member_left': return `left ${v}`
    case 'vault.team_added': return `shared ${v} with ${team}, which ${role(d.role)}`
    case 'vault.team_role': return `changed what ${team} can do in ${v}: ${role(d.role)}`
    case 'vault.team_removed': return `took ${v} away from a team`
    case 'vault.key_changed': return `changed the key of ${v}`
    case 'vault.exported': return `exported ${v}`
    case 'item.viewed': return `looked at a secret in ${i} from ${v}`
    case 'item.copied': return `copied a secret from ${i} in ${v}`
    case 'item.filled': return `used ${i} from ${v}`
    case 'item.deleted': return `deleted an item from ${v}`
    case 'item.moved_out': return `moved an item out of ${v} to a vault outside the organisation`
    case 'item.link_created': return `made a link to ${i} from ${v}${d.named ? ', for named people' : ''}`
    case 'item.link_opened': return `A link by ${who} to ${i} from ${v} was opened`
    case 'item.link_revoked': return `ended a link to ${i} from ${v}`
    case 'file.downloaded': return `downloaded a file of ${i} from ${v}`
    case 'billing.subscribed': return `The plan started, with ${count(Number(d.seats), 'seat')}`
    case 'billing.seats_changed': return `changed the plan from ${count(Number(d.previous), 'seat')} to ${d.seats}`
    case 'billing.cancelled': return 'cancelled the plan'
    case 'billing.details_changed': return 'changed the invoice details'
    case 'billing.paid': return 'A payment was made'
    case 'billing.failed': return 'A payment failed'
    default: return e.type
  }
}

/** Entries nobody in particular did start with a whole sentence instead of a name. */
export const actorOf = (e: OrgEvent): string | null =>
  e.actor_id ? e.actor_email ?? 'Someone who deleted their account' : null

/** A spreadsheet would run a cell that starts with one of these as a formula. */
const cell = (v: string) => {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

export function activityCSV(events: OrgEvent[], names: Names): string {
  const rows = events.map((e) => [
    e.created_at, actorOf(e) ?? 'VaultSpec', describe(e, names), e.target_email ?? '',
    e.detail.vault ? names.vault(s(e.detail.vault)) ?? s(e.detail.vault) : '',
    e.detail.item ? names.item(s(e.detail.item)) ?? s(e.detail.item) : '',
    e.device ?? '', e.detail.reported ? 'app' : 'server', e.type,
  ])
  return [['time', 'who', 'what', 'about', 'vault', 'item', 'device', 'recorded by', 'type'], ...rows]
    .map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'
}

/** A day picked in a date field, as the moment it starts here; `after` gives the next one's. */
export function dayStart(day: string, after = 0): string {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, m - 1, d + after).toISOString()
}

const QUIET = 5 * 60_000, WAIT = 4_000, MOST = 200

/**
 * Tells organisations about copies, reveals and exports from their vaults. Doing the same thing to an item again within
 * five minutes counts once. It never holds anything up: what can't be sent now goes with the next report, and is lost
 * if the app closes first.
 */
export class Reporter {
  private waiting = new Map<string, ReportedEvent[]>()
  private last = new Map<string, number>()
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(private send: (org: string, events: ReportedEvent[]) => Promise<unknown>, private clock = Date.now) {}

  add(org: string, event: ReportedEvent) {
    const key = `${event.type}:${event.vault_id}:${event.item_id ?? ''}`, at = this.clock()
    if (event.item_id && at - (this.last.get(key) ?? -Infinity) < QUIET) return
    this.last.set(key, at)
    this.waiting.set(org, [...(this.waiting.get(org) ?? []), event])
    this.timer ??= setTimeout(() => void this.flush(), WAIT)
  }

  async flush() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const all = [...this.waiting]
    this.waiting.clear()
    for (const [org, events] of all) {
      try { await this.send(org, events.slice(0, MOST)) } catch (e) {
        // Refused for good (no longer in the organisation, say) is dropped; anything else waits for the next one
        const status = (e as { status?: number }).status ?? 0
        if (status && status < 500 && status !== 429) continue
        this.waiting.set(org, [...events, ...(this.waiting.get(org) ?? [])].slice(-MOST))
      }
    }
  }

  clear() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.waiting.clear()
    this.last.clear()
  }
}
