/**
 * Pass API (FE/spec/api.md) and VaultSpec Cloud sign-in.
 *
 * In development Vite proxies /pass and /cloud (vite.config.ts), so the browser never needs CORS.
 * A deployment can point these at the real hosts with VITE_PASS_API / VITE_CLOUD_API.
 */
import type { Envelope, KeysJSON, Kdf, Registration, Signature, WrappedKey } from '../crypto/vsp'
import type { ItemV2, LogEntry, OrgRole } from '../crypto/org'
import type { Policies } from './recovery'

export const PASS_API = import.meta.env.VITE_PASS_API ?? '/pass'
export const CLOUD_API = import.meta.env.VITE_CLOUD_API ?? '/cloud'
/** Cloud's root, for the shared account client (/v1/auth/* and /v2/*). */
export const ACCOUNT_API = import.meta.env.VITE_ACCOUNT_API ?? '/account-api'
const DEVICE = 'Web browser'

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public headers?: Headers) {
    super(message)
  }
}

export interface Account {
  user_id: string
  email: string
  kdf: Kdf
  salt: string
  public_keys: KeysJSON
  account_key_password: Envelope
  private_keys: Envelope
  key_version: number
  unlock_mode: 'account' | 'second_password'
}

export interface Session { access_token: string; refresh_token: string; expires_in: number; account: Account }
export interface CloudTokens { email: string; accessToken: string; refreshToken: string }
/** Two-step sign-in on the VaultSpec account. With totp on, sign-in takes an authenticator code instead of an emailed one. */
export interface TwoFactorState {
  totp: boolean; enabledAt: string | null; recoveryCodesLeft: number
  /** Phones with VaultSpec Authenticator that can approve sign-ins with a tap. */
  approvers?: number
}
/** "vaultspec": the QR also lets VaultSpec Authenticator (signed in to the same account) approve sign-ins. */
export type TotpMethod = 'vaultspec' | 'other'
export interface TotpSetup { secret: string; uri: string; method?: TotpMethod }
/** Sign-in waiting for approval on the user's phone (VaultSpec Authenticator). */
export interface ApprovalPending { status: 'approval_pending'; requestId: string; number: number; pollToken: string; expiresAt: string }
export type LoginResult = { status: 'code_sent' | 'totp_required' } | ApprovalPending

export interface RemoteVault {
  id: string
  role: 'owner' | 'admin' | 'editor' | 'viewer'
  metadata: Envelope | null
  /** null when you can open it only through a team. */
  wrapped_key: WrappedKey | null
  /** Your teams that can open it (business plan B3). The highest role of all your routes counts. */
  teams?: TeamRoute[]
  revision: number
  deleted: boolean
  /** The vault key's version (protocol §8.1); 1 until it's first changed. */
  key_epoch?: number
  /** Who gave you access, and their signature over the grant (§8.3). Missing from older apps' shares. */
  added_by?: string | null
  grant_signature?: Signature | null
  /** Admins only: invited people who now have Pass and are waiting for the vault key. */
  invites_ready?: number
  /** Organisation vaults (business plan B2): which organisation, and whether it's someone's private work vault. */
  org_id?: string | null
  kind?: 'shared' | 'private' | null
  /** Someone who could open it no longer may, and you're one of those who can change its key (business plan B3). */
  needs_new_key?: boolean
}

export interface TeamRoute { team_id: string; team_epoch: number; role: MemberRole; wrapped_key: WrappedKey; added_by: string; grant_signature: Signature | null }
/** Versions of a team's key are keyed by number; older ones stay while a vault still uses them. */
export interface RemoteTeam {
  id: string; name: string; is_default: boolean; epoch: number; stale: boolean; vaults: number
  public: Record<string, string>
  members: { user_id: string; email: string; role: 'member' | 'manager' }[]
  /** Owners only: each version's seed, wrapped for the recovery key. */
  recovery: Record<string, { wrapped: WrappedKey; epoch: number }> | null
}
export interface MyTeam { id: string; name: string; role: 'member' | 'manager'; epoch: number; keys: Record<string, WrappedKey> }
export interface RemoteVaultTeam { team_id: string; name: string; role: MemberRole; team_epoch: number; added_by: string; grant_signature: Signature | null }
export interface PersonAccess { vault_id: string; kind: 'shared' | 'private' | null; role: RemoteVault['role']; routes: { role: RemoteVault['role']; team_id: string | null; team_name: string | null }[] }

/** A new vault key and everything that used the old one, sent in one request (protocol §8.2). */
export interface RotateVaultKeyBody {
  from_epoch: number
  metadata: Envelope
  members: Record<string, { wrapped_key: WrappedKey; key_version: number; grant_signature: Signature }>
  teams?: Record<string, { wrapped_key: WrappedKey; team_epoch: number; grant_signature: Signature }>
  recovery_key: OrgVaultFields['recovery_key'] | null
  items: Record<string, { version: number; k?: ItemV2['k']; data?: ItemV2 }>
}

// Organisations (api.md "Organisations")
export interface RemoteOrg {
  id: string
  name: string
  logo: string | null
  domains: string[]
  features: Record<string, unknown>
  role: OrgRole
  status: 'waiting' | 'active' | 'suspended' | 'removed'
  log_seq: number
  log_head: string
  recovery_epoch: number
  recovery_public: string | null
  /** Owners only. */
  recovery_wrapped: WrappedKey | null
  frozen: boolean
  waiting: number
  /** The teams you're in. */
  teams?: MyTeam[]
  /** Missing from servers without policies (business plan B4). */
  policies?: Policies
  /** Why this device gets none of its vaults: "two_step", "second_password" or "app". */
  withheld?: string[]
  /** From then on its vaults can't be changed, until the plan is paid for (business plan B5). */
  read_only_at?: string | null
  /** When it's deleted for good, because an owner asked. */
  delete_at?: string | null
}
// Activity and billing (business plan B5)
export interface OrgEvent {
  id: number; type: string; actor_id: string | null; actor_email: string | null; target_id: string | null; target_email: string | null
  detail: Record<string, unknown>; device: string | null; created_at: string
}
export interface EventFilter { person?: string; vault?: string; since?: string; until?: string; before?: number; limit?: number }
/** What only an app sees: vaults sync whole, so the server never knows when an item is opened. */
export interface ReportedEvent { type: 'item.viewed' | 'item.copied' | 'item.filled' | 'vault.exported'; vault_id: string; item_id?: string }
export interface BillingDetails { name: string; address: string; country: string; state: string | null; tax_id: string | null }
export interface Bill {
  id: string; number: string; paid_at: string; period_start: string | null; period_end: string | null; seats: number; currency: string
  /** With the taxes in it. Amounts are in paise or cents. */
  total: number; taxes: { name: string; percent: number; amount: number }[]
  seller: { name?: string; address?: string; gstin?: string; sac?: string }; buyer: Partial<BillingDetails>
}
export interface Billing {
  /** This server takes payments. If not, nothing ever becomes read-only. */
  enabled: boolean
  can_change: boolean; state: 'trial' | 'paying' | 'failed' | 'ending' | 'ended'; people: number
  /** null: no limit yet. */
  seats: number | null
  /** From the next payment, or once the plan at `pay_url` is approved. */
  next_seats: number | null
  prices: Record<string, number>; currency: string | null; ends_at: string | null; read_only_at: string | null
  pay_url: string | null; details: BillingDetails | null; bills: Bill[]
}
export interface OrgPerson {
  user_id: string; email: string; role: OrgRole; status: 'waiting' | 'active' | 'suspended'; key_version: number
  invited_by: string | null; joined_at: string; confirmed_at: string | null; suspended_at: string | null
  /** Signed in with an app from before teams, which doesn't show vaults shared with a team. */
  needs_update?: boolean
  /** Started again with new keys, and waiting to be confirmed with them. */
  new_keys?: boolean
}
export interface OrgInvite {
  id: string; email: string; role: OrgRole; invited_by: string; created_at: string; sent_at: string; expires_at: string; has_pass: boolean
}
export interface MyOrgInvite {
  id: string; org_id: string; org_name: string; logo: string | null; role: OrgRole; invited_by: string; expires_at: string
  /** The hash of the organisation's first log entry. */
  log_hash: string
}
export interface OrgDashboard {
  people: number; suspended: number; invites: number; waiting: number; vaults: number; stale_vaults: number; deleted_accounts: number
  /** Business plan B4. `recoveries` wait for another owner; `departures` have passwords left to change. */
  recovery_stale?: boolean; to_restore?: number; recoveries?: number; departures?: number
}
// Policies, recovery and offboarding (business plan B4)
export interface StartAgain { personal_vaults: number; shared_with_me: number; orgs: string[]; last_owner_of: string[] }
export interface OrgVault {
  vault_id: string; kind: 'shared' | 'private'; items: number; people: number; admins: number; stale: boolean
  holder_id: string | null; holder_email: string | null; holder_status: string | null
}
export interface LostAccess { user_id: string; target_id: string; kind: 'vault' | 'team'; role: string; private: boolean }
export type RecoveryPurpose = 'reopen' | 'restore' | 'new_key'
export interface RemoteRecovery {
  id: string; purpose: RecoveryPurpose | 'one_owner'; requested_by: string; requested_email: string | null
  for_user: string | null; for_email: string | null; vaults: number; ready: boolean; ready_at: string; expires_at: string; used: boolean
}
export interface RecoveryVault {
  vault_id: string; kind: 'shared' | 'private'; metadata: Envelope; key_epoch: number
  recovery_key: { wrapped: WrappedKey; epoch: number; grant_signature: Signature }
}
export interface GivenVault { wrapped_key: WrappedKey; key_version: number; key_epoch: number; grant_signature: Signature; metadata?: Envelope }
export interface NewRecoveryKeyBody {
  entry: LogEntry; public: string; kit: Envelope
  owners: Record<string, { wrapped: WrappedKey; key_version: number }>
  vaults: Record<string, { wrapped: WrappedKey; key_epoch: number; grant_signature: Signature }>
  teams: Record<string, Record<string, WrappedKey>>
}
export interface Departure { id: string; user_id: string; email: string; started_at: string; removed_at: string | null; items: number; done: number }
export interface DepartureItem { item_id: string; vault_id: string; done: boolean; changed: boolean }
export interface InviteResult { invited: OrgInvite[]; skipped: { email: string; reason: string }[] }
export interface OrgVaultFields {
  org_id: string
  kind: 'shared' | 'private'
  grant_signature: Signature
  recovery_key: { wrapped: WrappedKey; epoch: number; grant_signature: Signature }
}

export type MemberRole = 'viewer' | 'editor' | 'admin'
export interface RemoteMember { user_id: string; email: string; role: RemoteVault['role']; added_by: string; grant_signature: Signature | null }
export interface RemoteInvite { id: string; email: string; role: MemberRole; invited_by: string; expires_at: string; user_id: string | null }
export interface UserKeys { user_id: string; email: string; public_keys: KeysJSON; public_keys_signature: Signature; key_version: number }

export interface RemoteItem {
  id: string
  vault_id: string
  data: Envelope | ItemV2 | null
  version: number
  revision: number
  deleted: boolean
  updated_at: string
}

export interface SyncResult { revision: number; full: boolean; vaults: RemoteVault[]; items: RemoteItem[]; orgs?: RemoteOrg[]
  /** Whether personal vaults may use version 2 items and key changes yet. */
  personal_key_changes?: boolean
  next?: string | null
}
export interface StorageUsage { used: number; limit: number; max_file_size: number }
export interface DeviceSession { id: string; device_name: string | null; created_at: string; last_used_at?: string; current: boolean }

const MESSAGES: Record<string, string> = {
  invalid_credentials: 'That email and password don’t match.',
  invalid_code: 'That code isn’t right. Check the latest email.',
  approval_denied: 'The sign-in was denied on your phone.',
  approval_expired: 'The request on your phone expired. Send a new one, or use a code.',
  code_expired: 'That code has expired. Send a new one.',
  too_many_codes: 'Too many codes sent. Wait a few minutes and try again.',
  rate_limited: 'Too many attempts. Wait a few minutes and try again.',
}

async function parse(res: Response): Promise<unknown> {
  if (res.status === 204) return null
  const text = await res.text()
  let body: Record<string, unknown> | null = null
  try { body = text ? JSON.parse(text) : null } catch { /* not JSON */ }
  if (!res.ok) {
    const code = (body?.error as string) ?? (res.status >= 500 ? 'server_error' : 'error')
    const message = MESSAGES[code] ?? (body?.message as string)
      ?? (res.status >= 500 ? 'The server isn’t reachable right now. Try again shortly.' : `Request failed (${res.status}).`)
    throw new ApiError(res.status, code, message, res.headers)
  }
  return body
}

/** Left out at 1, the server's default, so servers from before key changes still accept it. */
const epoch = (keyEpoch: number) => (keyEpoch > 1 ? { key_epoch: keyEpoch } : {})

async function request(base: string, method: string, path: string, body?: unknown, token?: string) {
  let res: Response
  try {
    res = await fetch(base + path, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new ApiError(0, 'offline', 'Can’t reach VaultSpec. Check your connection.')
  }
  return parse(res)
}

// ─── Cloud ───────────────────────────────────────────────────────────────────

export const cloud = {
  /** With [approval], the phone is asked first when the account has one set up. */
  login: (email: string, password: string, approval = false) =>
    request(CLOUD_API, 'POST', '/auth/login', { email, password, app: 'pass', ...(approval ? { approval: true, device: 'web' } : {}) }) as Promise<LoginResult>,
  approval: (id: string, pollToken: string) =>
    request(CLOUD_API, 'POST', '/auth/approval', { id, pollToken }) as Promise<{ status: 'pending' } | ({ status: 'approved' } & CloudTokens)>,
  register: (email: string, password: string) => request(CLOUD_API, 'POST', '/auth/register', { email, password }),
  verify: (email: string, password: string, code: string) =>
    request(CLOUD_API, 'POST', '/auth/login/verify', { email, password, code, app: 'pass', device: 'web' }) as Promise<CloudTokens>,
  refresh: (refreshToken: string) =>
    request(CLOUD_API, 'POST', '/auth/refresh', { refreshToken }) as Promise<CloudTokens>,
  changePassword: (access: string, currentPassword: string, newPassword: string) =>
    request(CLOUD_API, 'POST', '/account/password', { currentPassword, newPassword }, access) as Promise<CloudTokens>,
  /** Version 2 accounts prove the password with a reauth token from /v2/reauth instead. */
  verifyPassword: (access: string, proof: string | { reauthToken: string }) =>
    request(CLOUD_API, 'POST', '/account/verify-password', typeof proof === 'string' ? { password: proof } : proof, access),
  twoFactor: (access: string) => request(CLOUD_API, 'GET', '/account/2fa', undefined, access) as Promise<TwoFactorState>,
  totpSetup: (access: string, password: string, method: TotpMethod) =>
    request(CLOUD_API, 'POST', '/account/2fa/totp/setup', { password, method }, access) as Promise<TotpSetup>,
  /** Whether VaultSpec Authenticator has scanned the setup QR (and can approve sign-ins). */
  totpSetupStatus: (access: string) =>
    request(CLOUD_API, 'GET', '/account/2fa/totp/setup', undefined, access) as Promise<{ claimed: boolean }>,
  /** Without a code, works once VaultSpec Authenticator has scanned the QR. */
  totpEnable: (access: string, code?: string) =>
    request(CLOUD_API, 'POST', '/account/2fa/totp/enable', code ? { code } : {}, access) as Promise<TwoFactorState & { recoveryCodes: string[] }>,
  totpDisable: (access: string, password: string, code: string) =>
    request(CLOUD_API, 'POST', '/account/2fa/totp/disable', { password, code }, access) as Promise<TwoFactorState>,
  newRecoveryCodes: (access: string, password: string, code: string) =>
    request(CLOUD_API, 'POST', '/account/2fa/recovery-codes', { password, code }, access) as Promise<TwoFactorState & { recoveryCodes: string[] }>,
}

/** A link to one item (api.md "Links to one item"), as its sharer sees it. */
export interface RemoteLink {
  id: string; vault_id: string; item_id: string; owner: Envelope; emails: string[]; once: boolean
  views: number; viewed_at: string | null; created_at: string; expires_at: string; status: 'active' | 'opened' | 'expired'
}
/** A vault you can open that other people can too, or are invited to. */
export interface SharedVault { id: string; people: number; invites: number }
export interface LinkLook { sharer: string; needs_email: boolean; once: boolean; expires_at: string }

/** The other side of a link: no account needed. */
export const itemLink = {
  look: (id: string, access: string) => request(PASS_API, 'POST', `/item-links/${id}/look`, { access }) as Promise<LinkLook>,
  code: (id: string, access: string, email: string) => request(PASS_API, 'POST', `/item-links/${id}/code`, { access, email }) as Promise<void>,
  open: (id: string, access: string, who?: { email: string; code: string }) =>
    request(PASS_API, 'POST', `/item-links/${id}/open`, { access, ...who }) as Promise<{ data: Envelope; once: boolean; expires_at: string }>,
}

// ─── Pass ────────────────────────────────────────────────────────────────────

/** Runs [fn] while holding a lock shared by every tab of this site (Web Locks), or directly where there are none. */
function exclusive<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
  return locks ? locks.request(name, fn) as Promise<T> : fn()
}

export class PassClient {
  access: string | null = null
  refreshToken: string | null = null
  onTokens: (refresh: string) => void = () => {}
  onSignedOut: () => void = () => {}
  /** The newest refresh token stored by any tab; each one is single-use, so a stale copy would end the session. */
  latestRefresh: () => string | null = () => null
  private refreshing: Promise<void> | null = null

  /** [deviceName] labels this session in the account's list of signed-in devices. */
  constructor(private deviceName = DEVICE) {}

  adopt(s: { access_token: string; refresh_token: string }) {
    this.access = s.access_token
    this.refreshToken = s.refresh_token
    this.onTokens(s.refresh_token)
  }

  private async refresh() {
    this.refreshing ??= (async () => {
      try {
        // One tab at a time: the server treats a refresh token used twice as stolen and ends the session
        await exclusive('vsp.web.refresh', async () => {
          const token = this.latestRefresh() ?? this.refreshToken
          if (!token) throw new ApiError(401, 'unauthorized', 'Sign in again.')
          const t = await request(PASS_API, 'POST', '/auth/refresh', { refresh_token: token }) as Session
          this.adopt(t)
        })
      } finally {
        this.refreshing = null
      }
    })()
    return this.refreshing
  }

  async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    if (!this.access) await this.refresh()
    try {
      return await request(PASS_API, method, path, body, this.access!) as T
    } catch (e) {
      if (!(e instanceof ApiError) || e.code !== 'unauthorized') throw e
      try {
        await this.refresh()
      } catch (again) {
        if (again instanceof ApiError && again.status === 401) this.onSignedOut()
        throw again
      }
      return await request(PASS_API, method, path, body, this.access!) as T
    }
  }

  /** Recovery step 1: the recovery key proves itself; Pass emails a code and returns the recovery slot. */
  recoverStart = (email: string, recoveryAuthKey: string) =>
    request(PASS_API, 'POST', '/auth/recover/start', { email, recovery_auth_key: recoveryAuthKey }) as
      Promise<{ account_key_recovery: Envelope }>
  /** Recovery step 2: the emailed code and the vault's new password. Every other device is signed out. */
  recoverFinish = (body: { email: string; recovery_auth_key: string; code: string; new: Record<string, unknown>; unlock_mode: Account['unlock_mode'] }) =>
    request(PASS_API, 'POST', '/auth/recover/finish', { ...body, device_name: this.deviceName }) as Promise<Session>

  /** Both the password and the recovery key are lost: what would go, and an emailed code. Then new keys. */
  startAgain = (cloudToken: string) => request(PASS_API, 'POST', '/auth/start-again', { cloud_token: cloudToken }) as Promise<StartAgain>
  startAgainFinish = (cloudToken: string, code: string, r: Registration) =>
    request(PASS_API, 'POST', '/auth/start-again/finish', { cloud_token: cloudToken, code, device_name: this.deviceName, ...r }) as Promise<Session>

  signIn = (cloudToken: string) =>
    request(PASS_API, 'POST', '/auth/cloud', { cloud_token: cloudToken, device_name: this.deviceName }) as
      Promise<{ status: 'signed_in' | 'setup_required'; email: string; session: Session | null }>

  setup = (cloudToken: string, r: Registration) =>
    request(PASS_API, 'POST', '/auth/setup', { cloud_token: cloudToken, device_name: this.deviceName, ...r }) as Promise<Session>

  logout = () => this.call('POST', '/auth/logout')
  sessions = () => this.call<DeviceSession[]>('GET', '/auth/sessions')
  endSession = (id: string) => this.call('DELETE', `/auth/sessions/${id}`)
  changePassword = (body: { current_auth_key: string; unlock_mode: string; new: Record<string, unknown> }) =>
    this.call('POST', '/auth/password', body)
  /** Forgot the second password: replace it from this device, where the vault is open. */
  resetSecondPassword = (body: { cloud_token: string; account_password?: string; account_reauth_token?: string; new: Record<string, unknown>; signature: Signature; unlock_mode?: Account['unlock_mode'] }) =>
    this.call('POST', '/auth/second-password/reset', { unlock_mode: 'second_password', ...body })
  deleteAccount = (authKey: string) => this.call('DELETE', '/auth/account', { auth_key: authKey })

  /** Everything since `since`, a page at a time: a large vault never has to fit in one answer. app=4: follows policies. */
  sync = async (since: number): Promise<SyncResult> => {
    const first = await this.call<SyncResult>('GET', `/sync?since=${since}&page=1000&app=4`)
    for (let next = first.next; next;) {
      const more = await this.call<SyncResult>('GET', `/sync?since=${since}&page=1000&app=4&cursor=${encodeURIComponent(next)}`)
      first.items.push(...more.items)
      next = more.next
    }
    return first
  }
  createVault = (id: string, metadata: Envelope, wrapped: WrappedKey, org?: OrgVaultFields) =>
    this.call<RemoteVault>('POST', '/vaults', { id, metadata, wrapped_key: wrapped, ...org })
  updateVault = (id: string, metadata: Envelope, keyEpoch = 1) => this.call<RemoteVault>('PATCH', `/vaults/${id}`, { metadata, ...epoch(keyEpoch) })
  rotateVaultKey = (id: string, body: RotateVaultKeyBody) =>
    this.call<{ key_epoch: number; revision: number }>('POST', `/vaults/${id}/rotate-key`, body)
  deleteVault = (id: string) => this.call('DELETE', `/vaults/${id}`)
  putItem = (vault: string, item: string, data: Envelope | ItemV2, expectedVersion: number, keyEpoch = 1) =>
    this.call<RemoteItem>('PUT', `/vaults/${vault}/items/${item}`, { data, expected_version: expectedVersion, key_epoch: keyEpoch })
  deleteItem = (vault: string, item: string, expectedVersion: number) =>
    this.call('DELETE', `/vaults/${vault}/items/${item}?expected_version=${expectedVersion}`)
  moveItem = (vault: string, item: string, expectedVersion: number, toVault: string, toItem: string, data: Envelope | ItemV2, toKeyEpoch = 1) =>
    this.call<RemoteItem>('POST', `/vaults/${vault}/items/${item}/move`,
      { expected_version: expectedVersion, to_vault_id: toVault, to_item_id: toItem, data, to_key_epoch: toKeyEpoch })

  // Links to one item
  shared = () => this.call<{ links: RemoteLink[]; vaults: SharedVault[] }>('GET', '/shared')
  createLink = (body: { id: string; vault_id: string; item_id: string; access_hash: string; data: Envelope; owner: Envelope; once: boolean; expires_at: string; emails: string[] }) =>
    this.call<RemoteLink>('POST', '/item-links', body)
  updateLink = (id: string, body: { once: boolean; expires_at: string }) => this.call<RemoteLink>('PATCH', `/item-links/${id}`, body)
  revokeLink = (id: string) => this.call('DELETE', `/item-links/${id}`)

  // Sharing (api.md "Sharing")
  lookup = (email: string) => this.call<UserKeys>('POST', '/users/lookup', { email })
  userKeys = (userId: string) => this.call<UserKeys>('GET', `/auth/keys/${userId}`)
  members = (vault: string) => this.call<{ members: RemoteMember[]; invites: RemoteInvite[]; teams?: RemoteVaultTeam[] }>('GET', `/vaults/${vault}/members`)
  addMember = (vault: string, body: { user_id: string; role: MemberRole; wrapped_key: WrappedKey; grant_signature: Signature }, keyEpoch = 1) =>
    this.call('POST', `/vaults/${vault}/members`, { ...body, ...epoch(keyEpoch) })
  updateMember = (vault: string, userId: string, role: MemberRole, grantSignature: Signature, keyEpoch = 1) =>
    this.call('PATCH', `/vaults/${vault}/members/${userId}`, { role, grant_signature: grantSignature, ...epoch(keyEpoch) })
  removeMember = (vault: string, userId: string) => this.call('DELETE', `/vaults/${vault}/members/${userId}`)
  invite = (vault: string, email: string, role: MemberRole) => this.call<RemoteInvite>('POST', `/vaults/${vault}/invites`, { email, role })
  cancelInvite = (vault: string, id: string) => this.call('DELETE', `/vaults/${vault}/invites/${id}`)

  // Organisations (api.md "Organisations")
  createOrg = (body: { id: string; name: string; logo: string | null; log: LogEntry[]; recovery_public: string; recovery_wrapped: WrappedKey; recovery_kit: Envelope }) =>
    this.call<RemoteOrg>('POST', '/orgs', body)
  updateOrg = (org: string, body: { name?: string; logo?: string; remove_logo?: boolean; domains?: string[] }) =>
    this.call<RemoteOrg>('PATCH', `/orgs/${org}`, body)
  orgLog = (org: string, after: number) =>
    this.call<{ entries: LogEntry[]; keys: Record<string, KeysJSON> }>('GET', `/orgs/${org}/log?after=${after}`)
  askOrgDeletion = (org: string, name: string) => this.call<RemoteOrg>('POST', `/orgs/${org}/deletion`, { name })
  stopOrgDeletion = (org: string) => this.call<RemoteOrg>('DELETE', `/orgs/${org}/deletion`)
  orgTeams = (org: string) => this.call<RemoteTeam[]>('GET', `/orgs/${org}/teams`)
  createTeam = (org: string, body: { id: string; name: string; is_default: boolean; public: string; recovery: { wrapped: WrappedKey; epoch: number }; log: LogEntry[]; wrapped: WrappedKey }) =>
    this.call('POST', `/orgs/${org}/teams`, body)
  updateTeam = (org: string, team: string, body: { name?: string; is_default?: boolean }) => this.call('PATCH', `/orgs/${org}/teams/${team}`, body)
  removeTeam = (org: string, team: string, entry: LogEntry) => this.call('POST', `/orgs/${org}/teams/${team}/remove`, { entry })
  changeTeamMember = (org: string, team: string, userId: string, body: { entry: LogEntry; keys: Record<string, WrappedKey> }) =>
    this.call('POST', `/orgs/${org}/teams/${team}/members/${userId}`, body)
  rotateTeamKey = (org: string, team: string, body: { entry: LogEntry; public: string; recovery: { wrapped: WrappedKey; epoch: number }; members: Record<string, { wrapped: WrappedKey; key_version: number }> }) =>
    this.call('POST', `/orgs/${org}/teams/${team}/rotate-key`, body)
  shareWithTeam = (vault: string, team: string, body: { role: MemberRole; wrapped_key: WrappedKey; team_epoch: number; grant_signature: Signature; key_epoch: number }) =>
    this.call('PUT', `/vaults/${vault}/teams/${team}`, body)
  unshareWithTeam = (vault: string, team: string) => this.call('DELETE', `/vaults/${vault}/teams/${team}`)
  personAccess = (org: string, userId: string) => this.call<PersonAccess[]>('GET', `/orgs/${org}/people/${userId}/access`)
  orgPeople = (org: string) => this.call<OrgPerson[]>('GET', `/orgs/${org}/people`)
  orgDashboard = (org: string) => this.call<OrgDashboard>('GET', `/orgs/${org}/dashboard`)
  orgEvents = (org: string, filter: EventFilter) =>
    this.call<OrgEvent[]>('GET', `/orgs/${org}/events?${new URLSearchParams(Object.entries(filter).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]))}`)
  reportEvents = (org: string, events: ReportedEvent[]) => this.call('POST', `/orgs/${org}/events`, { events })
  billing = (org: string) => this.call<Billing>('GET', `/orgs/${org}/billing`)
  setBillingDetails = (org: string, details: BillingDetails) => this.call<Billing>('PUT', `/orgs/${org}/billing/details`, details)
  setSeats = (org: string, seats: number) => this.call<Billing>('PUT', `/orgs/${org}/billing/seats`, { seats })
  billingAction = (org: string, action: 'subscribe' | 'cancel' | 'refresh', body?: { seats: number }) =>
    this.call<Billing>('POST', `/orgs/${org}/billing/${action}`, body)
  orgInvites = (org: string) => this.call<OrgInvite[]>('GET', `/orgs/${org}/invites`)
  inviteToOrg = (org: string, invites: { email: string; role: OrgRole }[]) =>
    this.call<InviteResult>('POST', `/orgs/${org}/invites`, { invites })
  resendOrgInvite = (org: string, id: string) => this.call<OrgInvite>('POST', `/orgs/${org}/invites/${id}/resend`)
  cancelOrgInvite = (org: string, id: string) => this.call('DELETE', `/orgs/${org}/invites/${id}`)
  myOrgInvites = () => this.call<MyOrgInvite[]>('GET', '/org-invites')
  answerOrgInvite = (id: string, answer: 'accept' | 'decline') => this.call('POST', `/org-invites/${id}/${answer}`)
  /** Changes written to the organisation log carry their signed entry. */
  changeOrgMember = (org: string, user: string, change: 'confirm' | 'role' | 'remove', body: { entry: LogEntry | null; recovery_wrapped?: WrappedKey }) =>
    this.call('POST', `/orgs/${org}/members/${user}/${change}`, body)
  /** The unlock password again, for roles, policies and the recovery key. Good for ten minutes on this device. */
  confirmPassword = (authKey: string) => this.call('POST', '/auth/confirm', { auth_key: authKey })
  checkTwoStep = (cloudToken: string) => this.call<{ two_step: boolean }>('POST', '/auth/two-step', { cloud_token: cloudToken })
  setPolicies = (org: string, policies: Policies) => this.call<Policies>('PUT', `/orgs/${org}/policies`, policies)
  orgVaults = (org: string) => this.call<OrgVault[]>('GET', `/orgs/${org}/vaults`)
  lostAccess = (org: string) => this.call<LostAccess[]>('GET', `/orgs/${org}/lost-access`)
  restore = (org: string, userId: string, body: { vaults: Record<string, GivenVault>; teams: Record<string, Record<string, WrappedKey>> }) =>
    this.call('POST', `/orgs/${org}/members/${userId}/restore`, body)
  recoveries = (org: string) => this.call<RemoteRecovery[]>('GET', `/orgs/${org}/recoveries`)
  requestRecovery = (org: string, body: { purpose: RecoveryPurpose; for_user?: string; vaults?: string[] }) =>
    this.call<RemoteRecovery>('POST', `/orgs/${org}/recoveries`, body)
  approveRecovery = (org: string, id: string) => this.call<RemoteRecovery>('POST', `/orgs/${org}/recoveries/${id}/approve`)
  cancelRecovery = (org: string, id: string) => this.call('DELETE', `/orgs/${org}/recoveries/${id}`)
  openRecovery = (org: string, id: string) => this.call<RecoveryVault[]>('POST', `/orgs/${org}/recoveries/${id}/open`)
  finishRecovery = (org: string, id: string, vaults: Record<string, GivenVault>) => this.call('POST', `/orgs/${org}/recoveries/${id}/finish`, { vaults })
  newRecoveryKey = (org: string, id: string, body: NewRecoveryKeyBody) => this.call('POST', `/orgs/${org}/recoveries/${id}/new-key`, body)
  offboard = (org: string, userId: string) => this.call<Departure>('POST', `/orgs/${org}/members/${userId}/offboard`)
  departures = (org: string) => this.call<Departure[]>('GET', `/orgs/${org}/departures`)
  departureItems = (org: string, id: string) => this.call<DepartureItem[]>('GET', `/orgs/${org}/departures/${id}/items`)
  tickDepartureItems = (org: string, id: string, items: string[], done: boolean) =>
    this.call('POST', `/orgs/${org}/departures/${id}/items`, { items, done })
  orgMemberAction = (org: string, user: string, action: 'suspend' | 'unsuspend' | 'sign-out') =>
    this.call('POST', `/orgs/${org}/members/${user}/${action}`)

  newAttachment = (vault: string, item: string, id: string, size: number) =>
    this.call<{ id: string; upload_url: string; upload_headers: Record<string, string> }>(
      'POST', `/vaults/${vault}/items/${item}/attachments`, { id, size })
  completeAttachment = (vault: string, id: string) => this.call('POST', `/vaults/${vault}/attachments/${id}/complete`)
  attachmentDownload = (vault: string, id: string) =>
    this.call<{ download_url: string; size: number }>('GET', `/vaults/${vault}/attachments/${id}`)
  deleteAttachment = (vault: string, id: string) => this.call('DELETE', `/vaults/${vault}/attachments/${id}`)
  storageUsage = () => this.call<StorageUsage>('GET', '/attachments/usage')
}

export async function uploadBlob(url: string, headers: Record<string, string>, blob: Uint8Array) {
  let res: Response
  try {
    res = await fetch(url, { method: 'PUT', headers, body: blob as BodyInit })
  } catch {
    throw new ApiError(0, 'upload_failed', 'The file couldn’t be uploaded. Check your connection.')
  }
  if (!res.ok) throw new ApiError(res.status, 'upload_failed', `The file couldn’t be uploaded (${res.status}).`)
}

export async function downloadBlob(url: string): Promise<Uint8Array> {
  let res: Response
  try {
    res = await fetch(url)
  } catch {
    throw new ApiError(0, 'download_failed', 'The file couldn’t be downloaded. Check your connection.')
  }
  if (!res.ok) throw new ApiError(res.status, 'download_failed', `The file couldn’t be downloaded (${res.status}).`)
  return new Uint8Array(await res.arrayBuffer())
}

export type { Signature }
