/** An item's fields as rows to read and copy. Used by the vault and by the page a shared link opens, so it must not import the store. */
import { createContext, useContext, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { ExternalLink, Eye, EyeOff } from 'lucide-react'
import { bankNamed, networkNamed } from '../lib/cards'
import { formatCode, groupCardNumber, host, isSecret, parseTotp, text, totpCode, totpRemaining, TYPES, typeOf } from '../lib/items'
import type { FieldKind, FieldSpec, Payload } from '../lib/items'
import { BankLogo, NetworkLogo } from './itemIcons'
import { CopyButton, IconButton, useCopy } from './kit'

/** Tells a work vault's organisation that a secret of this item was shown or copied (lib/activity.ts). */
export const Report = createContext<(what: 'item.viewed' | 'item.copied') => void>(() => {})

/** The built-in fields that hold something, and a login's websites. */
export function BuiltInFields({ payload: p }: { payload: Payload }) {
  const type = typeOf(p)
  const builtin = (type ? TYPES[type].fields : []).map((s) => [s, text(p, s.key)] as [FieldSpec, string]).filter(([, v]) => v)
  if (!builtin.length && !(p.urls?.length && type === 'login')) return null
  return (
    <div className="group">
      {builtin.map(([spec, value]) => <ValueRow key={spec.key} label={spec.label} kind={spec.kind} value={value} cardNumber={spec.key === 'number'} leading={fieldLogo(spec.key, value)} />)}
      {type === 'login' && p.urls?.length ? <Websites urls={p.urls} /> : null}
    </div>
  )
}

function Websites({ urls }: { urls: string[] }) {
  const [open, setOpen] = useState(false)
  const shown = open ? urls : urls.slice(0, 1)
  return shown.map((url, i) => (
    <ValueRow key={`${url}-${i}`} label={i === 0 ? 'Website' : 'Website'} kind="url" value={url}
      display={host(url) || url} title={url}
      more={!open && i === 0 && urls.length > 1 ? urls.length - 1 : 0} onMore={() => setOpen(true)} />
  ))
}

/** The network's or bank's logo beside a Card Type or Bank value it names. */
function fieldLogo(key: string, value: string): ReactNode {
  const network = key === 'card_type' ? networkNamed(value) : null
  if (network) return <NetworkLogo network={network} size={30} />
  const bank = key === 'bank_name' ? bankNamed(value) : null
  return bank ? <BankLogo bank={bank} size={30} /> : null
}

export function ValueRow({ label, kind, value, cardNumber, display: displayOverride, title, more, onMore, mono: monoAlways, after, leading }: {
  label: string; kind: FieldKind; value: string; cardNumber?: boolean; display?: string; title?: string; more?: number; onMore?: () => void
  mono?: boolean; after?: ReactNode; leading?: ReactNode
}) {
  const [shown, setShown] = useState(false)
  const copy = useCopy(), report = useContext(Report)
  if (kind === 'totp') return <TotpRow label={label} value={value} />
  const secret = isSecret(kind)
  const display = secret && !shown ? '•'.repeat(Math.min(14, Math.max(8, value.length))) : cardNumber ? groupCardNumber(value) : (displayOverride ?? value)
  const copied = secret ? () => report('item.copied') : undefined
  const mono = secret && shown || kind === 'number' || (!!monoAlways && (!secret || shown))
  let extra: ReactNode = null
  if (kind === 'url') {
    const href = value.includes('://') ? value : `https://${value}`
    extra = <IconButton label="Open" onClick={() => window.open(href, '_blank', 'noopener,noreferrer')}><ExternalLink size={15} strokeWidth={1.75} /></IconButton>
  }
  return (
    <div className="field-row">
      {leading}
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="k">{label}</div>
        <div className={`v copyable ${mono ? 'mono' : ''}`} onClick={() => { void copy(value, `${label} copied`); copied?.() }} title={title ?? 'Click to copy'}>
          {kind === 'email' ? <span>{value}</span> : display}
        </div>
      </div>
      <div className="actions">
        {more ? <button type="button" className="more-count" onClick={onMore}>+{more}</button> : null}
        {secret ? <IconButton label={shown ? 'Hide' : 'Reveal'} onClick={() => { if (!shown) report('item.viewed'); setShown(!shown) }}>{shown ? <EyeOff size={15} strokeWidth={1.75} /> : <Eye size={15} strokeWidth={1.75} />}</IconButton> : null}
        {extra}
        {after}
        <CopyButton value={value} what={`${label} copied`} onCopy={copied} />
      </div>
    </div>
  )
}

function TotpRow({ label, value }: { label: string; value: string }) {
  const totp = parseTotp(value)
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [])
  const copy = useCopy(), report = useContext(Report)
  if (!totp) return <ValueRow label={label} kind="text" value={value} />
  const code = totpCode(totp, now)
  const left = totpRemaining(totp, now)
  const r = 11, c = 2 * Math.PI * r
  const color = left <= 5 ? 'var(--danger)' : left <= 10 ? 'var(--warning)' : 'var(--accent-text)'
  return (
    <div className="field-row">
      <div className="grow">
        <div className="k">{label}</div>
        <div className="totp">
          <span className="code copyable" style={{ cursor: 'pointer', color }} onClick={() => { void copy(code, 'Code copied'); report('item.copied') }}>{formatCode(code)}</span>
          <svg className="ring" width="28" height="28" viewBox="0 0 28 28" aria-label={`${left} seconds left`}>
            <circle cx="14" cy="14" r={r} fill="none" stroke="var(--strong)" strokeWidth="3" />
            <circle cx="14" cy="14" r={r} fill="none" stroke={color} strokeWidth="3" strokeLinecap="round"
              strokeDasharray={c} strokeDashoffset={c * (1 - left / totp.period)} transform="rotate(-90 14 14)" style={{ transition: 'stroke-dashoffset 1s linear' }} />
            <text x="14" y="18" textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--muted)">{left}</text>
          </svg>
        </div>
      </div>
      <div className="actions"><CopyButton value={code} what="Code copied" onCopy={() => report('item.copied')} /></div>
    </div>
  )
}
