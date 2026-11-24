import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronRight, Download, Fingerprint, KeyRound, Laptop, Layers, Lock, LogOut, Monitor, Moon, ShieldPlus, Sun, Timer, Trash2, Upload } from 'lucide-react'
import type { DeviceSession } from '../lib/api'
import { AUTO_LOCK_KEY, useStore } from '../lib/store'
import { Button, Confirm, ErrorText, Field, IconButton, Modal, PasswordInput, Spinner, useCopy, useToast } from '../ui/kit'
import { navigate } from './Home'
import { Page } from './Page'

export const AUTO_LOCK_CHOICES: [number, string][] = [[1, '1 min'], [5, '5 min'], [15, '15 min'], [60, '1 hour'], [0, 'Never']]
export const THEME_KEY = 'vsp.web.theme'

export function applyTheme(theme: string) {
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme
  else delete document.documentElement.dataset.theme
}

function Row({ icon, title, detail, onClick, children }: { icon: ReactNode; title: string; detail?: ReactNode; onClick?: () => void; children?: ReactNode }) {
  const body = <>
    <span className="ico">{icon}</span>
    <span className="grow" style={{ fontWeight: 600 }}>{title}</span>
    {detail ? <span className="detail">{detail}</span> : null}
    {children}
    {onClick ? <ChevronRight size={18} className="faint" /> : null}
  </>
  return onClick ? <button className="group-row" onClick={onClick}>{body}</button> : <div className="group-row">{body}</div>
}

export function Settings({ onMenu, onManageVaults }: { onMenu: () => void; onManageVaults: () => void }) {
  const store = useStore()
  const copy = useCopy()
  const [autoLock, setAutoLock] = useState(() => Number(localStorage.getItem(AUTO_LOCK_KEY) ?? 15))
  const [theme, setTheme] = useState(() => localStorage.getItem(THEME_KEY) ?? 'system')
  const [modal, setModal] = useState<'password' | 'second' | 'delete' | 'signout' | null>(null)
  const second = store.account?.unlock_mode === 'second_password'

  return (
    <Page title="Settings" onMenu={onMenu}>
      <div className="card row" style={{ padding: 18, gap: 16 }}>
        <span className="avatar" style={{ width: 52, height: 52, fontSize: 20 }}>{store.email[0]?.toUpperCase()}</span>
        <div className="grow">
          <div style={{ fontWeight: 700, fontSize: 17 }} className="truncate">{store.email}</div>
          <div className="muted small">{store.vaults.length} vault{store.vaults.length === 1 ? '' : 's'} · {store.items.length} item{store.items.length === 1 ? '' : 's'}</div>
        </div>
      </div>

      <section className="section">
        <div className="group-title">Security</div>
        <div className="group">
          <Row icon={<Timer size={17} />} title="Lock after inactivity">
            <select className="select" style={{ width: 130, height: 38 }} value={autoLock} aria-label="Lock after inactivity"
              onChange={(e) => { const v = Number(e.target.value); setAutoLock(v); localStorage.setItem(AUTO_LOCK_KEY, String(v)) }}>
              {AUTO_LOCK_CHOICES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </Row>
          <Row icon={<KeyRound size={17} />} title="Account Password" onClick={() => setModal('password')} />
          <Row icon={<ShieldPlus size={17} />} title="Extra Security" detail={second ? 'Second password on' : 'Off'} onClick={() => setModal('second')} />
          <Row icon={<Lock size={17} />} title="Lock Now" onClick={() => store.lock()} />
        </div>
      </section>

      <section className="section">
        <div className="group-title">Vaults & Data</div>
        <div className="group">
          <Row icon={<Layers size={17} />} title="Vaults & File Storage" detail={String(store.vaults.length)} onClick={onManageVaults} />
          <Row icon={<Download size={17} />} title="Import" detail="From another password manager" onClick={() => navigate('import')} />
          <Row icon={<Upload size={17} />} title="Export" detail="JSON, CSV or ZIP" onClick={() => navigate('export')} />
        </div>
      </section>

      <section className="section">
        <div className="group-title">Appearance</div>
        <div className="group">
          <Row icon={theme === 'dark' ? <Moon size={17} /> : theme === 'light' ? <Sun size={17} /> : <Monitor size={17} />} title="Theme">
            <div className="segmented" role="group" aria-label="Theme">
              {['system', 'light', 'dark'].map((t) => (
                <button key={t} aria-pressed={theme === t} onClick={() => { setTheme(t); localStorage.setItem(THEME_KEY, t); applyTheme(t) }}>
                  {t[0].toUpperCase() + t.slice(1)}
                </button>
              ))}
            </div>
          </Row>
        </div>
      </section>

      <Devices />

      <section className="section">
        <div className="group-title">Encryption</div>
        <div className="card" style={{ padding: 18 }}>
          <div className="row" style={{ alignItems: 'flex-start' }}>
            <Fingerprint size={20} className="muted" style={{ marginTop: 2 }} />
            <div className="grow">
              <div style={{ fontWeight: 600 }}>Key fingerprint</div>
              <button className="mono muted small" style={{ textAlign: 'left' }} onClick={() => copy(store.fingerprint, 'Fingerprint copied')}>{store.fingerprint}</button>
            </div>
          </div>
          <p className="hint" style={{ marginTop: 12 }}>Items and files are encrypted in this browser with AES-256-GCM before they’re saved. Vault keys use X-Wing (ML-KEM-768 + X25519). Your password never leaves this device.</p>
        </div>
      </section>

      <section className="section">
        <div className="group">
          <button className="group-row" onClick={() => setModal('signout')}><span className="ico"><LogOut size={17} /></span><span className="grow" style={{ fontWeight: 600 }}>Sign Out</span></button>
          <button className="group-row" onClick={() => setModal('delete')} style={{ color: 'var(--danger)' }}>
            <span className="ico" style={{ color: 'var(--danger)' }}><Trash2 size={17} /></span><span className="grow" style={{ fontWeight: 600 }}>Delete Pass Account</span>
          </button>
        </div>
        <p className="faint tiny" style={{ textAlign: 'center' }}>VaultSpec Pass for the web</p>
      </section>

      {modal === 'password' ? <ChangePassword onClose={() => setModal(null)} /> : null}
      {modal === 'second' ? <ExtraSecurity onClose={() => setModal(null)} /> : null}
      {modal === 'delete' ? <DeleteAccount onClose={() => setModal(null)} /> : null}
      {modal === 'signout' ? (
        <Confirm title="Sign out?" action="Sign Out" onClose={() => setModal(null)} onConfirm={() => store.signOut()}
          message="This browser forgets your account. You’ll need your email, password and a code to sign in again." />
      ) : null}
    </Page>
  )
}

function Devices() {
  const store = useStore()
  const toast = useToast()
  const [list, setList] = useState<DeviceSession[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = () => store.sessions().then(setList).catch((e) => setError((e as Error).message))
  useEffect(() => { void load() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <section className="section">
      <div className="group-title">Signed-in devices</div>
      <div className="group">
        {!list && !error ? <div className="group-row"><Spinner /></div> : null}
        {list?.map((s) => (
          <div key={s.id} className="group-row">
            <span className="ico"><Laptop size={17} /></span>
            <span className="grow">
              <span style={{ display: 'block', fontWeight: 600 }}>{s.device_name || 'Unnamed device'}{s.current ? <span className="badge accent" style={{ marginLeft: 8 }}>This browser</span> : null}</span>
              <span className="muted small">Last active {new Date(s.last_used_at ?? s.created_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</span>
            </span>
            {!s.current ? (
              <IconButton label="Sign out this device" onClick={async () => {
                try { await store.endSession(s.id); toast('Device signed out'); void load() } catch (e) { setError((e as Error).message) }
              }}><LogOut size={17} /></IconButton>
            ) : null}
          </div>
        ))}
      </div>
      <ErrorText>{error}</ErrorText>
    </section>
  )
}

function useForm() {
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (fn: () => Promise<void>) => {
    setWorking(true); setError(null)
    try { await fn() } catch (e) { setError((e as Error).message) } finally { setWorking(false) }
  }
  return { working, error, setError, run }
}

function ChangePassword({ onClose }: { onClose: () => void }) {
  const store = useStore()
  const toast = useToast()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const { working, error, setError, run } = useForm()
  const submit = () => {
    if (next.length < 10) return setError('Use at least 10 characters.')
    if (next !== confirm) return setError('The new passwords don’t match.')
    void run(async () => { await store.changeAccountPassword(current, next); toast('Password changed'); onClose() })
  }
  return (
    <Modal title="Account Password" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose} disabled={working}>Cancel</Button>
      <Button onClick={submit} working={working} disabled={!current || !next || !confirm}>Change Password</Button>
    </>}>
      <p className="muted small">This is your VaultSpec account password, also used by VaultSpec Authenticator. Other devices will be signed out.</p>
      <Field label="Current password"><PasswordInput value={current} onChange={setCurrent} autoFocus mono={false} /></Field>
      <Field label="New password" hint="At least 10 characters."><PasswordInput value={next} onChange={setNext} autoComplete="new-password" mono={false} /></Field>
      <Field label="Confirm new password"><PasswordInput value={confirm} onChange={setConfirm} autoComplete="new-password" mono={false} /></Field>
      <ErrorText>{error}</ErrorText>
    </Modal>
  )
}

function ExtraSecurity({ onClose }: { onClose: () => void }) {
  const store = useStore()
  const toast = useToast()
  const on = store.account?.unlock_mode === 'second_password'
  const [mode, setMode] = useState<'set' | 'remove'>(on ? 'remove' : 'set')
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const { working, error, setError, run } = useForm()

  const submit = () => {
    if (mode === 'set') {
      if (next.length < 10) return setError('Use at least 10 characters.')
      if (next !== confirm) return setError('The passwords don’t match.')
      void run(async () => { await store.setSecondPassword(current, next); toast(on ? 'Second password changed' : 'Second password on'); onClose() })
    } else {
      void run(async () => { await store.removeSecondPassword(current, next); toast('Second password off'); onClose() })
    }
  }

  return (
    <Modal title="Extra Security" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose} disabled={working}>Cancel</Button>
      <Button variant={mode === 'remove' ? 'danger' : 'primary'} onClick={submit} working={working} disabled={!current || !next || (mode === 'set' && !confirm)}>
        {mode === 'remove' ? 'Turn Off' : on ? 'Change' : 'Turn On'}
      </Button>
    </>}>
      <p className="muted small">A second password, separate from your account password, unlocks your vault. Someone who learns your account password still can’t open it. If you forget it, only your recovery key gets you back in.</p>
      {on ? (
        <div className="segmented" role="group">
          <button aria-pressed={mode === 'remove'} onClick={() => setMode('remove')}>Turn off</button>
          <button aria-pressed={mode === 'set'} onClick={() => setMode('set')}>Change</button>
        </div>
      ) : null}
      {mode === 'set' ? <>
        <Field label={on ? 'Current second password' : 'Account password'}><PasswordInput value={current} onChange={setCurrent} autoFocus mono={false} /></Field>
        <Field label={on ? 'New second password' : 'Second password'} hint="At least 10 characters, different from your account password."><PasswordInput value={next} onChange={setNext} autoComplete="new-password" mono={false} /></Field>
        <Field label="Confirm"><PasswordInput value={confirm} onChange={setConfirm} autoComplete="new-password" mono={false} /></Field>
      </> : <>
        <Field label="Second password"><PasswordInput value={current} onChange={setCurrent} autoFocus mono={false} /></Field>
        <Field label="Account password" hint="Your vault will unlock with this again."><PasswordInput value={next} onChange={setNext} mono={false} /></Field>
      </>}
      <ErrorText>{error}</ErrorText>
    </Modal>
  )
}

function DeleteAccount({ onClose }: { onClose: () => void }) {
  const store = useStore()
  const [password, setPassword] = useState('')
  const [sure, setSure] = useState(false)
  const { working, error, run } = useForm()
  return (
    <Modal title="Delete Pass Account" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose} disabled={working}>Cancel</Button>
      <Button variant="danger" onClick={() => run(() => store.deleteAccount(password))} working={working} disabled={!password || !sure}>Delete Everything</Button>
    </>}>
      <p className="muted small">This permanently erases your Pass account, every vault you own and all of their items and files, on every device. Your VaultSpec account and Authenticator aren’t affected. This can’t be undone.</p>
      <Field label={store.account?.unlock_mode === 'second_password' ? 'Second password' : 'Password'}><PasswordInput value={password} onChange={setPassword} autoFocus mono={false} /></Field>
      <label className="check"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /><span>I understand my vaults and items will be erased.</span></label>
      <ErrorText>{error}</ErrorText>
    </Modal>
  )
}
