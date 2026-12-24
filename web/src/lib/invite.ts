import { AccountError, type Account, type Domain } from '../account'
import { ACCOUNT_API, type CloudTokens } from './api'

/**
 * Invites to move an older account to a VaultSpec account (version 2): an email with a 6-character code sends people
 * to pass.vaultspec.me/#/move-account. Code, then the current password, then a username.
 */
export const MOVE_ACCOUNT_ROUTE = 'move-account'
export const isMovingAccount = (hash = location.hash) => hash.replace(/^#\/?/, '') === MOVE_ACCOUNT_ROUTE

/** A–Z and 2–9 without O, 0, I and 1, as the email has it; spaces, dashes and case don't matter. */
export const normalizeInviteCode = (code: string) => code.replace(/[\s-]/g, '').toUpperCase()
export const inviteCodeLooksRight = (code: string) => /^[A-HJ-NP-Z2-9]{6}$/.test(normalizeInviteCode(code))

async function post<T>(path: string, body: unknown, token?: string): Promise<T> {
  const res = await fetch(`${ACCOUNT_API}/v2/${path}`, {
    method: 'POST', body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
  })
  const text = await res.text()
  const json = text ? JSON.parse(text) : {}
  if (!res.ok) throw new AccountError(res.status, json.error ?? 'error', json.message ?? 'Something went wrong. Try again.')
  return json as T
}

export const invites = {
  /** version 1: the old sign-in, then the move. version 2: moved already, signs in with OPAQUE. totp: an authenticator code too. */
  check: (email: string, code: string) => post<{ version: 1 | 2; totp: boolean }>('invite/check', { email, code: normalizeInviteCode(code) }),
  redeem: (email: string, code: string, password: string, totpCode?: string) =>
    post<CloudTokens>('invite/redeem', { email, code: normalizeInviteCode(code), password, totpCode: totpCode || undefined, device: 'web' }),
  /**
   * The username, which finishes the move. Cloud then signs out every session, turns two-step sign-in off and gives
   * this device a new session (moved). Not account/client.ts's claimUsername, which only returns the account.
   */
  claimUsername: (accessToken: string, name: string, domain: Domain) =>
    post<{ account: Account; moved?: boolean; twoStepWasOn?: boolean; session?: { accessToken: string; refreshToken: string } }>(
      'username', { name, domain }, accessToken),
}
