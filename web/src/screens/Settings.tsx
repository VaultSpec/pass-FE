import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Check, ChevronRight, Compass, Copy, Download, Fingerprint, Grid3x3, KeyRound, Laptop, Layers, Lock, LogOut, Monitor, Moon, PanelBottom, Power, ShieldCheck, ShieldPlus, Smartphone, Sun, Timer, Trash2, TriangleAlert, Upload, UserX } from 'lucide-react'
import { encode } from 'uqr'
import type { DeviceSession, TotpMethod, TotpSetup, TwoFactorState } from '../lib/api'
import { lockAfter } from '../lib/recovery'
import { AUTO_LOCK_KEY, passStore, useStore, type DesktopToggle } from '../lib/store'
import { PIN_MAX, PIN_MIN, PIN_TRIES, validPin, type PinMode } from '../lib/pin'
import { Button, Confirm, ErrorText, Field, IconButton, Modal, PasswordInput, Spinner, Toggle, useCopy, useToast } from '../ui/kit'
import { navigate } from './Home'
import { BrowserSettings, SshSettings } from './Browser'
import { Page } from './Page'

/** Deleting the whole VaultSpec account happens on the web, confirmed by an emailed link. */
const ACCOUNT_DELETION_URL = 'https://api.vaultspec.in/v1/account/delete'

export const AUTO_LOCK_CHOICES: [number, string][] = [[1, '1 min'], [5, '5 min'], [15, '15 min'], [60, '1 hour'], [0, 'Never']]
export const THEME_KEY = 'vsp.web.theme'

export function applyTheme(theme: string) {
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme
  else delete document.documentElement.dataset.theme
}

function Row({ icon, title, description, value, onClick, danger, children }: {
  icon: ReactNode; title: string; description?: ReactNode; value?: ReactNode; onClick?: () => void; danger?: boolean; children?: ReactNode
}) {
  const body = <>
    <span className="set-ico">{icon}</span>
    <span className="set-text">
      <span className="set-title">{title}</span>
      {description ? <span className="set-desc">{description}</span> : null}
    </span>
    {value != null ? <span className="set-value">{value}</span> : null}
    {children}
    {onClick ? <ChevronRight size={18} className="set-chevron" aria-hidden="true" /> : null}
  </>
  const className = `set-row${danger ? ' danger' : ''}`
  return onClick ? <button className={className} onClick={onClick}>{body}</button> : <div className={className}>{body}</div>
}

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="set-section">
      <div className="set-head">
        <h2>{title}</h2>
        {description ? <p>{description}</p> : null}
      </div>
      {children}
    </section>
  )
}

const Status = ({ on, children }: { on: boolean; children: ReactNode }) => <span className={`set-status${on ? ' on' : ''}`}>{children}</span>

export function Settings({ onMenu, onManageVaults, onTour }: { onMenu: () => void; onManageVaults: () => void; onTour?: () => void }) {
  const store = useStore()
  const copy = useCopy()
  const [autoLock, setAutoLock] = useState(() => Number(localStorage.getItem(AUTO_LOCK_KEY) ?? 15))
  const [theme, setTheme] = useState(() => localStorage.getItem(THEME_KEY) ?? 'system')
  const [modal, setModal] = useState<'password' | 'second' | 'pin' | 'twoFactor' | 'delete' | 'signout' | null>(null)
  const [twoFactor, setTwoFactor] = useState<TwoFactorState | null>(null)
  const second = store.account?.unlock_mode === 'second_password'
  const most = store.rules.autoLock, strict = store.orgs.find((o) => o.policies?.auto_lock === most)
  const times = AUTO_LOCK_CHOICES.filter(([v]) => most == null || (v > 0 && v <= most))
  if (most != null && !times.some(([v]) => v === most)) times.push([most, `${most} min`])
  useEffect(() => { store.twoFactor().then(setTwoFactor).catch(() => setTwoFactor(null)) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Page title="Settings" onMenu={onMenu}>
      <div className="set-profile card">
        <span className="avatar" aria-hidden="true">{(store.address ?? store.email)[0]?.toUpperCase()}</span>
        <div className="grow">
          <div className="set-profile-email truncate">{store.address ?? store.email}</div>
          <div className="muted small">{store.vaults.length} vault{store.vaults.length === 1 ? '' : 's'} · {store.items.length} item{store.items.length === 1 ? '' : 's'}</div>
        </div>
        <div className="set-profile-badges">
          <Status on={Boolean(twoFactor?.totp)}><ShieldCheck size={13} />{twoFactor?.totp ? 'Authenticator on' : 'Email codes'}</Status>
        </div>
      </div>

      <Section title="Security" description="How you sign in, and how your vault stays locked.">
        <div className="group">
          <Row icon={<Smartphone size={17} />} title="Authenticator app"
            description={twoFactor?.totp
              ? `${twoFactor.approvers ? 'Approve sign-ins on your phone or enter a code' : 'Sign-in asks for a code from your app'}. ${twoFactor.recoveryCodesLeft} recovery code${twoFactor.recoveryCodesLeft === 1 ? '' : 's'} left.`
              : 'Use codes from an authenticator app instead of emailed codes.'}
            value={twoFactor ? <Status on={twoFactor.totp}>{twoFactor.totp ? 'On' : 'Off'}</Status> : null}
            onClick={() => setModal('twoFactor')} />
          <Row icon={<KeyRound size={17} />} title="Account password" description="Signs you in to VaultSpec Pass and Authenticator." onClick={() => setModal('password')} />
          <Row icon={<ShieldPlus size={17} />} title="Second password" description="A separate password that unlocks your vault."
            value={<Status on={second}>{second ? 'On' : 'Off'}</Status>} onClick={() => setModal('second')} />
          {store.pinOffered ? (
            <Row icon={<Grid3x3 size={17} />} title="Unlock with a PIN"
              description={store.pinMode === 'start' ? 'Works when VaultSpec Pass starts, too.' : store.pinMode === 'open' ? 'Works while VaultSpec Pass is open.' : 'A short PIN instead of your password on this computer.'}
              value={<Status on={store.pinMode != null}>{store.pinMode ? 'On' : 'Off'}</Status>} onClick={() => setModal('pin')} />
          ) : null}
          {store.pinMode && store.desktop?.fingerprint ? <FingerprintRow /> : null}
          <Row icon={<Timer size={17} />} title="Lock after inactivity" description={most == null ? 'Locks this browser when you step away.' : `${strict?.name ?? 'Your organisation'} asks for ${most} minute${most === 1 ? '' : 's'} at most.`}>
            <select className="select set-select" value={lockAfter(autoLock, most)} aria-label="Lock after inactivity"
              onChange={(e) => { const v = Number(e.target.value); setAutoLock(v); localStorage.setItem(AUTO_LOCK_KEY, String(v)) }}>
              {times.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </Row>
          <Row icon={<Lock size={17} />} title="Lock now" onClick={() => store.lock()} />
        </div>
      </Section>

      <DesktopSettings />

      <BrowserSettings Section={Section} Row={Row} />

      <SshSettings Section={Section} Row={Row} />

      <Section title="Vaults & data" description="Organize items, and move them in or out.">
        <div className="group">
          <Row icon={<Layers size={17} />} title="Vaults & file storage" description="Share vaults and see how much space files use."
            value={String(store.vaults.length)} onClick={onManageVaults} />
          <Row icon={<Download size={17} />} title="Import" description="From another password manager." onClick={() => navigate('import')} />
          <Row icon={<Upload size={17} />} title="Export" description="JSON, CSV or ZIP with attachments." onClick={() => navigate('export')} />
        </div>
      </Section>

      <Section title="Appearance">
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
      </Section>

      {onTour ? (
        <Section title="Getting around">
          <div className="group">
            <Row icon={<Compass size={17} />} title="Show the tour again" description="A minute-long look at where things are." onClick={onTour} />
          </div>
        </Section>
      ) : null}

      <Devices />

      <Section title="Encryption" description="Items and files are encrypted in this browser with AES-256-GCM before they’re saved. Vault keys use X-Wing (ML-KEM-768 + X25519). Your password never leaves this device.">
        <div className="group">
          <Row icon={<Fingerprint size={17} />} title="Key fingerprint" description={<span className="mono">{store.fingerprint}</span>}>
            <IconButton label="Copy fingerprint" onClick={() => copy(store.fingerprint, 'Fingerprint copied')}><Copy size={16} /></IconButton>
          </Row>
        </div>
      </Section>

      <Section title="Account">
        <div className="group">
          <Row icon={<LogOut size={17} />} title="Sign out" description="This browser forgets your account." onClick={() => setModal('signout')} />
          <Row icon={<Trash2 size={17} />} title="Delete Pass data" description="Erases your vaults, items and files everywhere. Your VaultSpec account stays." danger onClick={() => setModal('delete')} />
          <Row icon={<UserX size={17} />} title="Delete account" description="Your VaultSpec account, Authenticator backups and Pass data, confirmed by email." danger
            onClick={() => window.open(ACCOUNT_DELETION_URL, '_blank', 'noopener')} />
        </div>
        <p className="faint tiny" style={{ textAlign: 'center', marginTop: 16 }}>VaultSpec Pass for the web</p>
      </Section>

      {modal === 'password' ? <ChangePassword onClose={() => setModal(null)} /> : null}
      {modal === 'second' ? <ExtraSecurity onClose={() => setModal(null)} /> : null}
      {modal === 'pin' ? <PinUnlock onClose={() => setModal(null)} /> : null}
      {modal === 'twoFactor' ? <TwoFactor state={twoFactor} onChange={setTwoFactor} onClose={() => setModal(null)} /> : null}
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
    <Section title="Signed-in devices" description="Sign out anything you don’t recognize.">
      <div className="group">
        {!list && !error ? <div className="set-row"><Spinner /></div> : null}
        {list?.map((s) => (
          <Row key={s.id} icon={<Laptop size={17} />} title={s.device_name || 'Unnamed device'}
            description={`Last active ${new Date(s.last_used_at ?? s.created_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`}
            value={s.current ? <span className="badge accent">This browser</span> : null}>
            {!s.current ? (
              <IconButton label="Sign out this device" onClick={async () => {
                try { await store.endSession(s.id); toast('Device signed out'); void load() } catch (e) { setError((e as Error).message) }
              }}><LogOut size={17} /></IconButton>
            ) : null}
          </Row>
        ))}
      </div>
      <ErrorText>{error}</ErrorText>
    </Section>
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
    <Modal title="Account password" onClose={onClose} footer={<>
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
  const [mode, setMode] = useState<'set' | 'remove' | 'forgot'>(on ? 'remove' : 'set')
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const { working, error, setError, run } = useForm()
  const least = store.rules.secondPasswordLength, length = `At least ${least} characters, different from your account password.`
  const needed = store.orgs.find((o) => o.status === 'active' && o.policies?.second_password)

  const submit = () => {
    if (mode === 'forgot') {
      if (next.length < least) return setError(`Use at least ${least} characters.`)
      if (next !== confirm) return setError('The passwords don’t match.')
      void run(async () => { await store.resetSecondPassword(current, next); toast('New second password set'); onClose() })
    } else if (mode === 'set') {
      if (next.length < least) return setError(`Use at least ${least} characters.`)
      if (next !== confirm) return setError('The passwords don’t match.')
      void run(async () => { await store.setSecondPassword(current, next); toast(on ? 'Second password changed' : 'Second password on'); onClose() })
    } else {
      void run(async () => { await store.removeSecondPassword(current, next); toast('Second password off'); onClose() })
    }
  }

  return (
    <Modal title="Second password" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose} disabled={working}>Cancel</Button>
      <Button variant={mode === 'remove' ? 'danger' : 'primary'} onClick={submit} working={working} disabled={!current || !next || (mode !== 'remove' && !confirm)}>
        {mode === 'remove' ? 'Turn Off' : mode === 'forgot' ? 'Set New Password' : on ? 'Change' : 'Turn On'}
      </Button>
    </>}>
      <p className="muted small">A second password, separate from your account password, unlocks your vault. Someone who learns your account password still can’t open it. If you forget it, only your recovery key gets you back in.</p>
      {on ? (
        <div className="segmented" role="group">
          <button aria-pressed={mode === 'remove'} onClick={() => setMode('remove')}>Turn off</button>
          <button aria-pressed={mode === 'set'} onClick={() => setMode('set')}>Change</button>
          <button aria-pressed={mode === 'forgot'} onClick={() => setMode('forgot')}>Forgot it</button>
        </div>
      ) : null}
      {mode === 'forgot' ? <>
        <p className="muted small">Your vault is open on this device, so you can set a new second password with your account password. Other devices are signed out. If you’re signed out everywhere, only your recovery key can open your vault: we can’t reset a second password.</p>
        <Field label="Account password"><PasswordInput value={current} onChange={setCurrent} autoFocus mono={false} /></Field>
        <Field label="New second password" hint={length}><PasswordInput value={next} onChange={setNext} autoComplete="new-password" mono={false} /></Field>
        <Field label="Confirm"><PasswordInput value={confirm} onChange={setConfirm} autoComplete="new-password" mono={false} /></Field>
      </> : mode === 'set' ? <>
        <Field label={on ? 'Current second password' : 'Account password'}><PasswordInput value={current} onChange={setCurrent} autoFocus mono={false} /></Field>
        <Field label={on ? 'New second password' : 'Second password'} hint={length}><PasswordInput value={next} onChange={setNext} autoComplete="new-password" mono={false} /></Field>
        <Field label="Confirm"><PasswordInput value={confirm} onChange={setConfirm} autoComplete="new-password" mono={false} /></Field>
      </> : <>
        <Field label="Second password"><PasswordInput value={current} onChange={setCurrent} autoFocus mono={false} /></Field>
        {needed ? <div className="notice"><TriangleAlert size={18} /><span>{needed.name} asks for a second password. Without one, its vaults leave your devices.</span></div> : null}
        <Field label="Account password" hint="Your vault will unlock with this again."><PasswordInput value={next} onChange={setNext} mono={false} /></Field>
      </>}
      <ErrorText>{error}</ErrorText>
    </Modal>
  )
}

/** Unlock with a PIN on this computer, and whether it works when the app starts too. */
function PinUnlock({ onClose }: { onClose: () => void }) {
  const store = useStore()
  const toast = useToast()
  const on = store.pinMode != null
  const [action, setAction] = useState<'set' | 'off'>('set')
  const [mode, setMode] = useState<PinMode>(store.pinMode ?? 'open')
  const [password, setPassword] = useState('')
  const [pin, setPin] = useState('')
  const [confirm, setConfirm] = useState('')
  const [atStart, setAtStart] = useState<boolean | null>(null)
  const { working, error, setError, run } = useForm()
  const second = store.account?.unlock_mode === 'second_password'
  const whileOpenOnly = store.rules.pinUnlock === 'while_open'
  useEffect(() => { store.pinAtStartPossible().then(setAtStart).catch(() => setAtStart(false)) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const digits = (v: string) => v.replace(/\D/g, '').slice(0, PIN_MAX)

  const submit = () => {
    if (action === 'off') {
      void run(async () => { await store.clearPin(); toast('PIN off'); onClose() })
      return
    }
    if (!validPin(pin)) return setError(`Use ${PIN_MIN} to ${PIN_MAX} digits.`)
    if (pin !== confirm) return setError('The PINs don’t match.')
    void run(async () => {
      if (!(await store.checkPassword(password))) throw new Error(second ? 'That second password isn’t right.' : 'That password isn’t right.')
      await store.setPin(pin, mode)
      toast(on ? 'PIN changed' : 'PIN on')
      onClose()
    })
  }

  return (
    <Modal title="Unlock with a PIN" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose} disabled={working}>Cancel</Button>
      <Button variant={action === 'off' ? 'danger' : 'primary'} onClick={submit} working={working}
        disabled={action === 'set' && (!password || !pin || !confirm)}>
        {action === 'off' ? 'Turn Off' : on ? 'Save' : 'Turn On'}
      </Button>
    </>}>
      <p className="muted small">Unlock this computer’s vault with a PIN of {PIN_MIN} to {PIN_MAX} digits instead of your password. After {PIN_TRIES} wrong PINs, your password is needed. Your PIN works only here; other devices still use your password.</p>
      {on ? (
        <div className="segmented" role="group">
          <button aria-pressed={action === 'set'} onClick={() => setAction('set')}>Change</button>
          <button aria-pressed={action === 'off'} onClick={() => setAction('off')}>Turn off</button>
        </div>
      ) : null}
      {action === 'set' ? <>
        <div className="stack" style={{ gap: 8 }} role="radiogroup" aria-label="When the PIN works">
          <label className="auth-option" style={{ cursor: 'pointer' }}>
            <span><input type="radio" name="pin-mode" checked={mode === 'open'} onChange={() => setMode('open')} /> <b>While VaultSpec Pass is open</b></span>
            <span className="hint">After you quit or restart the computer, unlock once with your password. Nothing is saved on disk.</span>
          </label>
          <label className="auth-option" style={{ cursor: atStart ? 'pointer' : 'default', opacity: atStart ? 1 : 0.6 }}>
            <span><input type="radio" name="pin-mode" checked={mode === 'start'} disabled={!atStart} onChange={() => setMode('start')} /> <b>Also when VaultSpec Pass starts</b></span>
            <span className="hint">{atStart
              ? 'Your vault’s key is kept in your system keyring, locked with your PIN. Someone who can run programs as you could try every PIN, so use more than 6 digits.'
              : whileOpenOnly ? `${store.orgs.find((o) => o.policies?.pin_unlock === 'while_open')?.name ?? 'Your organisation'} allows a PIN only while VaultSpec Pass is open.`
              : atStart === false ? 'Needs a system keyring, such as GNOME Keyring or KWallet. Install one and sign in again to use this.' : 'Checking for a system keyring…'}</span>
          </label>
        </div>
        <Field label={second ? 'Second password' : 'Password'} hint="To confirm it’s you."><PasswordInput value={password} onChange={setPassword} autoFocus mono={false} /></Field>
        <Field label={on ? 'New PIN' : 'PIN'} hint={`${PIN_MIN} to ${PIN_MAX} digits.`}>
          <input className="input mono" type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(digits(e.target.value))} />
        </Field>
        <Field label="Confirm PIN">
          <input className="input mono" type="password" inputMode="numeric" autoComplete="off" value={confirm} onChange={(e) => setConfirm(digits(e.target.value))} />
        </Field>
      </> : <p className="muted small">Your vault will unlock with your password only.</p>}
      <ErrorText>{error}</ErrorText>
    </Modal>
  )
}

/** With a PIN on: a finger on the reader instead (fprintd). Shown once a finger is enrolled for this login. */
function FingerprintRow() {
  const store = useStore()
  const toast = useToast()
  const [possible, setPossible] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { store.fingerprintPossible().then(setPossible).catch(() => setPossible(false)) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  if (possible == null) return null
  return (
    <Row icon={<Fingerprint size={17} />} title="Unlock with fingerprint"
      description={possible ? 'Your PIN still works when the reader doesn’t.' : 'Enroll a finger for your login first, such as with fprintd-enroll.'}>
      <Toggle label="Unlock with fingerprint" checked={store.fingerprintOn} onChange={(v) => {
        if (busy || (v && !possible)) return
        setBusy(true)
        store.setFingerprint(v).then(() => toast(v ? 'Fingerprint on' : 'Fingerprint off')).catch((e: Error) => toast(e.message)).finally(() => setBusy(false))
      }} />
    </Row>
  )
}

/** A desktop setting kept by the app itself, shown once it answers. */
function DesktopRow({ setting, icon, title, description }: { setting: DesktopToggle; icon: ReactNode; title: string; description: string }) {
  const [on, setOn] = useState<boolean | null>(null)
  const toast = useToast()
  useEffect(() => { setting.get().then(setOn).catch(() => setOn(null)) }, [setting])
  if (on == null) return null
  return (
    <Row icon={icon} title={title} description={description}>
      <Toggle label={title} checked={on} onChange={(v) => {
        setOn(v)
        setting.set(v).catch(() => { setOn(!v); toast('That couldn’t be changed') })
      }} />
    </Row>
  )
}

/** The desktop apps: the tray and start at login. */
function DesktopSettings() {
  const desktop = passStore.desktop
  if (!desktop?.tray && !desktop?.autostart) return null
  return (
    <Section title="Desktop" description="How VaultSpec Pass runs on this computer.">
      <div className="group">
        {desktop.tray ? <DesktopRow setting={desktop.tray} icon={<PanelBottom size={17} />} title="Keep running in the tray"
          description="Closing the window keeps VaultSpec Pass in the tray, so the browser extension and PIN unlock keep working." /> : null}
        {desktop.autostart ? <DesktopRow setting={desktop.autostart} icon={<Power size={17} />} title="Start when you log in"
          description="Opens in the tray, locked." /> : null}
      </div>
    </Section>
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

/** The setup QR, drawn here so the secret never goes to a QR service. Dark on light so every camera reads it. */
function QrCode({ value }: { value: string }) {
  const { data, size } = encode(value, { ecc: 'M', border: 0 })
  let path = ''
  data.forEach((row, y) => row.forEach((dark, x) => { if (dark) path += `M${x} ${y}h1v1h-1z` }))
  return (
    <svg className="tf-qr" viewBox={`-3 -3 ${size + 6} ${size + 6}`} shapeRendering="crispEdges" role="img" aria-label="QR code to add VaultSpec to your authenticator app">
      <rect x={-3} y={-3} width={size + 6} height={size + 6} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  )
}

/** "JBSWY3DPEHPK3PXP" → "JBSW Y3DP EHPK 3PXP", easier to type into an app by hand. */
const groupKey = (secret: string) => secret.match(/.{1,4}/g)?.join(' ') ?? secret

function downloadCodes(email: string, codes: string[]) {
  const text = `VaultSpec recovery codes\n\nAccount: ${email}\nCreated: ${new Date().toLocaleString()}\n\n${codes.join('\n')}\n\nEach code signs you in once if you lose your authenticator app.\nKeep them somewhere safe, away from this device. VaultSpec can't restore access without them.\n`
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
  a.download = 'VaultSpec Recovery Codes.txt'
  a.click()
  URL.revokeObjectURL(a.href)
}

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const store = useStore()
  const copy = useCopy()
  const [saved, setSaved] = useState(false)
  return (
    <Modal title="Save your recovery codes" dismissable={false} onClose={onDone} footer={
      <Button onClick={onDone} disabled={!saved}>Done</Button>
    }>
      <div className="tf-warning" role="note">
        <TriangleAlert size={18} aria-hidden="true" />
        <p>If you lose your authenticator app, these codes are the only way to sign in. Your data is end-to-end encrypted, so <b>we can’t restore access for you</b>.</p>
      </div>
      <ol className="tf-codes mono" aria-label="Recovery codes">
        {codes.map((c) => <li key={c}>{c}</li>)}
      </ol>
      <div className="row" style={{ justifyContent: 'center' }}>
        <Button variant="secondary" size="sm" onClick={() => copy(codes.join('\n'), 'Recovery codes copied')}><Copy size={15} />Copy</Button>
        <Button variant="secondary" size="sm" onClick={() => downloadCodes(store.email, codes)}><Download size={15} />Download</Button>
      </div>
      <p className="hint">Each code works once. Keep them somewhere other than this device, like a printed copy or another password manager.</p>
      <label className="check"><input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} autoFocus /><span>I’ve saved my recovery codes somewhere safe.</span></label>
    </Modal>
  )
}

function TwoFactor({ state, onChange, onClose }: { state: TwoFactorState | null; onChange: (s: TwoFactorState) => void; onClose: () => void }) {
  const store = useStore()
  const toast = useToast()
  const copy = useCopy()
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [setup, setSetup] = useState<TotpSetup | null>(null)
  const [codes, setCodes] = useState<string[] | null>(null)
  const [action, setAction] = useState<'codes' | 'off'>('codes')
  const [method, setMethod] = useState<TotpMethod>('vaultspec')
  const [typeCode, setTypeCode] = useState(false)
  const [scanned, setScanned] = useState(false)
  const { working, error, setError, run } = useForm()

  // VaultSpec Authenticator: wait for the phone to scan the QR, then turn it on without a code
  const enabling = useRef(false)
  useEffect(() => {
    if (setup?.method !== 'vaultspec' || codes) return
    let stopped = false
    const tick = async () => {
      if (stopped || enabling.current) return
      try {
        if (await store.totpSetupClaimed()) {
          enabling.current = true
          setScanned(true)
          const result = await store.totpEnable()
          if (stopped) return
          onChange(result)
          setCodes(result.recoveryCodes)
          return
        }
      } catch { enabling.current = false }
      if (!stopped) timer = window.setTimeout(tick, 2000)
    }
    let timer = window.setTimeout(tick, 2000)
    return () => { stopped = true; window.clearTimeout(timer) }
  }, [setup]) // eslint-disable-line react-hooks/exhaustive-deps

  if (codes) return <RecoveryCodes codes={codes} onDone={onClose} />

  if (state?.totp) {
    const submit = () => run(async () => {
      if (action === 'off') {
        onChange(await store.totpDisable(password, code))
        toast('Authenticator app turned off')
        onClose()
      } else {
        const result = await store.newRecoveryCodes(password, code)
        onChange(result)
        setCodes(result.recoveryCodes)
      }
    })
    return (
      <Modal title="Authenticator app" onClose={onClose} footer={<>
        <Button variant="secondary" onClick={onClose} disabled={working}>Cancel</Button>
        <Button variant={action === 'off' ? 'danger' : 'primary'} onClick={submit} working={working} disabled={!password || !code.trim()}>
          {action === 'off' ? 'Turn Off' : 'Get New Codes'}
        </Button>
      </>}>
        <div className="tf-state">
          <span className="tf-state-ico"><Check size={18} strokeWidth={2.5} /></span>
          <div className="grow">
            <div style={{ fontWeight: 600 }}>On{state.enabledAt ? ` since ${new Date(state.enabledAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}` : ''}</div>
            <div className="muted small">{state.recoveryCodesLeft} of 10 recovery codes left{state.approvers
              ? ` · approve sign-ins on ${state.approvers === 1 ? 'your phone' : `${state.approvers} phones`}` : ''}</div>
          </div>
        </div>
        <div className="segmented" role="group" aria-label="What to do">
          <button aria-pressed={action === 'codes'} onClick={() => { setAction('codes'); setError(null) }}>New recovery codes</button>
          <button aria-pressed={action === 'off'} onClick={() => { setAction('off'); setError(null) }}>Turn off</button>
        </div>
        <p className="muted small">{action === 'off'
          ? 'Sign-in will go back to codes sent to your email.'
          : 'Your current recovery codes stop working and you get ten new ones.'}</p>
        <Field label="Account password"><PasswordInput value={password} onChange={setPassword} autoFocus mono={false} /></Field>
        <Field label="Authenticator or recovery code">
          <input className="input mono" value={code} onChange={(e) => setCode(e.target.value)} inputMode="text" autoComplete="one-time-code" spellCheck={false} placeholder="123456" />
        </Field>
        <ErrorText>{error}</ErrorText>
      </Modal>
    )
  }

  if (!setup) {
    const methods: [TotpMethod, string, string][] = [
      ['vaultspec', 'VaultSpec Authenticator', 'Approve sign-ins with a tap on your phone, or use its codes.'],
      ['other', 'Another authenticator app', 'Google Authenticator, 1Password and others. You’ll type a 6-digit code.'],
    ]
    return (
      <Modal title="Set up an authenticator app" onClose={onClose} footer={<>
        <Button variant="secondary" onClick={onClose} disabled={working}>Cancel</Button>
        <Button onClick={() => run(async () => setSetup(await store.totpSetup(password, method)))} working={working} disabled={!password}>Continue</Button>
      </>}>
        <p className="muted small">Once this is on, signing in to VaultSpec Pass asks for your authenticator as well as your password, instead of a code sent to your email. VaultSpec Authenticator keeps signing in with emailed codes.</p>
        <div className="tf-methods" role="radiogroup" aria-label="Which app">
          {methods.map(([value, title, desc]) => (
            <label key={value} className="tf-method">
              <input type="radio" name="tf-method" checked={method === value} onChange={() => setMethod(value)} />
              <span className="tf-method-ico" aria-hidden="true">{value === 'vaultspec' ? <img src="/logo.svg" alt="" /> : <Smartphone size={18} />}</span>
              <span className="grow">
                <span className="tf-method-title">{title}</span>
                <span className="tf-method-desc">{desc}</span>
              </span>
            </label>
          ))}
        </div>
        <Field label="Account password"><PasswordInput value={password} onChange={setPassword} autoFocus mono={false} /></Field>
        <ErrorText>{error}</ErrorText>
      </Modal>
    )
  }

  const enable = () => run(async () => {
    enabling.current = true
    try {
      const result = await store.totpEnable(code)
      onChange(result)
      setCodes(result.recoveryCodes)
    } finally { enabling.current = false }
  })
  const vaultspec = setup.method === 'vaultspec'
  const codeField = (
    <Field label="Code from the app">
      <input className="input mono" value={code} onChange={(e) => setCode(e.target.value.replace(/[^\d\s]/g, ''))} inputMode="numeric"
        autoComplete="one-time-code" maxLength={7} placeholder="123456" autoFocus
        onKeyDown={(e) => { if (e.key === 'Enter' && code.replace(/\s/g, '').length === 6) void enable() }} />
    </Field>
  )
  const showCode = !vaultspec || typeCode
  return (
    <Modal title={vaultspec ? 'Scan with VaultSpec Authenticator' : 'Scan with your authenticator app'} onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose} disabled={working}>Cancel</Button>
      {showCode ? <Button onClick={enable} working={working} disabled={code.replace(/\s/g, '').length !== 6}>Turn On</Button> : null}
    </>}>
      <div className="tf-setup">
        <QrCode value={setup.uri} />
        {vaultspec ? (
          <ol className="tf-steps">
            <li>Open VaultSpec Authenticator on your phone.</li>
            <li>Tap <b>+</b>, then scan this code.</li>
            <li>If you’re signed in to VaultSpec there, it can approve your Pass sign-ins. If not, it adds the code only.</li>
          </ol>
        ) : (
          <div className="stack grow" style={{ gap: 6 }}>
            <span className="muted small">Can’t scan? Enter this key:</span>
            <button className="tf-key mono" onClick={() => copy(setup.secret, 'Key copied')} title="Copy key">{groupKey(setup.secret)}</button>
            <span className="faint tiny">Time-based · 6 digits · 30 seconds</span>
          </div>
        )}
      </div>
      {vaultspec ? (
        <div className="tf-waiting" role="status" aria-live="polite">
          <Spinner />
          <span>{scanned ? 'Scanned. Turning it on…' : 'Waiting for your phone to scan…'}</span>
        </div>
      ) : (
        <p className="hint">Use an app on a device you’ll always have. Don’t keep it only in Pass: you’d need this code to sign in to Pass.</p>
      )}
      {showCode ? codeField : (
        <button className="link-btn small" onClick={() => setTypeCode(true)} style={{ alignSelf: 'flex-start' }}>Not signed in on the phone? Enter the code instead</button>
      )}
      <ErrorText>{error}</ErrorText>
    </Modal>
  )
}
