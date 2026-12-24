/**
 * Item, vault and card icons. Same set and colours as the Apple and Android apps: Phosphor duotone (MIT) for types and
 * vaults, Simple Icons (CC0) for card networks and banks, monograms where no mark can be bundled, and the Pass logo for
 * VaultSpec's own websites.
 */
import { useLayoutEffect, useRef, useState } from 'react'
import { Ph } from './phosphor'
import type { PhName } from './phosphor'
import type { ItemType, Payload } from '../lib/items'
import { host, text, typeOf } from '../lib/items'
import { BANKS, cardNetwork, indianBank, isVaultSpecItem, NETWORKS } from '../lib/cards'
import type { CardNetwork, IndianBank } from '../lib/cards'
import { BRAND_PATHS } from './brandPaths'
import { Logo } from './kit'

export const TYPE_ICON: Record<ItemType, { icon: PhName; tint: string }> = {
  login: { icon: 'key', tint: '#6EA8FF' },
  password: { icon: 'password', tint: '#2DD4BF' },
  note: { icon: 'note', tint: '#FBBF24' },
  api_credential: { icon: 'plugsConnected', tint: '#34D399' },
  card: { icon: 'creditCard', tint: '#F472B6' },
  identity: { icon: 'identificationCard', tint: '#A78BFA' },
  bank_account: { icon: 'bank', tint: '#FB923C' },
  wifi: { icon: 'wifiHigh', tint: '#22D3EE' },
  ssh_key: { icon: 'terminalWindow', tint: '#A3E635' },
  database: { icon: 'database', tint: '#F87171' },
  server: { icon: 'hardDrives', tint: '#818CF8' },
  software_license: { icon: 'certificate', tint: '#FACC15' },
  crypto_wallet: { icon: 'currencyBtc', tint: '#F59E0B' },
  email_account: { icon: 'at', tint: '#38BDF8' },
  passport: { icon: 'airplaneTilt', tint: '#C084FC' },
  driver_license: { icon: 'car', tint: '#4ADE80' },
  aadhaar: { icon: 'identificationBadge', tint: '#FB923C' },
  pan: { icon: 'currencyInr', tint: '#60A5FA' },
  membership: { icon: 'ticket', tint: '#FB7185' },
  one_time_code: { icon: 'timer', tint: '#5EEAD4' },
  environment: { icon: 'bracketsCurly', tint: '#86EFAC' },
}

export function TypeDisc({ type, size = 28 }: { type: ItemType | null; size?: number }) {
  // One ink for every type, as in the rest of VaultSpec; the tints stay in TYPE_ICON for the native apps
  const icon: PhName = type ? TYPE_ICON[type].icon : 'squaresFour'
  return (
    <span className="disc" style={{ width: size, height: size }} aria-hidden>
      <Ph name={icon} size={Math.round(size * 0.56)} />
    </span>
  )
}

/** Host worth a brand icon: a login, server, mailbox, or API hostname, not an IP. */
export function brandHost(payload: Payload): string {
  const type = typeOf(payload)
  const raw = type === 'login' ? payload.urls?.[0]
    : type === 'server' ? text(payload, 'url')
    : type === 'email_account' ? text(payload, 'email').split('@').pop()
    : type === 'api_credential' || type === 'database' ? text(payload, 'hostname')
    : ''
  const name = host(raw ?? '').toLowerCase()
  // Nothing on the local network: bare IPs, .local and .internal names
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(name) || /\.(local|internal|lan|home|localhost)$/.test(name)) return ''
  return name
}

/** Where a site's own icon may be: its apple-touch-icon, then its favicon. Fetched from the site itself, never a third party. */
const SITE_ICON_PATHS = ['/apple-touch-icon.png', '/favicon.ico']

/** VaultSpec's own items show the Pass logo; logins a site icon; cards their bank and network; the rest their type. */
export function ItemIcon({ payload, size = 28 }: { payload: Payload; size?: number }) {
  const site = brandHost(payload)
  // Index into SITE_ICON_PATHS of the first that hasn't failed for this site
  const [attempt, setAttempt] = useState({ site: '', index: 0, loaded: false })
  const index = attempt.site === site ? attempt.index : 0
  const loaded = attempt.site === site && attempt.loaded
  const type = typeOf(payload)
  if (isVaultSpecItem(payload)) return <span className="disc logo-disc" aria-hidden style={{ width: size, height: size }}><Logo size={size} /></span>
  if (type === 'card') return <CardIcon network={cardNetwork(payload)} bank={indianBank(payload)} size={size} />
  if (type === 'bank_account') {
    const bank = indianBank(payload)
    return bank ? <BankLogo bank={bank} size={size} /> : <TypeDisc type={type} size={size} />
  }
  if (site && index < SITE_ICON_PATHS.length) {
    const px = Math.round(size * 0.56)
    return (
      <span className="disc brand" aria-hidden style={{ width: size, height: size }} title={site}>
        {/* The site's initial until its icon arrives, so a slow or missing icon never leaves an empty square */}
        {loaded ? null : <span className="initial" style={{ fontSize: Math.round(size * 0.46) }}>{site.replace(/^www\./, '')[0]?.toUpperCase()}</span>}
        <img key={index} className={loaded ? undefined : 'loading'} src={`https://${site}${SITE_ICON_PATHS[index]}`} alt="" width={px} height={px} loading="lazy"
          referrerPolicy="no-referrer" style={{ borderRadius: Math.round(size * 0.12) }}
          onLoad={e => setAttempt(e.currentTarget.naturalWidth < 16 ? { site, index: index + 1, loaded: false } : { site, index, loaded: true })}
          onError={() => setAttempt({ site, index: index + 1, loaded: false })} />
      </span>
    )
  }
  return <TypeDisc type={type} size={size} />
}

// ─── Cards and banks ─────────────────────────────────────────────────────────

const NETWORK_MARK: Record<CardNetwork, { slug?: string; color: string }> = {
  visa: { slug: 'visa', color: '#1A1F71' },
  mastercard: { slug: 'mastercard', color: '#EB001B' },
  rupay: { color: '#F37021' },
  amex: { slug: 'americanexpress', color: '#2E77BC' },
  discover: { slug: 'discover', color: '#FF6000' },
  diners: { slug: 'dinersclub', color: '#004C97' },
  jcb: { slug: 'jcb', color: '#0B4EA2' },
}

const BANK_MARK: Partial<Record<IndianBank, string>> = { hdfc: 'hdfcbank', icici: 'icicibank', axis: 'axisbank' }

/** A card: its bank's logo with the network on a small card in the corner, or the network alone, or the card icon. */
export function CardIcon({ network, bank, size = 28 }: { network: CardNetwork | null; bank: IndianBank | null; size?: number }) {
  if (bank) {
    return (
      <span className="card-icon" style={{ width: size, height: size }} aria-hidden>
        <BankLogo bank={bank} size={size} />
        {network ? <NetworkChip network={network} height={Math.max(10, size * 0.4)} /> : null}
      </span>
    )
  }
  if (network) return <NetworkLogo network={network} size={size} />
  return <TypeDisc type="card" size={size} />
}

/** A card network's mark in its colours on white, as printed on the card (the wordmark when no mark is bundled). */
export function NetworkLogo({ network, size = 28 }: { network: CardNetwork; size?: number }) {
  const mark = NETWORK_MARK[network]
  return (
    <span className="disc network-logo" style={{ width: size, height: size }} aria-hidden title={NETWORKS[network].name}>
      {mark.slug ? <BrandGlyph path={BRAND_PATHS[mark.slug]} color={mark.color} width={size * 0.68} height={size * 0.5} />
        : <Wordmark network={network} height={size * 0.3} />}
    </span>
  )
}

export function NetworkChip({ network, height }: { network: CardNetwork; height: number }) {
  const mark = NETWORK_MARK[network]
  return (
    <span className="network-chip" style={{ width: height * 1.5, height, borderRadius: height * 0.22 }}>
      {mark.slug ? <BrandGlyph path={BRAND_PATHS[mark.slug]} color={mark.color} width={height * 1.2} height={height * 0.66} />
        : <Wordmark network={network} height={height * 0.4} />}
    </span>
  )
}

function Wordmark({ network, height }: { network: CardNetwork; height: number }) {
  const style = { fontSize: height, fontWeight: 900, fontStyle: 'italic', lineHeight: 1, letterSpacing: '-0.02em', whiteSpace: 'nowrap' } as const
  if (network === 'rupay') return <span style={style}><span style={{ color: '#1B3F8F' }}>Ru</span><span style={{ color: NETWORK_MARK.rupay.color }}>Pay</span></span>
  return <span style={{ ...style, color: NETWORK_MARK[network].color }}>{NETWORKS[network].short}</span>
}

/** A bank's mark (or monogram) in white on its brand colour. */
export function BankLogo({ bank, size = 28 }: { bank: IndianBank; size?: number }) {
  const { color, monogram, name } = BANKS[bank]
  const slug = BANK_MARK[bank]
  return (
    <span className="disc bank-logo" aria-hidden title={name} style={{
      width: size, height: size, background: `linear-gradient(to bottom, color-mix(in srgb, ${color} 88%, #fff), ${color})`,
    }}>
      {slug ? <BrandGlyph path={BRAND_PATHS[slug]} color="#fff" width={size * 0.52} height={size * 0.52} />
        : <span style={{ fontSize: size * (monogram.length <= 3 ? 0.32 : 0.25), fontWeight: 800, color: '#fff', letterSpacing: '-0.02em', lineHeight: 1 }}>{monogram}</span>}
    </span>
  )
}

/** A 24×24 brand path filled with one colour, its drawn shape fitted and centred (wordmarks such as Visa use the full width). */
export function BrandGlyph({ path, color, width, height }: { path: string; color: string; width: number; height: number }) {
  const ref = useRef<SVGPathElement>(null)
  const [box, setBox] = useState('0 0 24 24')
  useLayoutEffect(() => {
    try {
      const b = ref.current?.getBBox()
      if (b && b.width > 0 && b.height > 0) setBox(`${b.x} ${b.y} ${b.width} ${b.height}`)
    } catch { /* not rendered yet: keep the full box */ }
  }, [path])
  return (
    <svg width={width} height={height} viewBox={box} preserveAspectRatio="xMidYMid meet" aria-hidden style={{ display: 'block' }}>
      <path ref={ref} d={path} fill={color} />
    </svg>
  )
}

// ─── Vaults ──────────────────────────────────────────────────────────────────

/** Icons a vault can have, stored by name in its encrypted metadata ("icon"). Same names on every platform. */
export const VAULT_ICONS: { name: string; icon: PhName }[] = [
  { name: 'vault', icon: 'lock' }, { name: 'personal', icon: 'user' }, { name: 'home', icon: 'house' },
  { name: 'family', icon: 'usersThree' }, { name: 'work', icon: 'briefcase' }, { name: 'finance', icon: 'bank' },
  { name: 'travel', icon: 'airplaneTilt' }, { name: 'shopping', icon: 'shoppingBag' }, { name: 'code', icon: 'code' },
  { name: 'shield', icon: 'shield' }, { name: 'star', icon: 'star' }, { name: 'folder', icon: 'folder' },
]

export const vaultIcon = (name: string): PhName => VAULT_ICONS.find((v) => v.name === name)?.icon ?? 'folder'

export function VaultBadge({ icon, size = 34, all = false, selected = false }: { icon?: string; size?: number; all?: boolean; selected?: boolean }) {
  const glyph: PhName = all ? 'squaresFour' : vaultIcon(icon ?? '')
  return (
    <span className="disc" aria-hidden style={{
      width: size, height: size, color: selected ? 'var(--on-ink)' : 'var(--text)',
      background: selected ? 'var(--ink)' : undefined, borderColor: selected ? 'var(--ink)' : undefined,
    }}>
      <Ph name={glyph} size={Math.round(size * 0.56)} />
    </span>
  )
}
