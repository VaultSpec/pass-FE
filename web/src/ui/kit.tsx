import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  AlertCircle, Braces, Briefcase, Building2, Check, Code2, Copy, CreditCard, Database, Eye, EyeOff, FileKey2, FileText, Folder,
  Gem, Globe, Home, IdCard, Fingerprint, IndianRupee, Key, KeyRound, Landmark, Lock, Mail, Plane, Server, Shield, ShoppingBag, Star, StickyNote, Timer,
  Ticket, User, Users, Wallet, Wifi, X,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ItemType, Payload } from '../lib/items'
import { host, text, typeOf } from '../lib/items'

// ─── Logo ────────────────────────────────────────────────────────────────────

const BARS: [number, number, number][] = [
  [19, 37, 34], [25, 33, 42], [31, 28, 52], [37, 23, 62], [43, 18, 72], [49, 15, 78],
  [55, 15, 78], [61, 18, 72], [67, 23, 62], [73, 28, 52], [79, 33, 42], [85, 37, 34],
]

export function Logo({ size = 40 }: { size?: number }) {
  const id = useId().replace(/:/g, '')
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 108 108" aria-label="VaultSpec Pass" role="img">
      <defs>
        <linearGradient id={`g${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FF5A36" />
          <stop offset="1" stopColor="#FF2E7E" />
        </linearGradient>
        <mask id={`m${id}`}>
          <rect width="108" height="108" fill="#fff" />
          <circle cx="54" cy="47" r="7.5" fill="#000" />
          <polygon points="51,50 57,50 59.5,70 48.5,70" fill="#000" />
        </mask>
      </defs>
      <rect width="108" height="108" rx="24.3" fill={`url(#g${id})`} />
      <g transform="translate(54 54) scale(0.75) translate(-54 -54)" fill="#fff" mask={`url(#m${id})`}>
        {BARS.map(([x, y, h]) => <rect key={x} x={x} y={y} width="4" height={h} rx="2" />)}
      </g>
    </svg>
  )
}

// ─── Icons for types and vaults ──────────────────────────────────────────────

export const TYPE_ICON: Record<ItemType, { icon: LucideIcon; tint: string }> = {
  login: { icon: Globe, tint: '#6EA8FF' },
  password: { icon: Key, tint: '#2DD4BF' },
  note: { icon: StickyNote, tint: '#FBBF24' },
  api_credential: { icon: Code2, tint: '#34D399' },
  card: { icon: CreditCard, tint: '#F472B6' },
  identity: { icon: User, tint: '#A78BFA' },
  bank_account: { icon: Landmark, tint: '#FB923C' },
  wifi: { icon: Wifi, tint: '#22D3EE' },
  ssh_key: { icon: FileKey2, tint: '#A3E635' },
  database: { icon: Database, tint: '#F87171' },
  server: { icon: Server, tint: '#818CF8' },
  software_license: { icon: Ticket, tint: '#FACC15' },
  crypto_wallet: { icon: Wallet, tint: '#F59E0B' },
  email_account: { icon: Mail, tint: '#38BDF8' },
  passport: { icon: Plane, tint: '#C084FC' },
  driver_license: { icon: IdCard, tint: '#4ADE80' },
  aadhaar: { icon: Fingerprint, tint: '#FB923C' },
  pan: { icon: IndianRupee, tint: '#60A5FA' },
  membership: { icon: Gem, tint: '#FB7185' },
  one_time_code: { icon: Timer, tint: '#5EEAD4' },
  environment: { icon: Braces, tint: '#86EFAC' },
}

export function TypeDisc({ type, size = 28 }: { type: ItemType | null; size?: number }) {
  const spec = type ? TYPE_ICON[type] : { icon: FileText, tint: '#A1A1AA' }
  const Icon = spec.icon
  return (
    <span className="disc" style={{ width: size, height: size, color: spec.tint }} aria-hidden>
      <Icon size={Math.round(size * 0.46)} strokeWidth={1.75} />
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
  if (!name.includes('.') || /^\d{1,3}(\.\d{1,3}){3}$/.test(name)) return ''
  return name
}

export function ItemIcon({ payload, size = 28 }: { payload: Payload; size?: number }) {
  const site = brandHost(payload)
  const [broken, setBroken] = useState('')
  if (site && broken !== site) {
    const px = Math.round(size * 0.62)
    return (
      <span className="disc brand" aria-hidden style={{ width: size, height: size }} title={site}>
        <img src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(site)}&sz=64`} alt=""
          width={px} height={px} referrerPolicy="no-referrer" onError={() => setBroken(site)} />
      </span>
    )
  }
  return <TypeDisc type={typeOf(payload)} size={size} />
}

export const VAULT_ICONS: { name: string; icon: LucideIcon }[] = [
  { name: 'vault', icon: Lock }, { name: 'personal', icon: User }, { name: 'home', icon: Home },
  { name: 'family', icon: Users }, { name: 'work', icon: Briefcase }, { name: 'finance', icon: Building2 },
  { name: 'travel', icon: Plane }, { name: 'shopping', icon: ShoppingBag }, { name: 'code', icon: Code2 },
  { name: 'shield', icon: Shield }, { name: 'star', icon: Star }, { name: 'folder', icon: Folder },
]

export const vaultIcon = (name: string): LucideIcon => VAULT_ICONS.find((v) => v.name === name)?.icon ?? Folder

export function VaultBadge({ icon, size = 34, all = false, selected = false }: { icon?: string; size?: number; all?: boolean; selected?: boolean }) {
  const Icon = all ? KeyRound : vaultIcon(icon ?? '')
  return (
    <span className="disc" aria-hidden style={{
      width: size, height: size, color: selected ? '#fff' : 'var(--text)',
      background: selected ? 'var(--accent)' : undefined, borderColor: selected ? 'var(--accent)' : undefined,
    }}>
      <Icon size={Math.round(size * 0.5)} strokeWidth={1.75} />
    </span>
  )
}

// ─── Basics ──────────────────────────────────────────────────────────────────

export function Spinner() { return <span className="spinner" aria-label="Working" /> }

export function ErrorText({ children }: { children?: ReactNode }) {
  if (!children) return null
  return <p className="error-text" role="alert"><AlertCircle size={16} style={{ flex: 'none', marginTop: 1 }} />{children}</p>
}

export function Button({ variant = 'primary', size, block, working, children, ...rest }:
  React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; size?: 'sm' | 'lg'; block?: boolean; working?: boolean }) {
  const cls = ['btn', `btn-${variant}`, size && `btn-${size}`, block && 'btn-block', rest.className].filter(Boolean).join(' ')
  return (
    <button {...rest} className={cls} disabled={rest.disabled || working}>
      {working ? <Spinner /> : null}
      {children}
    </button>
  )
}

export function IconButton({ label, children, className = '', ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" aria-label={label} title={label} className={`icon-btn ${className}`} {...rest}>{children}</button>
}

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string | null; children: ReactNode }) {
  return (
    <label style={{ display: 'block' }}>
      <span className="label">{label}</span>
      {children}
      {hint ? <span className="hint" style={{ display: 'block', marginTop: 6 }}>{hint}</span> : null}
      {error ? <span style={{ display: 'block', marginTop: 6 }}><ErrorText>{error}</ErrorText></span> : null}
    </label>
  )
}

export function PasswordInput({ value, onChange, autoFocus, autoComplete = 'current-password', placeholder, extra, mono = true, id }:
  { value: string; onChange: (v: string) => void; autoFocus?: boolean; autoComplete?: string; placeholder?: string; extra?: ReactNode; mono?: boolean; id?: string }) {
  const [show, setShow] = useState(false)
  return (
    <div className="input-wrap">
      <input id={id} className={`input ${show && mono ? 'mono' : ''}`} type={show ? 'text' : 'password'} value={value}
        onChange={(e) => onChange(e.target.value)} autoFocus={autoFocus} autoComplete={autoComplete}
        placeholder={placeholder} spellCheck={false} autoCapitalize="off" />
      <span className="adorn">
        {extra}
        <IconButton label={show ? 'Hide' : 'Show'} onClick={() => setShow(!show)}>{show ? <EyeOff size={18} /> : <Eye size={18} />}</IconButton>
      </span>
    </div>
  )
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className="toggle" onClick={() => onChange(!checked)} />
}

// ─── Modal ───────────────────────────────────────────────────────────────────

export function Modal({ title, onClose, children, footer, wide, dismissable = true }:
  { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; dismissable?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    // Keep a field React already focused (autoFocus); otherwise start at the first control
    if (!ref.current?.contains(document.activeElement)) {
      ref.current?.querySelector<HTMLElement>('[autofocus], input, textarea, select, button:not(.icon-btn)')?.focus()
    }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && dismissable) { e.stopPropagation(); onClose() } }
    window.addEventListener('keydown', key)
    return () => { window.removeEventListener('keydown', key); prev?.focus?.() }
  }, [onClose, dismissable])
  return (
    <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget && dismissable) onClose() }}>
      <div ref={ref} className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}>
        <div className="modal-head">
          <h2>{title}</h2>
          {dismissable ? <IconButton label="Close" onClick={onClose}><X size={18} /></IconButton> : null}
        </div>
        <div className="modal-body">{children}</div>
        {footer ? <div className="modal-foot">{footer}</div> : null}
      </div>
    </div>
  )
}

export function Confirm({ title, message, action, danger, onConfirm, onClose }:
  { title: string; message: ReactNode; action: string; danger?: boolean; onConfirm: () => Promise<void> | void; onClose: () => void }) {
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <Modal title={title} onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose} disabled={working}>Cancel</Button>
      <Button variant={danger ? 'danger' : 'primary'} working={working} onClick={async () => {
        setWorking(true); setError(null)
        try { await onConfirm(); onClose() } catch (e) { setError((e as Error).message); setWorking(false) }
      }}>{action}</Button>
    </>}>
      <div className="muted">{message}</div>
      <ErrorText>{error}</ErrorText>
    </Modal>
  )
}

// ─── Toasts and copying ──────────────────────────────────────────────────────

const ToastContext = createContext<(message: string) => void>(() => {})

export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<string | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const show = useCallback((m: string) => {
    setMessage(m)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setMessage(null), 2200)
  }, [])
  return (
    <ToastContext.Provider value={show}>
      {children}
      {message ? <div className="toast" role="status"><Check size={16} />{message}</div> : null}
    </ToastContext.Provider>
  )
}

export const useToast = () => useContext(ToastContext)

export function useCopy() {
  const toast = useToast()
  return useCallback(async (value: string, what = 'Copied') => {
    try {
      await navigator.clipboard.writeText(value)
      toast(what)
    } catch {
      toast('Couldn’t copy. Select the text and copy it instead.')
    }
  }, [toast])
}

export function CopyButton({ value, what }: { value: string; what?: string }) {
  const copy = useCopy()
  return <IconButton label="Copy" onClick={() => copy(value, what)}><Copy size={17} /></IconButton>
}

// ─── Popover menu ────────────────────────────────────────────────────────────

export function useOutside(ref: React.RefObject<HTMLElement | null>, onOutside: () => void, active: boolean) {
  useEffect(() => {
    if (!active) return
    const down = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onOutside() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onOutside() }
    window.addEventListener('mousedown', down)
    window.addEventListener('keydown', key)
    return () => { window.removeEventListener('mousedown', down); window.removeEventListener('keydown', key) }
  }, [ref, onOutside, active])
}
