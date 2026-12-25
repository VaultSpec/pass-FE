/**
 * Policies and the organisation recovery key (business plan B4; api.md "Policies", "Recovery"). Plain functions, so they
 * can be tested without a server; PassStore does the calls.
 */
import * as V from '../crypto/vsp'
import * as Org from '../crypto/org'
import type { LogEntry, OrgState } from '../crypto/org'
import type { NewRecoveryKeyBody, RecoveryVault, RemoteOrg } from './api'
import { advanceLog, recoveryBinding } from './orgs'
import type { Me, NewOrg } from './orgs'
import type { Person } from './sharing'

// ─── Policies ────────────────────────────────────────────────────────────────

export interface Policies {
  /** Enforced by the server. */
  two_step: boolean
  second_password: boolean
  min_app: 0 | 4
  create_vaults: 'admins' | 'everyone'
  move_out: 'admins' | 'everyone'
  two_owners: boolean
  /** Followed by the apps. */
  second_password_length: number
  auto_lock: number | null
  clear_clipboard: number | null
  export: boolean
  /** Unlock with a PIN in the desktop apps: not at all, only while the app is open, or also when it starts. Missing = allowed. */
  pin_unlock?: PinRule
}
export type PinRule = 'off' | 'while_open' | 'allowed'
export const NO_POLICIES: Policies = {
  two_step: false, second_password: false, min_app: 0, create_vaults: 'admins', move_out: 'everyone', two_owners: false,
  second_password_length: 12, auto_lock: null, clear_clipboard: null, export: true,
}
export const SECOND_PASSWORD_MIN = 10
/** Strictest first. */
const PIN_RULES: PinRule[] = ['off', 'while_open', 'allowed']

export interface AppRules { autoLock: number | null; clearClipboard: number | null; secondPasswordLength: number; noExport: string[]; pinUnlock: PinRule }

/** What this app follows. With several organisations, the strictest of each rule applies. */
export function appRules(orgs: Pick<RemoteOrg, 'id' | 'status' | 'policies'>[]): AppRules {
  const mine = orgs.filter((o) => o.status === 'active' && o.policies).map((o) => ({ id: o.id, p: { ...NO_POLICIES, ...o.policies } }))
  const least = (values: (number | null)[]) => values.reduce<number | null>((a, b) => (a == null ? b : b == null ? a : Math.min(a, b)), null)
  return {
    autoLock: least(mine.map(({ p }) => p.auto_lock)),
    clearClipboard: least(mine.map(({ p }) => p.clear_clipboard)),
    secondPasswordLength: Math.max(SECOND_PASSWORD_MIN, ...mine.filter(({ p }) => p.second_password).map(({ p }) => p.second_password_length)),
    noExport: mine.filter(({ p }) => !p.export).map(({ id }) => id),
    pinUnlock: PIN_RULES.find((r) => mine.some(({ p }) => (p.pin_unlock ?? 'allowed') === r)) ?? 'allowed',
  }
}

/** Minutes until the app locks: the person's own choice (0 is never), but no longer than the policy. */
export const lockAfter = (chosen: number, policy: number | null) => (policy == null ? chosen : chosen > 0 ? Math.min(chosen, policy) : policy)

const WITHHELD: Record<string, string> = {
  two_step: 'turn on two-step sign-in', second_password: 'set a second password', app: 'update VaultSpec Pass',
}
/** "turn on two-step sign-in and set a second password" */
export const withheldText = (why: string[]) => why.map((w) => WITHHELD[w] ?? 'update VaultSpec Pass').join(' and ')

// ─── The recovery key ────────────────────────────────────────────────────────

export interface Signer { userId: string; keys: V.PublicKeys }

/**
 * Everyone the signed record has ever named, with each of their keys. Someone who left may have signed the grant of the
 * vault being recovered. The record is replayed from entry 1 and must end where this device's checked copy does.
 */
export function everySigner(log: { entries: LogEntry[]; keys: Record<string, V.KeysJSON> }, orgId: string, trusted: OrgState): Signer[] {
  if (advanceLog(null, { ...log, entries: log.entries.slice(0, trusted.seq) }, orgId).head !== trusted.head) throw new Error('The organisation’s record changed. Sync and try again.')
  const keys = new Map(Object.values(log.keys).map((k) => V.keysFromJSON(k) as V.PublicKeys).map((k) => [Org.keyHash(k), k]))
  const found = new Map<string, Signer>()
  for (const e of log.entries.slice(0, trusted.seq)) {
    const [userId, hash] = e.type === 'create' ? [e.signer, e.args[1]] : e.type === 'member' ? [e.args[0], e.args[3]] : ['', '']
    const k = keys.get(hash)
    if (k) found.set(`${userId}:${hash}`, { userId, keys: k })
  }
  return [...found.values()]
}

const recoveryWrap = (orgId: string, vaultId: string, epoch: number, recoveryEpoch: number) =>
  ({ what: 'vault-key' as const, keyId: vaultId, epoch, kind: 'recovery' as const, recipientId: orgId, recipientEpoch: recoveryEpoch })

/**
 * A vault's key from its recovery copy. Someone the record names must have signed that copy: otherwise the server could
 * hand over a key it made up, and read whatever is saved with it.
 */
export async function openWithRecoveryKey(seed: Uint8Array, orgId: string, v: RecoveryVault, signers: Signer[]): Promise<Uint8Array> {
  const { wrapped, epoch, grant_signature } = v.recovery_key
  const key = await Org.unwrapKey(seed, wrapped, recoveryWrap(orgId, v.vault_id, v.key_epoch, epoch))
  const signed = signers.some((s) => V.verify(s.keys, Org.grantMessage({ orgId, vaultId: v.vault_id, epoch: v.key_epoch, kind: 'recovery',
    recipientId: orgId, recipientEpoch: epoch, role: 'recovery', signerId: s.userId }, key), grant_signature))
  if (!signed) throw new Error('Nobody in the signed record vouched for this key.')
  return key
}

/** The next recovery key (§8.4 `recovery`), and everything the old one opened wrapped for it. */
export async function newRecoveryKey(made: NewOrg, org: RemoteOrg, state: OrgState, me: Me, owners: Pick<Person, 'userId' | 'keyVersion' | 'keys'>[],
  vaults: { id: string; epoch: number; key: Uint8Array }[], teams: { id: string; seeds: Record<string, Uint8Array> }[]): Promise<NewRecoveryKeyBody> {
  const epoch = org.recovery_epoch + 1, xwing = V.xwingPublicKey(made.seed)
  const body: NewRecoveryKeyBody = {
    entry: Org.newEntry(me.priv, org.id, state, me.userId, 'recovery', [epoch, Org.xwingKeyHash(xwing)]),
    public: V.b64(xwing), kit: await Org.sealRecoveryKit(made.kitKey, made.seed, org.id, epoch), owners: {}, vaults: {}, teams: {},
  }
  for (const o of owners) body.owners[o.userId] = { key_version: o.keyVersion, wrapped: await Org.wrapKey(o.keys.xwing, made.seed, recoveryBinding(org.id, epoch, o)) }
  for (const v of vaults) {
    body.vaults[v.id] = {
      key_epoch: v.epoch, wrapped: await Org.wrapKey(xwing, v.key, recoveryWrap(org.id, v.id, v.epoch, epoch)),
      grant_signature: V.sign(me.priv, Org.grantMessage({ orgId: org.id, vaultId: v.id, epoch: v.epoch, kind: 'recovery', recipientId: org.id,
        recipientEpoch: epoch, role: 'recovery', signerId: me.userId }, v.key)),
    }
  }
  for (const t of teams) {
    body.teams[t.id] = {}
    for (const [e, seed] of Object.entries(t.seeds)) {
      body.teams[t.id][e] = await Org.wrapKey(xwing, seed, { what: 'team-key', keyId: t.id, epoch: Number(e), kind: 'recovery', recipientId: org.id, recipientEpoch: epoch })
    }
  }
  return body
}

/** The text of the kit an owner downloads or prints. */
export const kitFile = (name: string, orgId: string, by: string, kitText: string) =>
  `VaultSpec Pass organisation recovery kit\n\nOrganisation: ${name}\nOrganisation id: ${orgId}\nCreated by: ${by}\nCreated: ${new Date().toISOString().slice(0, 10)}\n\nRecovery key: ${kitText}\n\nThis key can open every vault that belongs to ${name}, including people's private work vaults.\nPrint it or keep it offline, somewhere only the organisation's owners can reach. VaultSpec doesn't have a copy.\n`
