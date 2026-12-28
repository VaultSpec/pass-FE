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
import * as L from '../crypto/links'
import { argon2 } from '../crypto/kdf'
import { ACCOUNT_API, ApiError, cloud, downloadBlob, PassClient, uploadBlob } from './api'
import { AccountClient, AccountError, type Domain, type PhoneApproval, type SignedIn } from '../account'
import { invites } from './invite'
import { Reporter } from './activity'
import { isReadOnly } from './billing'
import type { Account, Billing, BillingDetails, EventFilter, OrgEvent, Departure, DepartureItem, GivenVault, InviteResult, LostAccess, OrgVault, RemoteRecovery, StartAgain, MemberRole, MyOrgInvite, MyTeam, OrgDashboard, OrgInvite, OrgPerson, RemoteInvite, RemoteOrg, RemoteItem, RemoteLink, RemoteTeam, SharedVault, PersonAccess, TeamRoute, RemoteVault, Session, TotpMethod, TotpSetup, TwoFactorState } from './api'
import * as Orgs from './orgs'
import * as Recovery from './recovery'
import * as Pin from './pin'
import type { FingerprintSeal, PinMode, PinSaved, PinSeal, SecretStore } from './pin'
import { BrowserLink, type Ask, type NativeChannel } from './browserLink'
import { SshAgent, type AgentChannel, type SshAnswer, type SshAsk } from './sshAgent'
import { sharedCopy } from './links'
import { checkGrant, grant, person } from './sharing'
import * as Teams from './teams'
import { checkVaultKey, newVaultKey } from './vaultKeys'
import type { GrantStatus, KeyPins, Person } from './sharing'
import type { Attachment, Payload } from './items'

export type Role = RemoteVault['role']

/** Where links to items open. The extension and desktop apps make the same links as the site. */
const APP_URL = import.meta.env.DEV && typeof location !== 'undefined' ? location.origin : 'https://pass.vaultspec.me'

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
  /** What the key was unwrapped from: a new wrapped key (a key change) means unwrapping again. */
  wrapped: string
  /** The teams you can open it through. */
  through: { teamId: string; name: string; role: MemberRole }[]
  /** Shared with you yourself, not only through a team. */
  isDirect: boolean
  /** Someone lost access, so its key should change; this app does it after a sync. */
  needsNewKey: boolean
  /** Why this app couldn't change it. */
  keyProblem: string | null
}

/** A team the vault is shared with. */
export interface VaultTeamView { teamId: string; name: string; role: MemberRole; addedByEmail: string | null; grant: GrantStatus }

export interface TeamView extends RemoteTeam {
  /** Its key and people are the ones the signed record names. */
  verified: boolean
  /** You may add and remove plain members; only owners and admins do the rest. */
  canManage: boolean
  /** You hold its key (or, as an owner, can reach it), so you can add people. */
  canAdd: boolean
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

export interface Members { members: MemberView[]; invites: RemoteInvite[]; teams: VaultTeamView[] }

/** One of your links. Without a title and url, it was made with an account key this one replaced. */
export interface ItemLink extends RemoteLink { title: string | null; type: string | null; url: string | null }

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
  /** kind 'account': the VaultSpec account's recovery key (version 2), which also reaches the vault. */
  | { name: 'recoveryKit'; recoveryKey: string; kind?: 'pass' | 'account' }
  | { name: 'unlock'; mode: Account['unlock_mode']; previous: boolean }
  | { name: 'unlocked' }

/** address: a version 2 account's main address (username@domain), shown instead of the email once it has one. */
interface Saved { email: string; refreshToken: string; cloudRefresh?: string; account: Account; v2?: boolean; address?: string }

/** VaultSpec accounts, version 2: OPAQUE sign-in, usernames, one recovery key for every app. */
const accounts = new AccountClient({ baseUrl: ACCOUNT_API, app: 'pass', device: 'web' })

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
/** For each vault whose key has changed: the newest key this device checked, as its version and commitment (§8.3). */
const VAULTS_AAD = 'vsp:web:vault-keys'
const VAULTS_KEY = (userId: string) => `vsp.web.vaultKeys.${userId}`
type VaultPins = Record<string, { epoch: number; key: string }>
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
  /** The desktop apps: unlock with a PIN can be offered. */
  pin?: boolean
  /** The system keyring, for a PIN that also works when the app starts. */
  secrets?: SecretStore | null
  /** The desktop apps: the rest of what they offer (tray, start at login, browser extension, SSH agent). */
  desktop?: DesktopHost | null
}

/** A desktop setting the app keeps (tray, start at login). */
export interface DesktopToggle { get(): Promise<boolean>; set(on: boolean): Promise<void> }

/** Set by the desktop apps before the web app starts. */
export interface DesktopHost {
  secrets: SecretStore | null
  /** Keep running in the tray when the window closes. */
  tray?: DesktopToggle
  /** Start (in the tray) when you log in. */
  autostart?: DesktopToggle
  /** "Lock now" from the tray menu. */
  onLockRequest?: (fn: () => void) => void
  /** Tells the tray whether the vault is open. */
  lockState?: (locked: boolean) => void
  /** The app's version, for the browser extension. */
  version?: string
  /** Brings the window forward (it may be hidden in the tray). */
  showWindow?: () => void
  /** Messages from and to the browser extension. */
  native?: NativeChannel
  /** "Browser extensions" on: the browsers can find the app (native messaging host files). */
  browserHosts?: DesktopToggle
  /** The SSH agent's requests. */
  ssh?: AgentChannel
  /** A yes/no question in a small window of its own (the SSH agent's, while the vault is open), as the Mac's panel. */
  popup?: (ask: SshAsk) => Promise<string | null>
  /** fprintd: a finger is enrolled, and checking one. */
  fingerprint?: { available(): Promise<boolean>; verify(): Promise<boolean> }
  /** The SSH agent on or off, and its socket. */
  sshAgent?: DesktopToggle & { socket(): Promise<string> }
}
declare global { interface Window { vspDesktop?: DesktopHost } }

function pageStorage(which: 'localStorage' | 'sessionStorage'): KeyValue | null {
  try { return typeof window !== 'undefined' ? window[which] : null } catch { return null }
}

function browserHost(): StoreHost {
  const desktop = typeof window !== 'undefined' ? window.vspDesktop : undefined
  return {
    pin: Boolean(desktop),
    secrets: desktop?.secrets ?? null,
    desktop: desktop ?? null,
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

/** A dropped connection or a busy server: worth trying again, unlike a refusal. */
function isPassing(e: unknown): boolean {
  if (e instanceof ApiError) return e.code === 'offline' || e.status === 429 || e.status >= 500
  if (e instanceof AccountError) return e.status === 429 || e.status >= 500
  // The account client leaves fetch's own error for a connection that failed
  return e instanceof TypeError
}

/** A version 2 password check that failed. */
const isWrongPassword = (e: unknown) => e instanceof AccountError && (e.code === 'login_failed' || e.status === 401)

const RANK: Role[] = ['viewer', 'editor', 'admin', 'owner']
const KEY_CHANGED = 'This vault’s key is being changed. Try again in a moment.'
const KEY_UNCHECKED = 'This vault’s new key couldn’t be checked, so nothing was saved. Sync and try again, or ask whoever manages the vault.'

/** Version 1 items are sealed with the vault key; version 2 items (protocol §8.2) carry their own key. */
async function openItem(vault: VaultInfo, id: string, data: V.Envelope | Org.ItemV2): Promise<Payload> {
  if (data.v === 2) {
    const d = data as Org.ItemV2
    if (d.e !== vault.epoch) throw new Error('sealed with another key version')
    return JSON.parse(V.fromUtf8(await Org.openItem(vault.key, d.e, vault.id, id, d))) as Payload
  }
  return V.decryptJSON<Payload>(vault.key, data as V.Envelope, V.AAD.item(vault.id, id))
}

/** Version 2, except in personal vaults until everyone's apps can read it (`personalV2`, from the server). */
async function sealItem(vault: VaultInfo, id: string, payload: Payload, personalV2: boolean): Promise<V.Envelope | Org.ItemV2> {
  if (vault.epoch === 1 && !vault.orgId && !personalV2) return V.encryptJSON(vault.key, payload, V.AAD.item(vault.id, id))
  return Org.sealItem(vault.key, vault.epoch, vault.id, id, V.utf8(JSON.stringify(payload)))
}

export class PassStore {
  phase: Phase = { name: 'signIn' }
  email = ''
  /** The VaultSpec account's main address once it has a username; the email is shown until then. */
  address: string | null = null
  /** Just moved to a VaultSpec account: every other device was signed out (and two-step sign-in turned off). Home says so. */
  moveNotice: { twoStepWasOn: boolean } | null = null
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
    /** New keys for an account that starts again. */
    again?: V.NewAccount
    /** Version 2 two-step sign-in, waiting for the code. */
    twoFactor?: (code: string) => Promise<SignedIn>
    /** Version 2: asks the phone to approve instead, and the request it's answering. */
    askPhone?: () => Promise<PhoneApproval | null>
    phone?: PhoneApproval
    /** The phone approved and the account is signed in: what's left, kept so it can be tried again if the connection drops. */
    finishApproved?: () => Promise<void>
    /** What the account recovery kit's Continue does. */
    afterKit?: () => Promise<void>
  } = {}
  /** Moving an older account over from an invite (lib/invite.ts), between its steps. */
  private moving: {
    email: string; code: string; version: 1 | 2; totp: boolean
    password?: string
    /** Version 1: the session from the invite, and once moved, the account key and recovery key. */
    tokens?: { accessToken: string; refreshToken: string }
    upgraded?: { accountKey: Uint8Array; recoveryKey: string }
    /** Version 2: signed in with OPAQUE. */
    signedIn?: SignedIn
  } | null = null
  /** Whether the signed-in VaultSpec account is version 2. Its password checks go through /v2/reauth. */
  private accountV2 = false
  /** The version 2 sign-in, with the account key, until the vault locks. Seals Pass's key under the account key. */
  private v2: SignedIn | null = null
  private v2Check: Promise<boolean> | null = null
  /** Whether Cloud has version 2 accounts on: null until checked. Sign-up asks for a username when it does. */
  accountsV2: boolean | null = null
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
      this.accountV2 = saved.v2 ?? false
      this.address = saved.address ?? null
      this.api.refreshToken = saved.refreshToken
      this.phase = { name: 'unlock', mode: saved.account.unlock_mode, previous: false }
      void this.loadPinAtStart()
    }
    host.desktop?.onLockRequest?.(() => { if (this.phase.name === 'unlocked') this.lock() })
    if (host.desktop?.ssh) {
      this.sshAgent = new SshAgent(host.desktop.ssh, {
        local: host.local,
        unlocked: () => this.phase.name === 'unlocked',
        items: () => this.items,
        approve: async (ask) => {
          // Open vault: a popup of its own; locked: the window, which unlocks
          if (this.phase.name === 'unlocked' && host.desktop?.popup) {
            try {
              const a = await host.desktop.popup(ask)
              return a === 'once' || a === 'locked' ? a : null
            } catch { /* no popup: the window instead */ }
          }
          return new Promise<SshAnswer>((resolve) => {
            this.sshAsk = { ask, resolve }
            host.desktop?.showWindow?.()
            this.changed()
          })
        },
        waitForUnlock: async () => {
          // Read afresh each time: the phase changes while this waits
          const phase = (): string => this.phase.name
          if (phase() !== 'unlock') return phase() === 'unlocked'
          host.desktop?.showWindow?.()
          for (let i = 0; i < 240 && phase() === 'unlock'; i++) await new Promise((r) => setTimeout(r, 250))
          return phase() === 'unlocked'
        },
      })
    }
    if (host.desktop?.native) {
      this.browserLink = new BrowserLink(host.desktop.native, {
        local: host.local,
        version: () => host.desktop?.version ?? '',
        state: () => ({ signedIn: this.account != null, unlocked: this.phase.name === 'unlocked', email: this.account ? (this.account.email || this.email).toLowerCase() : null }),
        accountKey: () => this.phase.name === 'unlocked' ? this.accountKey : null,
        approve: (ask) => new Promise<boolean>((resolve) => {
          this.browserAsk = { ask, resolve }
          host.desktop?.showWindow?.()
          this.changed()
        }),
      })
    }
    // Signed out in another tab: sign out here too
    host.onSignedOutElsewhere?.(() => { if (this.remember && this.phase.name !== 'signIn') this.forget() })
  }

  // ─── Subscription ──────────────────────────────────────────────────────────

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => this.listeners.delete(fn) }
  getVersion = () => this.version
  private lastLocked: boolean | null = null
  private changed() {
    this.version++
    this.listeners.forEach((fn) => fn())
    const locked = this.phase.name !== 'unlocked'
    if (locked !== this.lastLocked) { this.lastLocked = locked; this.host.desktop?.lockState?.(locked) }
    this.browserLink?.stateChanged()
  }

  // ─── Browser extension (desktop apps) ──────────────────────────────────────

  browserLink: BrowserLink | null = null
  /** A browser asking to pair or unlock, waiting for the person. */
  browserAsk: { ask: Ask; resolve: (ok: boolean) => void } | null = null

  sshAgent: SshAgent | null = null
  /** A program asking to use an SSH key, waiting for the person. */
  sshAsk: { ask: SshAsk; resolve: (answer: SshAnswer) => void } | null = null

  answerSsh(answer: SshAnswer) {
    const a = this.sshAsk
    this.sshAsk = null
    a?.resolve(answer)
    this.changed()
  }

  answerBrowser(ok: boolean) {
    const a = this.browserAsk
    this.browserAsk = null
    a?.resolve(ok)
    this.changed()
  }

  /** Confirms it's you with the PIN: unlocks the vault if it's locked. */
  async confirmWithPin(pin: string) {
    const key = await this.openPin(pin)
    if (this.phase.name === 'unlocked') {
      if (!this.accountKey || V.b64(key) !== V.b64(this.accountKey)) throw new Failure('That PIN isn’t right.')
      return
    }
    await this.unlockWithKeyFromPin(key)
  }

  /** Confirms it's you with the password: unlocks the vault if it's locked. */
  async confirmWithPassword(password: string) {
    if (this.phase.name === 'unlocked') {
      if (!(await this.checkPassword(password))) throw new Failure(this.account?.unlock_mode === 'second_password' ? 'That second password isn’t right.' : 'That password isn’t right.')
      return
    }
    await this.unlock(password)
  }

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

  /** Whether a username can be taken, for the sign-up form. */
  checkName(name: string) { return accounts.checkName(name) }

  /** Checks once whether Cloud has version 2 accounts on. */
  checkAccounts(): Promise<boolean> {
    this.v2Check ??= accounts.available().then((on) => {
      this.accountsV2 = on
      this.changed()
      return on
    })
    return this.v2Check
  }

  /**
   * A username, address or (older accounts) email, and the password. Version 2 accounts sign in with OPAQUE, so the
   * password never leaves the device; version 1 accounts sign in the old way, then move to version 2.
   */
  async signIn(name: string, password: string) {
    if (await this.checkAccounts()) {
      const r = await accounts.signIn(name.trim(), password)
      if (r.status === 'signed_in') return this.finishSignInV2(r, password)
      if (r.status === 'two_factor_required') {
        this.pending = { password, twoFactor: r.complete, askPhone: r.askPhone }
        this.email = name.trim()
        // The phone first when one is set up for it; a problem asking it leaves the code
        if (!(await this.askPhone().catch(() => false))) this.phase = { name: 'verify', email: this.email, totp: true }
        return this.changed()
      }
      if (!r.legacy) throw new Failure('Wrong username or password.')
    }
    return this.signInV1(name, password)
  }

  /** Version 2: asks the phone, and shows the number to tap there. False when no phone is set up for it. */
  private async askPhone(): Promise<boolean> {
    const phone = await this.pending.askPhone?.()
    if (!phone) return false
    this.pending.phone = phone
    this.pending.finishApproved = undefined
    this.phase = { name: 'approve', email: this.email, number: phone.number, requestId: phone.requestId, pollToken: phone.code, expiresAt: phone.expiresAt }
    return true
  }

  /** Password first; then approval on the user's phone if they have one set up, or a code. */
  private async signInV1(email: string, password: string) {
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
    if (this.pending.askPhone) {
      if (!(await this.askPhone())) this.phase = { name: 'verify', email: this.email, totp: true }
      return this.changed()
    }
    await this.signInV1(this.email, password)
  }

  /** From the approval screen: an emailed or authenticator code instead. */
  async useCodeInstead() {
    const password = this.pending.password
    if (!password) return this.backToSignIn()
    if (this.pending.twoFactor) {
      this.phase = { name: 'verify', email: this.email, totp: true }
      return this.changed()
    }
    const result = await cloud.login(this.email, password)
    this.phase = { name: 'verify', email: this.email, totp: result.status === 'totp_required' }
    this.changed()
  }

  /**
   * Asks whether the phone has answered. True once signed in; throws if it was denied or expired. False means ask again:
   * no answer yet, or VaultSpec couldn't be reached, as when a phone's browser is in the background.
   */
  async checkApproval(): Promise<boolean> {
    try {
      const finish = this.pending.finishApproved ?? await this.takeApproval()
      if (!finish) return false
      await finish()
      return true
    } catch (e) {
      if (isPassing(e)) return false
      throw e
    }
  }

  /** What finishes the sign-in once the phone approved it; null while it waits, or if the screen has moved on. */
  private async takeApproval(): Promise<(() => Promise<void>) | null> {
    const phase = this.phase
    const password = this.pending.password
    if (phase.name !== 'approve' || !password) return null
    const movedOn = () => this.phase.name !== 'approve' || this.phase.requestId !== phase.requestId
    const { phone, twoFactor } = this.pending
    let finish: () => Promise<void>
    if (phone && twoFactor) {
      if (!(await phone.approved()) || movedOn()) return null
      const signedIn = await twoFactor(phone.code)
      finish = () => this.finishSignInV2(signedIn, password)
    } else {
      const result = await cloud.approval(phase.requestId, phase.pollToken)
      if (result.status !== 'approved') return null
      finish = () => this.finishSignIn(result, password)
    }
    // A code instead, or a new request, while the answer was on its way
    if (movedOn()) return null
    this.pending.finishApproved = finish
    return finish
  }

  /** A version 2 account: a username, and keys made on this device. Shows the account's recovery key next. */
  async createAccount(name: string, domain: Domain, password: string) {
    const made = await accounts.signUp({ name, domain, password })
    this.email = made.account.addresses.find((a) => a.main)?.address ?? name
    this.pending = { password, afterKit: () => this.finishSignInV2(made, password) }
    this.phase = { name: 'recoveryKit', recoveryKey: made.recoveryKey, kind: 'account' }
    this.changed()
  }

  // ----- moving an older account over, from an invite email

  /** Step 1: the email the invite went to and its code. Says whether an authenticator code is needed with the password. */
  async checkInvite(email: string, code: string): Promise<{ totp: boolean }> {
    const r = await invites.check(email.trim(), code)
    this.moving = { email: email.trim().toLowerCase(), code, version: r.version, totp: r.totp }
    return { totp: r.totp }
  }

  /** Step 2: the current password (and authenticator code, with two-step sign-in on). Nothing changes yet. */
  async checkInvitePassword(password: string, totpCode?: string) {
    const m = this.moving
    if (!m) throw new Failure('Start again with the code from your email.')
    if (m.version === 1) {
      const tokens = await invites.redeem(m.email, m.code, password, totpCode)
      m.tokens = { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken }
    } else {
      const r = await accounts.signIn(m.email, password)
      if (r.status === 'failed') throw new Failure('Incorrect account password.')
      if (r.status === 'two_factor_required') {
        if (!totpCode) throw new Failure('Enter the code from your authenticator app.')
        m.signedIn = await r.complete(totpCode.replace(/\s/g, ''))
      } else {
        m.signedIn = r
      }
    }
    m.password = password
  }

  /**
   * Step 3: the username, then Create. A version 1 account moves to version 2 here with the password just checked and
   * shows its recovery key; one that moved already goes straight to its vault.
   */
  async finishInvite(name: string, domain: Domain) {
    const m = this.moving
    const password = m?.password
    if (!m || !password) throw new Failure('Start again with the code from your email.')
    if (m.version === 1) {
      const tokens = m.tokens!
      const session = { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken }
      // Kept, so a taken name can be tried again without moving twice
      if (!m.upgraded) {
        const up = await accounts.upgrade(session, password)
        m.upgraded = { accountKey: up.accountKey, recoveryKey: up.recoveryKey }
      }
      const claimed = await invites.claimUsername(session.accessToken, name, domain)
      // Every earlier session (this one too) was signed out: carry on with the new one
      const fresh = claimed.session ?? session
      this.accountV2 = true
      this.v2 = { session: fresh, account: claimed.account, accountKey: m.upgraded.accountKey }
      this.email = claimed.account.addresses.find((a) => a.main)?.address ?? m.email
      this.moveNotice = claimed.moved ? { twoStepWasOn: Boolean(claimed.twoStepWasOn) } : null
      this.pending = { password, afterKit: () => this.finishSignIn(fresh, password) }
      this.phase = { name: 'recoveryKit', recoveryKey: m.upgraded.recoveryKey, kind: 'account' }
      this.moving = null
      return this.changed()
    }
    const signedIn = m.signedIn!
    const claimed = await invites.claimUsername(signedIn.session.accessToken, name, domain)
    this.moving = null
    this.moveNotice = claimed.moved ? { twoStepWasOn: Boolean(claimed.twoStepWasOn) } : null
    await this.finishSignInV2({ ...signedIn, session: claimed.session ?? signedIn.session, account: claimed.account }, password)
  }

  /** After a move: the Pass sessions on other devices end too, so every app signs in again with the username. */
  private async endOtherPassSessions() {
    try {
      const sessions = await this.api.sessions()
      await Promise.all(sessions.filter((s) => !s.current).map((s) => this.api.endSession(s.id).catch(() => undefined)))
    } catch { /* Settings lists them, to sign out by hand */ }
  }

  dismissMoveNotice() {
    this.moveNotice = null
    this.changed()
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
    const twoFactor = this.pending.twoFactor
    if (twoFactor) return this.finishSignInV2(await twoFactor(code.replace(/\s/g, '')), password)
    const tokens = await cloud.verify(this.email, password, code.trim())
    // Cloud has version 2 on: this version 1 account moves to it now, with the password just checked
    if (await this.checkAccounts()) {
      const session = { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken }
      const up = await accounts.upgrade(session, password)
      this.accountV2 = true
      this.v2 = { session, account: up.account, accountKey: up.accountKey }
      this.pending = { password, afterKit: () => this.finishSignIn(tokens, password) }
      this.phase = { name: 'recoveryKit', recoveryKey: up.recoveryKey, kind: 'account' }
      return this.changed()
    }
    await this.finishSignIn(tokens, password)
  }

  private async finishSignInV2(signedIn: SignedIn, password: string) {
    this.accountV2 = true
    this.v2 = signedIn
    await this.finishSignIn(signedIn.session, password)
  }

  /** After the second step: a Pass session, then the vault. */
  private async finishSignIn(tokens: { accessToken: string; refreshToken: string }, password: string) {
    this.cloudRefresh = tokens.refreshToken
    const result = await this.api.signIn(tokens.accessToken)
    this.email = result.email
    if (!result.session) {
      const created = await V.createAccount(password, this.host.argon2)
      this.pending = { password, signUp: created, cloudAccess: tokens.accessToken }
      // The account's recovery key reaches the vault (its key is sealed under the account key), so no second kit
      if (this.v2) return this.finishSignUp()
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
      // The account password changed (or was recovered) since the vault was last sealed with it
      if (await this.resealFromAccountKey(password).catch(() => false)) {
        this.pending = {}
        return this.ready()
      }
      this.phase = { name: 'unlock', mode: 'account', previous: true }
      this.pending = {}
      return this.changed()
    }
    this.pending = {}
    await this.ready()
  }

  async finishSignUp() {
    // Kept until it works, so Continue can be pressed again after a failure
    const afterKit = this.pending.afterKit
    if (afterKit) return afterKit()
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
      cloudRefresh: this.cloudRefresh ?? undefined, account: session.account, v2: this.accountV2 || undefined,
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
        await this.accountPasswordProof(password)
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
   * The last resort, when the password and the recovery key are both lost: says what would be erased, and has Pass email
   * a code. Nothing has happened yet. Finish with [startAgainPrepare] and [startAgainFinish].
   */
  async startAgain(): Promise<StartAgain> { return this.api.startAgain(await this.cloudAccess()) }

  /** New keys, sealed with the account password. Returns the new recovery key, to save first. */
  async startAgainPrepare(password: string): Promise<string> {
    try {
      await this.accountPasswordProof(password)
    } catch {
      throw new Failure('Your account password isn’t right.')
    }
    const again = await V.createAccount(password, this.host.argon2)
    this.pending = { ...this.pending, again }
    return V.recoveryKeyToText(again.recoveryKey)
  }

  /** Erases the personal vaults and replaces the keys. Work vaults come back once an admin confirms the new ones. */
  async startAgainFinish(code: string) {
    const again = this.pending.again
    if (!again) throw new Failure('Start from the beginning.')
    this.adopt(await this.api.startAgainFinish(await this.cloudAccess(), code.trim(), again.registration))
    this.accountKey = again.accountKey
    this.privateKeys = again.privateKeys
    this.fingerprint = V.fingerprint(V.publicKeysOf(again.privateKeys))
    this.revision = 0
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

  // ─── Unlock with a PIN (desktop apps) ──────────────────────────────────────

  /** The account key sealed under the PIN, in memory. Kept when the vault locks; gone when the app quits. */
  private pinSeal: PinSeal | null = null

  /** The unlock screen can offer the PIN. */
  get pinReady() { return this.pinSeal != null && this.pinSeal.tries < Pin.PIN_TRIES }

  /** This app can offer a PIN, and the organisations allow it. */
  /** What the desktop app offers, if this runs in one. */
  get desktop() { return this.host.desktop ?? null }

  get pinOffered() { return Boolean(this.host.pin) && this.rules.pinUnlock !== 'off' }

  /** The PIN can also work when the app starts: a keyring is there and the organisations allow it. */
  async pinAtStartPossible(): Promise<boolean> {
    if (!this.host.secrets || this.rules.pinUnlock !== 'allowed') return false
    try { return await this.host.secrets.available() } catch { return false }
  }

  get pinMode(): PinMode | null {
    return this.account ? load<PinSaved>(this.host.local, Pin.pinSavedKey(this.account.user_id))?.mode ?? null : null
  }

  /** Turns the PIN on, or changes it or when it works. The vault must be open. */
  async setPin(pin: string, mode: PinMode) {
    const account = this.account, key = this.accountKey
    if (!account || !key) throw new Failure('Unlock your vault first.')
    if (!this.pinOffered) throw new Failure('Unlock with a PIN isn’t available here.')
    if (!Pin.validPin(pin)) throw new Failure(`Use ${Pin.PIN_MIN} to ${Pin.PIN_MAX} digits.`)
    if (mode === 'start' && !(await this.pinAtStartPossible())) throw new Failure('Your PIN can only work while VaultSpec Pass is open.')
    const seal = await Pin.sealWithPin(pin, key, account.user_id, this.host.argon2)
    const before = load<PinSaved>(this.host.local, Pin.pinSavedKey(account.user_id))
    const saved: PinSaved = { v: 1, mode, box: await Pin.boxPin(key, account.user_id, pin), fingerprint: before?.fingerprint }
    const name = Pin.pinSecretName(account.user_id)
    if (mode === 'start') await this.host.secrets!.set(name, JSON.stringify(seal))
    else await this.host.secrets?.delete(name).catch(() => {})
    store(this.host.local, Pin.pinSavedKey(account.user_id), saved)
    this.pinSeal = seal
    this.fpSeal = null
    await this.armFingerprint(saved)
    this.changed()
  }

  /** Turns the PIN off on this computer. */
  async clearPin() {
    const account = this.account
    this.pinSeal = null
    this.fpSeal = null
    if (!account) return
    store(this.host.local, Pin.pinSavedKey(account.user_id), null)
    try { await this.host.secrets?.delete(Pin.pinSecretName(account.user_id)) } catch { /* no keyring */ }
    try { await this.host.secrets?.delete(Pin.fingerprintSecretName(account.user_id)) } catch { /* no keyring */ }
    this.changed()
  }

  // ─── Fingerprint (with a PIN, desktop apps with fprintd) ───

  private fpSeal: FingerprintSeal | null = null

  get fingerprintOn() {
    return this.account ? Boolean(load<PinSaved>(this.host.local, Pin.pinSavedKey(this.account.user_id))?.fingerprint) : false
  }
  get fingerprintReady() { return this.fpSeal != null && this.pinMode != null && Boolean(this.host.desktop?.fingerprint) }

  async fingerprintPossible(): Promise<boolean> {
    try { return Boolean(await this.host.desktop?.fingerprint?.available()) } catch { return false }
  }

  /** Adds or removes the fingerprint (the PIN must be on). */
  async setFingerprint(on: boolean) {
    const account = this.account
    const saved = account ? load<PinSaved>(this.host.local, Pin.pinSavedKey(account.user_id)) : null
    if (!account || !this.accountKey || !saved) throw new Failure('Turn on unlock with a PIN first.')
    if (on && !(await this.fingerprintPossible())) throw new Failure('Set up a fingerprint for your login first.')
    const next = { ...saved, fingerprint: on }
    store(this.host.local, Pin.pinSavedKey(account.user_id), next)
    this.fpSeal = null
    if (on) await this.armFingerprint(next)
    else await this.host.secrets?.delete(Pin.fingerprintSecretName(account.user_id)).catch(() => {})
    this.changed()
  }

  private async armFingerprint(saved: PinSaved) {
    const account = this.account, key = this.accountKey
    if (!account || !key || !saved.fingerprint || this.fpSeal) return
    const seal = await Pin.sealForFingerprint(key, account.user_id)
    const name = Pin.fingerprintSecretName(account.user_id)
    if (saved.mode === 'start') await this.host.secrets?.set(name, JSON.stringify(seal)).catch(() => {})
    else await this.host.secrets?.delete(name).catch(() => {})
    if (this.accountKey === key) this.fpSeal = seal
  }

  private async openFingerprint(): Promise<Uint8Array> {
    const account = this.account, seal = this.fpSeal
    if (!account || !seal || !this.fingerprintReady) throw new Failure('Use your PIN.')
    if (!(await this.host.desktop!.fingerprint!.verify())) throw new Failure('Fingerprint not recognised. Try again, or use your PIN.')
    return Pin.openFingerprintSeal(seal, account.user_id)
  }

  async unlockWithFingerprint() {
    if (this.phase.name !== 'unlock') throw new Failure('Unlock with your password.')
    await this.unlockWithKeyFromPin(await this.openFingerprint())
  }

  async confirmWithFingerprint() {
    const key = await this.openFingerprint()
    if (this.phase.name === 'unlocked') {
      if (!this.accountKey || V.b64(key) !== V.b64(this.accountKey)) throw new Failure('Use your PIN.')
      return
    }
    await this.unlockWithKeyFromPin(key)
  }

  /** Unlock screen: the PIN instead of the password. */
  async unlockWithPin(pin: string) {
    if (this.phase.name !== 'unlock') throw new Failure('Unlock with your password.')
    await this.unlockWithKeyFromPin(await this.openPin(pin))
  }

  /** The account key from the PIN, counting wrong tries. */
  private async openPin(pin: string): Promise<Uint8Array> {
    const account = this.account, seal = this.pinSeal
    if (!account || !seal || !this.pinReady) throw new Failure('Use your password.')
    const atStart = this.pinMode === 'start'
    const name = Pin.pinSecretName(account.user_id)
    // Counted before the PIN is tried, so quitting halfway doesn't give a free try
    seal.tries++
    if (atStart) await this.host.secrets?.set(name, JSON.stringify(seal)).catch(() => {})
    let key: Uint8Array
    try {
      key = await Pin.openWithPin(pin, seal, account.user_id, this.host.argon2)
    } catch {
      const left = Pin.PIN_TRIES - seal.tries
      if (left > 0) {
        this.changed()
        throw new Failure(`That PIN isn’t right. ${left} ${left === 1 ? 'try' : 'tries'} left.`)
      }
      this.pinSeal = null
      if (atStart) await this.host.secrets?.delete(name).catch(() => {})
      this.changed()
      throw new Failure('Too many wrong PINs. Unlock with your password; your PIN works again after that.')
    }
    seal.tries = 0
    if (atStart) await this.host.secrets?.set(name, JSON.stringify(seal)).catch(() => {})
    return key
  }

  private async unlockWithKeyFromPin(key: Uint8Array) {
    try {
      await this.unlockWithAccountKey(key)
    } catch (e) {
      // Sealed before the account's keys changed
      if (e instanceof Failure && this.phase.name === 'unlock') { await this.clearPin(); throw new Failure('Your PIN no longer works. Unlock with your password.') }
      throw e
    }
  }

  /** At start, with "Also when Pass starts": the sealed key from the keyring. */
  private async loadPinAtStart() {
    const account = this.account
    if (!account || this.pinMode !== 'start' || !this.host.secrets) return
    try {
      const seal = Pin.parseSeal(await this.host.secrets.get(Pin.pinSecretName(account.user_id)))
      if (seal && this.account === account && this.phase.name === 'unlock') { this.pinSeal = seal; this.changed() }
      if (seal && this.fingerprintOn) {
        const fp = Pin.parseFingerprintSeal(await this.host.secrets.get(Pin.fingerprintSecretName(account.user_id)))
        if (fp && this.account === account && this.phase.name === 'unlock') { this.fpSeal = fp; this.changed() }
      }
    } catch { /* keyring locked or gone: the password works */ }
  }

  /** After any unlock: the PIN works again at the next lock, without asking for it. */
  private async armPin() {
    const account = this.account, key = this.accountKey
    const saved = account ? load<PinSaved>(this.host.local, Pin.pinSavedKey(account.user_id)) : null
    if (!account || !key || !saved || !this.host.pin) return
    const name = Pin.pinSecretName(account.user_id)
    void this.armFingerprint(saved)
    try {
      if (this.pinSeal) {
        if (this.pinSeal.tries === 0) return
        this.pinSeal.tries = 0
        if (saved.mode === 'start') await this.host.secrets?.set(name, JSON.stringify(this.pinSeal))
        return
      }
      const pin = await Pin.unboxPin(key, account.user_id, saved.box)
      const seal = await Pin.sealWithPin(pin, key, account.user_id, this.host.argon2)
      if (saved.mode === 'start') {
        if (!(await this.pinAtStartPossible())) store(this.host.local, Pin.pinSavedKey(account.user_id), { ...saved, mode: 'open' } satisfies PinSaved)
        else await this.host.secrets!.set(name, JSON.stringify(seal))
      }
      if (this.accountKey === key) this.pinSeal = seal
    } catch {
      // Sealed under an earlier account key
      await this.clearPin()
    }
  }

  /** The organisations' `pin_unlock`, once they're known. */
  private async followPinRule() {
    const account = this.account, mode = this.pinMode
    if (!account || !mode) return
    const rule = this.rules.pinUnlock
    if (rule === 'off' || !this.host.pin) return this.clearPin()
    if (rule === 'while_open' && mode === 'start') {
      const saved = load<PinSaved>(this.host.local, Pin.pinSavedKey(account.user_id))
      if (saved) store(this.host.local, Pin.pinSavedKey(account.user_id), { ...saved, mode: 'open' } satisfies PinSaved)
      try { await this.host.secrets?.delete(Pin.pinSecretName(account.user_id)) } catch { /* no keyring */ }
      try { await this.host.secrets?.delete(Pin.fingerprintSecretName(account.user_id)) } catch { /* no keyring */ }
      this.changed()
    }
  }

  /**
   * Version 2: Pass's account key, sealed under the VaultSpec account key, so the account's recovery key (and a
   * password changed elsewhere) can still open the vault. Stored once per account key.
   */
  private async linkPassKey() {
    const v2 = this.v2
    if (!v2 || !this.accountKey) return
    let stored: Uint8Array | null = null
    try { stored = accounts.openProductKey(v2, 'pass') } catch { /* sealed under an older account key */ }
    if (stored && V.b64(stored) === V.b64(this.accountKey)) return
    try {
      this.v2 = { ...v2, account: await accounts.setProductKey(v2, 'pass', this.accountKey) }
    } catch { /* tried again at the next sign-in */ }
  }

  /**
   * The vault was sealed with an earlier account password. With a version 2 sign-in, Pass's key comes from the
   * account key instead, and the vault is sealed again with the current password. False if that isn't possible.
   */
  private async resealFromAccountKey(password: string): Promise<boolean> {
    const v2 = this.v2
    const account = this.account
    if (!v2 || !account) return false
    const key = accounts.openProductKey(v2, 'pass')
    if (!key) return false
    const json = await V.decryptJSON<V.KeysJSON>(key, account.private_keys, V.AAD.privateKeys)
    const privateKeys = V.keysFromJSON(json)
    const creds = await V.newCredentials(password, key, this.host.argon2)
    const signature = V.sign(privateKeys, V.resetUnlockMessage(account.user_id, V.unb64(creds.salt), V.unb64(creds.auth_key)))
    const reauthToken = await accounts.reauth(v2.session, password)
    await this.api.resetSecondPassword({
      cloud_token: v2.session.accessToken, account_reauth_token: reauthToken, new: creds, signature, unlock_mode: 'account',
    })
    this.accountKey = key
    this.privateKeys = privateKeys
    this.fingerprint = V.fingerprint(V.publicKeysOf(privateKeys))
    this.account = { ...account, kdf: creds.kdf, salt: creds.salt, account_key_password: creds.account_key_password, unlock_mode: 'account' }
    this.persist({ account: this.account })
    return true
  }

  private async ready() {
    void this.armPin()
    void this.linkPassKey()
    void this.loadAddress()
    if (this.moveNotice) void this.endOtherPassSessions()
    this.phase = { name: 'unlocked' }
    await this.loadGenerated()
    this.changed()
    await this.sync()
    if (!this.syncError) void this.followPinRule()
    void this.sshAgent?.keys()
    if (!this.syncError && this.vaults.length === 0) {
      try { await this.createVault('Personal', 'personal') } catch { /* shown on next sync */ }
    }
  }

  /** The account's main address, from the sign-in when it has one, else from Cloud. Kept for the next visit. */
  private async loadAddress() {
    if (!this.accountV2) return
    try {
      const account = this.v2?.account ?? await accounts.getAccount({ accessToken: await this.cloudAccess(), refreshToken: '' })
      const main = account.username ? account.addresses.find((a) => a.main && a.active)?.address ?? null : null
      if (main === this.address) return
      this.address = main
      this.persist({ address: main ?? undefined })
      this.changed()
    } catch { /* the email stays shown */ }
  }

  lock() {
    this.sshAgent?.locked()
    void this.reporter.flush()
    this.generated = []
    this.links = []
    this.sharedVaults = []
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
    this.vaultPins = null
    this.keyProblems.clear()
    this.askedTwoStep = false
    this.seeds.clear()
    this.personalV2 = false
    this.keyCache.clear()
    this.revision = 0
    this.pending = {}
    this.v2 = null
    if (this.account) this.phase = { name: 'unlock', mode: this.account.unlock_mode, previous: false }
    this.changed()
  }

  async signOut() {
    await this.reporter.flush()
    this.reporter.clear()
    try { await this.api.logout() } catch { /* signed out locally anyway */ }
    this.forget()
  }

  private forget() {
    void this.clearPin()
    this.sshAgent?.forget()
    saveSaved(this.host, null, this.remember)
    if (this.account) try { this.host.local?.removeItem(GENERATED_KEY(this.account.user_id)) } catch { /* storage blocked */ }
    this.lock()
    this.account = null
    this.accountV2 = false
    this.address = null
    this.moveNotice = null
    this.cloudRefresh = null
    this.cloudToken = null
    this.api.access = null
    this.api.refreshToken = null
    this.phase = { name: 'signIn' }
    this.changed()
  }

  // ─── Generated passwords ─────────────────────────────────────────────────────

  // ─── Links to one item (protocol.md §9) ────────────────────────────────────

  /** Your links, and the vaults you can open that others can too. */
  links: ItemLink[] = []
  sharedVaults: SharedVault[] = []
  get hasShared() { return this.links.length > 0 || this.sharedVaults.length > 0 }

  private async readLink(l: RemoteLink): Promise<ItemLink> {
    try {
      const o = await L.openOwner(this.accountKey!, l.id, l.owner)
      return { ...l, title: o.title, type: o.type, url: L.linkURL(APP_URL, l.id, o.secret) }
    } catch { return { ...l, title: null, type: null, url: null } }
  }

  /** Servers without links answer 404: nothing is shared then, and the vault goes on. */
  async loadShared() {
    const key = this.accountKey
    if (!key) return
    const r = await this.api.shared()
    const links = await Promise.all(r.links.map((l) => this.readLink(l)))
    if (this.accountKey !== key) return
    this.links = links
    this.sharedVaults = r.vaults
    this.changed()
  }

  /** Whether this item may be shared with a link: editors, unless its organisation keeps items in. */
  canShareItem(item: Item): boolean {
    const v = this.vault(item.vaultId), org = v?.orgId ? this.org(v.orgId) : null
    return !!v?.canEdit && (!org || org.policies?.move_out !== 'admins' || Orgs.isManager(org.role))
  }

  async shareItem(item: Item, how: { once: boolean; expiresAt: Date; emails: string[]; codes: boolean }): Promise<ItemLink> {
    const id = crypto.randomUUID(), secret = V.random(32), copy = sharedCopy(item.payload, how.codes)
    const made = await this.api.createLink({
      id, vault_id: item.vaultId, item_id: item.id, access_hash: L.accessHash(secret), once: how.once, emails: how.emails,
      expires_at: how.expiresAt.toISOString(), data: await L.sealItem(secret, id, copy),
      owner: await L.sealOwner(this.accountKey!, id, { secret: V.b64(secret), title: String(copy.title ?? ''), type: String(copy.type ?? '') }),
    })
    const link = await this.readLink(made)
    this.links = [link, ...this.links]
    this.changed()
    return link
  }

  async changeLink(id: string, how: { once: boolean; expiresAt: Date }) {
    const now = await this.readLink(await this.api.updateLink(id, { once: how.once, expires_at: how.expiresAt.toISOString() }))
    this.links = this.links.map((l) => (l.id === id ? now : l))
    this.changed()
  }

  /** Ends a link, or clears one that has ended. */
  async revokeLink(id: string) {
    try { await this.api.revokeLink(id) } catch (e) { if (!(e instanceof ApiError) || e.status !== 404) throw e }
    this.links = this.links.filter((l) => l.id !== id)
    this.changed()
  }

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

  /** Sends keys read from this device. If another device changed one of them meanwhile, syncs and makes the request again. */
  private async withCurrentKeys<T>(send: () => Promise<T>, tries = 3): Promise<T> {
    try { return await send() } catch (e) {
      if (!(e instanceof ApiError) || !['key_changed', 'team_keys_mismatch', 'team_key_changed', 'nothing_lost'].includes(e.code) || tries <= 1) throw e
      await this.syncAfterChange()
      return await this.withCurrentKeys(send, tries - 1)
    }
  }

  private async runSync(): Promise<void> {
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
      this.personalV2 = r.personal_key_changes ?? false
      if (await this.twoStepIsOn(r.orgs ?? [])) { this.syncing = false; return await this.runSync() }
      await this.checkOrgs(r.orgs ?? [])
      await this.rebuild()
      // None of these may hold up or fail the vault itself
      this.orgInvites = await this.api.myOrgInvites().catch(() => this.orgInvites)
      await this.makePrivateVaults()
      void this.changeStaleKeys()
      void this.loadShared().catch(() => {})
    } catch (e) {
      this.syncError = (e as Error).message
    } finally {
      this.syncing = false
      this.changed()
    }
  }

  private askedTwoStep = false

  /**
   * An organisation holds its vaults back because this session started before two-step sign-in was on. Asks VaultSpec
   * Cloud once per unlock whether it is now; true means sync again, to get the vaults.
   */
  private async twoStepIsOn(orgs: RemoteOrg[]): Promise<boolean> {
    if (this.askedTwoStep || !this.cloudRefresh || !orgs.some((o) => o.withheld?.includes('two_step'))) return false
    this.askedTwoStep = true
    try { return (await this.api.checkTwoStep(await this.cloudAccess())).two_step } catch { return false }
  }

  /** What the organisations ask this app to do (business plan B4). */
  get rules() { return Recovery.appRules(this.orgs) }

  private async rebuild() {
    const priv = this.privateKeys, account = this.account
    if (!priv || !account) return
    const known = new Map(this.vaults.map((v) => [v.id, v]))
    const vaults: VaultInfo[] = []
    for (const rv of this.remoteVaults.values()) {
      try {
        // Reuse a key only if it came from the same wrapped key: when a vault's key changes, unwrap again
        const epoch = rv.key_epoch ?? 1, teams = rv.teams ?? []
        const source = rv.wrapped_key ?? teams[0].wrapped_key
        const wrapped = `${epoch}:${source.kem}:${source.c}`
        const cached = known.get(rv.id)
        const key = cached?.wrapped === wrapped ? cached.key
          : !rv.wrapped_key ? await this.openThroughTeam(rv.id, epoch, rv.org_id!, teams)
          : rv.org_id || epoch > 1
            ? await Org.unwrapKey(priv.xwing, rv.wrapped_key, Orgs.vaultBinding(rv.id, epoch, { userId: account.user_id, keyVersion: account.key_version }))
            : await V.unwrapVaultKey(priv, rv.wrapped_key, rv.id, account.user_id)
        const meta = rv.metadata ? await V.decryptJSON<{ name?: string; icon?: string }>(key, rv.metadata, V.AAD.vault(rv.id)) : {}
        // Several routes to a vault: the highest role counts
        const role = teams.reduce<Role>((best, t) => RANK.indexOf(t.role) > RANK.indexOf(best) ? t.role : best, rv.role)
        const manager = role === 'owner' || role === 'admin'
        const org = rv.org_id ? this.org(rv.org_id) : null, isPrivate = rv.kind === 'private'
        vaults.push({
          id: rv.id, key, epoch, role, name: meta.name?.trim() || 'Vault', icon: meta.icon ?? '',
          canEdit: role !== 'viewer' && !isReadOnly(org), canRename: manager && !isReadOnly(org), canShare: manager && !isPrivate, isOwner: rv.role === 'owner',
          orgId: rv.org_id ?? null, kind: rv.kind ?? null, canLeave: !!rv.wrapped_key && !teams.length && rv.role !== 'owner' && !isPrivate,
          canDelete: rv.org_id ? !isReadOnly(org) && !isPrivate && manager && !!org && Orgs.isManager(org.role) : rv.role === 'owner',
          addedBy: rv.role === 'owner' ? null : rv.added_by ?? teams[0]?.added_by ?? null, invitesReady: manager ? rv.invites_ready ?? 0 : 0, wrapped,
          isDirect: !!rv.wrapped_key,
          through: teams.map((t) => ({ teamId: t.team_id, role: t.role, name: org?.teams?.find((x) => x.id === t.team_id)?.name ?? 'A team' })),
          needsNewKey: rv.needs_new_key ?? false, keyProblem: rv.needs_new_key ? this.keyProblems.get(rv.id) ?? null : null,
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

  // ─── Changing a vault's key (business plan B3, protocol §8.2) ──────────────

  private personalV2 = false
  private keyProblems = new Map<string, string>()
  private changingKeys: Promise<void> | null = null
  private vaultPins: VaultPins | null = null

  private async loadVaultPins(): Promise<VaultPins> {
    if (this.vaultPins) return this.vaultPins
    const raw = this.account ? this.host.local?.getItem(VAULTS_KEY(this.account.user_id)) : null
    try {
      this.vaultPins = raw ? await V.decryptJSON<VaultPins>(V.hkdf(this.accountKey!, VAULTS_AAD), JSON.parse(raw), VAULTS_AAD) : {}
    } catch { this.vaultPins = {} }
    return this.vaultPins
  }

  /**
   * Before writing with a key that has changed: someone entitled to give it must have signed it, and it can't be older
   * than one this device already checked. Without this, the server could have us seal things with a key it knows.
   */
  private async checkKey(vault: VaultInfo) {
    const pins = await this.loadVaultPins(), pin = pins[vault.id]
    if (vault.epoch < (pin?.epoch ?? 1)) throw new Failure(KEY_UNCHECKED)
    // Before its first change, a personal vault's key may come from an app that didn't sign grants yet
    if (vault.epoch === 1 && !vault.orgId) return
    const commitment = Org.keyCommitment(vault.key)
    if (pin?.epoch === vault.epoch && pin.key === commitment) return
    const rv = this.remoteVaults.get(vault.id), me = this.me()
    if (!rv) throw new Failure(KEY_UNCHECKED)
    let problem = KEY_UNCHECKED, checked = false
    const routes = [...(rv.wrapped_key && rv.added_by ? [{ by: rv.added_by, team: null }] : []), ...(rv.teams ?? []).map((t) => ({ by: t.added_by, team: t }))]
    for (const { by, team } of routes) {                           // any one good grant for this key is enough
      const signer = by === me.userId ? { userId: me.userId, keys: me.pub } : await this.keysOf(by).catch(() => null)
      if (!signer) continue
      const status = team ? this.teamGrant(vault, team, signer.keys) : checkVaultKey({ ...vault, role: rv.role }, rv.grant_signature, signer, me)
      if (status !== 'verified') continue
      if (by !== me.userId) {
        const giver = signer as Person
        if (vault.orgId) { try { this.checkInLog(vault.orgId, giver) } catch { continue } }
        else if (giver.keyStatus === 'changed') { problem = `${giver.email}’s key changed. Compare fingerprints before saving to this vault.`; continue }
      }
      checked = true
      break
    }
    if (!checked) throw new Failure(problem)
    pins[vault.id] = { epoch: vault.epoch, key: commitment }
    const sealed = await V.encryptJSON(V.hkdf(this.accountKey!, VAULTS_AAD), pins, VAULTS_AAD)
    try { this.host.local?.setItem(VAULTS_KEY(me.userId), JSON.stringify(sealed)) } catch { /* storage blocked */ }
  }

  private teamGrant(vault: VaultInfo, g: { team_id: string; team_epoch: number; role: MemberRole; added_by: string; grant_signature: V.Signature | null },
    signer: V.PublicKeys): GrantStatus {
    if (!g.grant_signature) return 'unverified'
    const message = Org.grantMessage({ orgId: vault.orgId, vaultId: vault.id, epoch: vault.epoch, kind: 'team', recipientId: g.team_id,
      recipientEpoch: g.team_epoch, role: g.role, signerId: g.added_by }, vault.key)
    return V.verify(signer, message, g.grant_signature) ? 'verified' : 'failed'
  }

  /**
   * Does something with a vault's current key, whatever copy of the vault a screen is holding. If the key changed since
   * this device last synced, it fetches the new one and tries once more; nothing was saved under the old one.
   */
  private async withKey<T>(vault: Pick<VaultInfo, 'id'>, run: (vault: VaultInfo) => Promise<T>): Promise<T> {
    const once = async () => {
      const current = this.vault(vault.id)
      if (!current) throw new Failure('You no longer have access to this vault.')
      await this.checkKey(current)
      return run(current)
    }
    try { return await once() } catch (e) {
      if (!(e instanceof ApiError) || e.code !== 'key_changed') throw e
      await this.syncAfterChange()
      return await once().catch((again) => { throw again instanceof ApiError && again.code === 'key_changed' ? new Failure(KEY_CHANGED) : again })
    }
  }

  /** Seals and sends an item. */
  private async sealAndSend<T>(vaultId: string, id: string, payload: Payload,
    send: (vault: VaultInfo, data: V.Envelope | Org.ItemV2) => Promise<T>): Promise<{ sent: T; data: V.Envelope | Org.ItemV2 }> {
    return this.withKey({ id: vaultId }, async (vault) => {
      if (!vault.canEdit) throw new Failure(`${this.whyNot(vault.id, 'You can no longer edit this vault.')} Your edit wasn’t saved.`)
      const data = await sealItem(vault, id, payload, this.personalV2)
      try { return { sent: await send(vault, data), data } } catch (e) { await this.noticeReadOnly(e, vault.id); throw e }
    })
  }

  /** The server refused a change because the plan ran out since the last sync: sync, so the vault looks read-only too. */
  private async noticeReadOnly(e: unknown, vaultId: string) {
    if (e instanceof ApiError && e.code === 'read_only' && this.vault(vaultId)?.canEdit) await this.syncAfterChange()
  }

  /**
   * Changes every key that needs it and that this app can change: teams' first, because a vault's new key is wrapped
   * for them. Runs after each sync, one at a time.
   */
  changeStaleKeys(): Promise<void> {
    this.changingKeys ??= (async () => {
      let again = false
      for (const o of this.orgs.filter((x) => x.status === 'active' && !x.problem && !x.frozen)) {
        const state = this.orgPins?.[o.id]?.state
        for (const [id, t] of Object.entries(state?.teams ?? {})) {
          if (this.phase.name !== 'unlocked') return
          if (!t.stale || !(Orgs.isManager(o.role) || t.members[this.account!.user_id] === 'manager')) continue
          try { await this.changeTeamKey(o.id, id) } catch { /* the next sync tries again; its vaults say what they wait for */ }
        }
      }
      for (const { id } of this.vaults.filter((v) => v.needsNewKey)) {
        if (this.phase.name !== 'unlocked') return
        const before = this.keyProblems.get(id)
        try {
          await this.changeKey(id)
          this.keyProblems.delete(id)
          again = true
        } catch (e) {
          if (e instanceof ApiError && e.code === 'offline') return
          this.keyProblems.set(id, (e as Error).message)
        }
        if (this.keyProblems.get(id) !== before) { await this.rebuild(); this.changed() }
      }
      if (again) await this.syncAfterChange()
    })().catch(() => { /* the next sync tries again */ }).finally(() => { this.changingKeys = null })
    return this.changingKeys
  }

  /** One request, all or nothing: closing the app halfway changes nothing, and the next sync starts again. */
  private async changeKey(vaultId: string, tries = 3): Promise<void> {
    const vault = this.vault(vaultId), rv = this.remoteVaults.get(vaultId)
    if (!vault?.needsNewKey || !rv?.metadata) return          // another device was first
    const organisation = vault.orgId ? this.checkedOrg(vault.orgId) : null
    const { members, teams: shared = [] } = await this.api.members(vaultId)
    const me = this.me()
    const all = shared.length ? await this.api.orgTeams(vault.orgId!) : []
    const teams = shared.map((g) => {
      const team = all.find((t) => t.id === g.team_id), xwing = team && Teams.checkedPublic(team, organisation!.state)
      if (!team || !xwing) throw new Failure(`The key of ${g.name} doesn’t match the signed record. Sync and try again.`)
      if (organisation!.state.teams[team.id].stale) throw new Failure(`Waiting for a new key for ${g.name}. One of its managers, or an owner or admin, makes it by opening Pass.`)
      return { id: team.id, epoch: team.epoch, xwing, role: g.role }
    })
    const people = await Promise.all(members.map(async (m) => {
      if (m.user_id === me.userId) return { person: { userId: me.userId, keyVersion: me.keyVersion, keys: me.pub }, role: m.role }
      this.keyCache.delete(m.user_id)
      const found = await this.keysOf(m.user_id)
      if (vault.orgId) this.checkInLog(vault.orgId, found)
      else if (found.keyStatus === 'changed') throw new Failure(`${found.email}’s key changed. Compare fingerprints with them, or remove them, to finish changing this vault’s key.`)
      return { person: found, role: m.role }
    }))
    const items = [...this.remoteItems.values()].filter((i) => i.vault_id === vaultId && i.data)
    let body
    try {
      body = await newVaultKey(vault, rv.metadata, items, people, me, organisation, teams)
    } catch (e) {
      if (e instanceof V.DecryptionError) throw new Failure('An item in this vault can’t be opened, so its key wasn’t changed. Contact VaultSpec support.')
      throw e
    }
    try { await this.api.rotateVaultKey(vaultId, body) } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 409 || tries <= 1) throw e
      await this.syncAfterChange()                            // something changed meanwhile
      await this.changeKey(vaultId, tries - 1)
    }
  }

  // ─── Teams (business plan B3; api.md "Teams") ──────────────────────────────

  private seeds = new Map<string, Uint8Array>()

  /** A version of a team's key that was wrapped for you. */
  private async mySeed(team: MyTeam, epoch: number): Promise<Uint8Array> {
    const wrapped = team.keys[epoch]
    if (!wrapped) throw new Failure('You don’t have this team’s key.')
    const id = `${team.id}:${epoch}:${wrapped.kem}`
    const seed = this.seeds.get(id) ?? await Teams.openSeed(this.me(), wrapped, team.id, epoch)
    this.seeds.set(id, seed)
    return seed
  }

  private async openThroughTeam(vaultId: string, epoch: number, orgId: string, routes: TeamRoute[]): Promise<Uint8Array> {
    const mine = this.org(orgId)?.teams ?? []
    for (const r of routes) {
      const team = mine.find((t) => t.id === r.team_id)
      if (!team) continue
      try {
        return await Org.unwrapKey(await this.mySeed(team, r.team_epoch), r.wrapped_key, Teams.vaultForTeam(vaultId, epoch, team.id, r.team_epoch))
      } catch { /* another team may open it */ }
    }
    throw new V.DecryptionError('No team key opens this vault')
  }

  /** Every version of a team's key still in use: from your membership, or as an owner with the recovery key. */
  private async allSeeds(orgId: string, team: RemoteTeam): Promise<Record<string, Uint8Array>> {
    const { org } = this.checkedOrg(orgId), epochs = Object.keys(team.public), out: Record<string, Uint8Array> = {}
    const mine = org.teams?.find((t) => t.id === team.id)
    if (mine && epochs.every((e) => mine.keys[e])) {
      for (const e of epochs) out[e] = await this.mySeed(mine, Number(e))
      return out
    }
    if (!org.recovery_wrapped || !team.recovery) throw new Failure(`To add people to ${team.name}, be one of its managers or an owner of ${org.name}.`)
    const me = this.me()
    const recovery = await Org.unwrapKey(me.priv.xwing, org.recovery_wrapped, Orgs.recoveryBinding(org.id, org.recovery_epoch, me))
    for (const e of epochs) out[e] = await Teams.openSeedWithRecovery(recovery, team.recovery[e].wrapped, team.id, Number(e), org.id, team.recovery[e].epoch)
    return out
  }

  /** Signs and sends something for the log; catches up and tries once more if someone else changed it meanwhile. */
  private async withLog(orgId: string, send: (org: OrgInfo, state: Org.OrgState, me: Orgs.Me) => Promise<unknown>) {
    const once = async () => { const { org, state } = this.checkedOrg(orgId); await send(org, state, this.me()) }
    try { await once() } catch (e) {
      if (!(e instanceof ApiError) || !['log_chain', 'team_keys_mismatch', 'team_changed', 'team_key_changed'].includes(e.code)) throw e
      await this.syncAfterChange()
      await once()
    }
  }

  private async team(orgId: string, teamId: string): Promise<RemoteTeam> {
    const found = (await this.api.orgTeams(orgId)).find((t) => t.id === teamId)
    if (!found) throw new Failure('That team was removed.')
    return found
  }

  async orgTeams(orgId: string): Promise<TeamView[]> {
    const teams = await this.api.orgTeams(orgId), org = this.org(orgId), state = this.orgPins?.[orgId]?.state
    const admin = !!org && Orgs.isManager(org.role), me = this.account!.user_id
    return teams.map((t) => {
      const known = state?.teams[t.id]
      const verified = !!known && !!Teams.checkedPublic(t, state!) && t.members.every((m) => known.members[m.user_id] === m.role)
      const canManage = admin || Teams.teamRole(state, t.id, me) === 'manager'
      return { ...t, verified, canManage, canAdd: canManage && (org?.role === 'owner' || !!org?.teams?.some((x) => x.id === t.id)) }
    })
  }

  /** Makes a team with you as its manager, so you hold its key and can add people. */
  async createTeam(orgId: string, name: string, isDefault: boolean): Promise<string> {
    const id = V.uuid()
    await this.withLog(orgId, async (org, state, me) => {
      const key = await Teams.newSeed(orgId, id, 1, Orgs.recoveryKey(org, state))
      const first = Org.newEntry(me.priv, orgId, state, me.userId, 'team', [id, 1, key.hash])
      const second = Org.newEntry(me.priv, orgId, Org.applyEntry(state, first, new Map([[Org.keyHash(me.pub), me.pub]])), me.userId, 'team-member', [id, me.userId, 'manager'])
      await this.api.createTeam(orgId, { id, name: name.trim(), is_default: isDefault, public: key.public, recovery: key.recovery,
        log: [first, second], wrapped: await Teams.wrapSeed({ ...me, keys: me.pub }, key.seed, id, 1) })
    })
    await this.syncAfterChange()
    return id
  }

  async updateTeam(orgId: string, teamId: string, change: { name?: string; is_default?: boolean }) {
    await this.api.updateTeam(orgId, teamId, change)
    await this.syncAfterChange()
  }

  async removeTeam(orgId: string, teamId: string) {
    await this.withLog(orgId, async (_, state, me) => {
      await this.api.removeTeam(orgId, teamId, Org.newEntry(me.priv, orgId, state, me.userId, 'team-remove', [teamId]))
    })
    await this.syncAfterChange()
  }

  /** Every version of a team's key in use, wrapped for someone. */
  private async teamKeysFor(orgId: string, team: RemoteTeam, state: Org.OrgState, to: Person) {
    const keys: Record<string, V.WrappedKey> = {}
    for (const [epoch, seed] of Object.entries(await this.allSeeds(orgId, team))) {
      // Don't pass on a key the server made up: the current one must be the one in the log
      if (Number(epoch) === team.epoch && Org.xwingKeyHash(V.xwingPublicKey(seed)) !== state.teams[team.id].key_hash) throw new Failure('This team’s key doesn’t match the signed record.')
      keys[epoch] = await Teams.wrapSeed(to, seed, team.id, Number(epoch))
    }
    return keys
  }

  /** One wrapped key (per version in use), and every vault the team can open opens for them too. */
  async addToTeam(orgId: string, teamId: string, userId: string, role: Teams.TeamRole = 'member') {
    const to = await this.orgPersonKeys(userId)
    await this.withLog(orgId, async (_, state, me) => {
      this.checkInLog(orgId, to)
      const team = await this.team(orgId, teamId)
      if (!Teams.checkedPublic(team, state)) throw new Failure('This team’s key doesn’t match the signed record. Sync and try again.')
      const keys = await this.teamKeysFor(orgId, team, state, to)
      await this.api.changeTeamMember(orgId, teamId, userId, { entry: Org.newEntry(me.priv, orgId, state, me.userId, 'team-member', [teamId, userId, role]), keys })
    })
    await this.syncAfterChange()
  }

  /** Makes them a manager or a member, or takes them out ("none"), which starts the key changes. */
  async changeTeamRole(orgId: string, teamId: string, userId: string, role: Teams.TeamRole | 'none') {
    await this.withLog(orgId, async (_, state, me) => {
      await this.api.changeTeamMember(orgId, teamId, userId, { entry: Org.newEntry(me.priv, orgId, state, me.userId, 'team-member', [teamId, userId, role]), keys: {} })
    })
    await this.syncAfterChange()
  }

  /** After someone left: a new key for the team, for everyone still in it. */
  private async changeTeamKey(orgId: string, teamId: string) {
    await this.withLog(orgId, async (org, state, me) => {
      const known = state.teams[teamId]
      if (!known?.stale) return                                   // someone else was first
      const team = await this.team(orgId, teamId)
      const key = await Teams.newSeed(orgId, teamId, known.epoch + 1, Orgs.recoveryKey(org, state))
      const members: Record<string, { wrapped: V.WrappedKey; key_version: number }> = {}
      for (const m of team.members) {
        if (!known.members[m.user_id]) throw new Failure(`${m.email} isn’t in ${team.name} in the signed record.`)
        const to = m.user_id === me.userId ? { ...me, keys: me.pub } : await this.orgPersonKeys(m.user_id)
        if (m.user_id !== me.userId) this.checkInLog(orgId, to as Person)
        members[m.user_id] = { wrapped: await Teams.wrapSeed(to, key.seed, teamId, key.epoch), key_version: to.keyVersion }
      }
      await this.api.rotateTeamKey(orgId, teamId, { public: key.public, recovery: key.recovery, members,
        entry: Org.newEntry(me.priv, orgId, state, me.userId, 'team', [teamId, key.epoch, key.hash]) })
    })
    await this.syncAfterChange()
  }

  /** Shares an organisation vault with a team, or changes the team's role. */
  async shareWithTeam(vault: VaultInfo, teamId: string, role: MemberRole) {
    if (!vault.orgId || !vault.canShare) throw new Failure('Only a work vault’s admins can share it with a team.')
    const send = () => this.withKey(vault, async (v) => {
      const { state } = this.checkedOrg(v.orgId!), team = await this.team(v.orgId!, teamId)
      const xwing = Teams.checkedPublic(team, state)
      if (!xwing) throw new Failure('This team’s key doesn’t match the signed record. Sync and try again.')
      const sealed = await Teams.vaultKeyForTeam({ id: team.id, epoch: team.epoch, xwing }, role, v, this.me())
      await this.api.shareWithTeam(v.id, team.id, { ...sealed, role, key_epoch: v.epoch })
    })
    try { await send() } catch (e) {
      if (!(e instanceof ApiError) || e.code !== 'team_key_changed') throw e
      await this.syncAfterChange()
      await this.changeStaleKeys()
      await send()
    }
    await this.syncAfterChange()
  }

  async unshareWithTeam(vault: VaultInfo, teamId: string) {
    await this.api.unshareWithTeam(vault.id, teamId)
    await this.syncAfterChange()
  }

  /** What someone can open and how. Names show only for vaults you can open too: the server can't read them. */
  async personAccess(orgId: string, userId: string): Promise<(PersonAccess & { name: string | null })[]> {
    return (await this.api.personAccess(orgId, userId)).map((a) => ({ ...a, name: this.vault(a.vault_id)?.name ?? null }))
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
    const metadata = await this.withKey(vault, async (v) => {
      const sealed = await V.encryptJSON(v.key, { name: name.trim() || 'Vault', icon }, V.AAD.vault(v.id))
      await this.api.updateVault(v.id, sealed, v.epoch)
      return sealed
    })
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
    const teams = await Promise.all((r.teams ?? []).map(async (t): Promise<VaultTeamView> => {
      const signer = await this.keysOf(t.added_by).catch(() => null)
      return { teamId: t.team_id, name: t.name, role: t.role, addedByEmail: signer?.email ?? null,
        grant: signer ? this.teamGrant(vault, t, signer.keys) : 'unverified' }
    }))
    return { members, invites: r.invites, teams }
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
    try {
      await this.withKey(vault, async (v) => {
        const wrapped = v.orgId || v.epoch > 1
          ? await Org.wrapKey(to.keys.xwing, v.key, Orgs.vaultBinding(v.id, v.epoch, to))
          : await V.wrapVaultKey(to.keys.xwing, v.key, v.id, to.userId)
        const signature = V.sign(priv, Org.grantMessage(grant(v.id, v.epoch, to, role, account.user_id, v.orgId), v.key))
        await this.api.addMember(v.id, { user_id: to.userId, role, wrapped_key: wrapped, grant_signature: signature }, v.epoch)
      })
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
    await this.withKey(vault, async (v) => {
      const signature = V.sign(priv, Org.grantMessage(grant(v.id, v.epoch, to, role, account.user_id, v.orgId), v.key))
      await this.api.updateMember(v.id, member.userId, role, signature, v.epoch)
    })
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
    const rv = this.remoteVaults.get(vault.id), route = rv?.wrapped_key ? null : rv?.teams?.[0]
    if (route) {
      const by = await this.keysOf(route.added_by).catch(() => null)
      return { by, status: by ? this.teamGrant(vault, route, by.keys) : 'unverified' }
    }
    if (!rv || vault.isOwner || !rv.added_by) return { by: null, status: 'unverified' }
    const by = await this.keysOf(rv.added_by).catch(() => null)
    if (!by) return { by: null, status: 'unverified' }
    return {
      by,
      status: checkGrant(rv.grant_signature, by.keys, vault.key,
        { orgId: vault.orgId, vaultId: vault.id, epoch: vault.epoch, kind: 'user', recipientId: this.account!.user_id, role: rv.role, signerId: rv.added_by },
        this.account!.key_version),
    }
  }

  /** You compared fingerprints with them and they match: remember this key. */
  async trust(p: Person) { await this.pin(p) }

  // ─── Organisations (api.md "Organisations", protocol §8.4) ─────────────────

  private orgPins: OrgPins | null = null

  /** Why a vault can't be changed: its organisation hasn't paid, or it's the person's own access. */
  private whyNot(vaultId: string, otherwise: string): string {
    const org = this.org(this.vault(vaultId)?.orgId ?? '')
    return isReadOnly(org) ? `${org!.name}’s vaults are read-only until its plan is paid for.` : otherwise
  }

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

  /** Deletes the organisation for everyone, a week from now. The server wants the password first. */
  async askOrgDeletion(orgId: string, name: string) {
    await this.api.askOrgDeletion(orgId, name)
    await this.syncAfterChange()
  }

  async stopOrgDeletion(orgId: string) {
    await this.api.stopOrgDeletion(orgId)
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

  /** Tells the organisation a secret of one of its items was shown, copied or filled in; personal vaults are nobody's business. */
  report(type: 'item.viewed' | 'item.copied' | 'item.filled', item: Pick<Item, 'id' | 'vaultId'>) {
    const org = this.vault(item.vaultId)?.orgId
    if (org) this.reporter.add(org, { type, vault_id: item.vaultId, item_id: item.id })
  }
  reportExport(vaults: VaultInfo[]) {
    for (const v of vaults) if (v.orgId) this.reporter.add(v.orgId, { type: 'vault.exported', vault_id: v.id })
    return this.reporter.flush()
  }
  private reporter = new Reporter((org, events) => this.api.reportEvents(org, events))
  orgEvents(orgId: string, filter: EventFilter): Promise<OrgEvent[]> { return this.api.orgEvents(orgId, filter) }

  billing(orgId: string): Promise<Billing> { return this.api.billing(orgId) }
  setBillingDetails(orgId: string, details: BillingDetails): Promise<Billing> { return this.api.setBillingDetails(orgId, details) }
  async setSeats(orgId: string, seats: number): Promise<Billing> { return this.billed(orgId, await this.api.setSeats(orgId, seats)) }
  async billingAction(orgId: string, action: 'subscribe' | 'cancel' | 'refresh', seats?: number): Promise<Billing> {
    return this.billed(orgId, await this.api.billingAction(orgId, action, seats ? { seats } : undefined))
  }
  /** Paying opens the vaults for changes again, so don't wait for the next sync. */
  private async billed(orgId: string, b: Billing): Promise<Billing> {
    if ((this.org(orgId)?.read_only_at ?? null) !== b.read_only_at) await this.syncAfterChange()
    return b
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

  private async recoverySeed(org: OrgInfo, me: Orgs.Me): Promise<Uint8Array> {
    if (!org.recovery_wrapped) throw new Failure('Only owners hold the recovery key.')
    const seed = await Org.unwrapKey(me.priv.xwing, org.recovery_wrapped, Orgs.recoveryBinding(org.id, org.recovery_epoch, me))
    if (Org.xwingKeyHash(V.xwingPublicKey(seed)) !== this.checkedOrg(org.id).state.recovery?.key_hash) throw new Failure('The recovery key doesn’t match the signed record. Contact VaultSpec support.')
    return seed
  }

  /** Owners hold the recovery key, so making someone an owner wraps it for them. */
  private async recoveryFor(org: OrgInfo, me: Orgs.Me, to: Person): Promise<V.WrappedKey> {
    if (!org.recovery_wrapped) throw new Failure('Only an owner can make someone an owner.')
    const seed = await this.recoverySeed(org, me)
    return Org.wrapKey(to.keys.xwing, seed, Orgs.recoveryBinding(org.id, org.recovery_epoch, to))
  }

  /** The signed record names them with another key: they started again. Known even to a browser that never saw the old one. */
  replacesKey(orgId: string, to: Person): boolean {
    const before = this.checkedOrg(orgId).state.members[to.userId]
    return !!before && before.key_hash !== to.keyHash
  }

  /**
   * Adds their keys to the signed record: from here on, everyone in the organisation trusts them. They also join the
   * default teams; returns the ones this app couldn't add them to. Someone who started again gets back what this app can
   * open without the recovery key.
   */
  async confirmOrgMember(orgId: string, to: Person, role: Org.OrgRole, keyChecked = false): Promise<string[]> {
    if ((to.keyStatus === 'changed' || this.replacesKey(orgId, to)) && !keyChecked) throw new Failure('Their key changed. Compare fingerprints first.')
    await this.changeOrg(orgId, to.userId, 'confirm', async (org, state, me) => ({
      entry: Org.newEntry(me.priv, orgId, state, me.userId, 'member', [to.userId, role, to.keyVersion, to.keyHash]),
      ...(role === 'owner' ? { recovery_wrapped: await this.recoveryFor(org, me, to) } : {}),
    }))
    await this.pin(to)
    await this.giveBack(orgId, to.userId).catch(() => { /* the panel lists what's left */ })
    const missed: string[] = [], before = this.orgPins?.[orgId]?.state?.teams ?? {}
    for (const t of await this.api.orgTeams(orgId).catch(() => [])) {
      if (!t.is_default || before[t.id]?.members[to.userId]) continue
      try { await this.addToTeam(orgId, t.id, to.userId) } catch { missed.push(t.name) }
    }
    return missed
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

  // ─── Policies, recovery and offboarding (business plan B4) ─────────────────

  /** The unlock password again, before roles, policies and the recovery key: an unlocked device isn't enough. */
  async confirmPassword(password: string) {
    try { await this.api.confirmPassword(await this.currentAuthKey(password)) } catch (e) {
      if (e instanceof ApiError && e.code === 'invalid_credentials') throw new Failure('That password isn’t right.')
      throw e
    }
  }

  async setPolicies(orgId: string, policies: Recovery.Policies): Promise<Recovery.Policies> {
    // Only someone who uses two-step sign-in may require it, and it may have been turned on after this session started
    if (policies.two_step && !this.org(orgId)?.policies?.two_step && this.cloudRefresh) {
      await this.api.checkTwoStep(await this.cloudAccess()).catch(() => { /* the server says what's missing */ })
    }
    const now = await this.api.setPolicies(orgId, policies)
    await this.syncAfterChange()
    return now
  }

  async orgVaults(orgId: string): Promise<(OrgVault & { name: string | null })[]> {
    return (await this.api.orgVaults(orgId)).map((v) => ({ ...v, name: this.vault(v.vault_id)?.name ?? null }))
  }
  lostAccess(orgId: string): Promise<LostAccess[]> { return this.api.lostAccess(orgId) }
  recoveries(orgId: string): Promise<RemoteRecovery[]> { return this.api.recoveries(orgId) }
  async approveRecovery(orgId: string, id: string) { await this.api.approveRecovery(orgId, id); await this.syncAfterChange() }
  async cancelRecovery(orgId: string, id: string) { await this.api.cancelRecovery(orgId, id) }

  private async given(vault: { id: string; epoch: number; key: Uint8Array }, orgId: string, to: Person | Orgs.Me & { keys: V.PublicKeys }, role: MemberRole, me: Orgs.Me): Promise<GivenVault> {
    return {
      wrapped_key: await Org.wrapKey(to.keys.xwing, vault.key, Orgs.vaultBinding(vault.id, vault.epoch, to)), key_version: to.keyVersion, key_epoch: vault.epoch,
      grant_signature: V.sign(me.priv, Org.grantMessage(grant(vault.id, vault.epoch, to, role, me.userId, orgId), vault.key)),
    }
  }

  /** Someone in the organisation whose keys are the ones it confirmed. */
  private async confirmed(orgId: string, userId: string): Promise<Person | (Orgs.Me & { keys: V.PublicKeys })> {
    const me = this.me()
    if (userId === me.userId) return { ...me, keys: me.pub }
    const found = await this.orgPersonKeys(userId)
    this.checkInLog(orgId, found)
    return found
  }

  /**
   * After someone started again and was confirmed: gives back the vaults you manage and the teams whose key you can reach.
   * Returns how much is left, which needs the recovery key or someone else.
   */
  giveBack(orgId: string, userId: string): Promise<number> { return this.withCurrentKeys(() => this.giveBackOnce(orgId, userId)) }

  private async giveBackOnce(orgId: string, userId: string): Promise<number> {
    const lost = (await this.api.lostAccess(orgId)).filter((l) => l.user_id === userId)
    if (!lost.length) return 0
    const { state } = this.checkedOrg(orgId), me = this.me(), to = await this.confirmed(orgId, userId) as Person
    const vaults: Record<string, GivenVault> = {}, teams: Record<string, Record<string, V.WrappedKey>> = {}
    const all = lost.some((l) => l.kind === 'team') ? await this.api.orgTeams(orgId) : []
    for (const l of lost) {
      const vault = l.kind === 'vault' ? this.vault(l.target_id) : undefined, team = l.kind === 'team' ? all.find((t) => t.id === l.target_id) : undefined
      try {
        if (vault?.canShare) { await this.checkKey(vault); vaults[vault.id] = await this.given(vault, orgId, to, l.role as MemberRole, me) }
        if (team && Teams.checkedPublic(team, state)) teams[team.id] = await this.teamKeysFor(orgId, team, state, to)
      } catch { /* left for someone who can */ }
    }
    const done = Object.keys(vaults).length + Object.keys(teams).length
    if (done) { await this.api.restore(orgId, userId, { vaults, teams }); await this.syncAfterChange() }
    return lost.length - done
  }

  /**
   * Owners: asks to use the recovery key, and uses it at once unless another owner has to approve. Returns the request if
   * it's waiting. `skipped` names vaults whose recovery copy nobody vouched for.
   */
  async recover(orgId: string, purpose: 'reopen' | 'restore', forUser: string, vaultIds: string[]): Promise<{ waiting: RemoteRecovery | null; skipped: number }> {
    const r = await this.api.requestRecovery(orgId, { purpose, for_user: forUser, vaults: vaultIds })
    return r.ready ? { waiting: null, skipped: await this.finishRecovery(orgId, r) } : { waiting: r, skipped: 0 }
  }

  private async openRecovery(orgId: string, id: string) {
    const { org, state } = this.checkedOrg(orgId), seed = await this.recoverySeed(org, this.me())
    const signers = Recovery.everySigner(await this.api.orgLog(orgId, 0), orgId, state)
    const opened: { remote: Awaited<ReturnType<PassClient['openRecovery']>>[number]; id: string; epoch: number; key: Uint8Array }[] = []
    let skipped = 0
    for (const remote of await this.api.openRecovery(orgId, id)) {
      try { opened.push({ remote, id: remote.vault_id, epoch: remote.key_epoch, key: await Recovery.openWithRecoveryKey(seed, orgId, remote, signers) }) } catch { skipped++ }
    }
    return { opened, skipped, seed }
  }

  /** Uses a request that's ready. Returns how many vaults it had to leave. */
  finishRecovery(orgId: string, r: RemoteRecovery): Promise<number> { return this.withCurrentKeys(() => this.finishRecoveryOnce(orgId, r)) }

  private async finishRecoveryOnce(orgId: string, r: RemoteRecovery): Promise<number> {
    const me = this.me(), to = await this.confirmed(orgId, r.for_user!)
    const info = new Map((await this.api.orgVaults(orgId)).map((v) => [v.vault_id, v]))
    const roles = new Map(r.purpose === 'restore' ? (await this.api.lostAccess(orgId)).filter((l) => l.user_id === r.for_user).map((l) => [l.target_id, l.role as MemberRole]) : [])
    const { opened, skipped } = await this.openRecovery(orgId, r.id)
    if (!opened.length) throw new Failure('None of these vaults could be opened with a key the signed record vouches for. Contact VaultSpec support.')
    const vaults: Record<string, GivenVault> = {}
    for (const v of opened) {
      vaults[v.id] = await this.given(v, orgId, to, roles.get(v.id) ?? 'admin', me)
      const holder = info.get(v.id)
      if (v.remote.kind === 'private' && holder?.holder_id !== r.for_user) {
        // "Private" would say nothing about whose it was
        const name = holder?.holder_email ? `${holder.holder_email.split('@')[0]}’s work vault` : 'Recovered work vault'
        vaults[v.id].metadata = await V.encryptJSON(v.key, { name, icon: 'work' }, V.AAD.vault(v.id))
      }
    }
    await this.api.finishRecovery(orgId, r.id, vaults)
    await this.syncAfterChange()
    return skipped
  }

  /** Asks for a new recovery key. With a second owner's approval on, it waits; continue with [finishNewRecoveryKey]. */
  requestNewRecoveryKey(orgId: string): Promise<RemoteRecovery> { return this.api.requestRecovery(orgId, { purpose: 'new_key' }) }

  /** Replaces the recovery key with the one whose kit the owner just saved. The old kit opens nothing any more. */
  finishNewRecoveryKey(orgId: string, requestId: string, made: Orgs.NewOrg): Promise<void> { return this.withCurrentKeys(() => this.finishNewRecoveryKeyOnce(orgId, requestId, made)) }

  private async finishNewRecoveryKeyOnce(orgId: string, requestId: string, made: Orgs.NewOrg) {
    const { org, state } = this.checkedOrg(orgId), me = this.me()
    const { opened, skipped } = await this.openRecovery(orgId, requestId)
    if (skipped) throw new Failure('A vault’s recovery copy isn’t vouched for in the signed record, so nothing was changed. Contact VaultSpec support.')
    const owners = (await this.api.orgPeople(orgId)).filter((p) => p.role === 'owner' && p.status === 'active')
    const teams = await Promise.all((await this.api.orgTeams(orgId)).map(async (t) => ({ id: t.id, seeds: await this.allSeeds(orgId, t) })))
    await this.api.newRecoveryKey(orgId, requestId, await Recovery.newRecoveryKey(made, org, state, me,
      await Promise.all(owners.map((o) => this.confirmed(orgId, o.user_id))), opened, teams))
    await this.syncAfterChange()
  }

  /** Suspends someone, signs them out everywhere, and keeps a list of what they could open. */
  async offboard(orgId: string, userId: string): Promise<Departure> { return this.api.offboard(orgId, userId) }
  departures(orgId: string): Promise<Departure[]> { return this.api.departures(orgId) }

  /** The checklist. `item` is missing for vaults you can't open: its name is encrypted. */
  async departureItems(orgId: string, id: string): Promise<(DepartureItem & { item: Item | null; vaultName: string | null })[]> {
    const mine = new Map(this.items.map((i) => [i.id, i]))
    return (await this.api.departureItems(orgId, id)).map((d) => ({ ...d, item: mine.get(d.item_id) ?? null, vaultName: this.vault(d.vault_id)?.name ?? null }))
  }
  tickDepartureItems(orgId: string, id: string, items: string[], done: boolean) { return this.api.tickDepartureItems(orgId, id, items, done) }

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
    await this.checkKey(vault)   // before uploading any files
    const id = existing?.id ?? V.uuid()
    const uploaded: Attachment[] = []
    try {
      for (const file of newFiles) uploaded.push(await this.upload(file, vaultId, id))
    } catch (e) {
      await this.discard(uploaded, vaultId)
      await this.noticeReadOnly(e, vaultId)
      throw e
    }
    let final = payload
    if (newFiles.length || removed.length) {
      const kept = (payload.attachments ?? []).filter((a) => !removed.some((r) => r.id === a.id))
      final = { ...payload, attachments: [...kept, ...uploaded] }
      if (!final.attachments!.length) delete final.attachments
    }
    try {
      const { sent: remote, data } = await this.sealAndSend(vaultId, id, final,
        (v, sealed) => this.api.putItem(vaultId, id, sealed, existing?.version ?? 0, v.epoch))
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
    if (!this.vault(item.vaultId)?.canEdit) throw new Failure(this.whyNot(item.vaultId, 'You can view this vault but not change it.'))
    try {
      await this.api.deleteItem(item.vaultId, item.id, item.version)
    } catch (e) {
      await this.noticeReadOnly(e, item.vaultId)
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
    if (!this.vault(item.vaultId)?.canEdit) throw new Failure(this.whyNot(item.vaultId, 'You can view this vault but not change it.'))
    const newId = V.uuid()
    const { sent: remote, data } = await this.sealAndSend(toVault, newId, item.payload,
      (v, sealed) => this.api.moveItem(item.vaultId, item.id, item.version, toVault, newId, sealed, v.epoch))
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
  async totpEnable(code?: string) {
    const r = await cloud.totpEnable(await this.cloudAccess(), code?.replace(/\s/g, '') || undefined)
    this.askedTwoStep = false           // an organisation may have been waiting for this
    void this.syncAfterChange()
    return r
  }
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

  /**
   * Checks the VaultSpec account password; throws if it's wrong. Version 1 accounts send it to Cloud; version 2
   * accounts prove it with OPAQUE (/v2/reauth), and the reauth token stands in for it at Pass.
   */
  private async accountPasswordProof(password: string, access?: string): Promise<{ account_password: string } | { account_reauth_token: string }> {
    const token = access ?? await this.cloudAccess()
    if (this.accountV2) {
      return { account_reauth_token: await accounts.reauth({ accessToken: token, refreshToken: '' }, password) }
    }
    await cloud.verifyPassword(token, password)
    return { account_password: password }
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
    // A new unlock password: the PIN is set again, with it
    await this.clearPin()
    this.changed()
  }

  async changeAccountPassword(current: string, next: string) {
    if (this.account!.unlock_mode === 'account' && !(await this.checkPassword(current))) {
      throw new Failure('Your current password isn’t right.')
    }
    const access = await this.cloudAccess()
    let t: { refreshToken: string }
    if (this.accountV2) {
      const session = { accessToken: access, refreshToken: this.cloudRefresh ?? '' }
      try {
        t = await accounts.changePassword({ session, account: this.v2?.account ?? await accounts.getAccount(session) }, current, next)
      } catch (e) {
        if (isWrongPassword(e)) throw new Failure('Your current password isn’t right.')
        throw e
      }
    } else {
      t = await cloud.changePassword(access, current, next)
    }
    this.cloudRefresh = t.refreshToken
    this.cloudToken = null
    this.persist({ cloudRefresh: t.refreshToken })
    if (this.account!.unlock_mode === 'account') await this.reseal(next, 'account', current)
  }

  async setSecondPassword(accountOrOldSecond: string, second: string) {
    this.checkSecondLength(second)
    if (!(await this.checkPassword(accountOrOldSecond))) {
      throw new Failure(this.account!.unlock_mode === 'account' ? 'Your account password isn’t right.' : 'Your current second password isn’t right.')
    }
    await this.reseal(second, 'second_password', accountOrOldSecond)
    void this.syncAfterChange()         // an organisation may have been waiting for this
  }

  private checkSecondLength(second: string) {
    const least = this.rules.secondPasswordLength
    if (second.length < least) throw new Failure(`Use at least ${least} characters.`)
  }

  /**
   * Forgot the second password: replaces it from here, where the vault is open, with the account password.
   * Signed with the account's keys, so only a device with the open vault can do it. There's no email reset.
   */
  async resetSecondPassword(accountPassword: string, second: string) {
    if (!this.accountKey || !this.privateKeys) throw new Failure('Unlock your vault first.')
    this.checkSecondLength(second)
    const access = await this.cloudAccess()
    const creds = await V.newCredentials(second, this.accountKey, this.host.argon2)
    const signature = V.sign(this.privateKeys, V.resetUnlockMessage(this.account!.user_id, V.unb64(creds.salt), V.unb64(creds.auth_key)))
    try {
      const proof = await this.accountPasswordProof(accountPassword, access)
      await this.api.resetSecondPassword({ cloud_token: access, ...proof, new: creds, signature })
    } catch (e) {
      if ((e instanceof ApiError && e.code === 'invalid_credentials') || isWrongPassword(e)) throw new Failure('Your account password isn’t right.')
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
      await this.accountPasswordProof(accountPassword, access)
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
    await this.checkKey(vault)
    let next = 0, done = 0, failed = 0
    const worker = async () => {
      while (next < payloads.length) {
        const payload = payloads[next++]
        const id = V.uuid()
        try {
          const { sent: remote, data } = await this.sealAndSend(vaultId, id, payload, (v, sealed) => this.api.putItem(vaultId, id, sealed, 0, v.epoch))
          this.remoteItems.set(id, { ...remote, data })
          this.items.push({ id, vaultId, version: remote.version, updatedAt: remote.updated_at, payload, epoch: this.vault(vaultId)?.epoch })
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
