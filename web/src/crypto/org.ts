/**
 * Sharing and organisations (FE/spec/protocol.md §8, draft). Same steps as the reference in
 * BE/shared/vaultspec_shared/orgs.py; checked against FE/spec/org-vectors.json in org.test.ts.
 */
import { sha256 } from '@noble/hashes/sha2.js'
import * as V from './vsp'

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')

// ─── Field formats ───────────────────────────────────────────────────────────
// Signed messages and AADs join fields with ":", so a field may never contain one.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const NUMBER = /^[1-9][0-9]{0,8}$/
const HASH = /^[0-9a-f]{64}$/

function uuid(value: string): string {
  if (typeof value !== 'string' || !UUID.test(value)) throw new Error('Not a lowercase UUID')
  return value
}

function number(value: number): string {
  const text = String(value)
  if (!NUMBER.test(text)) throw new Error('Not a positive number')
  return text
}

// ─── Wrapped keys (§8.1) ─────────────────────────────────────────────────────

export type KeyType = 'vault-key' | 'team-key' | 'org-recovery-key'
export type RecipientKind = 'user' | 'team' | 'recovery'

/** What a wrapped key is, its version, and exactly which recipient key it was made for. */
export interface Binding {
  what: KeyType
  keyId: string
  epoch: number
  kind: RecipientKind
  recipientId: string
  recipientEpoch: number
}

const RECIPIENTS: Record<KeyType, RecipientKind[]> = {
  'vault-key': ['user', 'team', 'recovery'], 'team-key': ['user', 'recovery'], 'org-recovery-key': ['user'],
}

export function wrappedAAD(b: Binding): string {
  if (!RECIPIENTS[b.what]?.includes(b.kind)) throw new Error(`${b.what} can't be wrapped for ${b.kind}`)
  return `vsp:v1:${b.what}:${uuid(b.keyId)}:${number(b.epoch)}:${b.kind}:${uuid(b.recipientId)}:${number(b.recipientEpoch)}`
}

/** `recipientXwing` is a person's, a team's or the recovery key's public key. */
export async function wrapKey(recipientXwing: Uint8Array, key: Uint8Array, binding: Binding): Promise<V.WrappedKey> {
  const aad = wrappedAAD(binding)
  if (key.length !== 32) throw new Error('Keys are 32 bytes')
  const { ss, ct } = V.xwingEncapsulate(recipientXwing)
  const sealed = await V.seal(V.hkdf(ss, `vsp:v1:${binding.what}`), key, aad)
  return { v: V.VERSION, kem: V.b64(ct), n: sealed.n, c: sealed.c }
}

export async function unwrapKey(xwingSeed: Uint8Array, wrapped: V.WrappedKey, binding: Binding): Promise<Uint8Array> {
  const aad = wrappedAAD(binding)
  let ss: Uint8Array
  try {
    ss = V.xwingDecapsulate(xwingSeed, V.unb64(wrapped.kem))
  } catch {
    throw new V.DecryptionError('Could not decapsulate')
  }
  const key = await V.open(V.hkdf(ss, `vsp:v1:${binding.what}`), { v: wrapped.v, n: wrapped.n, c: wrapped.c }, aad)
  if (key.length !== 32) throw new V.DecryptionError('Wrong key size')
  return key
}

const kitAAD = (orgId: string, epoch: number) => `vsp:v1:org-recovery-kit:${uuid(orgId)}:${number(epoch)}`

/** The printed kit holds `kitKey` (as text, like a personal recovery key), never the recovery key itself. */
export const sealRecoveryKit = (kitKey: Uint8Array, recoverySeed: Uint8Array, orgId: string, epoch: number, nonce?: Uint8Array) =>
  V.seal(kitKey, recoverySeed, kitAAD(orgId, epoch), nonce)

export const openRecoveryKit = (kitKey: Uint8Array, envelope: V.Envelope, orgId: string, epoch: number) =>
  V.open(kitKey, envelope, kitAAD(orgId, epoch))

// ─── Items, version 2 (§8.2) ─────────────────────────────────────────────────

export interface ItemV2 { v: 2; e: number; k: { n: string; c: string }; n: string; c: string }

const itemKeyAAD = (vault: string, item: string, epoch: number) => `vsp:v2:item-key:${uuid(vault)}:${uuid(item)}:${number(epoch)}`
const itemAAD = (vault: string, item: string) => `vsp:v2:item:${uuid(vault)}:${uuid(item)}`

/** The item key is new on every save. Keys and nonces are parameters for test vectors only. */
export async function sealItem(vaultKey: Uint8Array, epoch: number, vault: string, item: string, plaintext: Uint8Array,
  itemKey = V.random(32), keyNonce?: Uint8Array, nonce?: Uint8Array): Promise<ItemV2> {
  const k = await V.seal(vaultKey, itemKey, itemKeyAAD(vault, item, epoch), keyNonce)
  const body = await V.seal(itemKey, plaintext, itemAAD(vault, item), nonce)
  return { v: 2, e: epoch, k: { n: k.n, c: k.c }, n: body.n, c: body.c }
}

async function openItemKey(vaultKey: Uint8Array, epoch: number, vault: string, item: string, data: ItemV2) {
  if (data.v !== 2 || data.e !== epoch) throw new V.DecryptionError('Wrong item version or vault key epoch')
  return V.open(vaultKey, { v: V.VERSION, ...data.k }, itemKeyAAD(vault, item, epoch))
}

/** Opens both formats. Version 1 items, sealed directly with the vault key, exist only at epoch 1. */
export async function openItem(vaultKey: Uint8Array, epoch: number, vault: string, item: string,
  data: V.Envelope | ItemV2): Promise<Uint8Array> {
  if (!('k' in data)) {
    if (epoch !== 1) throw new V.DecryptionError('A version 1 item after the vault key changed')
    return V.open(vaultKey, data, V.AAD.item(vault, item))
  }
  const key = await openItemKey(vaultKey, epoch, vault, item, data)
  return V.open(key, { v: V.VERSION, n: data.n, c: data.c }, itemAAD(vault, item))
}

/** The item under the vault's next key. Version 2 re-wraps the item key; version 1 is sealed again as 2. */
export async function rewrapItem(oldKey: Uint8Array, oldEpoch: number, newKey: Uint8Array, vault: string, item: string,
  data: V.Envelope | ItemV2, keyNonce?: Uint8Array): Promise<ItemV2> {
  if (!('k' in data)) {
    return sealItem(newKey, oldEpoch + 1, vault, item, await openItem(oldKey, oldEpoch, vault, item, data))
  }
  const key = await openItemKey(oldKey, oldEpoch, vault, item, data)
  const k = await V.seal(newKey, key, itemKeyAAD(vault, item, oldEpoch + 1), keyNonce)
  return { v: 2, e: oldEpoch + 1, k: { n: k.n, c: k.c }, n: data.n, c: data.c }
}

// ─── Grants (§8.3) ───────────────────────────────────────────────────────────

export type GrantRole = 'viewer' | 'editor' | 'admin' | 'recovery'

/** Reveals nothing about a random 32-byte key, but lets a recipient check they got the signed one. */
export const keyCommitment = (key: Uint8Array) => hex(V.hkdf(key, 'vsp:v1:key-commitment'))

export interface Grant {
  /** null for a vault that belongs to a person. */
  orgId: string | null
  vaultId: string
  epoch: number
  kind: RecipientKind
  recipientId: string
  recipientEpoch: number
  role: GrantRole
  signerId: string
}

export function grantMessage(g: Grant, vaultKey: Uint8Array): Uint8Array {
  const roleFits = g.kind === 'recovery' ? g.role === 'recovery' : ['viewer', 'editor', 'admin'].includes(g.role)
  if (!RECIPIENTS['vault-key'].includes(g.kind) || !roleFits) throw new Error('Bad recipient or role')
  return V.utf8(['vsp:v1:grant', g.orgId === null ? 'personal' : uuid(g.orgId), uuid(g.vaultId), number(g.epoch), g.kind,
    uuid(g.recipientId), number(g.recipientEpoch), g.role, keyCommitment(vaultKey), uuid(g.signerId)].join(':'))
}

// ─── Organisation log (§8.4) ─────────────────────────────────────────────────

export type OrgRole = 'owner' | 'admin' | 'billing' | 'auditor' | 'member'
export type TeamRole = 'member' | 'manager'
export type EntryType = 'create' | 'member' | 'remove' | 'team' | 'team-member' | 'team-remove' | 'recovery'

const ORG_ROLES = ['owner', 'admin', 'billing', 'auditor', 'member']
const ADMIN_MANAGES = ['billing', 'auditor', 'member']
const TEAM_ROLES = ['member', 'manager', 'none']
export const GENESIS = '0'.repeat(64)

type Field = 'uuid' | 'number' | 'hash' | 'org_role' | 'team_role'
const ENTRY_ARGS = new Map<string, Field[]>([
  ['create', ['number', 'hash']],
  ['member', ['uuid', 'org_role', 'number', 'hash']],
  ['remove', ['uuid']],
  ['team', ['uuid', 'number', 'hash']],
  ['team-member', ['uuid', 'uuid', 'team_role']],
  ['team-remove', ['uuid']],
  ['recovery', ['number', 'hash']],
])

export interface LogEntry {
  v: number
  org: string
  seq: number
  prev: string
  signer: string
  type: string
  args: string[]
  sig: V.Signature
}

export interface OrgState {
  org: string
  seq: number
  head: string
  members: Record<string, { role: OrgRole; key_version: number; key_hash: string }>
  teams: Record<string, { epoch: number; key_hash: string; stale: boolean; members: Record<string, TeamRole> }>
  removed_teams: string[]
  recovery: { epoch: number; key_hash: string; stale: boolean } | null
}

export type OrgLogCode = 'unsupported' | 'invalid' | 'chain' | 'signature' | 'forbidden' | 'rollback'

/** Clients must stop at one of these, never skip the entry. */
export class OrgLogError extends Error {
  readonly code: OrgLogCode
  constructor(code: OrgLogCode, message: string) {
    super(message)
    this.code = code
  }
}

export const keyHash = (k: V.PublicKeys) => hex(sha256(V.encodedPublic(k)))
/** The same for a team's or the recovery key, which have only an X-Wing key. */
export const xwingKeyHash = (xwing: Uint8Array) => hex(sha256(xwing))

function checkFormat(e: Omit<LogEntry, 'sig'>) {
  const fields = ENTRY_ARGS.get(e.type)
  if (e.v !== V.VERSION || !fields) throw new OrgLogError('unsupported', 'Made by a newer version')
  if (e.args.length !== fields.length || !UUID.test(e.org) || !UUID.test(e.signer) || !HASH.test(e.prev)
    || !NUMBER.test(String(e.seq))) throw new OrgLogError('invalid', 'Badly formed entry')
  const patterns: Partial<Record<Field, RegExp>> = { uuid: UUID, number: NUMBER, hash: HASH }
  fields.forEach((f, i) => {
    if (patterns[f] && !patterns[f].test(e.args[i])) throw new OrgLogError('invalid', 'Badly formed field')
  })
  fields.forEach((f, i) => {
    if ((f === 'org_role' && !ORG_ROLES.includes(e.args[i])) || (f === 'team_role' && !TEAM_ROLES.includes(e.args[i]))) {
      throw new OrgLogError('unsupported', 'Unknown role')
    }
  })
}

const entryMessage = (e: Omit<LogEntry, 'sig'>) =>
  V.utf8(['vsp:v1:org-log', e.org, String(e.seq), e.prev, e.signer, e.type, ...e.args].join(':'))

/** Leaves the signature out: ML-DSA signatures of one message differ each time. */
export const entryHash = (e: Omit<LogEntry, 'sig'>) => hex(sha256(entryMessage(e)))

/** The next signed entry after `state` (null to create the organisation). */
export function newEntry(priv: V.PrivateKeys, org: string, state: OrgState | null, signer: string, type: EntryType,
  args: (string | number)[]): LogEntry {
  const entry = { v: V.VERSION, org, seq: state ? state.seq + 1 : 1, prev: state ? state.head : GENESIS, signer, type, args: args.map(String) }
  checkFormat(entry)
  return { ...entry, sig: V.sign(priv, entryMessage(entry)) }
}

const forbid = (when: boolean, message: string) => { if (when) throw new OrgLogError('forbidden', message) }
const invalid = (when: boolean, message: string) => { if (when) throw new OrgLogError('invalid', message) }

/** Ids come from the log, so never look them up through an object's prototype. */
const get = <T>(record: Record<string, T>, id: string): T | undefined => Object.hasOwn(record, id) ? record[id] : undefined

/**
 * Checks one entry against the state before it and returns the state after it. `keys` maps keyHash to the public
 * keys the server supplied; they're trusted only because their hash is in the log. The order of checks is part of
 * the protocol: format, chain, signer, signature, then the rules for the entry's type.
 */
export function applyEntry(before: OrgState | null, e: LogEntry, keys: Map<string, V.PublicKeys>): OrgState {
  checkFormat(e)
  let signerHash: string
  if (!before) {
    if (e.type !== 'create' || e.seq !== 1 || e.prev !== GENESIS) throw new OrgLogError('chain', 'Must start with create')
    signerHash = e.args[1]
  } else {
    if (e.org !== before.org || e.seq !== before.seq + 1 || e.prev !== before.head) {
      throw new OrgLogError('chain', "Doesn't follow the previous entry")
    }
    const signer = get(before.members, e.signer)
    if (!signer) throw new OrgLogError('forbidden', "Signed by someone who isn't a member")
    signerHash = signer.key_hash
  }
  const pub = keys.get(signerHash)
  if (!pub || keyHash(pub) !== signerHash || !V.verify(pub, entryMessage(e), e.sig)) {
    throw new OrgLogError('signature', "The signature doesn't verify")
  }
  let state: OrgState
  if (!before) {
    state = {
      org: e.org, seq: 1, head: '', removed_teams: [], teams: {}, recovery: null,
      members: { [e.signer]: { role: 'owner', key_version: Number(e.args[0]), key_hash: e.args[1] } },
    }
  } else {
    state = structuredClone(before)
    invalid(e.type === 'create', 'Already created')
    applyRules(state, e.type as EntryType, e.args, e.signer)
  }
  state.seq = e.seq
  state.head = entryHash(e)
  return state
}

function applyRules(state: OrgState, type: EntryType, args: string[], signer: string) {
  const { members, teams } = state
  const signerRole = members[signer].role
  const isAdmin = signerRole === 'owner' || signerRole === 'admin'
  const mayManage = (role: string) => signerRole === 'owner' || (signerRole === 'admin' && ADMIN_MANAGES.includes(role))
  const lastOwner = () => Object.values(members).filter((m) => m.role === 'owner').length === 1
  const dropFromTeam = (team: OrgState['teams'][string], user: string) => {
    if (get(team.members, user)) { delete team.members[user]; team.stale = true }
  }

  switch (type) {
    case 'member': {
      const [user, role, versionText, hash] = args
      const version = Number(versionText), current = get(members, user)
      const sameKeys = current?.key_hash === hash
      const ownNewKeys = !!current && signer === user && role === current.role && !sameKeys
      if (!ownNewKeys) forbid(!mayManage(role) || (!!current && !mayManage(current.role)), "Can't manage that role")
      if (current) {
        invalid(sameKeys && (version !== current.key_version || role === current.role), 'Changes nothing')
        invalid(!sameKeys && version <= current.key_version, 'The key version must go up')
        if (current.role === 'owner' && role !== 'owner') {
          forbid(lastOwner(), 'The last owner')
          if (state.recovery) state.recovery.stale = true
        }
      }
      members[user] = { role: role as OrgRole, key_version: version, key_hash: hash }
      break
    }
    case 'remove': {
      const current = get(members, args[0])
      if (!current) throw new OrgLogError('invalid', 'Not a member')
      forbid(signer !== args[0] && !mayManage(current.role), "Can't manage that role")
      if (current.role === 'owner') {
        forbid(lastOwner(), 'The last owner')
        if (state.recovery) state.recovery.stale = true
      }
      delete members[args[0]]
      for (const team of Object.values(teams)) dropFromTeam(team, args[0])
      break
    }
    case 'team': {
      const [id, epochText, hash] = args
      const current = get(teams, id)
      forbid(!isAdmin && !(current && get(current.members, signer) === 'manager'), "Can't change this team's key")
      invalid(state.removed_teams.includes(id), 'That team was removed')
      invalid(Number(epochText) !== (current ? current.epoch + 1 : 1), 'The key version must go up by one')
      invalid(current?.key_hash === hash, "The key didn't change")
      teams[id] = { epoch: Number(epochText), key_hash: hash, stale: false, members: current?.members ?? {} }
      break
    }
    case 'team-member': {
      const [id, user, role] = args
      const team = get(teams, id)
      if (!team || !get(members, user)) throw new OrgLogError('invalid', 'No such team or member')
      const current = get(team.members, user) ?? 'none'
      const manages = get(team.members, signer) === 'manager' && current !== 'manager' && role !== 'manager'
      forbid(!isAdmin && !manages && !(signer === user && role === 'none'), "Can't change this team's members")
      invalid(role === current, 'Changes nothing')
      if (role === 'none') dropFromTeam(team, user)
      else team.members[user] = role as TeamRole
      break
    }
    case 'team-remove':
      forbid(!isAdmin, "Can't remove teams")
      invalid(!get(teams, args[0]), 'No such team')
      delete teams[args[0]]
      state.removed_teams = [...state.removed_teams, args[0]].sort()
      break
    case 'recovery': {
      const epoch = Number(args[0]), current = state.recovery
      forbid(signerRole !== 'owner', 'Only owners set the recovery key')
      invalid(epoch !== (current ? current.epoch + 1 : 1), 'The key version must go up by one')
      invalid(current?.key_hash === args[1], "The key didn't change")
      state.recovery = { epoch, key_hash: args[1], stale: false }
    }
  }
}

/**
 * Replays the whole log. `pin` is an entry this device already trusts: the last one it saw, or entry 1 from the
 * invite. A log that is shorter, or differs there, is a rollback or a fork.
 */
export function verifyLog(entries: LogEntry[], keys: V.PublicKeys[], pin?: { seq: number; hash: string }): OrgState {
  const byHash = new Map(keys.map((k) => [keyHash(k), k]))
  let state: OrgState | null = null
  let pinned = !pin
  for (const entry of entries) {
    state = applyEntry(state, entry, byHash)
    if (pin && state.seq === pin.seq) {
      if (state.head !== pin.hash) throw new OrgLogError('rollback', 'Not the log this device trusted')
      pinned = true
    }
  }
  if (!state) throw new OrgLogError('chain', 'The log is empty')
  if (!pinned) throw new OrgLogError('rollback', 'Older than the log this device trusted')
  return state
}
