import { useEffect, useState } from 'react'
import { Check, Copy, Eye, EyeOff, History, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { generatePassword, strength } from '../lib/items'
import { useStore } from '../lib/store'
import type { GeneratedPassword } from '../lib/store'
import { Button, Confirm, IconButton, Toggle, useCopy } from '../ui/kit'
import { Page } from './Page'

function load<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v) } catch { return fallback }
}

/** Digits and symbols in their own colours, so a password is easy to read back. */
function Characters({ value }: { value: string }) {
  return <>{[...value].map((c, i) => <span key={i} className={/\d/.test(c) ? 'd' : /[^A-Za-z0-9]/.test(c) ? 's' : undefined}>{c}</span>)}</>
}

function ago(at: number) {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000))
  if (s < 60) return 'Just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`
  const d = Math.floor(s / 86_400)
  return d === 1 ? 'Yesterday' : `${d} days ago`
}

export function Generator({ onMenu, onSave }: { onMenu: () => void; onSave: (password: string) => void }) {
  const store = useStore()
  const [length, setLength] = useState(() => load('vsp.web.gen.length', 20))
  const [digits, setDigits] = useState(() => load('vsp.web.gen.digits', true))
  const [symbols, setSymbols] = useState(() => load('vsp.web.gen.symbols', true))
  const [value, setValue] = useState('')
  const [clearing, setClearing] = useState(false)
  const copy = useCopy()
  const regenerate = () => setValue(generatePassword(length, { digits, symbols }))
  useEffect(() => {
    regenerate()
    try {
      localStorage.setItem('vsp.web.gen.length', JSON.stringify(length))
      localStorage.setItem('vsp.web.gen.digits', JSON.stringify(digits))
      localStorage.setItem('vsp.web.gen.symbols', JSON.stringify(symbols))
    } catch { /* ignore */ }
  }, [length, digits, symbols]) // eslint-disable-line react-hooks/exhaustive-deps
  const s = strength(value)
  // A password counts as used once it's copied or saved; only those go into the history.
  const use = () => { copy(value, 'Password copied'); void store.rememberGenerated(value) }
  const save = () => { void store.rememberGenerated(value); onSave(value) }

  return (
    <Page title="Password Generator" subtitle="Long, random passwords, made in this browser." onMenu={onMenu}>
      <div className="gen">
        <section className="gen-card" aria-label="New password">
          <div className="gen-output mono" aria-live="polite"><Characters value={value} /></div>
          <div className="gen-meta">
            <div className="strength" data-s={s.score} aria-hidden="true"><i /><i /><i /><i /></div>
            <span className="muted small">{s.label} · {length} characters</span>
          </div>
          <div className="gen-actions">
            <Button variant="secondary" onClick={regenerate}><RefreshCw size={16} />New Password</Button>
            <span className="grow" />
            <Button variant="secondary" onClick={save}><Plus size={16} />Save as Login</Button>
            <Button onClick={use}><Copy size={16} />Copy</Button>
          </div>
        </section>

        <div className="group">
          <div className="group-row gen-length">
            <span className="grow" style={{ fontWeight: 600 }}>Length</span>
            <span className="mono gen-count">{length}</span>
            <input type="range" min={8} max={64} value={length} onChange={(e) => setLength(Number(e.target.value))} aria-label="Length" />
          </div>
          <div className="group-row"><span className="grow" style={{ fontWeight: 600 }}>Numbers</span><Toggle checked={digits} onChange={setDigits} label="Numbers" /></div>
          <div className="group-row"><span className="grow" style={{ fontWeight: 600 }}>Symbols</span><Toggle checked={symbols} onChange={setSymbols} label="Symbols" /></div>
        </div>

        <section className="gen-history" aria-labelledby="gen-history-title">
          <div className="gen-history-head">
            <div className="grow">
              <h2 id="gen-history-title">Recently generated</h2>
              <p className="muted small">Passwords you copy or generate in an item stay here for 30 days, so none get lost before you save them. They’re encrypted and kept only in this browser.</p>
            </div>
            {store.generated.length ? <Button variant="secondary" onClick={() => setClearing(true)}>Clear</Button> : null}
          </div>
          {store.generated.length ? (
            <div className="group">
              {store.generated.map((g) => <HistoryRow key={g.id} entry={g} onSave={onSave} />)}
            </div>
          ) : (
            <div className="gen-empty">
              <History size={20} strokeWidth={1.75} aria-hidden="true" />
              <span>Nothing yet. Copy a password and it shows up here.</span>
            </div>
          )}
        </section>
      </div>

      {clearing ? (
        <Confirm title="Clear history?" action="Clear" danger onClose={() => setClearing(false)}
          onConfirm={() => { void store.forgetGenerated(); setClearing(false) }}
          message="Passwords you haven’t saved to an item will be gone for good." />
      ) : null}
    </Page>
  )
}

function HistoryRow({ entry, onSave }: { entry: GeneratedPassword; onSave: (password: string) => void }) {
  const store = useStore()
  const copy = useCopy()
  const [shown, setShown] = useState(false)
  const saved = store.itemWithPassword(entry.value)
  return (
    <div className="group-row gen-entry">
      <div className="grow">
        <div className="gen-entry-value mono">{shown ? <Characters value={entry.value} /> : '•'.repeat(Math.min(entry.value.length, 20))}</div>
        <div className="gen-entry-meta small">
          {saved
            ? <span className="gen-status saved"><Check size={13} strokeWidth={2.5} />Saved in {saved.payload.title || 'an item'}</span>
            : <span className="gen-status unsaved">Not saved</span>}
          <span className="faint">· {ago(entry.at)}</span>
        </div>
      </div>
      <div className="gen-entry-actions">
        <IconButton label={shown ? 'Hide password' : 'Show password'} onClick={() => setShown(!shown)}>{shown ? <EyeOff size={16} /> : <Eye size={16} />}</IconButton>
        <IconButton label="Copy password" onClick={() => copy(entry.value, 'Password copied')}><Copy size={16} /></IconButton>
        {saved ? null : <IconButton label="Save as login" onClick={() => onSave(entry.value)}><Plus size={16} /></IconButton>}
        <IconButton label="Remove from history" onClick={() => void store.forgetGenerated(entry.id)}><Trash2 size={16} /></IconButton>
      </div>
    </div>
  )
}
