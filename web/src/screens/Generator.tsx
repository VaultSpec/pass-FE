import { useEffect, useState } from 'react'
import { AtSign, Check, Copy, Eye, EyeOff, Hash, History, KeyRound, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { generatePassword, generatePin, generateUsername, strength } from '../lib/items'
import type { UsernameOptions } from '../lib/items'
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

type Mode = 'password' | 'username' | 'pin'
const MODES: [Mode, string, typeof KeyRound][] = [['password', 'Password', KeyRound], ['username', 'Username', AtSign], ['pin', 'PIN', Hash]]
const SEPARATORS: [UsernameOptions['separator'], string][] = [['', 'None'], ['_', '_'], ['.', '.'], ['-', '-']]

function remember(key: string, value: unknown) { try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* ignore */ } }

function Segmented<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map(([v, text]) => <button key={String(v)} aria-pressed={value === v} onClick={() => onChange(v)}>{text}</button>)}
    </div>
  )
}

export function Generator({ onMenu, onSave }: { onMenu: () => void; onSave: (prefill: { password?: string; username?: string }) => void }) {
  const store = useStore()
  const [mode, setMode] = useState<Mode>(() => load('vsp.web.gen.mode', 'password'))
  const [length, setLength] = useState(() => load('vsp.web.gen.length', 20))
  const [digits, setDigits] = useState(() => load('vsp.web.gen.digits', true))
  const [symbols, setSymbols] = useState(() => load('vsp.web.gen.symbols', true))
  const [user, setUser] = useState<UsernameOptions>(() => ({ words: 2, separator: '', capitalize: true, digits: true, ...load('vsp.web.gen.username', {}) }))
  const [pinLength, setPinLength] = useState(() => load('vsp.web.gen.pin', 6))
  const [value, setValue] = useState('')
  const [spin, setSpin] = useState(0)
  const [clearing, setClearing] = useState(false)
  const copy = useCopy()
  const regenerate = () => {
    setValue(mode === 'username' ? generateUsername(user) : mode === 'pin' ? generatePin(pinLength) : generatePassword(length, { digits, symbols }))
    setSpin((n) => n + 1)
  }
  useEffect(() => {
    regenerate()
    remember('vsp.web.gen.mode', mode)
    remember('vsp.web.gen.length', length)
    remember('vsp.web.gen.digits', digits)
    remember('vsp.web.gen.symbols', symbols)
    remember('vsp.web.gen.username', user)
    remember('vsp.web.gen.pin', pinLength)
  }, [mode, length, digits, symbols, user, pinLength]) // eslint-disable-line react-hooks/exhaustive-deps

  const s = strength(value)
  const noun = mode === 'username' ? 'Username' : mode === 'pin' ? 'PIN' : 'Password'
  // Passwords and PINs count as used once copied or saved; only those go into the history.
  const use = () => { copy(value, `${noun} copied`); if (mode !== 'username') void store.rememberGenerated(value) }
  const save = () => {
    if (mode === 'username') return onSave({ username: value })
    void store.rememberGenerated(value)
    onSave({ password: value })
  }
  const pinPreset = pinLength === 4 || pinLength === 6 ? pinLength : 0

  return (
    <Page title="Generator" subtitle="Passwords, usernames and PINs, made in this browser." onMenu={onMenu}>
      <div className="gen">
        <div className="gen-modes" role="tablist" aria-label="What to generate">
          {MODES.map(([m, label, Icon]) => (
            <button key={m} role="tab" aria-selected={mode === m} onClick={() => setMode(m)}><Icon size={16} strokeWidth={2} />{label}</button>
          ))}
        </div>

        <section className="gen-card" aria-label={`New ${noun.toLowerCase()}`} data-mode={mode}>
          {mode === 'pin' ? (
            <div className="gen-pin mono" aria-live="polite" aria-label={value.split('').join(' ')} key={spin}>
              {[...value].map((c, i) => <span key={i} style={{ animationDelay: `${i * 22}ms` }}>{c}</span>)}
            </div>
          ) : (
            <div className={`gen-output ${mode === 'username' ? 'gen-username' : 'mono'}`} aria-live="polite" key={spin}><Characters value={value} /></div>
          )}
          <div className="gen-meta">
            {mode === 'password' ? <div className="strength" data-s={s.score} aria-hidden="true"><i /><i /><i /><i /></div> : null}
            <span className="muted small">
              {mode === 'password' ? `${s.label} · ${length} characters`
                : mode === 'pin' ? `${value.length} digits · skips easy guesses like 1234 or 0000`
                : `${value.length} characters · easy to say, hard to link to you`}
            </span>
          </div>
          <div className="gen-actions">
            <Button variant="secondary" onClick={regenerate}><RefreshCw size={16} />New {noun}</Button>
            <span className="grow" />
            {mode !== 'pin' ? <Button variant="secondary" onClick={save}><Plus size={16} />Save as Login</Button> : null}
            <Button onClick={use}><Copy size={16} />Copy</Button>
          </div>
        </section>

        {mode === 'password' ? (
          <div className="group">
            <div className="group-row gen-length">
              <span className="grow" style={{ fontWeight: 600 }}>Length</span>
              <span className="mono gen-count">{length}</span>
              <input type="range" min={8} max={64} value={length} onChange={(e) => setLength(Number(e.target.value))} aria-label="Length" />
            </div>
            <div className="group-row"><span className="grow" style={{ fontWeight: 600 }}>Numbers</span><Toggle checked={digits} onChange={setDigits} label="Numbers" /></div>
            <div className="group-row"><span className="grow" style={{ fontWeight: 600 }}>Symbols</span><Toggle checked={symbols} onChange={setSymbols} label="Symbols" /></div>
          </div>
        ) : mode === 'username' ? (
          <div className="group">
            <div className="group-row gen-option"><span className="grow" style={{ fontWeight: 600 }}>Words</span>
              <Segmented label="Words" value={user.words} options={[[2, 'Two'], [3, 'Three']]} onChange={(words) => setUser({ ...user, words })} /></div>
            <div className="group-row gen-option"><span className="grow" style={{ fontWeight: 600 }}>Separator</span>
              <Segmented label="Separator" value={user.separator} options={SEPARATORS} onChange={(separator) => setUser({ ...user, separator })} /></div>
            <div className="group-row"><span className="grow" style={{ fontWeight: 600 }}>Capitalize</span><Toggle checked={user.capitalize} onChange={(capitalize) => setUser({ ...user, capitalize })} label="Capitalize" /></div>
            <div className="group-row"><span className="grow" style={{ fontWeight: 600 }}>Add numbers</span><Toggle checked={user.digits} onChange={(d) => setUser({ ...user, digits: d })} label="Add numbers" /></div>
          </div>
        ) : (
          <div className="group">
            <div className="group-row gen-option"><span className="grow" style={{ fontWeight: 600 }}>Digits</span>
              <Segmented label="Digits" value={pinPreset} options={[[4, '4'], [6, '6'], [0, 'Custom']]}
                onChange={(n) => setPinLength(n || (pinLength === 4 || pinLength === 6 ? 8 : pinLength))} /></div>
            {pinPreset ? null : (
              <div className="group-row gen-length">
                <span className="grow" style={{ fontWeight: 600 }}>Custom length</span>
                <span className="mono gen-count">{pinLength}</span>
                <input type="range" min={3} max={16} value={pinLength} onChange={(e) => setPinLength(Number(e.target.value))} aria-label="PIN length" />
              </div>
            )}
          </div>
        )}

        {mode === 'username' ? null : <section className="gen-history" aria-labelledby="gen-history-title">
          <div className="gen-history-head">
            <div className="grow">
              <h2 id="gen-history-title">Recently generated</h2>
              <p className="muted small">Passwords and PINs you copy or generate in an item stay here for 30 days, so none get lost before you save them. They’re encrypted and kept only in this browser.</p>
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
              <span>Nothing yet. Copy a password or PIN and it shows up here.</span>
            </div>
          )}
        </section>}
      </div>

      {clearing ? (
        <Confirm title="Clear history?" action="Clear" danger onClose={() => setClearing(false)}
          onConfirm={() => { void store.forgetGenerated(); setClearing(false) }}
          message="Passwords you haven’t saved to an item will be gone for good." />
      ) : null}
    </Page>
  )
}

function HistoryRow({ entry, onSave }: { entry: GeneratedPassword; onSave: (prefill: { password?: string }) => void }) {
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
        {saved ? null : <IconButton label="Save as login" onClick={() => onSave({ password: entry.value })}><Plus size={16} /></IconButton>}
        <IconButton label="Remove from history" onClick={() => void store.forgetGenerated(entry.id)}><Trash2 size={16} /></IconButton>
      </div>
    </div>
  )
}
