/** Item types, fields and helpers (protocol.md §6). Mirrors Model/Item.swift and ItemPayload.kt. */
import { hmac } from '@noble/hashes/hmac.js'
import { sha1 } from '@noble/hashes/legacy.js'
import { sha256, sha512 } from '@noble/hashes/sha2.js'
import { cardNetwork, NETWORKS } from './cards'

export type FieldKind =
  | 'text' | 'concealed' | 'totp' | 'url' | 'email' | 'phone' | 'date' | 'month_year' | 'multiline'
  | 'number' | 'concealed_multiline'

export const FIELD_KIND_LABEL: Record<FieldKind, string> = {
  text: 'Text', concealed: 'Password', totp: 'One-Time Password', url: 'Website', email: 'Email', phone: 'Phone',
  date: 'Date', month_year: 'Month & Year', multiline: 'Multi-line Text', number: 'Number',
  concealed_multiline: 'Secret Text',
}
export const CUSTOM_KINDS: FieldKind[] = ['text', 'concealed', 'totp', 'url', 'email', 'phone', 'date', 'month_year', 'multiline']
export const isSecret = (k: FieldKind) => k === 'concealed' || k === 'concealed_multiline'
export const kindOf = (wire: unknown): FieldKind => (wire as string) in FIELD_KIND_LABEL ? wire as FieldKind : 'text'

export interface FieldSpec { key: string; label: string; kind: FieldKind }

export type ItemType =
  | 'login' | 'password' | 'note' | 'api_credential' | 'card' | 'identity' | 'bank_account' | 'wifi' | 'ssh_key'
  | 'database' | 'server' | 'software_license' | 'crypto_wallet' | 'email_account' | 'passport' | 'driver_license'
  | 'aadhaar' | 'pan' | 'membership' | 'one_time_code' | 'environment'

const f = (key: string, label: string, kind: FieldKind = 'text'): FieldSpec => ({ key, label, kind })

export const TYPES: Record<ItemType, { label: string; fields: FieldSpec[] }> = {
  login: { label: 'Login', fields: [f('username', 'Username'), f('password', 'Password', 'concealed'), f('totp', 'One-Time Password', 'totp')] },
  password: { label: 'Password', fields: [f('password', 'Password', 'concealed')] },
  note: { label: 'Secure Note', fields: [] },
  api_credential: { label: 'API Credential', fields: [f('username', 'Username'), f('credential', 'Credential', 'concealed'), f('key_type', 'Type'), f('hostname', 'Hostname', 'url'), f('expires', 'Expires', 'date')] },
  card: { label: 'Credit Card', fields: [f('cardholder', 'Cardholder Name'), f('number', 'Card Number', 'concealed'), f('expiry', 'Expiry (MM/YY)'), f('cvv', 'Security Code', 'concealed'), f('pin', 'PIN', 'concealed'), f('card_type', 'Card Type'), f('bank_name', 'Bank')] },
  identity: { label: 'Identity', fields: [f('full_name', 'Full Name'), f('email', 'Email', 'email'), f('phone', 'Phone', 'phone'), f('company', 'Company'), f('address', 'Address', 'multiline'), f('birthday', 'Birthday', 'date')] },
  bank_account: { label: 'Bank Account', fields: [f('bank_name', 'Bank'), f('account_holder', 'Account Holder'), f('account_number', 'Account Number', 'concealed'), f('routing_code', 'IFSC / Routing Number'), f('swift', 'SWIFT / BIC'), f('pin', 'PIN', 'concealed')] },
  wifi: { label: 'Wi-Fi', fields: [f('ssid', 'Network Name'), f('password', 'Password', 'concealed'), f('security', 'Security')] },
  ssh_key: { label: 'SSH Key', fields: [f('private_key', 'Private Key', 'concealed_multiline'), f('public_key', 'Public Key', 'multiline'), f('passphrase', 'Passphrase', 'concealed')] },
  database: { label: 'Database', fields: [f('db_type', 'Type'), f('hostname', 'Server'), f('port', 'Port', 'number'), f('database', 'Database'), f('username', 'Username'), f('password', 'Password', 'concealed')] },
  server: { label: 'Server', fields: [f('url', 'URL', 'url'), f('username', 'Username'), f('password', 'Password', 'concealed')] },
  software_license: { label: 'Software License', fields: [f('license_key', 'License Key', 'concealed_multiline'), f('version', 'Version'), f('licensed_to', 'Licensed To'), f('registered_email', 'Registered Email', 'email'), f('expires', 'Expires', 'date')] },
  crypto_wallet: { label: 'Crypto Wallet', fields: [f('network', 'Network'), f('address', 'Wallet Address'), f('recovery_phrase', 'Recovery Phrase', 'concealed_multiline'), f('password', 'Password', 'concealed')] },
  email_account: { label: 'Email Account', fields: [f('email', 'Email', 'email'), f('password', 'Password', 'concealed'), f('imap_server', 'IMAP Server'), f('smtp_server', 'SMTP Server')] },
  passport: { label: 'Passport', fields: [f('full_name', 'Full Name'), f('passport_number', 'Passport Number'), f('nationality', 'Nationality'), f('issued', 'Issued', 'date'), f('expires', 'Expires', 'date')] },
  driver_license: { label: 'Driver License', fields: [f('full_name', 'Full Name'), f('license_number', 'License Number'), f('license_class', 'Class'), f('authority', 'Issuing Authority'), f('expires', 'Expires', 'date')] },
  aadhaar: { label: 'Aadhaar', fields: [f('full_name', 'Full Name'), f('aadhaar_number', 'Aadhaar Number', 'concealed'), f('vid', 'Virtual ID (VID)', 'concealed'), f('birthday', 'Date of Birth', 'date'), f('address', 'Address', 'multiline')] },
  pan: { label: 'PAN Card', fields: [f('full_name', 'Full Name'), f('pan_number', 'PAN'), f('father_name', "Father's Name"), f('birthday', 'Date of Birth', 'date')] },
  membership: { label: 'Membership', fields: [f('organization', 'Organization'), f('member_name', 'Member Name'), f('member_id', 'Member ID'), f('pin', 'PIN', 'concealed'), f('expires', 'Expires', 'date')] },
  one_time_code: { label: 'One-Time Code', fields: [f('issuer', 'Issuer'), f('username', 'Account'), f('totp', 'One-Time Password', 'totp')] },
  environment: { label: 'Environment', fields: [f('project', 'Project'), f('stage', 'Stage')] },
}

export const ALL_TYPES = Object.keys(TYPES) as ItemType[]
export const isKnownType = (t: unknown): t is ItemType => typeof t === 'string' && t in TYPES

export const NEW_ITEM_GROUPS: [string, ItemType[]][] = [
  ['Popular', ['login', 'password', 'note', 'one_time_code', 'api_credential']],
  ['Finance', ['card', 'bank_account', 'crypto_wallet']],
  ['Identity', ['identity', 'aadhaar', 'pan', 'passport', 'driver_license', 'membership']],
  ['Infrastructure', ['server', 'database', 'ssh_key', 'environment', 'wifi', 'email_account', 'software_license']],
]

export interface CustomField { id: string; label: string; kind: string; value: string; section?: string; [k: string]: unknown }
export interface Attachment { id: string; name: string; mime: string; size: number; key: string }
/** A passkey on a login (protocol.md §6, Passkeys). `key` is base64url PKCS#8; the web app only shows them. */
export interface Passkey {
  id: string; credential_id: string; rp_id: string; rp_name?: string; user_handle: string; user_name: string
  user_display_name?: string; key: string; created?: string; [k: string]: unknown
}
export const passkeysOf = (p: Payload): Passkey[] => Array.isArray(p.passkeys) ? (p.passkeys as Passkey[]).filter((k) => k && typeof k.rp_id === 'string') : []

/** The decrypted item JSON. Unknown keys are kept as they are. */
export interface Payload {
  type: string
  title: string
  notes?: string
  favorite?: boolean
  urls?: string[]
  fields?: CustomField[]
  attachments?: Attachment[]
  [key: string]: unknown
}

export const typeOf = (p: Payload): ItemType | null => isKnownType(p.type) ? p.type : null
export const typeLabel = (p: Payload) => typeOf(p) ? TYPES[typeOf(p)!].label : 'Item'
export const text = (p: Payload, key: string) => (typeof p[key] === 'string' ? p[key] as string : '')

export function newPayload(type: ItemType): Payload {
  return { type, title: '', favorite: false }
}

/** The line under the title in the list. */
export function subtitle(p: Payload): string {
  const t = typeOf(p)
  switch (t) {
    case 'login': return text(p, 'username') || host(p.urls?.[0] ?? '')
    case 'card': {
      const n = text(p, 'number').replace(/\D/g, '')
      const network = cardNetwork(p)
      return n ? [network ? NETWORKS[network].short : '', `•••• ${n.slice(-4)}`].filter(Boolean).join(' ') : text(p, 'cardholder')
    }
    case 'note': return (p.notes ?? '').split('\n')[0].slice(0, 80)
    case 'identity': return text(p, 'full_name') || text(p, 'email')
    case 'bank_account': return text(p, 'bank_name')
    case 'wifi': return text(p, 'ssid')
    case 'ssh_key': return text(p, 'key_type') || (text(p, 'public_key').split(' ')[0] ?? '')
    case 'database': return [text(p, 'db_type'), text(p, 'hostname')].filter(Boolean).join(' · ')
    case 'server': return host(text(p, 'url'))
    case 'email_account': return text(p, 'email')
    case 'api_credential': return text(p, 'hostname') || text(p, 'username')
    case 'crypto_wallet': return text(p, 'network')
    case 'passport': return text(p, 'full_name')
    case 'driver_license': return text(p, 'full_name')
    case 'aadhaar': return text(p, 'full_name')
    case 'pan': return [text(p, 'full_name'), text(p, 'pan_number')].filter(Boolean).join(' · ')
    case 'membership': return text(p, 'organization')
    case 'one_time_code': return text(p, 'username') || text(p, 'issuer')
    case 'software_license': return text(p, 'version') || text(p, 'licensed_to')
    case 'environment': {
      const keys = new Set(Array.isArray(p.variables)
        ? (p.variables as { key?: unknown }[]).filter((v) => v && typeof v.key === 'string' && v.key).map((v) => v.key) : [])
      return [text(p, 'stage'), keys.size ? `${keys.size} variable${keys.size === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ')
    }
    default: return ''
  }
}

export function displayTitle(p: Payload) {
  return p.title?.trim() || (typeOf(p) === 'login' && p.urls?.[0] ? host(p.urls[0]) : '')
    || (typeOf(p) === 'one_time_code' ? text(p, 'issuer') : '') || 'Untitled'
}

export function host(url: string): string {
  if (!url) return ''
  try { return new URL(url.includes('://') ? url : `https://${url}`).hostname.replace(/^www\./, '') } catch { return url }
}

export function matches(p: Payload, q: string): boolean {
  const needle = q.trim().toLowerCase()
  if (!needle) return true
  const hay = [p.title, p.notes, ...(p.urls ?? []), ...(p.attachments ?? []).map((a) => a.name),
    ...(p.fields ?? []).filter((x) => !isSecret(kindOf(x.kind))).map((x) => `${x.label} ${x.value}`),
    ...(typeOf(p) ? TYPES[typeOf(p)!].fields.filter((s) => !isSecret(s.kind) && s.kind !== 'totp').map((s) => text(p, s.key)) : []),
  ]
  return hay.some((h) => typeof h === 'string' && h.toLowerCase().includes(needle))
}

/** Custom fields grouped by section: unnamed first, then each section in order of first appearance. */
export function sections(fields: CustomField[] = []): [string, CustomField[]][] {
  const order: string[] = ['']
  const map = new Map<string, CustomField[]>([['', []]])
  for (const x of fields) {
    const s = (x.section ?? '').trim()
    if (!map.has(s)) { map.set(s, []); order.push(s) }
    map.get(s)!.push(x)
  }
  return order.map((s) => [s, map.get(s)!] as [string, CustomField[]]).filter(([s, xs]) => s === '' ? xs.length > 0 : true)
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`
  return `${(n / 1024 ** 3).toFixed(1)} GB`
}

export function groupCardNumber(n: string) {
  const d = n.replace(/\s/g, '')
  return d.length > 8 ? d.match(/.{1,4}/g)!.join(' ') : n
}

// ─── One-time codes ──────────────────────────────────────────────────────────

export interface Totp { secret: Uint8Array; digits: number; period: number; algorithm: 'SHA1' | 'SHA256' | 'SHA512' }

function base32(s: string): Uint8Array | null {
  const clean = s.toUpperCase().replace(/[\s=-]/g, '')
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = 0, value = 0
  const out: number[] = []
  for (const c of clean) {
    const i = A.indexOf(c)
    if (i < 0) return null
    value = (value << 5) | i
    bits += 5
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8 }
  }
  return out.length ? new Uint8Array(out) : null
}

export function parseTotp(input: string): Totp | null {
  const s = input.trim()
  if (!s) return null
  if (s.toLowerCase().startsWith('otpauth://')) {
    try {
      const u = new URL(s)
      if (u.host.toLowerCase() !== 'totp') return null
      const secret = base32(u.searchParams.get('secret') ?? '')
      if (!secret) return null
      const alg = (u.searchParams.get('algorithm') ?? 'SHA1').toUpperCase()
      return {
        secret,
        digits: Math.min(8, Math.max(6, Number(u.searchParams.get('digits')) || 6)),
        period: Math.max(1, Number(u.searchParams.get('period')) || 30),
        algorithm: alg === 'SHA256' || alg === 'SHA512' ? alg : 'SHA1',
      }
    } catch { return null }
  }
  const secret = base32(s)
  return secret ? { secret, digits: 6, period: 30, algorithm: 'SHA1' } : null
}

export function totpCode(t: Totp, now = Date.now()): string {
  const counter = Math.floor(now / 1000 / t.period)
  const msg = new Uint8Array(8)
  new DataView(msg.buffer).setBigUint64(0, BigInt(counter))
  const hash = t.algorithm === 'SHA256' ? sha256 : t.algorithm === 'SHA512' ? sha512 : sha1
  const mac = hmac(hash, t.secret, msg)
  const o = mac[mac.length - 1] & 15
  const bin = ((mac[o] & 127) << 24) | (mac[o + 1] << 16) | (mac[o + 2] << 8) | mac[o + 3]
  return String(bin % 10 ** t.digits).padStart(t.digits, '0')
}

/** Why `input` can't be used as a TOTP, or null when it can. */
export function totpProblem(input: string): string | null {
  const s = input.trim().toLowerCase()
  if (!s) return null
  if (s.startsWith('otpauth-migration://')) return 'This is a Google Authenticator export. Export the accounts one at a time instead.'
  if (s.startsWith('otpauth://hotp')) return 'Counter-based (HOTP) codes aren’t supported. Only time-based codes are.'
  return parseTotp(input) ? null : 'This isn’t a setup key or otpauth:// link.'
}

/** Issuer and account name from an otpauth:// link, for prefilling a new item. */
export function otpauthLabel(link: string): { issuer: string; account: string } {
  try {
    const u = new URL(link.trim())
    const label = decodeURIComponent(u.pathname.replace(/^\/+/, ''))
    const [a, b] = label.includes(':') ? [label.slice(0, label.indexOf(':')), label.slice(label.indexOf(':') + 1)] : ['', label]
    return { issuer: (u.searchParams.get('issuer') ?? a).trim(), account: b.trim() }
  } catch { return { issuer: '', account: '' } }
}

/** Every one-time code an item holds: the built-in `totp`, then `totp` custom fields. */
export function totpsOf(p: Payload): { id: string; label: string; value: string }[] {
  const out: { id: string; label: string; value: string }[] = []
  const t = typeOf(p)
  if (t && TYPES[t].fields.some((x) => x.key === 'totp') && text(p, 'totp')) out.push({ id: 'totp', label: 'One-Time Password', value: text(p, 'totp') })
  for (const x of p.fields ?? []) if (x.kind === 'totp' && x.value?.trim()) out.push({ id: x.id, label: x.label || 'One-Time Password', value: x.value })
  return out.filter((x) => parseTotp(x.value))
}

export const totpRemaining = (t: Totp, now = Date.now()) => t.period - Math.floor(now / 1000) % t.period
export const formatCode = (c: string) => c.length === 6 ? `${c.slice(0, 3)} ${c.slice(3)}` : c.length === 8 ? `${c.slice(0, 4)} ${c.slice(4)}` : c

// ─── Password generator ──────────────────────────────────────────────────────

export function generatePassword(length: number, opts: { digits: boolean; symbols: boolean }): string {
  const lower = 'abcdefghijkmnopqrstuvwxyz', upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ', digits = '23456789', symbols = '!@#$%^&*-_=+?'
  const sets = [lower, upper, ...(opts.digits ? [digits] : []), ...(opts.symbols ? [symbols] : [])]
  const all = sets.join('')
  const pick = (s: string) => {
    const limit = 256 - (256 % s.length)
    for (;;) {
      const b = crypto.getRandomValues(new Uint8Array(1))[0]
      if (b < limit) return s[b % s.length]
    }
  }
  for (;;) {
    const chars = Array.from({ length }, () => pick(all))
    if (sets.every((s) => chars.some((c) => s.includes(c)))) return chars.join('')
  }
}

/** A uniformly random integer in [0, n), from the browser's secure random source. */
function randomInt(n: number): number {
  const limit = Math.floor(0x1_0000_0000 / n) * n
  for (;;) {
    const v = crypto.getRandomValues(new Uint32Array(1))[0]
    if (v < limit) return v % n
  }
}
const pickOne = <T,>(list: readonly T[]) => list[randomInt(list.length)]

// ─── Username generator ──────────────────────────────────────────────────────

const ADJECTIVES = [
  'amber', 'arctic', 'astral', 'atomic', 'azure', 'blazing', 'bold', 'brave', 'brisk', 'cobalt', 'cosmic', 'crimson', 'crystal', 'cyber',
  'dapper', 'daring', 'dusky', 'electric', 'ember', 'epic', 'feral', 'fierce', 'frosty', 'fuzzy', 'galactic', 'gilded', 'glitchy', 'golden',
  'hidden', 'hyper', 'icy', 'indigo', 'iron', 'jade', 'jolly', 'kinetic', 'lucky', 'lunar', 'magnetic', 'mellow', 'midnight', 'mighty',
  'mystic', 'neon', 'nimble', 'noble', 'nova', 'obsidian', 'orbital', 'pixel', 'plasma', 'polar', 'prism', 'quantum', 'quiet', 'radiant',
  'rapid', 'retro', 'rogue', 'royal', 'rusty', 'savage', 'scarlet', 'shadow', 'silent', 'silver', 'sly', 'solar', 'sonic', 'spicy',
  'stellar', 'stormy', 'swift', 'teal', 'thunder', 'turbo', 'twilight', 'ultra', 'velvet', 'vivid', 'wild', 'wired', 'witty', 'zen', 'zesty',
] as const
const NOUNS = [
  'alpaca', 'anchor', 'arrow', 'badger', 'beacon', 'bison', 'blade', 'bolt', 'cactus', 'cipher', 'comet', 'condor', 'coyote', 'cobra',
  'dragon', 'drift', 'echo', 'falcon', 'ferret', 'fox', 'galaxy', 'gecko', 'ghost', 'glacier', 'griffin', 'harbor', 'hawk', 'heron',
  'jaguar', 'jet', 'koala', 'kraken', 'lynx', 'mango', 'meteor', 'monk', 'moose', 'nebula', 'ninja', 'nomad', 'octopus', 'orbit', 'otter',
  'owl', 'panda', 'panther', 'parrot', 'phoenix', 'pilot', 'pixel', 'puma', 'quasar', 'raccoon', 'ranger', 'raven', 'rocket', 'ronin',
  'sage', 'samurai', 'shark', 'sparrow', 'specter', 'sphinx', 'squid', 'storm', 'tiger', 'titan', 'toucan', 'vertex', 'viper', 'voyager',
  'walrus', 'wizard', 'wolf', 'yeti', 'zebra', 'zephyr',
] as const

export interface UsernameOptions { words: 2 | 3; separator: '' | '_' | '.' | '-'; capitalize: boolean; digits: boolean }

/** A memorable handle like NeonFalcon42 or silent_quantum_otter. */
export function generateUsername(o: UsernameOptions): string {
  for (;;) {
    const words = o.words === 3 ? [pickOne(ADJECTIVES), pickOne(ADJECTIVES), pickOne(NOUNS)] : [pickOne(ADJECTIVES), pickOne(NOUNS)]
    if (new Set(words).size !== words.length) continue
    const cased = words.map((w) => o.capitalize ? w[0].toUpperCase() + w.slice(1) : w)
    const number = o.digits ? String(randomInt(o.words === 3 ? 90 : 900) + (o.words === 3 ? 10 : 100)) : ''
    return cased.join(o.separator) + (number ? (o.separator && !o.capitalize ? o.separator : '') + number : '')
  }
}

// ─── PIN generator ───────────────────────────────────────────────────────────

const COMMON_PINS = new Set(['1212', '1004', '2000', '6969', '1122', '1313', '2001', '1010', '2580', '0852', '1379', '9731', '5683',
  '121212', '112233', '123123', '159753', '147258', '258369', '102030', '696969', '131313', '252525', '520520', '789456', '000007'])

/** True for PINs people guess first: repeats, runs (1234, 9876), mirrored or common ones, and birth years. */
export function isWeakPin(pin: string): boolean {
  const d = [...pin].map(Number)
  if (new Set(d).size <= Math.max(1, Math.floor(pin.length / 3))) return true
  const steps = d.slice(1).map((x, i) => (x - d[i] + 10) % 10)
  if (steps.every((x) => x === 1) || steps.every((x) => x === 9)) return true
  if (COMMON_PINS.has(pin)) return true
  const half = pin.length / 2
  if (pin.length % 2 === 0 && pin.slice(0, half) === pin.slice(half)) return true
  if (pin.length === 4 && /^(19|20)\d\d$/.test(pin)) return true
  return false
}

export function generatePin(length: number): string {
  for (;;) {
    const pin = Array.from({ length }, () => String(randomInt(10))).join('')
    if (length < 4 || !isWeakPin(pin)) return pin
  }
}

const COMMON = ['password', 'passw0rd', 'p@ssword', 'p@ssw0rd', 'iloveyou', 'football', 'sunshine', 'princess', 'letmein', 'welcome', 'qwerty',
  'asdfgh', 'zxcvbn', 'monkey', 'dragon', 'master', 'secret', 'admin', 'login']

/** Length for guessing: a common word, or a run like "aaa", "abc" or "321", counts as one character (protocol.md §10). */
export function guessLength(pw: string): number {
  let t = pw.toLowerCase()
  for (const w of COMMON) t = t.split(w).join('\0')
  const c = Array.from(t, (x) => x.codePointAt(0)!)
  let n = 0
  for (let i = 0; i < c.length; n++) {
    let j = i + 1
    const step = c[j] - c[i]
    if (Math.abs(step) <= 1) while (j < c.length && c[j] - c[j - 1] === step) j++
    i = j - i >= 3 ? j : i + 1
  }
  return n
}

export function strength(pw: string): { score: 0 | 1 | 2 | 3 | 4; label: string } {
  if (!pw) return { score: 0, label: '' }
  let pool = 0
  if (/\p{Ll}/u.test(pw)) pool += 26
  if (/\p{Lu}/u.test(pw)) pool += 26
  if (/\p{Nd}/u.test(pw)) pool += 10
  if (/[^\p{L}\p{Nd}]/u.test(pw)) pool += 32
  const bits = guessLength(pw) * Math.log2(Math.max(pool, 1))
  if (bits < 45) return { score: 1, label: 'Weak' }
  if (bits < 60) return { score: 2, label: 'Fair' }
  if (bits < 80) return { score: 3, label: 'Good' }
  return { score: 4, label: 'Strong' }
}

/** Whether an item holds something to change when a colleague leaves: a password, key, PIN, code or passkey. */
export function hasSecret(p: Payload): boolean {
  const type = typeOf(p)
  return (type ? TYPES[type].fields : []).some((f) => (isSecret(f.kind) || f.kind === 'totp') && !!text(p, f.key))
    || (p.fields ?? []).some((f) => (isSecret(kindOf(f.kind)) || f.kind === 'totp') && !!f.value) || passkeysOf(p).length > 0
}
