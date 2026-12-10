/**
 * Readers for other password managers' export files. Each returns the items grouped by the
 * vault or folder they came from; the import screen decides whether those become separate vaults.
 *
 * Anything a format has that VaultSpec has no built-in field for is kept as a custom field, so
 * nothing is silently dropped. File attachments are not part of these exports and aren't imported.
 */
import { strFromU8 } from 'fflate'
import type { CustomField, FieldKind, ItemType, Passkey, Payload } from '../lib/items'
import {
  csvHeader, csvRecords, expiry, field, ImportError, item, loginOrNote, looksLikeUrl, parseCSV, parseJSON,
  readZip, requireColumns, truthy, zipText,
} from './util'

export interface ParsedGroup { name: string; items: Payload[] }
export interface ParseResult { groups: ParsedGroup[]; skipped: number; notes: string[] }

export interface ImportFormat {
  id: string
  label: string
  accept: string[]
  steps: string[]
  parse: (file: { name: string; data: Uint8Array; text: () => string }) => ParseResult | Promise<ParseResult>
}

export interface ImportSource {
  id: string
  name: string
  monogram: string
  tint: string
  formats: ImportFormat[]
}

// ─── Grouping helper ─────────────────────────────────────────────────────────

class Collector {
  private groups = new Map<string, Payload[]>()
  skipped = 0
  notes: string[] = []
  add(group: string | undefined | null, p: Payload | null) {
    if (!p) { this.skipped++; return }
    const name = (group ?? '').trim()
    if (!this.groups.has(name)) this.groups.set(name, [])
    this.groups.get(name)!.push(p)
  }
  result(): ParseResult {
    const groups = [...this.groups.entries()].map(([name, items]) => ({ name, items }))
    if (!groups.some((g) => g.items.length)) throw new ImportError('No items were found in this file.')
    return { groups, skipped: this.skipped, notes: this.notes }
  }
}

const csvText = (f: { text: () => string }) => f.text()

// ─── Browsers ────────────────────────────────────────────────────────────────

function chromiumCSV(name: string): ImportFormat {
  return {
    id: 'csv', label: 'CSV (.csv)', accept: ['.csv'],
    steps: [`Open ${name} and go to Settings → Passwords (or Password Manager).`, 'Choose Export passwords and save the .csv file.'],
    parse: (f) => {
      const text = csvText(f)
      requireColumns(text, ['url', 'username', 'password'], name)
      const c = new Collector()
      for (const r of csvRecords(text)) {
        c.add('', loginOrNote({ title: r.name || r.url, username: r.username, password: r.password, urls: [r.url], notes: r.note ?? r.notes }))
      }
      return c.result()
    },
  }
}

const firefoxCSV: ImportFormat = {
  id: 'csv', label: 'CSV (.csv)', accept: ['.csv'],
  steps: ['Open about:logins in Firefox.', 'Click ••• → Export Passwords, then save the .csv file.'],
  parse: (f) => {
    const text = csvText(f)
    requireColumns(text, ['url', 'username', 'password'], 'Firefox')
    const c = new Collector()
    for (const r of csvRecords(text)) {
      const url = r.url && !r.url.startsWith('chrome://') ? r.url : ''
      c.add('', loginOrNote({ title: hostTitle(url) || r.httprealm, username: r.username, password: r.password, urls: [url] }))
    }
    return c.result()
  },
}

const appleCSV: ImportFormat = {
  id: 'csv', label: 'CSV (.csv)', accept: ['.csv'],
  steps: ['On Mac, open the Passwords app (or Safari → Settings → Passwords).', 'Choose File → Export All Passwords and save the .csv file.'],
  parse: (f) => {
    const text = csvText(f)
    requireColumns(text, ['title', 'url', 'username', 'password'], 'Apple Passwords')
    const c = new Collector()
    for (const r of csvRecords(text)) {
      c.add('', loginOrNote({ title: r.title, username: r.username, password: r.password, urls: [r.url], notes: r.notes, totp: r.otpauth }))
    }
    return c.result()
  },
}

function hostTitle(url: string) {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return url }
}

// ─── 1Password ───────────────────────────────────────────────────────────────

type OPValue = Record<string, unknown>
interface OPField { title?: string; id?: string; value?: OPValue }

const OP_CATEGORY: Record<string, ItemType> = {
  '001': 'login', '002': 'card', '003': 'note', '004': 'identity', '005': 'password', '100': 'software_license',
  '101': 'bank_account', '102': 'database', '103': 'driver_license', '105': 'membership', '106': 'passport',
  '109': 'wifi', '110': 'server', '111': 'email_account', '112': 'api_credential', '114': 'ssh_key', '115': 'crypto_wallet',
}

/** 1Password section field ids → our built-in keys, per type. */
const OP_FIELDS: Partial<Record<ItemType, Record<string, string>>> = {
  card: { cardholder: 'cardholder', ccnum: 'number', cvv: 'cvv', expiry: 'expiry', pin: 'pin' },
  identity: { email: 'email', defphone: 'phone', cellphone: 'phone', company: 'company', address: 'address', birthdate: 'birthday' },
  bank_account: { bankName: 'bank_name', owner: 'account_holder', accountNo: 'account_number', routingNo: 'routing_code', swift: 'swift', telephonePin: 'pin' },
  database: { database_type: 'db_type', hostname: 'hostname', port: 'port', database: 'database', username: 'username', password: 'password' },
  driver_license: { fullname: 'full_name', number: 'license_number', class: 'license_class', state: 'authority', expiry_date: 'expires' },
  membership: { org_name: 'organization', member_name: 'member_name', membership_no: 'member_id', pin: 'pin', expiry_date: 'expires' },
  passport: { fullname: 'full_name', number: 'passport_number', nationality: 'nationality', issue_date: 'issued', expiry_date: 'expires' },
  wifi: { network_name: 'ssid', wireless_password: 'password', wireless_security: 'security' },
  server: { url: 'url', username: 'username', password: 'password' },
  email_account: { pop_username: 'email', pop_password: 'password', pop_server: 'imap_server', smtp_server: 'smtp_server' },
  api_credential: { username: 'username', credential: 'credential', type: 'key_type', hostname: 'hostname', expires: 'expires' },
  software_license: { reg_code: 'license_key', product_version: 'version', reg_name: 'licensed_to', reg_email: 'registered_email', expiry_date: 'expires' },
  crypto_wallet: { recoveryPhrase: 'recovery_phrase', password: 'password', walletAddress: 'address' },
}

function opValue(v: OPValue | undefined, forCard = false): { value: string; kind: FieldKind } | null {
  if (!v) return null
  const [k, raw] = Object.entries(v)[0] ?? []
  if (raw == null || raw === '') return null
  switch (k) {
    case 'concealed': case 'creditCardNumber': return { value: String(raw), kind: 'concealed' }
    case 'totp': return { value: String(raw), kind: 'totp' }
    case 'url': return { value: String(raw), kind: 'url' }
    case 'phone': return { value: String(raw), kind: 'phone' }
    case 'email': return { value: typeof raw === 'object' ? String((raw as OPValue).email_address ?? '') : String(raw), kind: 'email' }
    case 'date': return { value: new Date(Number(raw) * 1000).toISOString().slice(0, 10), kind: 'date' }
    case 'monthYear': {
      const s = String(raw)
      return forCard ? { value: `${s.slice(4, 6)}/${s.slice(2, 4)}`, kind: 'text' } : { value: `${s.slice(0, 4)}-${s.slice(4, 6)}`, kind: 'month_year' }
    }
    case 'address': {
      const a = raw as OPValue
      return { value: [a.street, [a.city, a.state, a.zip].filter(Boolean).join(' '), a.country].filter(Boolean).join('\n'), kind: 'multiline' }
    }
    case 'sshKey': return { value: String((raw as OPValue).privateKey ?? ''), kind: 'concealed_multiline' }
    case 'reference': case 'file': return null
    default: return typeof raw === 'object' ? null : { value: String(raw), kind: 'text' }
  }
}

function op1puxItem(it: Record<string, unknown>, c: Collector, group: string) {
  const overview = (it.overview ?? {}) as OPValue
  const details = (it.details ?? {}) as OPValue
  const type = OP_CATEGORY[String(it.categoryUuid)] ?? 'note'
  const values: Record<string, string> = {}
  const fields: (CustomField | null)[] = []
  const map = OP_FIELDS[type] ?? {}
  for (const lf of (details.loginFields as OPValue[] | undefined) ?? []) {
    if (lf.designation === 'username') values.username ||= String(lf.value ?? '')
    else if (lf.designation === 'password') values.password ||= String(lf.value ?? '')
  }
  if (type === 'password' && details.password) values.password = String(details.password)
  for (const section of (details.sections as OPValue[] | undefined) ?? []) {
    const title = String(section.title ?? '')
    for (const sf of (section.fields as OPField[] | undefined) ?? []) {
      const v = opValue(sf.value, type === 'card' && sf.id === 'expiry')
      if (!v) continue
      if ((sf.value as OPValue)?.sshKey) {
        const meta = ((sf.value as OPValue).sshKey as OPValue).metadata as OPValue | undefined
        values.private_key = v.value
        if (meta?.publicKey) values.public_key = String(meta.publicKey)
        continue
      }
      const key = sf.id ? map[sf.id] : undefined
      if (key && !values[key]) { values[key] = v.value; continue }
      if (v.kind === 'totp' && type === 'login' && !values.totp) { values.totp = v.value; continue }
      if (type === 'identity' && (sf.id === 'firstname' || sf.id === 'lastname')) continue
      fields.push(field(sf.title || sf.id || 'Field', v.value, v.kind, title || undefined))
    }
  }
  if (type === 'identity') {
    const all = ((details.sections as OPValue[] | undefined) ?? []).flatMap((s) => (s.fields as OPField[] | undefined) ?? [])
    const get = (id: string) => opValue(all.find((x) => x.id === id)?.value)?.value ?? ''
    values.full_name = [get('firstname'), get('initial'), get('lastname')].filter(Boolean).join(' ')
  }
  const urls = [
    ...((overview.urls as OPValue[] | undefined) ?? []).map((u) => String(u.url ?? '')),
    String(overview.url ?? ''),
  ]
  if (String(it.categoryUuid) === '006') c.notes.push('Documents were imported as notes; their files aren’t included in 1Password exports we can read.')
  const p = item(type, {
    title: String(overview.title ?? ''), notes: String(details.notesPlain ?? ''), favorite: Number(it.favIndex) > 0,
    urls: type === 'login' ? urls : [], values, fields,
  })
  c.add(group, p)
}

const onePux: ImportFormat = {
  id: '1pux', label: '1PUX (.1pux)', accept: ['.1pux', '.zip'],
  steps: ['In the 1Password app, choose File → Export and pick your account.', 'Choose the 1PUX format, enter your password, and save the file.'],
  parse: (f) => {
    const files = readZip(f.data)
    const text = zipText(files, (n) => n.endsWith('export.data'))
    if (!text) throw new ImportError('This 1PUX file has no export.data inside.')
    const data = parseJSON(text, '1Password') as { accounts?: { attrs?: OPValue; vaults?: { attrs?: OPValue; items?: Record<string, unknown>[] }[] }[] }
    const c = new Collector()
    const accounts = data.accounts ?? []
    for (const account of accounts) {
      for (const vault of account.vaults ?? []) {
        const name = String(vault.attrs?.name ?? 'Vault')
        const group = accounts.length > 1 ? `${name} (${account.attrs?.accountName ?? 'account'})` : name
        for (const it of vault.items ?? []) {
          if (it.state === 'trashed') continue
          op1puxItem(it, c, group)
        }
      }
    }
    c.notes = [...new Set(c.notes)]
    return c.result()
  },
}

const onePasswordCSV: ImportFormat = {
  id: 'csv', label: 'CSV (.csv)', accept: ['.csv'],
  steps: ['In the 1Password app, choose File → Export.', 'Choose CSV and save the file. CSV includes logins and passwords only; 1PUX keeps everything.'],
  parse: (f) => {
    const text = csvText(f)
    const h = csvHeader(text)
    if (!h.includes('title') || !h.includes('password')) throw new ImportError('This doesn’t look like a 1Password CSV export.')
    const c = new Collector()
    for (const r of csvRecords(text)) {
      c.add('', loginOrNote({
        title: r.title, username: r.username, password: r.password, urls: [r.url ?? r.website, ...(r.urls ?? '').split(/[\n,]/)],
        totp: r.otpauth, notes: r.notes, favorite: truthy(r.favorite),
      }))
    }
    return c.result()
  },
}

// ─── Bitwarden ───────────────────────────────────────────────────────────────

interface BWItem {
  type: number; name?: string; notes?: string; favorite?: boolean; folderId?: string | null; collectionIds?: string[]
  login?: { username?: string; password?: string; totp?: string; uris?: { uri?: string }[]; fido2Credentials?: BWPasskey[] }
  card?: { cardholderName?: string; brand?: string; number?: string; expMonth?: string; expYear?: string; code?: string }
  identity?: Record<string, string | null>
  sshKey?: { privateKey?: string; publicKey?: string }
  fields?: { name?: string; value?: string; type?: number }[]
}

interface BWPasskey {
  credentialId?: string; keyType?: string; keyAlgorithm?: string; keyCurve?: string; keyValue?: string; rpId?: string
  rpName?: string; userHandle?: string; userName?: string; userDisplayName?: string; creationDate?: string
}

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const toB64url = (s: string) => s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

/** Bitwarden stores credential ids as a GUID, or as "b64." + base64url for ids that aren't 16 bytes. */
function bwCredentialId(id: string): string | null {
  if (id.startsWith('b64.')) return toB64url(id.slice(4))
  const hex = id.replace(/-/g, '')
  if (!/^[0-9a-f]{32}$/i.test(hex)) return null
  return b64url(new Uint8Array(hex.match(/../g)!.map((h) => parseInt(h, 16))))
}

/** Passkeys Bitwarden exported (ES256 only; protocol.md §6, Passkeys). */
export function bwPasskeys(list: BWPasskey[] | undefined): Passkey[] {
  return (list ?? []).flatMap((k) => {
    const credential_id = k.credentialId ? bwCredentialId(k.credentialId) : null
    if (!credential_id || !k.keyValue || !k.rpId || (k.keyAlgorithm && k.keyAlgorithm !== 'ECDSA') || (k.keyCurve && k.keyCurve !== 'P-256')) return []
    const created = k.creationDate && !Number.isNaN(Date.parse(k.creationDate)) ? new Date(k.creationDate).toISOString() : undefined
    return [{
      id: crypto.randomUUID(), credential_id, rp_id: k.rpId, ...(k.rpName ? { rp_name: k.rpName } : {}),
      user_handle: toB64url(k.userHandle ?? ''), user_name: k.userName ?? '', ...(k.userDisplayName ? { user_display_name: k.userDisplayName } : {}),
      key: toB64url(k.keyValue), ...(created ? { created } : {}),
    }]
  })
}

function bwFields(fields: BWItem['fields']) {
  return (fields ?? []).filter((x) => x.type !== 3).map((x) => field(x.name ?? 'Field', x.value, x.type === 1 ? 'concealed' : 'text'))
}

function bwItem(it: BWItem): Payload | null {
  const base = { title: it.name, notes: it.notes, favorite: it.favorite, fields: bwFields(it.fields) }
  switch (it.type) {
    case 1: {
      const passkeys = bwPasskeys(it.login?.fido2Credentials)
      const login = { ...base, username: it.login?.username, password: it.login?.password, totp: it.login?.totp, urls: (it.login?.uris ?? []).map((u) => u.uri) }
      if (!passkeys.length) return loginOrNote(login)
      return { ...item('login', { ...login, values: { username: login.username, password: login.password, totp: login.totp } }), passkeys }
    }
    case 2: return item('note', base)
    case 3: return item('card', { ...base, values: { cardholder: it.card?.cardholderName, number: it.card?.number, expiry: expiry(it.card?.expMonth, it.card?.expYear), cvv: it.card?.code }, fields: [...base.fields, field('Brand', it.card?.brand)] })
    case 4: {
      const i = it.identity ?? {}
      return item('identity', {
        ...base,
        values: {
          full_name: [i.title, i.firstName, i.middleName, i.lastName].filter(Boolean).join(' '), email: i.email, phone: i.phone, company: i.company,
          address: [i.address1, i.address2, i.address3, [i.city, i.state, i.postalCode].filter(Boolean).join(' '), i.country].filter(Boolean).join('\n'),
        },
        fields: [...base.fields, field('Username', i.username), field('SSN', i.ssn, 'concealed'), field('Passport Number', i.passportNumber), field('License Number', i.licenseNumber)],
      })
    }
    case 5: return item('ssh_key', { ...base, values: { private_key: it.sshKey?.privateKey, public_key: it.sshKey?.publicKey } })
    default: return null
  }
}

const bitwardenJSON: ImportFormat = {
  id: 'json', label: 'JSON (.json)', accept: ['.json'],
  steps: ['In Bitwarden, go to Tools → Export vault (or Settings → Vault → Export).', 'Choose .json, leave it unencrypted, and save the file.'],
  parse: (f) => {
    const data = parseJSON(f.text(), 'Bitwarden') as { encrypted?: boolean; folders?: { id: string; name: string }[]; collections?: { id: string; name: string }[]; items?: BWItem[] }
    if (data.encrypted) throw new ImportError('This export is password-protected. Export it again from Bitwarden without encryption, import it here, then delete the file.')
    if (!Array.isArray(data.items)) throw new ImportError('This doesn’t look like a Bitwarden JSON export.')
    const folders = new Map((data.folders ?? []).map((x) => [x.id, x.name]))
    const collections = new Map((data.collections ?? []).map((x) => [x.id, x.name]))
    const c = new Collector()
    for (const it of data.items) {
      const group = it.folderId ? folders.get(it.folderId) : it.collectionIds?.length ? collections.get(it.collectionIds[0]) : ''
      c.add(group, bwItem(it))
    }
    return c.result()
  },
}

const bitwardenCSV: ImportFormat = {
  id: 'csv', label: 'CSV (.csv)', accept: ['.csv'],
  steps: ['In Bitwarden, go to Tools → Export vault.', 'Choose .csv and save the file. CSV includes logins and notes only; JSON keeps cards and identities.'],
  parse: (f) => {
    const text = csvText(f)
    requireColumns(text, ['type', 'name', 'login_password'], 'Bitwarden')
    const c = new Collector()
    for (const r of csvRecords(text)) {
      const fields = (r.fields ?? '').split('\n').map((line) => {
        const at = line.indexOf(': ')
        return at > 0 ? field(line.slice(0, at), line.slice(at + 2)) : null
      })
      const base = { title: r.name, notes: r.notes, favorite: truthy(r.favorite), fields }
      const p = r.type === 'note' ? item('note', base)
        : loginOrNote({ ...base, username: r.login_username, password: r.login_password, totp: r.login_totp, urls: (r.login_uri ?? '').split(/[\n,]/) })
      c.add(r.folder ?? r.collections?.split(',')[0], p)
    }
    return c.result()
  },
}

// ─── LastPass ────────────────────────────────────────────────────────────────

const LP_NOTE_TYPES: Record<string, { type: ItemType; map: Record<string, string> }> = {
  'Credit Card': { type: 'card', map: { 'Name on Card': 'cardholder', Number: 'number', 'Security Code': 'cvv', 'Expiration Date': 'expiry' } },
  'Bank Account': { type: 'bank_account', map: { 'Bank Name': 'bank_name', 'Account Number': 'account_number', 'Routing Number': 'routing_code', 'SWIFT Code': 'swift', PIN: 'pin' } },
  Address: { type: 'identity', map: { Email: 'email', Phone: 'phone', Company: 'company', Birthday: 'birthday' } },
  Database: { type: 'database', map: { Type: 'db_type', Hostname: 'hostname', Port: 'port', Database: 'database', Username: 'username', Password: 'password' } },
  Server: { type: 'server', map: { Hostname: 'url', Username: 'username', Password: 'password' } },
  'Wi-Fi Password': { type: 'wifi', map: { SSID: 'ssid', Password: 'password', 'Connection Type': 'security' } },
  'Email Account': { type: 'email_account', map: { Username: 'email', Password: 'password', Server: 'imap_server', 'SMTP Server': 'smtp_server' } },
  Passport: { type: 'passport', map: { Name: 'full_name', Number: 'passport_number', Nationality: 'nationality', 'Issued Date': 'issued', 'Expiration Date': 'expires' } },
  "Driver's License": { type: 'driver_license', map: { Name: 'full_name', Number: 'license_number', 'License Class': 'license_class', State: 'authority', 'Expiration Date': 'expires' } },
  Membership: { type: 'membership', map: { Organization: 'organization', 'Member Name': 'member_name', 'Membership Number': 'member_id', PIN: 'pin', 'Expiration Date': 'expires' } },
  'SSH Key': { type: 'ssh_key', map: { 'Private Key': 'private_key', 'Public Key': 'public_key', 'Bit Strength': '', Passphrase: 'passphrase' } },
  'Software License': { type: 'software_license', map: { 'License Key': 'license_key', Version: 'version', Licensee: 'licensed_to', 'Email Address': 'registered_email', 'Expiration Date': 'expires' } },
}

function lastPassNote(title: string, extra: string, favorite: boolean): Payload {
  const lines = extra.split(/\r?\n/)
  if (!lines[0]?.startsWith('NoteType:')) return item('note', { title, notes: extra, favorite })
  const kind = lines[0].slice('NoteType:'.length).trim()
  const spec = LP_NOTE_TYPES[kind]
  const values: Record<string, string> = {}
  const fields: (CustomField | null)[] = []
  let notes = ''
  for (let i = 1; i < lines.length; i++) {
    const at = lines[i].indexOf(':')
    if (at < 0) continue
    const key = lines[i].slice(0, at), value = lines[i].slice(at + 1)
    if (key === 'Notes') { notes = [value, ...lines.slice(i + 1)].join('\n'); break }
    if (key === 'Language' || !value.trim()) continue
    const ours = spec?.map[key]
    if (ours) values[ours] = value
    else if (spec?.type === 'identity' && ['First Name', 'Middle Name', 'Last Name'].includes(key)) values.full_name = [values.full_name, value].filter(Boolean).join(' ')
    else fields.push(field(key, value, /password|pin|code|number/i.test(key) ? 'concealed' : 'text'))
  }
  if (spec?.type === 'card' && values.expiry) {
    const [month, year] = values.expiry.split(',')
    const m = new Date(`${month} 1, 2000`).getMonth() + 1
    values.expiry = m ? expiry(m, year) : values.expiry
  }
  return item(spec?.type ?? 'note', { title, notes, favorite, values, fields: spec ? fields : [field('Type', kind), ...fields] })
}

const lastPassCSV: ImportFormat = {
  id: 'csv', label: 'CSV (.csv)', accept: ['.csv'],
  steps: ['In the LastPass browser extension, open Account → Fix a problem yourself → Advanced → Export.', 'Save the export as a .csv file.'],
  parse: (f) => {
    const text = csvText(f)
    requireColumns(text, ['url', 'username', 'password', 'name', 'grouping'], 'LastPass')
    const c = new Collector()
    for (const r of csvRecords(text)) {
      const fav = truthy(r.fav)
      const p = r.url === 'http://sn'
        ? lastPassNote(r.name, r.extra ?? '', fav)
        : loginOrNote({ title: r.name, username: r.username, password: r.password, totp: r.totp, urls: [r.url], notes: r.extra, favorite: fav })
      c.add((r.grouping ?? '').replace(/\\/g, ' / '), p)
    }
    return c.result()
  },
}

// ─── Dashlane ────────────────────────────────────────────────────────────────

function dashlaneCredentials(text: string, c: Collector) {
  for (const r of csvRecords(text)) {
    c.add('', loginOrNote({
      title: r.title || hostTitle(r.url ?? ''), username: r.username || r.username2 || r.username3, password: r.password,
      urls: [r.url], totp: r.otpurl || r.otpsecret, notes: r.note,
      fields: [r.username2 && r.username ? field('Alternate Username', r.username2) : null, field('Category', r.category)],
    }))
  }
}

const dashlane: ImportFormat = {
  id: 'csv', label: 'CSV (.csv or .zip)', accept: ['.csv', '.zip'],
  steps: ['In the Dashlane web app, go to Settings → Export data.', 'Choose CSV and save the file. Dashlane may give you a .zip of several CSV files; pick the .zip.'],
  parse: (f) => {
    const c = new Collector()
    if (f.name.toLowerCase().endsWith('.zip')) {
      const files = readZip(f.data)
      const get = (n: string) => zipText(files, (x) => x.toLowerCase().endsWith(n))
      const creds = get('credentials.csv')
      if (creds) dashlaneCredentials(creds, c)
      const notes = get('securenotes.csv')
      if (notes) for (const r of csvRecords(notes)) c.add('', item('note', { title: r.title, notes: r.note }))
      const pay = get('payments.csv')
      if (pay) for (const r of csvRecords(pay)) {
        c.add('', r.type === 'bank'
          ? item('bank_account', { title: r.account_name, values: { bank_name: r.issuing_bank, account_holder: r.account_holder, account_number: r.account_number, routing_code: r.routing_number }, notes: r.note })
          : item('card', { title: r.account_name, values: { cardholder: r.account_holder, number: r.cc_number, cvv: r.code, expiry: expiry(r.expiration_month, r.expiration_year) }, notes: r.note }))
      }
      const ids = get('ids.csv')
      if (ids) for (const r of csvRecords(ids)) {
        const type: ItemType = r.type === 'passport' ? 'passport' : r.type === 'driver_license' ? 'driver_license' : 'note'
        c.add('', item(type, {
          title: r.name || r.type,
          values: type === 'passport' ? { full_name: r.name, passport_number: r.number, issued: r.issue_date, expires: r.expiration_date }
            : type === 'driver_license' ? { full_name: r.name, license_number: r.number, authority: r.state || r.place_of_issue, expires: r.expiration_date } : {},
          fields: type === 'note' ? [field('Type', r.type), field('Number', r.number, 'concealed')] : [],
        }))
      }
      if (!creds && !notes && !pay && !ids) throw new ImportError('This ZIP has none of Dashlane’s CSV files (credentials.csv, securenotes.csv…).')
    } else {
      const text = csvText(f)
      requireColumns(text, ['username', 'title', 'password'], 'Dashlane')
      dashlaneCredentials(text, c)
    }
    return c.result()
  },
}

// ─── Proton Pass ─────────────────────────────────────────────────────────────

interface ProtonItem {
  state?: number; pinned?: boolean; aliasEmail?: string
  data: {
    type: string
    metadata: { name?: string; note?: string }
    content: Record<string, unknown>
    extraFields?: { fieldName?: string; type?: string; data?: { content?: string; totpUri?: string } }[]
  }
}

function protonItem(it: ProtonItem): Payload | null {
  const d = it.data, ct = (d.content ?? {}) as Record<string, string & string[]>
  const fields = (d.extraFields ?? []).map((x) => field(x.fieldName ?? 'Field', x.data?.content ?? x.data?.totpUri,
    x.type === 'hidden' ? 'concealed' : x.type === 'totp' ? 'totp' : 'text'))
  const base = { title: d.metadata?.name, notes: d.metadata?.note, favorite: it.pinned, fields }
  switch (d.type) {
    case 'login': return loginOrNote({
      ...base, username: ct.itemUsername || ct.username || ct.itemEmail, password: ct.password, totp: ct.totpUri, urls: ct.urls ?? [],
      fields: [...fields, ct.itemUsername && ct.itemEmail ? field('Email', ct.itemEmail, 'email') : null],
    })
    case 'note': return item('note', base)
    case 'alias': return item('login', { ...base, values: { username: it.aliasEmail }, fields: [...fields, field('Alias', it.aliasEmail, 'email')] })
    case 'creditCard': {
      const [y, m] = String(ct.expirationDate ?? '').split('-')
      return item('card', { ...base, values: { cardholder: ct.cardholderName, number: ct.number, cvv: ct.verificationNumber, pin: ct.pin, expiry: m ? expiry(m, y) : '' } })
    }
    case 'identity': return item('identity', {
      ...base,
      values: {
        full_name: ct.fullName || [ct.firstName, ct.middleName, ct.lastName].filter(Boolean).join(' '), email: ct.email, phone: ct.phoneNumber,
        company: ct.company || ct.organization, birthday: ct.birthdate,
        address: [ct.streetAddress, [ct.city, ct.stateOrProvince, ct.zipOrPostalCode].filter(Boolean).join(' '), ct.countryOrRegion].filter(Boolean).join('\n'),
      },
    })
    case 'wifi': return item('wifi', { ...base, values: { ssid: ct.ssid, password: ct.password, security: ct.security } })
    case 'sshKey': return item('ssh_key', { ...base, values: { private_key: ct.privateKey, public_key: ct.publicKey } })
    default: return item('note', base)
  }
}

const protonZip: ImportFormat = {
  id: 'zip', label: 'ZIP or JSON (.zip, .json)', accept: ['.zip', '.json'],
  steps: ['In Proton Pass, go to Settings → Export.', 'Choose the unencrypted ZIP (JSON) format and save the file. PGP-encrypted exports can’t be read here.'],
  parse: (f) => {
    let text: string | null
    if (f.name.toLowerCase().endsWith('.zip')) text = zipText(readZip(f.data), (n) => n.endsWith('data.json'))
    else text = f.text()
    if (!text) throw new ImportError('This ZIP has no data.json inside. Export again without PGP encryption.')
    const data = parseJSON(text, 'Proton Pass') as { encrypted?: boolean; vaults?: Record<string, { name?: string; items?: ProtonItem[] }> }
    if (data.encrypted) throw new ImportError('This export is encrypted. Export again from Proton Pass without PGP encryption.')
    if (!data.vaults) throw new ImportError('This doesn’t look like a Proton Pass export.')
    const c = new Collector()
    for (const vault of Object.values(data.vaults)) {
      for (const it of vault.items ?? []) {
        if (it.state === 2) continue
        c.add(vault.name ?? 'Vault', protonItem(it))
      }
    }
    return c.result()
  },
}

const protonCSV: ImportFormat = {
  id: 'csv', label: 'CSV (.csv)', accept: ['.csv'],
  steps: ['In Proton Pass, go to Settings → Export.', 'Choose CSV and save the file.'],
  parse: (f) => {
    const text = csvText(f)
    requireColumns(text, ['type', 'name', 'password', 'vault'], 'Proton Pass')
    const c = new Collector()
    for (const r of csvRecords(text)) {
      const p = r.type === 'note' ? item('note', { title: r.name, notes: r.note })
        : loginOrNote({ title: r.name, username: r.username || r.email, password: r.password, urls: (r.url ?? '').split(','), totp: r.totp, notes: r.note })
      c.add(r.vault, p)
    }
    return c.result()
  },
}

// ─── Keeper ──────────────────────────────────────────────────────────────────

const keeperJSON: ImportFormat = {
  id: 'json', label: 'JSON (.json)', accept: ['.json'],
  steps: ['In the Keeper web vault, go to Settings → Export.', 'Choose JSON and save the file.'],
  parse: (f) => {
    const data = parseJSON(f.text(), 'Keeper') as { records?: Record<string, unknown>[] }
    if (!Array.isArray(data.records)) throw new ImportError('This doesn’t look like a Keeper JSON export.')
    const c = new Collector()
    for (const r of data.records) {
      const custom = (r.custom_fields ?? {}) as Record<string, unknown>
      let totp = ''
      const fields: (CustomField | null)[] = []
      for (const [k, v] of Object.entries(custom)) {
        if (k.startsWith('$oneTimeCode')) totp = String(v)
        else fields.push(field(k.replace(/^\$\w+::?/, '').replace(/:\d+$/, '') || k, typeof v === 'object' ? JSON.stringify(v) : v))
      }
      const folders = (r.folders ?? []) as { folder?: string; shared_folder?: string }[]
      const group = folders[0] ? [folders[0].shared_folder, folders[0].folder].filter(Boolean).join(' / ') : ''
      c.add(group.replace(/\\/g, ' / '), loginOrNote({
        title: String(r.title ?? ''), username: String(r.login ?? ''), password: String(r.password ?? ''),
        urls: [String(r.login_url ?? '')], totp, notes: String(r.notes ?? ''), fields,
      }))
    }
    return c.result()
  },
}

const keeperCSV: ImportFormat = {
  id: 'csv', label: 'CSV (.csv)', accept: ['.csv'],
  steps: ['In the Keeper web vault, go to Settings → Export.', 'Choose CSV and save the file.'],
  parse: (f) => {
    const rows = parseCSV(f.text())
    const c = new Collector()
    for (const r of rows) {
      const [folder, title, login, password, url, notes, shared, ...rest] = r
      const fields: (CustomField | null)[] = []
      let totp = ''
      for (let i = 0; i + 1 < rest.length; i += 2) {
        if (/^(\$oneTimeCode|TFC:Keeper)/i.test(rest[i])) totp = rest[i + 1]
        else fields.push(field(rest[i], rest[i + 1]))
      }
      c.add([shared, folder].filter(Boolean).join(' / ').replace(/\\/g, ' / '),
        loginOrNote({ title, username: login, password, urls: [url], notes, totp, fields }))
    }
    return c.result()
  },
}

// ─── NordPass ────────────────────────────────────────────────────────────────

const nordPassCSV: ImportFormat = {
  id: 'csv', label: 'CSV (.csv)', accept: ['.csv'],
  steps: ['In the NordPass app, go to Settings → Export Items.', 'Save the .csv file.'],
  parse: (f) => {
    const text = csvText(f)
    requireColumns(text, ['name', 'url', 'username', 'password'], 'NordPass')
    const c = new Collector()
    for (const r of csvRecords(text)) {
      if (r.type === 'folder') continue
      const base = { title: r.name, notes: r.note }
      let p: Payload
      if (r.type === 'credit_card') {
        const [m, y] = (r.expirydate ?? '').split('/')
        p = item('card', { ...base, values: { cardholder: r.cardholdername, number: r.cardnumber, cvv: r.cvc, pin: r.pin, expiry: m ? expiry(m, y) : '' }, fields: [field('ZIP Code', r.zipcode)] })
      } else if (r.type === 'identity') {
        p = item('identity', { ...base, values: { full_name: r.full_name, email: r.email, phone: r.phone_number, address: [r.address1, r.address2, [r.city, r.state, r.zipcode].filter(Boolean).join(' '), r.country].filter(Boolean).join('\n') } })
      } else if (r.type === 'note') {
        p = item('note', base)
      } else {
        p = loginOrNote({ ...base, username: r.username, password: r.password, urls: [r.url, ...(r.additional_urls ?? '').split(/[\n,]/)] })
      }
      c.add(r.folder, p)
    }
    return c.result()
  },
}

// ─── KeePass ─────────────────────────────────────────────────────────────────

const keepassXcCSV: ImportFormat = {
  id: 'csv', label: 'KeePassXC CSV (.csv)', accept: ['.csv'],
  steps: ['In KeePassXC, choose Database → Export → CSV File.', 'Save the .csv file.'],
  parse: (f) => {
    const text = csvText(f)
    requireColumns(text, ['group', 'title', 'username', 'password'], 'KeePassXC')
    const c = new Collector()
    for (const r of csvRecords(text)) {
      if (/(^|\/)Recycle Bin$/i.test(r.group ?? '')) continue
      c.add((r.group ?? '').replace(/^Root\/?/, '').replace(/\//g, ' / '),
        loginOrNote({ title: r.title, username: r.username, password: r.password, urls: [r.url], notes: r.notes, totp: r.totp }))
    }
    return c.result()
  },
}

const keepassXML: ImportFormat = {
  id: 'xml', label: 'KeePass 2 XML (.xml)', accept: ['.xml'],
  steps: ['In KeePass 2, choose File → Export → KeePass XML (2.x).', 'Save the .xml file.'],
  parse: (f) => {
    const doc = new DOMParser().parseFromString(f.text(), 'application/xml')
    if (doc.querySelector('parsererror')) throw new ImportError('This isn’t a valid XML file.')
    const root = doc.querySelector('KeePassFile > Root > Group')
    if (!root) throw new ImportError('This doesn’t look like a KeePass XML export.')
    const recycle = doc.querySelector('Meta > RecycleBinUUID')?.textContent
    const c = new Collector()
    const walk = (group: Element, path: string[]) => {
      if (recycle && group.querySelector(':scope > UUID')?.textContent === recycle) return
      for (const entry of group.querySelectorAll(':scope > Entry')) {
        const values = new Map<string, string>()
        for (const s of entry.querySelectorAll(':scope > String')) {
          values.set(s.querySelector('Key')?.textContent ?? '', s.querySelector('Value')?.textContent ?? '')
        }
        const known = new Set(['Title', 'UserName', 'Password', 'URL', 'Notes', 'otp', 'TimeOtp-Secret-Base32'])
        const fields = [...values].filter(([k]) => !known.has(k)).map(([k, v]) => field(k, v, 'text'))
        const totp = values.get('otp') || values.get('TimeOtp-Secret-Base32')
        c.add(path.join(' / '), loginOrNote({
          title: values.get('Title'), username: values.get('UserName'), password: values.get('Password'), urls: [values.get('URL')],
          notes: values.get('Notes'), totp, fields,
        }))
      }
      for (const child of group.querySelectorAll(':scope > Group')) walk(child, [...path, child.querySelector(':scope > Name')?.textContent ?? 'Group'])
    }
    walk(root, [])
    return c.result()
  },
}

// ─── Enpass ──────────────────────────────────────────────────────────────────

const enpassJSON: ImportFormat = {
  id: 'json', label: 'JSON (.json)', accept: ['.json'],
  steps: ['In Enpass, choose File → Export, pick the vault and the .json format.', 'Save the file.'],
  parse: (f) => {
    const data = parseJSON(f.text(), 'Enpass') as { folders?: { uuid: string; title: string }[]; items?: Record<string, unknown>[] }
    if (!Array.isArray(data.items)) throw new ImportError('This doesn’t look like an Enpass JSON export.')
    const folders = new Map((data.folders ?? []).map((x) => [x.uuid, x.title]))
    const c = new Collector()
    for (const it of data.items) {
      if (it.trashed) continue
      const raw = ((it.fields ?? []) as { label?: string; type?: string; value?: string; sensitive?: number; deleted?: number }[]).filter((x) => !x.deleted && x.value)
      const take = (...types: string[]) => {
        const i = raw.findIndex((x) => types.includes(x.type ?? ''))
        return i < 0 ? '' : raw.splice(i, 1)[0].value ?? ''
      }
      const base = { title: String(it.title ?? ''), notes: String(it.note ?? ''), favorite: !!it.favorite }
      const folder = ((it.folders ?? []) as string[]).map((id) => folders.get(id)).find(Boolean)
      let p: Payload
      if (it.category === 'creditcard') {
        p = item('card', { ...base, values: { cardholder: take('ccName'), number: take('ccNumber'), cvv: take('ccCvc'), expiry: take('ccExpiry'), pin: take('ccPin') } })
      } else if (it.category === 'note') {
        p = item('note', base)
      } else {
        const username = take('username') || take('email')
        const password = take('password')
        const urls = [take('url')]
        const totp = take('totp')
        p = loginOrNote({ ...base, username, password, urls, totp })
      }
      p.fields = [...(p.fields ?? []), ...raw.map((x) => field(x.label ?? 'Field', x.value, x.sensitive ? 'concealed' : 'text')).filter((x): x is CustomField => !!x)]
      if (!p.fields.length) delete p.fields
      c.add(folder, p)
    }
    return c.result()
  },
}

// ─── RoboForm ────────────────────────────────────────────────────────────────

const roboFormCSV: ImportFormat = {
  id: 'csv', label: 'CSV (.csv)', accept: ['.csv'],
  steps: ['In RoboForm, open Options → Account & Data → Export.', 'Choose CSV and save the file.'],
  parse: (f) => {
    const text = csvText(f)
    requireColumns(text, ['name', 'url', 'login', 'pwd'], 'RoboForm')
    const c = new Collector()
    for (const r of csvRecords(text)) {
      c.add((r.folder ?? '').replace(/^\//, '').replace(/\//g, ' / '),
        loginOrNote({ title: r.name, username: r.login, password: r.pwd, urls: [r.url], notes: r.note }))
    }
    return c.result()
  },
}

// ─── VaultSpec Pass (round trip) ─────────────────────────────────────────────

export interface VaultSpecExport {
  format: 'vaultspec-pass-export'
  version: 1
  exported_at: string
  vaults: { name: string; icon?: string; items: Payload[] }[]
}

const vaultSpecJSON: ImportFormat = {
  id: 'json', label: 'VaultSpec export (.json or .zip)', accept: ['.json', '.zip'],
  steps: ['In VaultSpec Pass, open Export (on the web: Settings → Export).', 'Choose VaultSpec JSON (or ZIP with files) and save it. If you protected it with a password, you’ll be asked for it.'],
  parse: (f) => {
    const text = f.name.toLowerCase().endsWith('.zip') ? zipText(readZip(f.data), (n) => n.endsWith('vaultspec-export.json')) : f.text()
    if (!text) throw new ImportError('This ZIP has no vaultspec-export.json inside.')
    const data = parseJSON(text, 'VaultSpec') as VaultSpecExport
    if ((data as { format?: string }).format === 'vaultspec-pass-encrypted-export') throw new ImportError('This export is password-protected. Enter its password to import it.')
    if (data.format !== 'vaultspec-pass-export' || !Array.isArray(data.vaults)) throw new ImportError('This isn’t a VaultSpec Pass export.')
    const c = new Collector()
    let files = 0
    for (const v of data.vaults) for (const p of v.items) {
      if (p.attachments?.length) { files += p.attachments.length; const { attachments: _drop, ...rest } = p; void _drop; c.add(v.name, rest as Payload) }
      else c.add(v.name, p)
    }
    if (files) c.notes.push(`${files} attached file${files === 1 ? ' isn’t' : 's aren’t'} re-uploaded by import. Attach them again from the exported folder if you need them.`)
    return c.result()
  },
}

// ─── Any CSV ─────────────────────────────────────────────────────────────────

const GENERIC: Record<string, string[]> = {
  title: ['title', 'name', 'account', 'item name', 'entry'],
  username: ['username', 'user name', 'login', 'user', 'email', 'login_username', 'email address'],
  password: ['password', 'pass', 'pwd', 'login_password'],
  url: ['url', 'website', 'web site', 'uri', 'login_uri', 'login url', 'site', 'address'],
  notes: ['notes', 'note', 'extra', 'comments', 'comment', 'description'],
  totp: ['totp', 'otp', 'otpauth', 'one-time password', '2fa', 'login_totp'],
  group: ['folder', 'group', 'grouping', 'vault', 'category', 'collection'],
}

const genericCSV: ImportFormat = {
  id: 'csv', label: 'CSV (.csv)', accept: ['.csv'],
  steps: ['Export your passwords from your current app as a CSV file with a header row.', 'Columns like Title, Username, Password, URL, Notes and Folder are recognised; the rest become custom fields.'],
  parse: (f) => {
    const text = csvText(f)
    const header = csvHeader(text)
    const col = (k: string) => header.find((h) => GENERIC[k].includes(h))
    const cols = Object.fromEntries(Object.keys(GENERIC).map((k) => [k, col(k)])) as Record<string, string | undefined>
    if (!cols.password && !cols.username) throw new ImportError('No Username or Password column was found. Make sure the first row has column names.')
    const used = new Set(Object.values(cols).filter(Boolean))
    const c = new Collector()
    for (const r of csvRecords(text)) {
      const get = (k: string) => (cols[k] ? r[cols[k]!] : '') ?? ''
      const url = get('url')
      c.add(get('group'), loginOrNote({
        title: get('title') || hostTitle(url), username: get('username'), password: get('password'),
        urls: [looksLikeUrl(url) ? url : ''], notes: get('notes'), totp: get('totp'),
        fields: header.filter((h) => !used.has(h)).map((h) => field(h.replace(/(^|\s)\w/g, (m) => m.toUpperCase()), r[h])),
      }))
    }
    return c.result()
  },
}

// ─── The list ────────────────────────────────────────────────────────────────

export const SOURCES: ImportSource[] = [
  { id: '1password', name: '1Password', monogram: '1P', tint: '#3b6fd8', formats: [onePux, onePasswordCSV] },
  { id: 'bitwarden', name: 'Bitwarden', monogram: 'Bw', tint: '#175ddc', formats: [bitwardenJSON, bitwardenCSV] },
  { id: 'lastpass', name: 'LastPass', monogram: 'Lp', tint: '#d32d27', formats: [lastPassCSV] },
  { id: 'dashlane', name: 'Dashlane', monogram: 'Da', tint: '#3aa59c', formats: [dashlane] },
  { id: 'proton', name: 'Proton Pass', monogram: 'Pr', tint: '#6d4aff', formats: [protonZip, protonCSV] },
  { id: 'keeper', name: 'Keeper', monogram: 'Ke', tint: '#c49a00', formats: [keeperJSON, keeperCSV] },
  { id: 'nordpass', name: 'NordPass', monogram: 'Np', tint: '#1b9e8a', formats: [nordPassCSV] },
  { id: 'enpass', name: 'Enpass', monogram: 'En', tint: '#2a6bd1', formats: [enpassJSON] },
  { id: 'keepass', name: 'KeePass / KeePassXC', monogram: 'Kp', tint: '#4a8a3c', formats: [keepassXML, keepassXcCSV] },
  { id: 'roboform', name: 'RoboForm', monogram: 'Rf', tint: '#2f8f2f', formats: [roboFormCSV] },
  { id: 'chrome', name: 'Google Chrome', monogram: 'Ch', tint: '#1a73e8', formats: [chromiumCSV('Chrome')] },
  { id: 'edge', name: 'Microsoft Edge', monogram: 'Ed', tint: '#0c7bd6', formats: [chromiumCSV('Edge')] },
  { id: 'brave', name: 'Brave', monogram: 'Br', tint: '#e2522e', formats: [chromiumCSV('Brave')] },
  { id: 'opera', name: 'Opera / Vivaldi / Arc', monogram: 'Op', tint: '#c8202f', formats: [chromiumCSV('your browser')] },
  { id: 'firefox', name: 'Firefox', monogram: 'Ff', tint: '#e66000', formats: [firefoxCSV] },
  { id: 'apple', name: 'Apple Passwords / Safari', monogram: 'Ap', tint: '#9aa0aa', formats: [appleCSV] },
  { id: 'vaultspec', name: 'VaultSpec Pass', monogram: 'VS', tint: '#d83a16', formats: [vaultSpecJSON] },
  { id: 'other', name: 'Other (CSV)', monogram: 'CSV', tint: '#6e6e76', formats: [genericCSV] },
]

export async function readFile(file: File) {
  const data = new Uint8Array(await file.arrayBuffer())
  let cached: string | null = null
  return { name: file.name, data, text: () => (cached ??= strFromU8(data)) }
}
