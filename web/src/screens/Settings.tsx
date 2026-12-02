import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Check, ChevronRight, Copy, Download, Fingerprint, KeyRound, Laptop, Layers, Lock, LogOut, Monitor, Moon, ShieldCheck, ShieldPlus, Smartphone, Sun, Timer, Trash2, TriangleAlert, Upload } from 'lucide-react'
import { encode } from 'uqr'
import type { DeviceSession, TotpSetup, TwoFactorState } from '../lib/api'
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

export function Settings({ onMenu, onManageVaults }: { onMenu: () => void; onManageVaults: () => void }) {
  const store = useStore()
  const copy = useCopy()
  const [autoLock, setAutoLock] = useState(() => Number(localStorage.getItem(AUTO_LOCK_KEY) ?? 15))
  const [theme, setTheme] = useState(() => localStorage.getItem(THEME_KEY) ?? 'system')
  const [modal, setModal] = useState<'password' | 'second' | 'twoFactor' | 'delete' | 'signout' | null>(null)
  const [twoFactor, setTwoFactor] = useState<TwoFactorState | null>(null)
  const second = store.account?.unlock_mode === 'second_password'
  useEffect(() => { store.twoFactor().then(setTwoFactor).catch(() => setTwoFactor(null)) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Page title="Settings" onMenu={onMenu}>
      <div className="set-profile card">
        <span className="avatar" aria-hidden="true">{store.email[0]?.toUpperCase()}</span>
        <div className="grow">
          <div className="set-profile-email truncate">{store.email}</div>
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
              ? `Sign-in asks for a code from your app. ${twoFactor.recoveryCodesLeft} recovery code${twoFactor.recoveryCodesLeft === 1 ? '' : 's'} left.`
              : 'Use codes from an authenticator app instead of emailed codes.'}
            value={twoFactor ? <Status on={twoFactor.totp}>{twoFactor.totp ? 'On' : 'Off'}</Status> : null}
            onClick={() => setModal('twoFactor')} />
          <Row icon={<KeyRound size={17} />} title="Account password" description="Signs you in to VaultSpec Pass and Authenticator." onClick={() => setModal('password')} />
          <Row icon={<ShieldPlus size={17} />} title="Second password" description="A separate password that unlocks your vault."
            value={<Status on={second}>{second ? 'On' : 'Off'}</Status>} onClick={() => setModal('second')} />
          <Row icon={<Timer size={17} />} title="Lock after inactivity" description="Locks this browser when you step away.">
            <select className="select set-select" value={autoLock} aria-label="Lock after inactivity"
              onChange={(e) => { const v = Number(e.target.value); setAutoLock(v); localStorage.setItem(AUTO_LOCK_KEY, String(v)) }}>
              {AUTO_LOCK_CHOICES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </Row>
          <Row icon={<Lock size={17} />} title="Lock now" onClick={() => store.lock()} />
        </div>
      </Section>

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
          <Row icon={<Trash2 size={17} />} title="Delete Pass account" description="Erases your vaults, items and files everywhere." danger onClick={() => setModal('delete')} />
        </div>
        <p className="faint tiny" style={{ textAlign: 'center', marginTop: 16 }}>VaultSpec Pass for the web</p>
      </Section>

      {modal === 'password' ? <ChangePassword onClose={() => setModal(null)} /> : null}
      {modal === 'second' ? <ExtraSecurity onClose={() => setModal(null)} /> : null}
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
    <Modal title="Second password" onClose={onClose} footer={<>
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
  const { working, error, setError, run } = useForm()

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
            <div className="muted small">{state.recoveryCodesLeft} of 10 recovery codes left</div>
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
    return (
      <Modal title="Set up an authenticator app" onClose={onClose} footer={<>
        <Button variant="secondary" onClick={onClose} disabled={working}>Cancel</Button>
        <Button onClick={() => run(async () => setSetup(await store.totpSetup(password)))} working={working} disabled={!password}>Continue</Button>
      </>}>
        <p className="muted small">Once this is on, signing in to your VaultSpec account asks for a 6-digit code from an authenticator app instead of a code sent to your email. It applies to VaultSpec Pass and VaultSpec Authenticator on every device.</p>
        <Field label="Account password"><PasswordInput value={password} onChange={setPassword} autoFocus mono={false} /></Field>
        <ErrorText>{error}</ErrorText>
      </Modal>
    )
  }

  const enable = () => run(async () => {
    const result = await store.totpEnable(code)
    onChange(result)
    setCodes(result.recoveryCodes)
  })
  return (
    <Modal title="Scan with your authenticator app" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose} disabled={working}>Cancel</Button>
      <Button onClick={enable} working={working} disabled={code.replace(/\s/g, '').length !== 6}>Turn On</Button>
    </>}>
      <div className="tf-setup">
        <QrCode value={setup.uri} />
        <div className="stack grow" style={{ gap: 6 }}>
          <span className="muted small">Can’t scan? Enter this key:</span>
          <button className="tf-key mono" onClick={() => copy(setup.secret, 'Key copied')} title="Copy key">{groupKey(setup.secret)}</button>
          <span className="faint tiny">Time-based · 6 digits · 30 seconds</span>
        </div>
      </div>
      <p className="hint">Use an app on a device you’ll always have, such as VaultSpec Authenticator on your phone. Don’t keep it only in Pass: you’d need this code to sign in to Pass.</p>
      <Field label="Code from the app" hint="On VaultSpec apps that haven’t updated yet, enter it where they ask for the emailed code.">
        <input className="input mono" value={code} onChange={(e) => setCode(e.target.value.replace(/[^\d\s]/g, ''))} inputMode="numeric"
          autoComplete="one-time-code" maxLength={7} placeholder="123456" autoFocus
          onKeyDown={(e) => { if (e.key === 'Enter' && code.replace(/\s/g, '').length === 6) void enable() }} />
      </Field>
      <ErrorText>{error}</ErrorText>
    </Modal>
  )
}
