/**
 * The signed-in state: session, keys, decrypted vaults and items. Mirrors Store/PassStore.swift.
 *
 * Kept in this browser: the Pass refresh token, the Cloud refresh token and the account's sealed key material,
 * so a reload asks only for the password. "Remember this device" keeps them in localStorage (every tab, across
 * restarts); without it they go to sessionStorage and are forgotten when the tab closes. The password, masterKey, accountKey,
 * private keys, vault keys and item contents live only in memory and are dropped on lock.
 */
import { useSyncExternalStore } from 'react'
import * as V from '../crypto/vsp'
import * as Org from '../crypto/org'
import { argon2 } from '../crypto/kdf'
import { ApiError, cloud, downloadBlob, PassClient, uploadBlob } from './api'
import type { Account, InviteResult, MemberRole, MyOrgInvite, OrgDashboard, OrgInvite, OrgPerson, RemoteInvite, RemoteOrg, RemoteItem, RemoteVault, Session, TotpMethod, TotpSetup, TwoFactorState } from './api'
import * as Orgs from './orgs'
import { checkGrant, grant, person } from './sharing'
import type { GrantStatus, KeyPins, Person } from './sharing'
import type { Attachment, Payload } from './items'

export type Role = RemoteVault['role']

export interface VaultInfo {
  id: string
  name: string
  icon: string
  role: Role
  key: Uint8Array
  /** The vault key's version (protocol §8.1). */
  epoch: number
  canEdit: boolean
  canRename: boolean
  /** Admins and the owner add, change and remove members. */
  canShare: boolean
  isOwner: boolean
  /** Who gave you access; null for your own vaults. */
  addedBy: string | null
  /** Invited people who now have Pass and are waiting for you to share the key. */
  invitesReady: number
  /** The organisation it belongs to; null for personal vaults. */
  orgId: string | null
  /** Someone's private work vault, or one shared inside the organisation; null for personal vaults. */
  kind: 'shared' | 'private' | null
  canDelete: boolean
  canLeave: boolean
  /** What the key was unwrapped from: a new wrapped key (a key change, B3) means unwrapping again. */
  wrapped: string
}

/** An organisation you're in. `problem`: its signed record didn't check out, so nothing that relies on it is allowed. */
export interface OrgInfo extends RemoteOrg { problem: string | null }

export interface OrgMemberView extends OrgPerson {
  isMe: boolean
  /** Their keys are the ones the signed record names; null for people not confirmed yet. */
  verified: boolean | null
}

export interface MemberView {
  userId: string
  email: string
  role: Role
  isMe: boolean
  addedByEmail: string | null
  /** null while their keys couldn't be fetched. */
  person: Person | null
  /** Whether whoever added them signed this role for this key. The owner has no grant. */
  grant: GrantStatus | 'owner'
}

export interface Members { members: MemberView[]; invites: RemoteInvite[] }

export interface Item {
  id: string
  vaultId: string
  version: number
  updatedAt: string
  payload: Payload
  /** The vault key version it was opened with; a key change re-opens it. */
  epoch?: number
}

export interface NewFile { id: string; name: string; mime: string; data: Uint8Array }

export type Phase =
  | { name: 'signIn' }
  | { name: 'verify'; email: string; totp: boolean }
  | { name: 'approve'; email: string; number: number; requestId: string; pollToken: string; expiresAt: string }
  | { name: 'recoveryKit'; recoveryKey: string }
  | { name: 'unlock'; mode: Account['unlock_mode']; previous: boolean }
  | { name: 'unlocked' }

interface Saved { email: string; refreshToken: string; cloudRefresh?: string; account: Account }

const SAVED_KEY = 'vsp.web.session'
const SELECTED_KEY = 'vsp.web.selectedVault'
const REMEMBER_KEY = 'vsp.web.remember'
/** Generated passwords, sealed with a key derived from the account key: this browser only, readable only while unlocked. */
const GENERATED_KEY = (userId: string) => `vsp.web.generated.${userId}`
const GENERATED_AAD = 'vsp:web:generated-passwords'
const PINS_AAD = 'vsp:web:key-pins'
const PINS_KEY = (userId: string) => `vsp.web.pins.${userId}`
/** The last state of each organisation's log this device checked, sealed like the key pins. */
const ORGS_AAD = 'vsp:web:org-logs'
const ORGS_KEY = (userId: string) => `vsp.web.orgs.${userId}`
type OrgPins = Record<string, { first?: string; state?: Org.OrgState }>
const GENERATED_MAX = 50
const GENERATED_DAYS = 30

/** A password the generator made, kept so it isn't lost before it's saved to an item. */
export interface GeneratedPassword { id: string; value: string; at: number }
export const AUTO_LOCK_KEY = 'vsp.web.autoLock'

/** The synchronous key–value storage the store keeps its saved state in (`Storage` in a page). */
export type KeyValue = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/**
 * What the store needs from where it runs. A page uses localStorage, sessionStorage and the Argon2 worker; the browser
 * extension's background passes its own storage and Argon2, since a service worker has neither.
 */
export interface StoreHost {
  /** Kept across restarts ("Remember this device"). */
  local: KeyValue | null
  /** Forgotten when the browser (or, in a page, the tab) closes. */
  session: KeyValue | null
  argon2: V.Argon2
  /** Called with a listener for "signed out in another tab"; pages pass window's storage event. */
  onSignedOutElsewhere?: (fn: () => void) => void
  /** The Pass session's device name. */
  deviceName?: string
}

function pageStorage(which: 'localStorage' | 'sessionStorage'): KeyValue | null {
  try { return typeof window !== 'undefined' ? window[which] : null } catch { return null }
}

function browserHost(): StoreHost {
  return {
    local: pageStorage('localStorage'),
    session: pageStorage('sessionStorage'),
    argon2,
    onSignedOutElsewhere: (fn) => {
      if (typeof window === 'undefined') return
      window.addEventListener('storage', (e) => { if (e.key === SAVED_KEY && e.newValue == null) fn() })
    },
  }
}

function load<T>(area: KeyValue | null, key: string): T | null {
  try { const s = area?.getItem(key); return s ? JSON.parse(s) as T : null } catch { return null }
}
function store(area: KeyValue | null, key: string, value: unknown) {
  try { if (value == null) area?.removeItem(key); else area?.setItem(key, JSON.stringify(value)) } catch { /* private mode */ }
}

function loadSaved(host: StoreHost): { saved: Saved; remembered: boolean } | null {
  try {
    const local = host.local?.getItem(SAVED_KEY)
    if (local) return { saved: JSON.parse(local) as Saved, remembered: true }
    const tab = host.session?.getItem(SAVED_KEY)
    if (tab) return { saved: JSON.parse(tab) as Saved, remembered: false }
  } catch { /* private mode */ }
  return null
}
function saveSaved(host: StoreHost, value: Saved | null, remember: boolean) {
  try {
    host.local?.removeItem(SAVED_KEY)
    host.session?.removeItem(SAVED_KEY)
    if (value) (remember ? host.local : host.session)?.setItem(SAVED_KEY, JSON.stringify(value))
  } catch { /* private mode */ }
}

export class Failure extends Error {}

const KEY_CHANGED = 'This vault’s key changed on another device. Update VaultSpec Pass, then try again.'

/** Version 1 items are sealed with the vault key; version 2 items (protocol §8.2) carry their own key. */
async function openItem(vault: VaultInfo, id: string, data: V.Envelope | Org.ItemV2): Promise<Payload> {
  if (data.v === 2) {
    const d = data as Org.ItemV2
    if (d.e !== vault.epoch) throw new Error('sealed with another key version')
    return JSON.parse(V.fromUtf8(await Org.openItem(vault.key, d.e, vault.id, id, d))) as Payload
  }
  return V.decryptJSON<Payload>(vault.key, data as V.Envelope, V.AAD.item(vault.id, id))
}

/** Writing version 2 items waits until B3; until then a vault whose key changed can only be read here. */
async function sealItem(vault: VaultInfo, id: string, payload: Payload): Promise<V.Envelope> {
  if (vault.epoch !== 1) throw new Failure(KEY_CHANGED)
  return V.encryptJSON(vault.key, payload, V.AAD.item(vault.id, id))
}

export class PassStore {
  phase: Phase = { name: 'signIn' }
  email = ''
  account: Account | null = null
  vaults: VaultInfo[] = []
  items: Item[] = []
  /** Organisations you're in, including while you wait to be confirmed or are suspended. */
  orgs: OrgInfo[] = []
  /** Organisations inviting you. */
  orgInvites: MyOrgInvite[] = []
  /** Newest first. Empty while locked. */
  generated: GeneratedPassword[] = []
  selectedVault: string | null
  syncing = false
  syncError: string | null = null
  fingerprint = ''
  /** "Remember this device" on the sign-in screen; on by default. */
  remember: boolean

  private api: PassClient
  private host: StoreHost
  private accountKey: Uint8Array | null = null
  private privateKeys: V.PrivateKeys | null = null
  private remoteVaults = new Map<string, RemoteVault>()
  private remoteItems = new Map<string, RemoteItem>()
  private revision = 0
  private pending: {
    password?: string
    cloudAccess?: string
    signUp?: V.NewAccount
    session?: Session
    recovery?: { authKey: string; accountKey: Uint8Array }
  } = {}
  private cloudRefresh: string | null = null
  private listeners = new Set<() => void>()
  private version = 0

  constructor(host: StoreHost = browserHost()) {
    this.host = host
    this.api = new PassClient(host.deviceName)
    this.selectedVault = load<string>(host.local, SELECTED_KEY)
    this.remember = load<boolean>(host.local, REMEMBER_KEY) ?? true
    this.api.onTokens = (refresh) => this.persist({ refreshToken: refresh })
    this.api.onSignedOut = () => this.forget()
    // Tabs share one rotating refresh token, so always refresh with the newest one any tab has stored
    this.api.latestRefresh = () => {
      const s = loadSaved(this.host)?.saved
      return s?.refreshToken && s.account?.user_id === this.account?.user_id ? s.refreshToken : null
    }
    const found = loadSaved(host)
    const saved = found?.saved
    if (found) this.remember = found.remembered
    if (saved?.account && saved.refreshToken) {
      this.email = saved.email
      this.account = saved.account
      this.cloudRefresh = saved.cloudRefresh ?? null
      this.api.refreshToken = saved.refreshToken
      this.phase = { name: 'unlock', mode: saved.account.unlock_mode, previous: false }
    }
    // Signed out in another tab: sign out here too
    host.onSignedOutElsewhere?.(() => { if (this.remember && this.phase.name !== 'signIn') this.forget() })
  }

  // ─── Subscription ──────────────────────────────────────────────────────────

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => this.listeners.delete(fn) }
  getVersion = () => this.version
  private changed() { this.version++; this.listeners.forEach((fn) => fn()) }

  private persist(patch: Partial<Saved>) {
    const next = { ...(loadSaved(this.host)?.saved ?? {}), ...patch } as Saved
    if (next.account && next.refreshToken) saveSaved(this.host, next, this.remember)
  }

  // ─── Sign in ───────────────────────────────────────────────────────────────

  /** Whether this browser keeps the session after the tab closes. */
  setRemember(remember: boolean) {
    this.remember = remember
    store(this.host.local, REMEMBER_KEY, remember)
    this.changed()
  }

  /** Password first; then approval on the user's phone if they have one set up, or a code. */
  async signIn(email: string, password: string) {
    const result = await cloud.login(email.trim(), password, true)
    this.pending = { password }
    this.email = email.trim()
    this.phase = result.status === 'approval_pending'
      ? { name: 'approve', email: this.email, number: result.number, requestId: result.requestId, pollToken: result.pollToken, expiresAt: result.expiresAt }
      : { name: 'verify', email: this.email, totp: result.status === 'totp_required' }
    this.changed()
  }

  /** Sends a fresh request to the phone. */
  async requestApprovalAgain() {
    const password = this.pending.password
    if (!password) return this.backToSignIn()
    await this.signIn(this.email, password)
  }

  /** From the approval screen: an emailed or authenticator code instead. */
  async useCodeInstead() {
    const password = this.pending.password
    if (!password) return this.backToSignIn()
    const result = await cloud.login(this.email, password)
    this.phase = { name: 'verify', email: this.email, totp: result.status === 'totp_required' }
    this.changed()
  }

  /** Asks whether the phone has answered. True once signed in; throws if it was denied or expired. */
  async checkApproval(): Promise<boolean> {
    const phase = this.phase
    const password = this.pending.password
    if (phase.name !== 'approve' || !password) return false
    const result = await cloud.approval(phase.requestId, phase.pollToken)
    if (result.status !== 'approved') return false
    await this.finishSignIn(result, password)
    return true
  }

  async createCloudAccount(email: string, password: string) {
    await cloud.register(email.trim(), password)
    this.pending = { password }
    this.email = email.trim()
    this.phase = { name: 'verify', email: this.email, totp: false }
    this.changed()
  }

  async resendCode() {
    if (this.pending.password) await cloud.login(this.email, this.pending.password)
  }

  backToSignIn() {
    this.pending = {}
    this.phase = { name: 'signIn' }
    this.changed()
  }

  async verify(code: string) {
    const password = this.pending.password
    if (!password) return this.backToSignIn()
    await this.finishSignIn(await cloud.verify(this.email, password, code.trim()), password)
  }

  /** After the second step: a Pass session, then the vault. */
  private async finishSignIn(tokens: { accessToken: string; refreshToken: string }, password: string) {
    this.cloudRefresh = tokens.refreshToken
    const result = await this.api.signIn(tokens.accessToken)
    this.email = result.email
    if (!result.session) {
      const created = await V.createAccount(password, this.host.argon2)
      this.pending = { password, signUp: created, cloudAccess: tokens.accessToken }
      this.phase = { name: 'recoveryKit', recoveryKey: V.recoveryKeyToText(created.recoveryKey) }
      return this.changed()
    }
    this.adopt(result.session)
    if (result.session.account.unlock_mode === 'second_password') {
      this.phase = { name: 'unlock', mode: 'second_password', previous: false }
      this.pending = {}
      return this.changed()
    }
    try {
      await this.openAccount(password)
    } catch {
      // The account password was reset by email since the vault was last sealed with it
      this.phase = { name: 'unlock', mode: 'account', previous: true }
      this.pending = {}
      return this.changed()
    }
    this.pending = {}
    await this.ready()
  }

  async finishSignUp() {
    const { signUp, cloudAccess } = this.pending
    if (!signUp || !cloudAccess) return this.backToSignIn()
    let access = cloudAccess
    if (this.cloudRefresh) {
      try {
        const t = await cloud.refresh(this.cloudRefresh)
        this.cloudRefresh = t.refreshToken
        access = t.accessToken
      } catch { /* the original token may still be valid */ }
    }
    const session = await this.api.setup(access, signUp.registration)
    this.adopt(session)
    this.accountKey = signUp.accountKey
    this.privateKeys = signUp.privateKeys
    this.fingerprint = V.fingerprint(V.publicKeysOf(signUp.privateKeys))
    this.pending = {}
    await this.ready()
  }

  private adopt(session: Session) {
    this.account = session.account
    this.api.adopt(session)
    saveSaved(this.host, {
      email: session.account.email, refreshToken: session.refresh_token,
      cloudRefresh: this.cloudRefresh ?? undefined, account: session.account,
    } satisfies Saved, this.remember)
  }

  private async masterKey(password: string, account = this.account!) {
    return this.host.argon2(V.normalizePassword(password), V.unb64(account.salt), account.kdf)
  }

  private async openAccount(password: string) {
    const account = this.account!
    const master = await this.masterKey(password)
    const accountKey = await V.open(V.deriveEncKey(master), account.account_key_password, V.AAD.accountKeyPassword)
    const json = await V.decryptJSON<V.KeysJSON>(accountKey, account.private_keys, V.AAD.privateKeys)
    this.accountKey = accountKey
    this.privateKeys = V.keysFromJSON(json)
    this.fingerprint = V.fingerprint(V.publicKeysOf(this.privateKeys))
  }

  /** Unlock screen: the password `unlock_mode` names. */
  async unlock(password: string) {
    try {
      await this.openAccount(password)
    } catch {
      throw new Failure(this.account?.unlock_mode === 'second_password'
        ? 'That second password isn’t right.'
        : 'That password doesn’t open this vault.')
    }
    await this.ready()
  }

  /**
   * Forgot the password that unlocks the vault, with no device where it's open: the recovery key opens the
   * vault's recovery slot, and Pass emails a code to the account's address. Finish with [recoverFinish].
   */
  async recoverStart(recoveryKeyText: string) {
    let key: Uint8Array
    try {
      key = V.recoveryKeyFromText(recoveryKeyText)
    } catch {
      throw new Failure('That isn’t a recovery key. Check it and try again.')
    }
    const authKey = V.b64(V.deriveRecoveryAuthKey(key))
    let slot: V.Envelope
    try {
      slot = (await this.api.recoverStart(this.account?.email ?? this.email, authKey)).account_key_recovery
    } catch (e) {
      if (e instanceof ApiError && e.code === 'invalid_credentials') throw new Failure('That recovery key doesn’t match this account.')
      throw e
    }
    const accountKey = await V.open(key, slot, V.AAD.accountKeyRecovery)
    this.pending = { ...this.pending, recovery: { authKey, accountKey } }
  }

  /**
   * The emailed code and a new unlock password: a new second password, or the account password (checked with
   * VaultSpec Cloud first). Signs out every other device and opens the vault here.
   */
  async recoverFinish(code: string, password: string, unlockMode: Account['unlock_mode']) {
    const recovery = this.pending.recovery
    if (!recovery) throw new Failure('Start again with your recovery key.')
    if (unlockMode === 'account') {
      try {
        await cloud.verifyPassword(await this.cloudAccess(), password)
      } catch {
        throw new Failure('Your account password isn’t right.')
      }
    }
    const creds = await V.newCredentials(password, recovery.accountKey, this.host.argon2)
    const session = await this.api.recoverFinish({
      email: this.account?.email ?? this.email, recovery_auth_key: recovery.authKey, code: code.trim(), new: creds, unlock_mode: unlockMode,
    })
    this.adopt(session)
    const json = await V.decryptJSON<V.KeysJSON>(recovery.accountKey, session.account.private_keys, V.AAD.privateKeys)
    this.accountKey = recovery.accountKey
    this.privateKeys = V.keysFromJSON(json)
    this.fingerprint = V.fingerprint(V.publicKeysOf(this.privateKeys))
    this.pending = {}
    await this.ready()
  }

  /**
   * Unlock with the account key itself, as VaultSpec Pass on this computer hands it to the browser extension after
   * Touch ID (or the computer's password) there. Only for the account that's signed in here.
   */
  async unlockWithAccountKey(accountKey: Uint8Array) {
    const account = this.account
    if (!account || this.phase.name !== 'unlock') throw new Failure('Sign in first.')
    try {
      const json = await V.decryptJSON<V.KeysJSON>(accountKey, account.private_keys, V.AAD.privateKeys)
      this.accountKey = accountKey
      this.privateKeys = V.keysFromJSON(json)
      this.fingerprint = V.fingerprint(V.publicKeysOf(this.privateKeys))
    } catch {
      throw new Failure('That key doesn’t open this account.')
    }
    await this.ready()
  }

  private async ready() {
    this.phase = { name: 'unlocked' }
    await this.loadGenerated()
    this.changed()
    await this.sync()
    if (!this.syncError && this.vaults.length === 0) {
      try { await this.createVault('Personal', 'personal') } catch { /* shown on next sync */ }
    }
  }

  lock() {
    this.generated = []
    this.accountKey = null
    this.privateKeys = null
    this.vaults = []
    this.items = []
    this.remoteItems.clear()
    this.remoteVaults.clear()
    this.pins = null
    this.orgs = []
    this.orgInvites = []
    this.orgPins = null
    this.keyCache.clear()
    this.revision = 0
    this.pending = {}
    if (this.account) this.phase = { name: 'unlock', mode: this.account.unlock_mode, previous: false }
    this.changed()
  }

  async signOut() {
    try { await this.api.logout() } catch { /* signed out locally anyway */ }
    this.forget()
  }

  private forget() {
    saveSaved(this.host, null, this.remember)
    if (this.account) try { this.host.local?.removeItem(GENERATED_KEY(this.account.user_id)) } catch { /* storage blocked */ }
    this.lock()
    this.account = null
    this.cloudRefresh = null
    this.cloudToken = null
    this.api.access = null
    this.api.refreshToken = null
    this.phase = { name: 'signIn' }
    this.changed()
  }

  // ─── Generated passwords ─────────────────────────────────────────────────────

  private generatedKey() { return V.hkdf(this.accountKey!, GENERATED_AAD) }

  private async loadGenerated() {
    this.generated = []
    if (!this.account || !this.accountKey) return
    try {
      const raw = this.host.local?.getItem(GENERATED_KEY(this.account.user_id))
      if (!raw) return
      const list = await V.decryptJSON<GeneratedPassword[]>(this.generatedKey(), JSON.parse(raw), GENERATED_AAD)
      const since = Date.now() - GENERATED_DAYS * 86_400_000
      this.generated = list.filter((g) => g.at > since).slice(0, GENERATED_MAX)
    } catch { /* unreadable or from another key: start again */ }
  }

  private async saveGenerated() {
    if (!this.account || !this.accountKey) return
    const key = GENERATED_KEY(this.account.user_id)
    try {
      if (!this.generated.length) { this.host.local?.removeItem(key); return }
      const sealed = await V.seal(this.generatedKey(), V.utf8(JSON.stringify(this.generated)), GENERATED_AAD)
      this.host.local?.setItem(key, JSON.stringify(sealed))
    } catch { /* storage blocked: the list still lasts until the tab closes */ }
  }

  /** Adds a password the generator made; the same password again just moves to the top. */
  async rememberGenerated(value: string) {
    if (!value || !this.accountKey) return
    const rest = this.generated.filter((g) => g.value !== value)
    this.generated = [{ id: crypto.randomUUID(), value, at: Date.now() }, ...rest].slice(0, GENERATED_MAX)
    this.changed()
    await this.saveGenerated()
  }

  async forgetGenerated(id?: string) {
    this.generated = id ? this.generated.filter((g) => g.id !== id) : []
    this.changed()
    await this.saveGenerated()
  }

  /** The item that holds this password, if one does. */
  itemWithPassword(value: string): Item | undefined {
    return this.items.find((i) => Object.values(i.payload).includes(value) || i.payload.fields?.some((f) => f.value === value))
  }

  /** "Not you?" on the unlock screen. */
  switchAccount() { void this.signOut() }

  // ─── Sync ──────────────────────────────────────────────────────────────────

  private running: Promise<void> | null = null

  /** Syncs, or waits for the sync already running. */
  sync(): Promise<void> {
    this.running ??= this.runSync().finally(() => { this.running = null })
    return this.running
  }

  /** After a change: a sync already running may have asked the server before it, so wait and sync again. */
  private async syncAfterChange() {
    await this.running
    await this.sync()
  }

  private async runSync() {
    if (this.phase.name !== 'unlocked') return
    this.syncing = true
    this.changed()
    try {
      const r = await this.api.sync(this.revision)
      if (r.full) { this.remoteVaults.clear(); this.remoteItems.clear() }
      for (const v of r.vaults) {
        if (v.deleted) {
          this.remoteVaults.delete(v.id)
          for (const [id, it] of this.remoteItems) if (it.vault_id === v.id) this.remoteItems.delete(id)
        } else this.remoteVaults.set(v.id, v)
      }
      for (const it of r.items) {
        if (it.deleted) this.remoteItems.delete(it.id)
        else this.remoteItems.set(it.id, it)
      }
      this.revision = r.revision
      this.syncError = null
      await this.checkOrgs(r.orgs ?? [])
      await this.rebuild()
      // Neither may hold up or fail the vault itself
      this.orgInvites = await this.api.myOrgInvites().catch(() => this.orgInvites)
      await this.makePrivateVaults()
    } catch (e) {
      this.syncError = (e as Error).message
    } finally {
      this.syncing = false
      this.changed()
    }
  }

  private async rebuild() {
    const priv = this.privateKeys, account = this.account
    if (!priv || !account) return
    const known = new Map(this.vaults.map((v) => [v.id, v]))
    const vaults: VaultInfo[] = []
    for (const rv of this.remoteVaults.values()) {
      try {
        // Reuse a key only if it came from the same wrapped key: when a vault's key changes (B3), unwrap again
        const wrapped = `${rv.key_epoch ?? 1}:${rv.wrapped_key!.kem}:${rv.wrapped_key!.c}`
        const cached = known.get(rv.id)
        const key = cached?.wrapped === wrapped ? cached.key : rv.org_id
          ? await Org.unwrapKey(priv.xwing, rv.wrapped_key!, Orgs.vaultBinding(rv.id, rv.key_epoch ?? 1, { userId: account.user_id, keyVersion: account.key_version }))
          : await V.unwrapVaultKey(priv, rv.wrapped_key!, rv.id, account.user_id)
        const meta = rv.metadata ? await V.decryptJSON<{ name?: string; icon?: string }>(key, rv.metadata, V.AAD.vault(rv.id)) : {}
        const manager = rv.role === 'owner' || rv.role === 'admin'
        const org = rv.org_id ? this.org(rv.org_id) : null, isPrivate = rv.kind === 'private'
        vaults.push({
          id: rv.id, key, epoch: rv.key_epoch ?? 1, role: rv.role, name: meta.name?.trim() || 'Vault', icon: meta.icon ?? '',
          canEdit: rv.role !== 'viewer', canRename: manager, canShare: manager && !isPrivate, isOwner: rv.role === 'owner',
          orgId: rv.org_id ?? null, kind: rv.kind ?? null, canLeave: rv.role !== 'owner' && !isPrivate,
          canDelete: rv.org_id ? !isPrivate && manager && !!org && Orgs.isManager(org.role) : rv.role === 'owner',
          addedBy: rv.role === 'owner' ? null : rv.added_by ?? null, invitesReady: manager ? rv.invites_ready ?? 0 : 0, wrapped,
        })
      } catch { /* a vault we can't open is skipped */ }
    }
    // Personal vaults first, yours before others'; then each organisation's, your private work vault before shared ones
    const place = (v: VaultInfo) => v.orgId ? `1${this.org(v.orgId)?.name ?? ''}${v.orgId}${v.kind === 'private' ? 0 : 1}` : `0${v.isOwner ? 0 : 1}`
    vaults.sort((a, b) => place(a).localeCompare(place(b)) || a.name.localeCompare(b.name))
    const byId = new Map(vaults.map((v) => [v.id, v]))
    const previous = new Map(this.items.map((i) => [i.id, i]))
    const items: Item[] = []
    await Promise.all([...this.remoteItems.values()].map(async (ri) => {
      const vault = byId.get(ri.vault_id)
      if (!vault || !ri.data) return
      const prev = previous.get(ri.id)
      if (prev && prev.version === ri.version && prev.vaultId === ri.vault_id && prev.epoch === vault.epoch) { items.push(prev); return }
      try {
        const payload = await openItem(vault, ri.id, ri.data)
        items.push({ id: ri.id, vaultId: ri.vault_id, version: ri.version, updatedAt: ri.updated_at, payload, epoch: vault.epoch })
      } catch { /* skipped */ }
    }))
    this.vaults = vaults
    this.items = items
    if (this.selectedVault && !byId.has(this.selectedVault)) this.selectVault(null)
  }

  selectVault(id: string | null) {
    this.selectedVault = id
    store(this.host.local, SELECTED_KEY, id)
    this.changed()
  }

  get visibleItems() {
    return this.selectedVault ? this.items.filter((i) => i.vaultId === this.selectedVault) : this.items
  }

  vault(id: string) { return this.vaults.find((v) => v.id === id) }

  // ─── Vaults ────────────────────────────────────────────────────────────────

  /** A personal vault, or with `orgId` a vault of that organisation (its owners and admins make shared ones). */
  async createVault(name: string, icon = 'vault', orgId: string | null = null, kind: 'shared' | 'private' = 'shared'): Promise<string> {
    const priv = this.privateKeys, account = this.account
    if (!priv || !account) throw new Failure('Unlock first.')
    const id = V.uuid()
    const key = V.random(32)
    const metadata = await V.encryptJSON(key, { name: name.trim() || 'Vault', icon }, V.AAD.vault(id))
    if (orgId) {
      const { org, state } = this.checkedOrg(orgId)
      const { wrapped, fields } = await Orgs.orgVaultKeys(org, state, this.me(), id, key, kind)
      const rv = await this.api.createVault(id, metadata, wrapped, fields)
      this.remoteVaults.set(id, { ...rv, metadata, wrapped_key: wrapped, role: 'admin', deleted: false, key_epoch: 1,
        org_id: orgId, kind, added_by: account.user_id, grant_signature: fields.grant_signature })
    } else {
      const wrapped = await V.wrapVaultKey(V.unb64(account.public_keys.xwing), key, id, account.user_id)
      const rv = await this.api.createVault(id, metadata, wrapped)
      this.remoteVaults.set(id, { ...rv, metadata, wrapped_key: wrapped, role: 'owner', deleted: false, key_epoch: 1 })
    }
    await this.rebuild()
    this.changed()
    return id
  }

  async updateVault(vault: VaultInfo, name: string, icon: string) {
    const metadata = await V.encryptJSON(vault.key, { name: name.trim() || 'Vault', icon }, V.AAD.vault(vault.id))
    await this.api.updateVault(vault.id, metadata)
    const rv = this.remoteVaults.get(vault.id)
    if (rv) this.remoteVaults.set(vault.id, { ...rv, metadata })
    await this.rebuild()
    this.changed()
  }

  async deleteVault(vault: VaultInfo) {
    if (vault.isOwner && this.vaults.filter((v) => v.isOwner && v.id !== vault.id).length === 0) {
      throw new Failure('Keep at least one vault of your own. Create another before deleting this one.')
    }
    await this.api.deleteVault(vault.id)
    this.remoteVaults.delete(vault.id)
    for (const [id, it] of this.remoteItems) if (it.vault_id === vault.id) this.remoteItems.delete(id)
    if (this.selectedVault === vault.id) this.selectVault(null)
    await this.rebuild()
    this.changed()
  }

  // ─── Sharing (api.md "Sharing") ────────────────────────────────────────────

  private pins: KeyPins | null = null
  private keyCache = new Map<string, Promise<Person>>()

  /** This device's memory of everyone's keys, sealed with the account key so it can't be swapped quietly. */
  private async loadPins(): Promise<KeyPins> {
    if (this.pins) return this.pins
    const raw = this.account ? this.host.local?.getItem(PINS_KEY(this.account.user_id)) : null
    try {
      this.pins = raw ? await V.decryptJSON<KeyPins>(V.hkdf(this.accountKey!, PINS_AAD), JSON.parse(raw), PINS_AAD) : {}
    } catch { this.pins = {} }
    return this.pins
  }

  private async pin(p: Person) {
    const pins = await this.loadPins()
    pins[p.userId] = { hash: p.keyHash, email: p.email }
    const sealed = await V.encryptJSON(V.hkdf(this.accountKey!, PINS_AAD), pins, PINS_AAD)
    try { this.host.local?.setItem(PINS_KEY(this.account!.user_id), JSON.stringify(sealed)) } catch { /* storage blocked */ }
    this.keyCache.delete(p.userId)
  }

  /** Someone's keys, checked; cached for this session. */
  private keysOf(userId: string): Promise<Person> {
    let found = this.keyCache.get(userId)
    if (!found) {
      found = (async () => person(await this.api.userKeys(userId), await this.loadPins()))()
      found.catch(() => this.keyCache.delete(userId))
      this.keyCache.set(userId, found)
    }
    return found
  }

  /** Your own fingerprint, to read out when someone compares. */
  get myFingerprint() { return this.fingerprint }

  /** Finds someone to share with. null: no Pass account uses that email, so offer an invitation. */
  async findPerson(email: string): Promise<Person | null> {
    try {
      const found = person(await this.api.lookup(email.trim()), await this.loadPins())
      if (found.userId === this.account?.user_id) throw new Failure('That’s you. Enter someone else’s email.')
      return found
    } catch (e) {
      if (e instanceof ApiError && e.code === 'not_found') return null
      throw e
    }
  }

  async members(vault: VaultInfo): Promise<Members> {
    const r = await this.api.members(vault.id)
    const emails = new Map(r.members.map((m) => [m.user_id, m.email]))
    const members = await Promise.all(r.members.map(async (m): Promise<MemberView> => {
      const found = await this.keysOf(m.user_id).catch(() => null)
      let status: MemberView['grant'] = 'owner'
      if (m.role !== 'owner') {
        const signer = await this.keysOf(m.added_by).catch(() => null)
        status = !signer || !found ? 'unverified' : checkGrant(m.grant_signature, signer.keys, vault.key,
          { orgId: vault.orgId, vaultId: vault.id, epoch: vault.epoch, kind: 'user', recipientId: m.user_id, role: m.role, signerId: m.added_by },
          found.keyVersion)
      }
      return {
        userId: m.user_id, email: m.email, role: m.role, isMe: m.user_id === this.account?.user_id,
        addedByEmail: m.role === 'owner' ? null : emails.get(m.added_by) ?? null, person: found, grant: status,
      }
    }))
    return { members, invites: r.invites }
  }

  /**
   * Shares the vault: wraps its key for their checked X-Wing key and signs the grant. A key that changed since
   * this device last saw it needs `keyChecked` (they compared fingerprints) first.
   */
  async share(vault: VaultInfo, to: Person, role: MemberRole, keyChecked = false) {
    const priv = this.privateKeys, account = this.account
    if (!priv || !account) throw new Failure('Unlock first.')
    if (!vault.canShare) throw new Failure('Only the vault’s owner and admins can share it.')
    // Inside an organisation the signed record says which keys are theirs; outside, this device's memory does
    if (vault.orgId) this.checkInLog(vault.orgId, to)
    else if (to.keyStatus === 'changed' && !keyChecked) throw new Failure('Their key changed. Compare fingerprints before sharing.')
    const wrapped = vault.orgId
      ? await Org.wrapKey(to.keys.xwing, vault.key, Orgs.vaultBinding(vault.id, vault.epoch, to))
      : await V.wrapVaultKey(to.keys.xwing, vault.key, vault.id, to.userId)
    const signature = V.sign(priv, Org.grantMessage(grant(vault.id, vault.epoch, to, role, account.user_id, vault.orgId), vault.key))
    try {
      await this.api.addMember(vault.id, { user_id: to.userId, role, wrapped_key: wrapped, grant_signature: signature })
    } catch (e) {
      if (e instanceof ApiError && e.code === 'exists') throw new Failure(`${to.email} already has access.`)
      throw e
    }
    await this.pin(to)
    await this.sync()
  }

  async changeRole(vault: VaultInfo, member: MemberView, role: MemberRole) {
    const priv = this.privateKeys, account = this.account
    if (!priv || !account) throw new Failure('Unlock first.')
    const to = member.person ?? await this.keysOf(member.userId)
    const signature = V.sign(priv, Org.grantMessage(grant(vault.id, vault.epoch, to, role, account.user_id, vault.orgId), vault.key))
    await this.api.updateMember(vault.id, member.userId, role, signature)
    await this.sync()
  }

  /** The server stops sending them the vault; their apps delete it on the next sync. */
  async removeMember(vault: VaultInfo, member: MemberView) {
    await this.api.removeMember(vault.id, member.userId)
    await this.sync()
  }

  /** Leaves a vault someone shared with you. It's deleted from this device at once. */
  async leave(vault: VaultInfo) {
    if (vault.isOwner) throw new Failure('You own this vault. Delete it instead.')
    if (!vault.canLeave) throw new Failure('Your private work vault stays with you while you’re in the organisation.')
    await this.api.removeMember(vault.id, this.account!.user_id)
    this.remoteVaults.delete(vault.id)
    for (const [id, it] of this.remoteItems) if (it.vault_id === vault.id) this.remoteItems.delete(id)
    if (this.selectedVault === vault.id) this.selectVault(null)
    await this.rebuild()
    this.changed()
  }

  async invite(vault: VaultInfo, email: string, role: MemberRole) {
    try {
      return await this.api.invite(vault.id, email.trim(), role)
    } catch (e) {
      if (e instanceof ApiError && e.code === 'exists') throw new Failure('They already use VaultSpec Pass. Share with them directly.')
      throw e
    }
  }

  async cancelInvite(vault: VaultInfo, invite: RemoteInvite) { await this.api.cancelInvite(vault.id, invite.id) }

  /** Someone you invited set up Pass: fetch their keys so you can compare fingerprints and share. */
  async invitedPerson(invite: RemoteInvite): Promise<Person> {
    if (!invite.user_id) throw new Failure('They haven’t set up VaultSpec Pass yet.')
    return this.keysOf(invite.user_id)
  }

  /** Checks the grant that gave you a shared vault: who signed it, for this key and your role. */
  async myGrant(vault: VaultInfo): Promise<{ by: Person | null; status: GrantStatus }> {
    const rv = this.remoteVaults.get(vault.id)
    if (!rv || vault.isOwner || !rv.added_by) return { by: null, status: 'unverified' }
    const by = await this.keysOf(rv.added_by).catch(() => null)
    if (!by) return { by: null, status: 'unverified' }
    return {
      by,
      status: checkGrant(rv.grant_signature, by.keys, vault.key,
        { orgId: vault.orgId, vaultId: vault.id, epoch: vault.epoch, kind: 'user', recipientId: this.account!.user_id, role: vault.role, signerId: rv.added_by },
        this.account!.key_version),
    }
  }

  /** You compared fingerprints with them and they match: remember this key. */
  async trust(p: Person) { await this.pin(p) }

  // ─── Organisations (api.md "Organisations", protocol §8.4) ─────────────────

  private orgPins: OrgPins | null = null

  org(id: string) { return this.orgs.find((o) => o.id === id) }

  private me(): Orgs.Me {
    const priv = this.privateKeys, account = this.account
    if (!priv || !account) throw new Failure('Unlock first.')
    return { userId: account.user_id, keyVersion: account.key_version, priv, pub: V.publicKeysOf(priv) }
  }

  private async loadOrgPins(): Promise<OrgPins> {
    if (this.orgPins) return this.orgPins
    const raw = this.account ? this.host.local?.getItem(ORGS_KEY(this.account.user_id)) : null
    try {
      this.orgPins = raw ? await V.decryptJSON<OrgPins>(V.hkdf(this.accountKey!, ORGS_AAD), JSON.parse(raw), ORGS_AAD) : {}
    } catch { this.orgPins = {} }
    return this.orgPins
  }

  private async pinOrg(orgId: string, pin: OrgPins[string]) {
    const pins = await this.loadOrgPins(), account = this.account
    if (!this.accountKey || !account) return
    pins[orgId] = { ...pins[orgId], ...pin }
    const sealed = await V.encryptJSON(V.hkdf(this.accountKey, ORGS_AAD), pins, ORGS_AAD)
    try { this.host.local?.setItem(ORGS_KEY(account.user_id), JSON.stringify(sealed)) } catch { /* storage blocked */ }
  }

  /** Checks each organisation's signed record up to where the server says it ends. Never throws: problems are shown. */
  private async checkOrgs(remote: RemoteOrg[]) {
    this.orgs = await Promise.all(remote.filter((o) => o.status !== 'removed').map(async (o): Promise<OrgInfo> => {
      if (o.status !== 'active') return { ...o, problem: null }
      try {
        await this.advanceOrg(o)
        return { ...o, problem: null }
      } catch (e) {
        // Offline or a server error isn't evidence of anything; a record that fails its checks is
        if (e instanceof ApiError) return { ...o, problem: 'Its signed record couldn’t be checked. Sync to try again.' }
        return { ...o, problem: e instanceof Org.OrgLogError && e.code === 'unsupported'
          ? 'Update VaultSpec Pass to use this organisation.'
          : 'Its signed record doesn’t check out. Don’t use it until you’ve asked an owner and VaultSpec support.' }
      }
    }))
  }

  private async advanceOrg(o: RemoteOrg): Promise<Org.OrgState> {
    const pin = (await this.loadOrgPins())[o.id] ?? {}
    let state = pin.state ?? null
    if (state) Orgs.checkHead(state, o)
    if (!state || o.log_seq > state.seq) {
      state = Orgs.advanceLog(state, await this.api.orgLog(o.id, state?.seq ?? 0), o.id, pin.first)
      const mine = state.members[this.account!.user_id]
      if (mine && mine.key_hash !== Org.keyHash(this.me().pub)) throw new Orgs.LogProblem('It names other keys as yours.')
      // It may have grown since the sync answered, but never be shorter than that answer said
      if (state.seq < o.log_seq || (state.seq === o.log_seq && state.head !== o.log_head)) throw new Orgs.LogProblem('Part of it is missing.')
      await this.pinOrg(o.id, { state })
    }
    return state
  }

  /** An organisation and its checked record, or a reason it can't be used. */
  private checkedOrg(orgId: string): { org: OrgInfo; state: Org.OrgState } {
    const org = this.org(orgId), state = this.orgPins?.[orgId]?.state
    if (!org || org.status !== 'active') throw new Failure('You don’t have access to this organisation.')
    if (org.problem || !state) throw new Failure(org.problem ?? 'Its signed record hasn’t been checked yet. Sync and try again.')
    return { org, state }
  }

  private checkInLog(orgId: string, p: Person) {
    const entry = this.checkedOrg(orgId).state.members[p.userId]
    if (!entry) throw new Failure(`${p.email} isn’t confirmed in the organisation yet.`)
    if (entry.key_hash !== p.keyHash) throw new Failure(`${p.email}’s key isn’t the one the organisation confirmed. Don’t share with them until an admin has checked.`)
  }

  /** Every active member gets a private work vault; whichever of their devices syncs first makes it. */
  private async makePrivateVaults() {
    for (const o of this.orgs) {
      if (o.status !== 'active' || o.frozen || o.problem) continue
      if ([...this.remoteVaults.values()].some((v) => v.org_id === o.id && v.kind === 'private')) continue
      try { await this.createVault('Private', 'work', o.id, 'private') } catch { /* another device made it; the next sync brings it */ }
    }
  }

  prepareOrg() { return Orgs.prepareOrg() }

  /** Creates the organisation whose recovery kit the owner just saved. */
  async createOrg(prepared: Orgs.NewOrg, name: string, logo: string | null) {
    const { state, body } = await Orgs.createOrgBody(prepared, this.me(), name, logo)
    await this.api.createOrg(body)
    await this.pinOrg(prepared.id, { state })
    await this.syncAfterChange()
  }

  async updateOrg(orgId: string, change: { name?: string; logo?: string | null; domains?: string[] }) {
    const { logo, ...rest } = change
    await this.api.updateOrg(orgId, { ...rest, ...(logo === null ? { remove_logo: true } : logo ? { logo } : {}) })
    await this.syncAfterChange()
  }

  /** `firstHash`: from the emailed link. It must name the same organisation record the server shows. */
  async acceptOrgInvite(invite: MyOrgInvite, firstHash?: string) {
    if (firstHash && firstHash !== invite.log_hash) {
      throw new Failure('This invitation doesn’t match the link you were sent. Ask whoever invited you for a new one.')
    }
    await this.loadOrgPins()
    await this.pinOrg(invite.org_id, { first: invite.log_hash })
    await this.api.answerOrgInvite(invite.id, 'accept')
    await this.syncAfterChange()
  }

  async declineOrgInvite(invite: MyOrgInvite) {
    await this.api.answerOrgInvite(invite.id, 'decline')
    this.orgInvites = this.orgInvites.filter((i) => i.id !== invite.id)
    this.changed()
  }

  orgDashboard(orgId: string): Promise<OrgDashboard> { return this.api.orgDashboard(orgId) }
  orgInvitesOf(orgId: string): Promise<OrgInvite[]> { return this.api.orgInvites(orgId) }

  async orgPeople(orgId: string): Promise<OrgMemberView[]> {
    const people = await this.api.orgPeople(orgId), state = this.orgPins?.[orgId]?.state
    return Promise.all(people.map(async (p): Promise<OrgMemberView> => {
      const entry = state?.members[p.user_id]
      const keys = p.status === 'waiting' || !entry ? null : await this.keysOf(p.user_id).catch(() => null)
      return { ...p, isMe: p.user_id === this.account?.user_id, verified: p.status === 'waiting' ? null : !!keys && keys.keyHash === entry!.key_hash }
    }))
  }

  /** Ids the record still names whose accounts are gone. */
  deletedFromOrg(orgId: string, people: OrgPerson[]): string[] {
    const present = new Set(people.map((p) => p.user_id))
    return Object.keys(this.orgPins?.[orgId]?.state?.members ?? {}).filter((id) => !present.has(id))
  }

  async inviteToOrg(orgId: string, rows: Orgs.InviteRow[]): Promise<InviteResult> {
    const all: InviteResult = { invited: [], skipped: [] }
    for (let i = 0; i < rows.length; i += 100) {   // the server takes 100 at a time
      const r = await this.api.inviteToOrg(orgId, rows.slice(i, i + 100))
      all.invited.push(...r.invited); all.skipped.push(...r.skipped)
    }
    return all
  }
  resendOrgInvite(orgId: string, id: string) { return this.api.resendOrgInvite(orgId, id) }
  async cancelOrgInvite(orgId: string, id: string) { await this.api.cancelOrgInvite(orgId, id) }

  /** Someone waiting to be confirmed: their keys, fetched fresh, to compare fingerprints. */
  orgPersonKeys(userId: string): Promise<Person> { this.keyCache.delete(userId); return this.keysOf(userId) }

  /**
   * Signs a change to the organisation's record. Someone else may have changed it a moment ago, so if the server says
   * the entry no longer follows, it catches up and signs once more.
   */
  private async changeOrg(orgId: string, userId: string, change: 'confirm' | 'role' | 'remove',
    make: (org: OrgInfo, state: Org.OrgState, me: Orgs.Me) => Promise<{ entry: Org.LogEntry; recovery_wrapped?: V.WrappedKey }>) {
    const send = async () => {
      const { org, state } = this.checkedOrg(orgId)
      await this.api.changeOrgMember(orgId, userId, change, await make(org, state, this.me()))
    }
    try { await send() } catch (e) {
      if (!(e instanceof ApiError) || e.code !== 'log_chain') throw e
      await this.syncAfterChange()
      await send()
    }
    await this.syncAfterChange()
  }

  /** Owners hold the recovery key, so making someone an owner wraps it for them. */
  private async recoveryFor(org: OrgInfo, me: Orgs.Me, to: Person): Promise<V.WrappedKey> {
    if (!org.recovery_wrapped) throw new Failure('Only an owner can make someone an owner.')
    const seed = await Org.unwrapKey(me.priv.xwing, org.recovery_wrapped, Orgs.recoveryBinding(org.id, org.recovery_epoch, me))
    return Org.wrapKey(to.keys.xwing, seed, Orgs.recoveryBinding(org.id, org.recovery_epoch, to))
  }

  /** Adds their keys to the signed record: from here on, everyone in the organisation trusts them. */
  async confirmOrgMember(orgId: string, to: Person, role: Org.OrgRole, keyChecked = false) {
    if (to.keyStatus === 'changed' && !keyChecked) throw new Failure('Their key changed. Compare fingerprints first.')
    await this.changeOrg(orgId, to.userId, 'confirm', async (org, state, me) => ({
      entry: Org.newEntry(me.priv, orgId, state, me.userId, 'member', [to.userId, role, to.keyVersion, to.keyHash]),
      ...(role === 'owner' ? { recovery_wrapped: await this.recoveryFor(org, me, to) } : {}),
    }))
    await this.pin(to)
  }

  async changeOrgRole(orgId: string, userId: string, role: Org.OrgRole) {
    await this.changeOrg(orgId, userId, 'role', async (org, state, me) => {
      const current = state.members[userId]
      if (!current) throw new Failure('They aren’t confirmed yet.')
      const entry = Org.newEntry(me.priv, orgId, state, me.userId, 'member', [userId, role, current.key_version, current.key_hash])
      if (role !== 'owner') return { entry }
      const to = await this.orgPersonKeys(userId)
      this.checkInLog(orgId, to)
      return { entry, recovery_wrapped: await this.recoveryFor(org, me, to) }
    })
  }

  /** Removes someone, leaves (your own id), or clears a deleted account from the record. */
  async removeFromOrg(orgId: string, userId: string) {
    const org = this.org(orgId)
    if (!org) return
    const inLog = !!this.orgPins?.[orgId]?.state?.members[userId]
    if (inLog) {
      await this.changeOrg(orgId, userId, 'remove', async (_, state, me) => ({ entry: Org.newEntry(me.priv, orgId, state, me.userId, 'remove', [userId]) }))
    } else {
      await this.api.changeOrgMember(orgId, userId, 'remove', { entry: null })
      await this.syncAfterChange()
    }
  }

  async orgMemberAction(orgId: string, userId: string, action: 'suspend' | 'unsuspend' | 'sign-out') {
    await this.api.orgMemberAction(orgId, userId, action)
  }

  // ─── Items ─────────────────────────────────────────────────────────────────

  private applyItem(remote: RemoteItem, payload: Payload) {
    this.remoteItems.set(remote.id, remote)
    const epoch = this.vault(remote.vault_id)?.epoch ?? 1
    const item: Item = { id: remote.id, vaultId: remote.vault_id, version: remote.version, updatedAt: remote.updated_at, payload, epoch }
    this.items = [...this.items.filter((i) => i.id !== remote.id), item]
    this.changed()
    return item
  }

  async save(payload: Payload, existing: Item | null, vaultId: string, newFiles: NewFile[] = [], removed: Attachment[] = []): Promise<Item> {
    const vault = this.vault(vaultId)
    if (!vault?.canEdit) throw new Failure('Choose a vault you can edit.')
    if (vault.epoch !== 1) throw new Failure(KEY_CHANGED)   // before uploading any files
    const id = existing?.id ?? V.uuid()
    const uploaded: Attachment[] = []
    try {
      for (const file of newFiles) uploaded.push(await this.upload(file, vaultId, id))
    } catch (e) {
      await this.discard(uploaded, vaultId)
      throw e
    }
    let final = payload
    if (newFiles.length || removed.length) {
      const kept = (payload.attachments ?? []).filter((a) => !removed.some((r) => r.id === a.id))
      final = { ...payload, attachments: [...kept, ...uploaded] }
      if (!final.attachments!.length) delete final.attachments
    }
    try {
      const data = await sealItem(vault, id, final)
      const remote = await this.api.putItem(vaultId, id, data, existing?.version ?? 0, vault.epoch)
      const item = this.applyItem({ ...remote, data }, final)
      await this.discard(removed, vaultId)
      return item
    } catch (e) {
      await this.discard(uploaded, vaultId)
      if (e instanceof ApiError && e.code === 'version_conflict') {
        await this.sync()
        throw new Failure('This item changed on another device. Your edit wasn’t saved; review the latest version and try again.')
      }
      if (e instanceof ApiError && (e.code === 'key_changed' || e.code === 'forbidden' || e.code === 'not_found')) {
        await this.sync()
        throw new Failure(e.code === 'key_changed' ? KEY_CHANGED : 'You can no longer edit this vault. Your edit wasn’t saved.')
      }
      throw e
    }
  }

  async remove(item: Item) {
    if (!this.vault(item.vaultId)?.canEdit) throw new Failure('You can view this vault but not change it.')
    try {
      await this.api.deleteItem(item.vaultId, item.id, item.version)
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'not_found')) throw e
    }
    this.remoteItems.delete(item.id)
    this.items = this.items.filter((i) => i.id !== item.id)
    this.changed()
  }

  async toggleFavorite(item: Item) {
    return this.save({ ...item.payload, favorite: !item.payload.favorite }, item, item.vaultId)
  }

  async move(item: Item, toVault: string): Promise<Item> {
    const target = this.vault(toVault)
    if (!target?.canEdit) throw new Failure('Choose a vault you can edit.')
    if (!this.vault(item.vaultId)?.canEdit) throw new Failure('You can view this vault but not change it.')
    const newId = V.uuid()
    const data = await sealItem(target, newId, item.payload)
    let remote: RemoteItem
    try {
      remote = await this.api.moveItem(item.vaultId, item.id, item.version, toVault, newId, data, target.epoch)
    } catch (e) {
      if (e instanceof ApiError && e.code === 'key_changed') { await this.sync(); throw new Failure(KEY_CHANGED) }
      throw e
    }
    this.remoteItems.delete(item.id)
    this.items = this.items.filter((i) => i.id !== item.id)
    return this.applyItem({ ...remote, data }, item.payload)
  }

  // ─── Files ─────────────────────────────────────────────────────────────────

  private async upload(file: NewFile, vaultId: string, itemId: string): Promise<Attachment> {
    if (file.data.length > V.ATTACHMENT_MAX_BYTES) throw new Failure(`“${file.name}” is over 25 MB.`)
    const fileKey = V.random(32)
    const id = V.uuid()
    const blob = await V.encryptAttachment(fileKey, file.data, id)
    const slot = await this.api.newAttachment(vaultId, itemId, id, blob.length)
    await uploadBlob(slot.upload_url, slot.upload_headers, blob)
    try {
      await this.api.completeAttachment(vaultId, id)
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'upload_missing')) throw e
      await new Promise((r) => setTimeout(r, 1500))
      await this.api.completeAttachment(vaultId, id)
    }
    return { id, name: file.name, mime: file.mime || 'application/octet-stream', size: file.data.length, key: V.b64(fileKey) }
  }

  private async discard(files: Attachment[], vaultId: string) {
    await Promise.all(files.map((f) => this.api.deleteAttachment(vaultId, f.id).catch(() => {})))
  }

  async openFile(item: Item, file: Attachment): Promise<Blob> {
    const { download_url } = await this.api.attachmentDownload(item.vaultId, file.id)
    const blob = await downloadBlob(download_url)
    const data = await V.decryptAttachment(V.unb64(file.key), blob, file.id)
    return new Blob([data as BlobPart], { type: file.mime || 'application/octet-stream' })
  }

  storageUsage() { return this.api.storageUsage() }

  // ─── Passwords and sessions ────────────────────────────────────────────────

  /** True if `password` is the current unlock password (used before exporting). */
  async checkPassword(password: string): Promise<boolean> {
    try {
      const master = await this.masterKey(password)
      await V.open(V.deriveEncKey(master), this.account!.account_key_password, V.AAD.accountKeyPassword)
      return true
    } catch {
      return false
    }
  }

  // ─── Two-step sign-in (VaultSpec account) ───────────────────────────────────

  async twoFactor(): Promise<TwoFactorState> { return cloud.twoFactor(await this.cloudAccess()) }
  async totpSetup(password: string, method: TotpMethod): Promise<TotpSetup> { return cloud.totpSetup(await this.cloudAccess(), password, method) }
  async totpSetupClaimed(): Promise<boolean> { return (await cloud.totpSetupStatus(await this.cloudAccess())).claimed }
  async totpEnable(code?: string) { return cloud.totpEnable(await this.cloudAccess(), code?.replace(/\s/g, '') || undefined) }
  async totpDisable(password: string, code: string) { return cloud.totpDisable(await this.cloudAccess(), password, code.trim()) }
  async newRecoveryCodes(password: string, code: string) { return cloud.newRecoveryCodes(await this.cloudAccess(), password, code.trim()) }

  private cloudToken: { value: Promise<string>; until: number } | null = null

  /**
   * A VaultSpec account access token. Refresh tokens work once, so callers share one refresh and
   * reuse its token for a few minutes (it lasts 15).
   */
  private cloudAccess(): Promise<string> {
    if (!this.cloudRefresh) return Promise.reject(new Failure('Sign out and sign in again to change account security here.'))
    if (this.cloudToken && this.cloudToken.until > Date.now()) return this.cloudToken.value
    const value = cloud.refresh(this.cloudRefresh).then((t) => {
      this.cloudRefresh = t.refreshToken
      this.persist({ cloudRefresh: t.refreshToken })
      return t.accessToken
    })
    this.cloudToken = { value, until: Date.now() + 10 * 60_000 }
    value.catch(() => { this.cloudToken = null })
    return value
  }

  private async currentAuthKey(password: string) {
    return V.b64(V.deriveAuthKey(await this.masterKey(password)))
  }

  private async reseal(password: string, unlockMode: Account['unlock_mode'], currentPassword: string) {
    const current = await this.currentAuthKey(currentPassword)
    const creds = await V.newCredentials(password, this.accountKey!, this.host.argon2)
    await this.api.changePassword({ current_auth_key: current, unlock_mode: unlockMode, new: creds })
    this.account = {
      ...this.account!, kdf: creds.kdf, salt: creds.salt, account_key_password: creds.account_key_password, unlock_mode: unlockMode,
    }
    this.persist({ account: this.account })
    this.changed()
  }

  async changeAccountPassword(current: string, next: string) {
    if (this.account!.unlock_mode === 'account' && !(await this.checkPassword(current))) {
      throw new Failure('Your current password isn’t right.')
    }
    const access = await this.cloudAccess()
    const t = await cloud.changePassword(access, current, next)
    this.cloudRefresh = t.refreshToken
    this.cloudToken = null
    this.persist({ cloudRefresh: t.refreshToken })
    if (this.account!.unlock_mode === 'account') await this.reseal(next, 'account', current)
  }

  async setSecondPassword(accountOrOldSecond: string, second: string) {
    if (!(await this.checkPassword(accountOrOldSecond))) {
      throw new Failure(this.account!.unlock_mode === 'account' ? 'Your account password isn’t right.' : 'Your current second password isn’t right.')
    }
    await this.reseal(second, 'second_password', accountOrOldSecond)
  }

  /**
   * Forgot the second password: replaces it from here, where the vault is open, with the account password.
   * Signed with the account's keys, so only a device with the open vault can do it. There's no email reset.
   */
  async resetSecondPassword(accountPassword: string, second: string) {
    if (!this.accountKey || !this.privateKeys) throw new Failure('Unlock your vault first.')
    const access = await this.cloudAccess()
    const creds = await V.newCredentials(second, this.accountKey, this.host.argon2)
    const signature = V.sign(this.privateKeys, V.resetUnlockMessage(this.account!.user_id, V.unb64(creds.salt), V.unb64(creds.auth_key)))
    try {
      await this.api.resetSecondPassword({ cloud_token: access, account_password: accountPassword, new: creds, signature })
    } catch (e) {
      if (e instanceof ApiError && e.code === 'invalid_credentials') throw new Failure('Your account password isn’t right.')
      throw e
    }
    this.account = { ...this.account!, kdf: creds.kdf, salt: creds.salt, account_key_password: creds.account_key_password }
    this.persist({ account: this.account })
    this.changed()
  }

  async removeSecondPassword(second: string, accountPassword: string) {
    if (!(await this.checkPassword(second))) throw new Failure('Your second password isn’t right.')
    const access = await this.cloudAccess()
    try {
      await cloud.verifyPassword(access, accountPassword)
    } catch {
      throw new Failure('Your account password isn’t right.')
    }
    await this.reseal(accountPassword, 'account', second)
  }

  sessions() { return this.api.sessions() }
  endSession(id: string) { return this.api.endSession(id) }

  async deleteAccount(password: string) {
    if (!(await this.checkPassword(password))) throw new Failure('That password isn’t right.')
    await this.api.deleteAccount(await this.currentAuthKey(password))
    this.forget()
  }

  // ─── Bulk import ───────────────────────────────────────────────────────────

  /** Encrypts and uploads many items, a few at a time. Returns how many failed. */
  async importItems(vaultId: string, payloads: Payload[], onProgress: (done: number) => void): Promise<number> {
    const vault = this.vault(vaultId)
    if (!vault?.canEdit) throw new Failure('Choose a vault you can edit.')
    if (vault.epoch !== 1) throw new Failure(KEY_CHANGED)
    let next = 0, done = 0, failed = 0
    const worker = async () => {
      while (next < payloads.length) {
        const payload = payloads[next++]
        const id = V.uuid()
        try {
          const data = await sealItem(vault, id, payload)
          const remote = await this.api.putItem(vaultId, id, data, 0, vault.epoch)
          this.remoteItems.set(id, { ...remote, data })
          this.items.push({ id, vaultId, version: remote.version, updatedAt: remote.updated_at, payload, epoch: vault.epoch })
        } catch {
          failed++
        }
        onProgress(++done)
      }
    }
    await Promise.all(Array.from({ length: 6 }, worker))
    this.items = [...this.items]
    this.changed()
    return failed
  }
}

export const passStore = new PassStore()

/** Re-renders on every store change. */
export function useStore() {
  useSyncExternalStore(passStore.subscribe, passStore.getVersion)
  return passStore
}
