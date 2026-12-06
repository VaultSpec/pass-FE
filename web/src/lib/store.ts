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
import { argon2 } from '../crypto/kdf'
import { ApiError, cloud, downloadBlob, PassClient, uploadBlob } from './api'
import type { Account, RemoteItem, RemoteVault, Session, TotpMethod, TotpSetup, TwoFactorState } from './api'
import type { Attachment, Payload } from './items'

export type Role = RemoteVault['role']

export interface VaultInfo {
  id: string
  name: string
  icon: string
  role: Role
  key: Uint8Array
  canEdit: boolean
  canRename: boolean
  isOwner: boolean
}

export interface Item {
  id: string
  vaultId: string
  version: number
  updatedAt: string
  payload: Payload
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

export class PassStore {
  phase: Phase = { name: 'signIn' }
  email = ''
  account: Account | null = null
  vaults: VaultInfo[] = []
  items: Item[] = []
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

  async sync() {
    if (this.phase.name !== 'unlocked' || this.syncing) return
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
      await this.rebuild()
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
        const key = known.get(rv.id)?.key ?? await V.unwrapVaultKey(priv, rv.wrapped_key!, rv.id, account.user_id)
        const meta = rv.metadata ? await V.decryptJSON<{ name?: string; icon?: string }>(key, rv.metadata, V.AAD.vault(rv.id)) : {}
        vaults.push({
          id: rv.id, key, role: rv.role, name: meta.name?.trim() || 'Vault', icon: meta.icon ?? '',
          canEdit: rv.role !== 'viewer', canRename: rv.role === 'owner' || rv.role === 'admin', isOwner: rv.role === 'owner',
        })
      } catch { /* a vault we can't open is skipped */ }
    }
    vaults.sort((a, b) => Number(b.isOwner) - Number(a.isOwner) || a.name.localeCompare(b.name))
    const byId = new Map(vaults.map((v) => [v.id, v]))
    const previous = new Map(this.items.map((i) => [i.id, i]))
    const items: Item[] = []
    await Promise.all([...this.remoteItems.values()].map(async (ri) => {
      const vault = byId.get(ri.vault_id)
      if (!vault || !ri.data) return
      const prev = previous.get(ri.id)
      if (prev && prev.version === ri.version && prev.vaultId === ri.vault_id) { items.push(prev); return }
      try {
        const payload = await V.decryptJSON<Payload>(vault.key, ri.data, V.AAD.item(ri.vault_id, ri.id))
        items.push({ id: ri.id, vaultId: ri.vault_id, version: ri.version, updatedAt: ri.updated_at, payload })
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

  async createVault(name: string, icon = 'vault'): Promise<string> {
    const priv = this.privateKeys, account = this.account
    if (!priv || !account) throw new Failure('Unlock first.')
    const id = V.uuid()
    const key = V.random(32)
    const metadata = await V.encryptJSON(key, { name: name.trim() || 'Vault', icon }, V.AAD.vault(id))
    const wrapped = await V.wrapVaultKey(V.unb64(account.public_keys.xwing), key, id, account.user_id)
    const rv = await this.api.createVault(id, metadata, wrapped)
    this.remoteVaults.set(id, { ...rv, metadata, wrapped_key: wrapped, role: 'owner', deleted: false })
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
    if (this.vaults.filter((v) => v.isOwner && v.id !== vault.id).length === 0) {
      throw new Failure('Keep at least one vault of your own. Create another before deleting this one.')
    }
    await this.api.deleteVault(vault.id)
    this.remoteVaults.delete(vault.id)
    for (const [id, it] of this.remoteItems) if (it.vault_id === vault.id) this.remoteItems.delete(id)
    if (this.selectedVault === vault.id) this.selectVault(null)
    await this.rebuild()
    this.changed()
  }

  // ─── Items ─────────────────────────────────────────────────────────────────

  private applyItem(remote: RemoteItem, payload: Payload) {
    this.remoteItems.set(remote.id, remote)
    const item: Item = { id: remote.id, vaultId: remote.vault_id, version: remote.version, updatedAt: remote.updated_at, payload }
    this.items = [...this.items.filter((i) => i.id !== remote.id), item]
    this.changed()
    return item
  }

  async save(payload: Payload, existing: Item | null, vaultId: string, newFiles: NewFile[] = [], removed: Attachment[] = []): Promise<Item> {
    const vault = this.vault(vaultId)
    if (!vault?.canEdit) throw new Failure('Choose a vault you can edit.')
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
      const data = await V.encryptJSON(vault.key, final, V.AAD.item(vaultId, id))
      const remote = await this.api.putItem(vaultId, id, data, existing?.version ?? 0)
      const item = this.applyItem({ ...remote, data }, final)
      await this.discard(removed, vaultId)
      return item
    } catch (e) {
      await this.discard(uploaded, vaultId)
      if (e instanceof ApiError && e.code === 'version_conflict') {
        await this.sync()
        throw new Failure('This item changed on another device. Your edit wasn’t saved; review the latest version and try again.')
      }
      throw e
    }
  }

  async remove(item: Item) {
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
    const newId = V.uuid()
    const data = await V.encryptJSON(target.key, item.payload, V.AAD.item(toVault, newId))
    const remote = await this.api.moveItem(item.vaultId, item.id, item.version, toVault, newId, data)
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
    let next = 0, done = 0, failed = 0
    const worker = async () => {
      while (next < payloads.length) {
        const payload = payloads[next++]
        const id = V.uuid()
        try {
          const data = await V.encryptJSON(vault.key, payload, V.AAD.item(vaultId, id))
          const remote = await this.api.putItem(vaultId, id, data, 0)
          this.remoteItems.set(id, { ...remote, data })
          this.items.push({ id, vaultId, version: remote.version, updatedAt: remote.updated_at, payload })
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
