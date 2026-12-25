/**
 * The browser extension's connection to this desktop app (spec: browser-desktop.md in pass-ios).
 *
 * The desktop app only carries messages between the extension and this window; everything else happens here, so the
 * account key never leaves the window except sealed to a paired extension's X-Wing key. Every unlock is approved in
 * the app (the PIN or the password, as Touch ID is on the Mac).
 */
import { sha256 } from '@noble/hashes/sha2.js'
import * as V from '../crypto/vsp'
import type { KeyValue } from './store'

export const PAIRS_KEY = 'vsp.browserPairs'
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
/** How long the extension waits for an answer. */
const ASK_FOR = 3 * 60_000

export interface AppState { signedIn: boolean; unlocked: boolean; email: string | null }
export interface Pairing { publicKey: string; browser: string; at: number }
interface Request { id: number; method: string; params?: Record<string, unknown> }

/** What the window shows: pair this browser, or unlock it. */
export type Ask = { kind: 'pair'; browser: string; code: string } | { kind: 'unlock'; browser: string }

/** The desktop app's side: messages to and from extensions, one number per connection. */
export interface NativeChannel {
  onMessage(fn: (conn: number, message: unknown) => void): void
  onClosed(fn: (conn: number) => void): void
  send(conn: number, message: unknown): Promise<void>
}

export interface LinkDeps {
  local: KeyValue | null
  version(): string
  state(): AppState
  /** The open vault's account key, or null. */
  accountKey(): Uint8Array | null
  /** Shows the request in the window; resolves once the person decided (the vault is open after an approved unlock). */
  approve(ask: Ask): Promise<boolean>
}

/** The code the app and the extension both show while pairing. */
export function pairingCode(publicKey: Uint8Array) {
  const h = sha256(V.concat(V.utf8('vsp:v1:browser-pair:'), publicKey))
  const n = ((h[0] << 24) | (h[1] << 16) | (h[2] << 8) | h[3]) >>> 0
  let out = ''
  for (let i = 0; i < 6; i++) out += ALPHABET.charAt((n >>> (27 - 5 * i)) & 31)
  return `${out.slice(0, 3)}-${out.slice(3)}`
}

export const unlockAad = (email: string, nonce: string) => `vsp:v1:browser-unlock:${email.toLowerCase()}:${nonce}`

export async function sealUnlock(publicKey: Uint8Array, accountKey: Uint8Array, email: string, nonce: string, eseed?: Uint8Array) {
  const { ss, ct } = V.xwingEncapsulate(publicKey, eseed)
  return { ciphertext: V.b64(ct), sealed: await V.seal(V.hkdf(ss, 'vsp:v1:browser-unlock'), accountKey, unlockAad(email, nonce)) }
}

class Refused extends Error { constructor(readonly code: string, message: string) { super(message) } }

export class BrowserLink {
  private watchers = new Set<number>()
  private busy = false
  private last = ''

  constructor(private channel: NativeChannel, private deps: LinkDeps) {
    channel.onMessage((conn, m) => void this.handle(conn, m as Request))
    channel.onClosed((conn) => this.watchers.delete(conn))
  }

  get pairings(): Pairing[] {
    try { return JSON.parse(this.deps.local?.getItem(PAIRS_KEY) ?? '[]') as Pairing[] } catch { return [] }
  }
  private savePairings(list: Pairing[]) {
    try { this.deps.local?.setItem(PAIRS_KEY, JSON.stringify(list)) } catch { /* storage blocked */ }
  }
  unpair(publicKey: string) { this.savePairings(this.pairings.filter((p) => p.publicKey !== publicKey)) }
  unpairAll() { this.savePairings([]) }
  private paired(publicKey: unknown) { return typeof publicKey === 'string' && this.pairings.some((p) => p.publicKey === publicKey) }

  /** The app's lock state changed: tell the extensions that follow it. */
  stateChanged() {
    const state = this.deps.state()
    const text = JSON.stringify(state)
    if (text === this.last) return
    this.last = text
    for (const conn of this.watchers) void this.channel.send(conn, { event: 'state', state }).catch(() => this.watchers.delete(conn))
  }

  private async handle(conn: number, req: Request) {
    if (!req || typeof req.id !== 'number' || typeof req.method !== 'string') return
    const reply = (body: Record<string, unknown>) => this.channel.send(conn, { id: req.id, ...body }).catch(() => {})
    try {
      reply({ result: await this.answer(conn, req.method, req.params ?? {}) })
    } catch (e) {
      const code = e instanceof Refused ? e.code : 'failed'
      reply({ error: { code, message: e instanceof Error ? e.message : 'Something went wrong.' } })
    }
  }

  private async answer(conn: number, method: string, p: Record<string, unknown>): Promise<Record<string, unknown>> {
    const browser = typeof p.browser === 'string' && p.browser.length <= 40 ? p.browser : 'your browser'
    switch (method) {
      case 'hello':
        return { app: 'VaultSpec Pass', version: this.deps.version(), paired: this.paired(p.publicKey), state: this.deps.state() }
      case 'status':
        return { paired: this.paired(p.publicKey), state: this.deps.state() }
      case 'watch':
        this.watchers.add(conn)
        setTimeout(() => void this.channel.send(conn, { event: 'state', state: this.deps.state() }).catch(() => {}), 0)
        return {}
      case 'unpair':
        if (typeof p.publicKey === 'string') this.unpair(p.publicKey)
        return {}
      case 'pair': {
        const key = this.publicKey(p.publicKey)
        if (this.paired(p.publicKey)) return { paired: true }
        if (!(await this.ask({ kind: 'pair', browser, code: pairingCode(key) }))) throw new Refused('declined', 'Not allowed.')
        this.savePairings([...this.pairings.filter((x) => x.publicKey !== p.publicKey), { publicKey: p.publicKey as string, browser, at: Date.now() }])
        return { paired: true }
      }
      case 'unlock': {
        if (!this.paired(p.publicKey)) throw new Refused('not_paired', 'This browser isn’t connected.')
        const key = this.publicKey(p.publicKey)
        const state = this.deps.state()
        if (!state.signedIn || !state.email) throw new Refused('not_signed_in', 'Not signed in.')
        const email = typeof p.email === 'string' ? p.email.toLowerCase() : ''
        if (email !== state.email.toLowerCase()) throw new Refused('other_account', 'Signed in to a different account.')
        const nonce = typeof p.nonce === 'string' ? p.nonce : ''
        let nonceBytes: Uint8Array
        try { nonceBytes = V.unb64(nonce) } catch { nonceBytes = new Uint8Array() }
        if (nonceBytes.length !== 16) throw new Refused('failed', 'Bad request.')
        if (!(await this.ask({ kind: 'unlock', browser }))) throw new Refused('declined', 'Not allowed.')
        const accountKey = this.deps.accountKey()
        if (!accountKey) throw new Refused('locked', 'Locked.')
        return { email, ...(await sealUnlock(key, accountKey, email, nonce)) }
      }
      default:
        throw new Refused('unknown_method', 'Unknown method.')
    }
  }

  private publicKey(value: unknown): Uint8Array {
    let key: Uint8Array | null = null
    try { key = typeof value === 'string' ? V.unb64(value) : null } catch { key = null }
    if (!key || key.length !== 1216) throw new Refused('failed', 'Bad public key.')
    return key
  }

  /** One request at a time in the window; another browser asking meanwhile is told no. */
  private async ask(ask: Ask): Promise<boolean> {
    if (this.busy) return false
    this.busy = true
    try {
      return await Promise.race([this.deps.approve(ask), new Promise<boolean>((r) => setTimeout(() => r(false), ASK_FOR))])
    } finally {
      this.busy = false
    }
  }
}
