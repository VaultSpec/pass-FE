import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { AlertCircle, Check, Copy, Eye, EyeOff, X } from 'lucide-react'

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
    const key = (e: KeyboardEvent) => {
      // With one dialog over another, only the top one answers
      if (e.key !== 'Escape' || !dismissable || ![...document.querySelectorAll('.scrim')].at(-1)?.contains(ref.current)) return
      e.stopPropagation(); onClose()
    }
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

export function Confirm({ title, message, action, keep = 'Cancel', danger, onConfirm, onClose }:
  { title: string; message: ReactNode; action: string; keep?: string; danger?: boolean; onConfirm: () => Promise<void> | void; onClose: () => void }) {
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <Modal title={title} onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose} disabled={working}>{keep}</Button>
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

/** Set from the store by the app. Not read from it here: the extension's in-page menu uses this file and must not reach the vault. */
export const copyRules: { clearAfter: number | null } = { clearAfter: null }
let clearing: number | undefined
function clearLater(seconds: number) {
  window.clearTimeout(clearing)
  clearing = window.setTimeout(() => {
    const clear = () => { void navigator.clipboard.writeText('').catch(() => {}) }
    if (document.hasFocus()) clear()
    else window.addEventListener('focus', clear, { once: true })
  }, seconds * 1000)
}

export function useCopy() {
  const toast = useToast()
  return useCallback(async (value: string, what = 'Copied') => {
    try {
      await navigator.clipboard.writeText(value)
      toast(what)
      // An organisation's policy. Browsers allow it only while this page has the focus, so it tries again when it does.
      if (copyRules.clearAfter) clearLater(copyRules.clearAfter)
    } catch {
      toast('Couldn’t copy. Select the text and copy it instead.')
    }
  }, [toast])
}

export function CopyButton({ value, what, onCopy }: { value: string; what?: string; onCopy?: () => void }) {
  const copy = useCopy()
  return <IconButton label="Copy" onClick={() => { void copy(value, what); onCopy?.() }}><Copy size={17} /></IconButton>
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
