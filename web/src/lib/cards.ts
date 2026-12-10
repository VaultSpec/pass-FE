/**
 * Card networks, Indian banks and VaultSpec's own websites (protocol.md §6, Cards). Mirrors CardInfo.swift and
 * CardInfo.kt: same names, prefixes and matching rules, so every app shows the same logo for the same item.
 */
import type { CustomField, Payload } from './items'
import { host, isSecret, kindOf, text, typeOf } from './items'

export type CardNetwork = 'visa' | 'mastercard' | 'rupay' | 'amex' | 'discover' | 'diners' | 'jcb'

/** `name` is the value written to `card_type`; `short` goes before the last four digits in lists. */
export const NETWORKS: Record<CardNetwork, { name: string; short: string; aliases: string[] }> = {
  visa: { name: 'Visa', short: 'Visa', aliases: ['visa', 'visa debit', 'visa credit', 'visa electron'] },
  mastercard: { name: 'Mastercard', short: 'Mastercard', aliases: ['mastercard', 'master card'] },
  rupay: { name: 'RuPay', short: 'RuPay', aliases: ['rupay', 'ru pay'] },
  amex: { name: 'American Express', short: 'Amex', aliases: ['american express', 'americanexpress', 'amex'] },
  discover: { name: 'Discover', short: 'Discover', aliases: ['discover', 'discover card'] },
  diners: { name: 'Diners Club', short: 'Diners Club', aliases: ['diners club', 'diners', 'dinersclub', 'diners club international'] },
  jcb: { name: 'JCB', short: 'JCB', aliases: ['jcb'] },
}
export const ALL_NETWORKS = Object.keys(NETWORKS) as CardNetwork[]

/** The network a `card_type` value names, ignoring case, spacing and punctuation. */
export function networkNamed(value: string): CardNetwork | null {
  const key = value.toLowerCase().replace(/[^\p{L} ]/gu, '').split(' ').filter(Boolean).join(' ')
  if (!key) return null
  return ALL_NETWORKS.find((n) => NETWORKS[n].aliases.includes(key)) ?? null
}

/** The network from a card number's prefix (IIN ranges). Reads only the first six digits; nothing is kept or logged. */
export function detectNetwork(number: string): CardNetwork | null {
  let d = ''
  for (const c of number) {
    if (c >= '0' && c <= '9') { d += c; if (d.length === 6) break }
  }
  if (!d) return null
  const p = (n: number) => (d.length >= n ? Number(d.slice(0, n)) : NaN)
  const starts = (s: string) => d.startsWith(s)
  const within = (v: number, lo: number, hi: number) => v >= lo && v <= hi
  if (starts('4')) return 'visa'
  if (starts('34') || starts('37')) return 'amex'
  if (within(p(2), 51, 55)) return 'mastercard'
  if (within(p(4), 2221, 2720)) return 'mastercard'
  if (within(p(4), 3528, 3589)) return 'jcb'
  if (starts('36') || starts('38') || starts('39')) return 'diners'
  if (within(p(3), 300, 305) || p(3) === 309) return 'diners'
  if (starts('6011')) return 'discover'
  if (within(p(6), 622126, 622925)) return 'discover'
  if (within(p(3), 644, 649)) return 'discover'
  // RuPay: 60, 6521-6522, 81, 82, 508 (after Discover's 6011).
  if (p(4) === 6521 || p(4) === 6522) return 'rupay'
  if (starts('65')) return 'discover'
  if (starts('60') || starts('81') || starts('82') || starts('508')) return 'rupay'
  return null
}

export type IndianBank =
  | 'sbi' | 'hdfc' | 'icici' | 'axis' | 'kotak' | 'pnb' | 'bankOfBaroda' | 'canara' | 'union' | 'idfcFirst' | 'yes' | 'indusind'
  | 'federal'

/**
 * `name` is the value written to `bank_name`. `names` are exact names (lowercase letters and digits only); `words` are
 * distinctive words that name the bank inside a longer title ("HDFC Millennia").
 */
export const BANKS: Record<IndianBank, { name: string; monogram: string; color: string; names: string[]; words: string[] }> = {
  sbi: { name: 'State Bank of India', monogram: 'SBI', color: '#22409A', names: ['sbi', 'statebankofindia', 'statebank', 'sbicard', 'sbicards'], words: ['sbi'] },
  hdfc: { name: 'HDFC Bank', monogram: 'HDFC', color: '#004B8D', names: ['hdfc', 'hdfcbank'], words: ['hdfc'] },
  icici: { name: 'ICICI Bank', monogram: 'ICICI', color: '#AE282E', names: ['icici', 'icicibank'], words: ['icici'] },
  axis: { name: 'Axis Bank', monogram: 'AXIS', color: '#971A4D', names: ['axis', 'axisbank'], words: ['axis'] },
  kotak: { name: 'Kotak Mahindra Bank', monogram: 'kotak', color: '#ED1C24', names: ['kotak', 'kotakmahindra', 'kotakmahindrabank', 'kotakbank'], words: ['kotak'] },
  pnb: { name: 'Punjab National Bank', monogram: 'PNB', color: '#A6192E', names: ['pnb', 'punjabnationalbank'], words: ['pnb'] },
  bankOfBaroda: { name: 'Bank of Baroda', monogram: 'BoB', color: '#F15A22', names: ['bob', 'bankofbaroda', 'baroda', 'bobcard', 'bobfinancial'], words: ['baroda'] },
  canara: { name: 'Canara Bank', monogram: 'CB', color: '#0091D5', names: ['canara', 'canarabank'], words: ['canara'] },
  union: { name: 'Union Bank of India', monogram: 'UBI', color: '#1C4DA1', names: ['union', 'unionbank', 'unionbankofindia', 'ubi'], words: [] },
  idfcFirst: { name: 'IDFC First Bank', monogram: 'IDFC', color: '#9C1D26', names: ['idfc', 'idfcfirst', 'idfcfirstbank', 'idfcbank'], words: ['idfc'] },
  yes: { name: 'Yes Bank', monogram: 'YES', color: '#0047BA', names: ['yes', 'yesbank'], words: [] },
  indusind: { name: 'IndusInd Bank', monogram: 'IIB', color: '#8B1D41', names: ['indusind', 'indusindbank', 'indus'], words: ['indusind'] },
  federal: { name: 'Federal Bank', monogram: 'FB', color: '#0B3C7D', names: ['federal', 'federalbank'], words: [] },
}
export const ALL_BANKS = Object.keys(BANKS) as IndianBank[]

const squash = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/** The bank a `bank_name` value names. */
export function bankNamed(value: string): IndianBank | null {
  const key = squash(value)
  if (!key) return null
  return ALL_BANKS.find((b) => BANKS[b].names.includes(key)) ?? null
}

/** A bank named by an item's title: the whole title, or a distinctive word in it. */
export function bankMentioned(title: string): IndianBank | null {
  const whole = bankNamed(title)
  if (whole) return whole
  const words = new Set(title.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean))
  return ALL_BANKS.find((b) => BANKS[b].words.some((w) => words.has(w))) ?? null
}

const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'ac', 'gov', 'edu'])

/** Whether a host or URL is VaultSpec's own: vaultspec.me, pass.vaultspec.me, vaultspec.in, any *.vaultspec.<tld>. */
export function isVaultSpecHost(urlOrHost: string): boolean {
  const name = host(urlOrHost.trim()).toLowerCase()
  const labels = name.split('.')
  if (labels.length < 2 || labels.some((l) => !l)) return false
  const i = labels.lastIndexOf('vaultspec')
  if (i < 0) return false
  const suffix = labels.slice(i + 1)
  const tld = (l: string) => /^[a-z]{2,}$/.test(l)
  if (suffix.length === 1) return tld(suffix[0])
  if (suffix.length === 2) return SECOND_LEVEL.has(suffix[0]) && tld(suffix[1])
  return false
}

const CARD_TYPE_LABELS = new Set(['type', 'card type', 'cardtype', 'brand', 'card brand', 'network', 'card network', 'scheme', 'card scheme'])

/** An imported custom field that only says the card's network ("type: Visa"), shown as Card Type instead. */
export function legacyCardTypeField(p: Payload): CustomField | null {
  if (typeOf(p) !== 'card' || text(p, 'card_type')) return null
  return (p.fields ?? []).find((f) => {
    const label = (f.label ?? '').toLowerCase().trim()
    if (!CARD_TYPE_LABELS.has(label) || isSecret(kindOf(f.kind))) return false
    const value = (f.value ?? '').trim()
    // A bare "type" must name a network; the other labels can't mean anything else.
    return label === 'type' ? networkNamed(value) !== null : !!value
  }) ?? null
}

/** The item as the apps show and edit it: an imported "type: Visa" field becomes `card_type`. Unchanged otherwise. */
export function promotingLegacyCardType(p: Payload): Payload {
  const legacy = legacyCardTypeField(p)
  if (!legacy) return p
  const value = legacy.value.trim()
  const fields = (p.fields ?? []).filter((f) => f !== legacy)
  const out: Payload = { ...p, card_type: networkNamed(value) ? NETWORKS[networkNamed(value)!].name : value, fields }
  if (!fields.length) delete out.fields
  return out
}

/** The card's network: from `card_type` (or an imported type field), else from the number. */
export function cardNetwork(p: Payload): CardNetwork | null {
  if (typeOf(p) !== 'card') return null
  const stated = text(p, 'card_type') || legacyCardTypeField(p)?.value || ''
  return networkNamed(stated) ?? detectNetwork(text(p, 'number'))
}

/** The Indian bank of a card or bank account: from `bank_name`, else a card's or account's title. */
export function indianBank(p: Payload): IndianBank | null {
  const t = typeOf(p)
  if (t !== 'card' && t !== 'bank_account') return null
  return bankNamed(text(p, 'bank_name')) ?? bankMentioned(p.title ?? '')
}

/** Whether one of the item's websites is VaultSpec's own. */
export function isVaultSpecItem(p: Payload): boolean {
  const t = typeOf(p)
  const sites = t === 'server' ? [text(p, 'url')] : t === 'api_credential' ? [text(p, 'hostname')] : (p.urls ?? [])
  return sites.some((s) => typeof s === 'string' && isVaultSpecHost(s))
}
