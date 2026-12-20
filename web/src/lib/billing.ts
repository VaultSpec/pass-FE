/** An organisation's plan (business plan B5; api.md "Billing"): money, dates and lists for the Billing tab. */
import type { Bill, Billing, RemoteOrg } from './api'

const DAY = 86_400_000

/** Amounts come in paise or cents. */
export const money = (amount: number, currency: string) =>
  new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
    style: 'currency', currency, minimumFractionDigits: amount % 100 ? 2 : 0, maximumFractionDigits: 2,
  }).format(amount / 100)

export const longDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })

/** Whole days until then; today counts as 0. */
export const daysLeft = (iso: string, now = Date.now()) => Math.max(0, Math.ceil((Date.parse(iso) - now) / DAY))
const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`

/** Its vaults can be opened but not changed, because the plan isn't paid for. */
export const isReadOnly = (o: Pick<RemoteOrg, 'read_only_at'> | null | undefined, now = Date.now()) =>
  !!o?.read_only_at && Date.parse(o.read_only_at) <= now

/** The line at the top of the Billing tab, and the notice on the others once there's something to do. */
export function standing(b: Billing, now = Date.now()): { title: string; text: string; urgent: boolean } {
  const locked = isReadOnly(b, now), ends = b.ends_at ? longDate(b.ends_at) : '', lock = b.read_only_at ? longDate(b.read_only_at) : ''
  if (b.state === 'paying') return { title: 'Plan active', text: `The next payment is on ${ends}.`, urgent: false }
  const after = `Work vaults become read-only on ${lock}. Nothing is deleted.`
  const now_ = 'Work vaults are read-only. Everyone can still open, copy and export what’s in them.'
  if (b.state === 'trial') return { title: `Free trial: ${days(daysLeft(b.ends_at!, now))} left`, text: `It ends on ${ends}. ${after}`, urgent: daysLeft(b.ends_at!, now) <= 3 }
  if (b.state === 'ending') return { title: 'Plan cancelled', text: `It’s paid for until ${ends}. ${after}`, urgent: daysLeft(b.ends_at!, now) <= 3 }
  if (b.state === 'failed') return { title: 'The last payment failed', text: locked ? now_ : `Check the payment method. ${after}`, urgent: true }
  return { title: b.bills.length ? 'The plan has ended' : 'The free trial has ended', text: locked ? now_ : after, urgent: true }
}

/** The part of an invoice before tax. */
export const beforeTax = (b: Bill) => b.total - b.taxes.reduce((n, t) => n + t.amount, 0)

/** GST state codes. */
export const STATES: [string, string][] = [
  ['35', 'Andaman and Nicobar Islands'], ['37', 'Andhra Pradesh'], ['12', 'Arunachal Pradesh'], ['18', 'Assam'], ['10', 'Bihar'],
  ['04', 'Chandigarh'], ['22', 'Chhattisgarh'], ['26', 'Dadra and Nagar Haveli and Daman and Diu'], ['07', 'Delhi'], ['30', 'Goa'],
  ['24', 'Gujarat'], ['06', 'Haryana'], ['02', 'Himachal Pradesh'], ['01', 'Jammu and Kashmir'], ['20', 'Jharkhand'],
  ['29', 'Karnataka'], ['32', 'Kerala'], ['38', 'Ladakh'], ['31', 'Lakshadweep'], ['23', 'Madhya Pradesh'], ['27', 'Maharashtra'],
  ['14', 'Manipur'], ['17', 'Meghalaya'], ['15', 'Mizoram'], ['13', 'Nagaland'], ['21', 'Odisha'], ['34', 'Puducherry'],
  ['03', 'Punjab'], ['08', 'Rajasthan'], ['11', 'Sikkim'], ['33', 'Tamil Nadu'], ['36', 'Telangana'], ['16', 'Tripura'],
  ['09', 'Uttar Pradesh'], ['05', 'Uttarakhand'], ['19', 'West Bengal'],
]

const CODES = 'AD AE AF AG AI AL AM AO AR AT AU AW AZ BA BB BD BE BF BG BH BI BJ BM BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CL CM CN CO CR CV CW CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FO FR GA GB GD GE GG GH GI GL GM GN GQ GR GT GW GY HK HN HR HT HU ID IE IL IM IN IQ IS IT JE JM JO JP KE KG KH KI KM KN KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MO MR MT MU MV MW MX MY MZ NA NE NG NI NL NO NP NR NZ OM PA PE PG PH PK PL PS PT PW PY QA RO RS RW SA SB SC SE SG SI SK SL SM SN SO SR SS ST SV SZ TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VN VU WS YE ZA ZM ZW'.split(' ')
export const countryName = (code: string) => new Intl.DisplayNames(undefined, { type: 'region' }).of(code) ?? code
/** Every country, by name. */
export const countries = (): [string, string][] =>
  CODES.map((c): [string, string] => [c, countryName(c)]).sort((a, b) => a[1].localeCompare(b[1]))
