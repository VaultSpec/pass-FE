/**
 * Organisations (business plan B2; api.md "Organisations", protocol.md §8). Plain functions, so they can be tested
 * without a server; PassStore does the calls.
 */
import * as V from '../crypto/vsp'
import * as Org from '../crypto/org'
import type { LogEntry, OrgRole, OrgState } from '../crypto/org'
import type { OrgVaultFields, RemoteOrg } from './api'
import { grant } from './sharing'
import type { OrgInfo, VaultInfo } from './store'
import { isReadOnly } from './billing'

export const ROLES: { role: OrgRole; label: string; hint: string }[] = [
  { role: 'owner', label: 'Owner', hint: 'Manages everyone and everything, and holds the recovery key' },
  { role: 'admin', label: 'Admin', hint: 'Invites and manages people, except owners and admins, and makes shared vaults' },
  { role: 'billing', label: 'Billing', hint: 'For the plan and invoices. Uses work vaults like a member' },
  { role: 'auditor', label: 'Auditor', hint: 'Sees people, invitations and activity, but changes nothing' },
  { role: 'member', label: 'Member', hint: 'Uses their private work vault and the vaults shared with them' },
]
export const orgRoleLabel = (role: string) => ROLES.find((r) => r.role === role)?.label ?? role

/** The log's rule (§8.4): owners manage everyone; admins manage billing, auditor and member. */
export const mayManage = (mine: OrgRole, theirs: OrgRole) =>
  mine === 'owner' || (mine === 'admin' && theirs !== 'owner' && theirs !== 'admin')
export const isManager = (role: OrgRole) => role === 'owner' || role === 'admin'
/** Who makes shared work vaults: owners and admins, and everyone if the organisation's policies say so. */
export const makesVaults = (o: OrgInfo) => !o.frozen && !o.problem && !o.withheld?.length && !isReadOnly(o) && (isManager(o.role) || o.policies?.create_vaults === 'everyone')
/** Roles the admin panel opens for. */
export const seesPanel = (role: OrgRole) => role !== 'member'
/** People, teams and the activity log; the billing role only sees the plan. */
export const seesPeople = (role: OrgRole) => isManager(role) || role === 'auditor'
export const seesBilling = (role: OrgRole) => isManager(role) || role === 'billing'

/** Personal vaults first, then each organisation's. */
export function vaultGroups(store: { vaults: VaultInfo[]; orgs: OrgInfo[] }): { org: OrgInfo | null; vaults: VaultInfo[] }[] {
  const work = store.orgs.map((org) => ({ org, vaults: store.vaults.filter((v) => v.orgId === org.id) })).filter((g) => g.vaults.length)
  return [{ org: null, vaults: store.vaults.filter((v) => !v.orgId) }, ...work]
}

// ─── The log ─────────────────────────────────────────────────────────────────

export class LogProblem extends Error {}

/**
 * Brings a trusted state up to the server's log. `known` is what this device last checked; with none, the whole log
 * is replayed and, if the invitation told us entry 1's hash, pinned to it. Throws rather than skip anything.
 */
export function advanceLog(known: OrgState | null, log: { entries: LogEntry[]; keys: Record<string, V.KeysJSON> }, orgId: string,
  firstHash?: string): OrgState {
  const keys = Object.values(log.keys).map((k): V.PublicKeys => V.keysFromJSON(k))
  let state = known
  if (!state) state = Org.verifyLog(log.entries, keys, firstHash ? { seq: 1, hash: firstHash } : undefined)
  else {
    const byHash = new Map(keys.map((k) => [Org.keyHash(k), k]))
    for (const e of log.entries) state = Org.applyEntry(state, e, byHash)
  }
  if (state.org !== orgId) throw new LogProblem('This log belongs to another organisation.')
  return state
}

/** The server says where its log ends; it must never be behind, or differ from, what this device already checked. */
export function checkHead(state: OrgState, org: Pick<RemoteOrg, 'log_seq' | 'log_head'>) {
  if (org.log_seq < state.seq || (org.log_seq === state.seq && org.log_head !== state.head)) {
    throw new LogProblem('The organisation’s record is older than the one this device already checked.')
  }
}

/** The recovery key to wrap vault keys for, checked against the log. */
export function recoveryKey(org: RemoteOrg, state: OrgState): { xwing: Uint8Array; epoch: number } {
  const xwing = org.recovery_public ? V.unb64(org.recovery_public) : null
  if (!xwing || !state.recovery || state.recovery.epoch !== org.recovery_epoch || Org.xwingKeyHash(xwing) !== state.recovery.key_hash) {
    throw new LogProblem('The organisation’s recovery key doesn’t match its signed record.')
  }
  return { xwing, epoch: org.recovery_epoch }
}

// ─── Creating ────────────────────────────────────────────────────────────────

export interface Me { userId: string; keyVersion: number; priv: V.PrivateKeys; pub: V.PublicKeys }

export interface NewOrg { id: string; seed: Uint8Array; kitKey: Uint8Array; kitText: string }

/** Made before anything is sent, so the owner saves the recovery kit first. */
export function prepareOrg(): NewOrg {
  const kitKey = V.random(32)
  return { id: V.uuid(), seed: V.random(32), kitKey, kitText: V.recoveryKeyToText(kitKey) }
}

export const recoveryBinding = (orgId: string, epoch: number, to: { userId: string; keyVersion: number }): Org.Binding =>
  ({ what: 'org-recovery-key', keyId: orgId, epoch, kind: 'user', recipientId: to.userId, recipientEpoch: to.keyVersion })

export async function createOrgBody(n: NewOrg, me: Me, name: string, logo: string | null) {
  const mine = Org.keyHash(me.pub), recovery = V.xwingPublicKey(n.seed)
  const first = Org.newEntry(me.priv, n.id, null, me.userId, 'create', [me.keyVersion, mine])
  const keys = new Map([[mine, me.pub]])
  const state = Org.applyEntry(null, first, keys)
  const second = Org.newEntry(me.priv, n.id, state, me.userId, 'recovery', [1, Org.xwingKeyHash(recovery)])
  return {
    state: Org.applyEntry(state, second, keys),
    body: {
      id: n.id, name: name.trim(), logo, log: [first, second], recovery_public: V.b64(recovery),
      recovery_wrapped: await Org.wrapKey(me.pub.xwing, n.seed, recoveryBinding(n.id, 1, me)),
      recovery_kit: await Org.sealRecoveryKit(n.kitKey, n.seed, n.id, 1),
    },
  }
}

export const vaultBinding = (vaultId: string, epoch: number, to: { userId: string; keyVersion: number }): Org.Binding =>
  ({ what: 'vault-key', keyId: vaultId, epoch, kind: 'user', recipientId: to.userId, recipientEpoch: to.keyVersion })

/** A new organisation vault: its key wrapped for its maker and for the recovery key, both grants signed. */
export async function orgVaultKeys(org: RemoteOrg, state: OrgState, me: Me, vaultId: string, key: Uint8Array, kind: 'shared' | 'private'):
  Promise<{ wrapped: V.WrappedKey; fields: OrgVaultFields }> {
  const recovery = recoveryKey(org, state)
  return {
    wrapped: await Org.wrapKey(me.pub.xwing, key, vaultBinding(vaultId, 1, me)),
    fields: {
      org_id: org.id, kind,
      grant_signature: V.sign(me.priv, Org.grantMessage(grant(vaultId, 1, me, 'admin', me.userId, org.id), key)),
      recovery_key: {
        wrapped: await Org.wrapKey(recovery.xwing, key,
          { what: 'vault-key', keyId: vaultId, epoch: 1, kind: 'recovery', recipientId: org.id, recipientEpoch: recovery.epoch }),
        epoch: recovery.epoch,
        grant_signature: V.sign(me.priv, Org.grantMessage({ orgId: org.id, vaultId, epoch: 1, kind: 'recovery', recipientId: org.id,
          recipientEpoch: recovery.epoch, role: 'recovery', signerId: me.userId }, key)),
      },
    },
  }
}

// ─── Inviting from a CSV ─────────────────────────────────────────────────────

export interface InviteRow { email: string; role: OrgRole }
export interface ParsedInvites { rows: InviteRow[]; problems: { line: number; text: string; reason: string }[] }

const EMAIL = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/

/** One CSV line; quoted fields may hold separators and doubled quotes. */
function cells(line: string, separator: string): string[] {
  const out: string[] = []
  let cell = '', quoted = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (quoted) {
      if (c !== '"') cell += c
      else if (line[i + 1] === '"') { cell += '"'; i++ } else quoted = false
    } else if (c === '"') quoted = true
    else if (c === separator) { out.push(cell); cell = '' } else cell += c
  }
  return [...out, cell].map((c) => c.trim())
}

/**
 * Emails to invite, from a CSV or a pasted list. With a header row, the "email" and "role" columns are used wherever
 * they are; without one, the first cell that looks like an email is, and a cell that names a role. No role: `fallback`.
 */
export function parseInvites(text: string, fallback: OrgRole = 'member'): ParsedInvites {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)
  const first = lines.find((l) => l.trim()) ?? ''
  const separator = [',', ';', '\t'].find((s) => first.includes(s)) ?? ','
  const rows: InviteRow[] = [], problems: ParsedInvites['problems'] = [], seen = new Set<string>()
  let emailAt = -1, roleAt = -1, started = false
  lines.forEach((raw, i) => {
    if (!raw.trim()) return
    const row = cells(raw, separator), lower = row.map((c) => c.toLowerCase())
    if (!started) {
      started = true
      const header = lower.findIndex((c) => /^(e-?mail|email address|e-mail address|work email)$/.test(c))
      if (header >= 0) { emailAt = header; roleAt = lower.indexOf('role'); return }
    }
    const problem = (reason: string) => problems.push({ line: i + 1, text: raw.trim().slice(0, 80), reason })
    const email = (emailAt >= 0 ? lower[emailAt] : lower.find((c) => EMAIL.test(c))) ?? ''
    if (!EMAIL.test(email)) return problem('No email address')
    if (seen.has(email)) return problem('Listed twice')
    const named = roleAt >= 0 ? lower[roleAt] : emailAt >= 0 ? '' : lower.find((c) => ROLES.some((r) => r.role === c))
    const role = named ? ROLES.find((r) => r.role === named)?.role : fallback
    if (!role) return problem(`Unknown role “${named}”`)
    seen.add(email)
    rows.push({ email, role })
  })
  return { rows, problems }
}

// ─── Work sites ──────────────────────────────────────────────────────────────

const hostOf = (url: string): string | null => {
  try { return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`).hostname.toLowerCase() } catch { return null }
}

/** The organisation a login belongs to: one of its domains (or a subdomain) is the site, or the username's domain. */
export function workSiteOrg<T extends { domains: string[] }>(orgs: T[], urls: string[], username = ''): T | null {
  const at = username.lastIndexOf('@')
  const hosts = [...urls.map((u) => u.trim()).filter(Boolean).map(hostOf), at > 0 ? username.slice(at + 1).trim().toLowerCase() : null]
    .filter((h): h is string => !!h)
  return orgs.find((o) => o.domains.some((d) => hosts.some((h) => h === d || h.endsWith(`.${d}`)))) ?? null
}

/** Cleans a typed work domain ("https://www.Acme.com/x" → "acme.com"); null if it isn't one. */
export function cleanDomain(text: string): string | null {
  const host = hostOf(text.trim().replace(/^@/, ''))?.replace(/^www\./, '')
  return host && /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host) ? host : null
}
