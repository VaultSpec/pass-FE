import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { ArrowLeft, Download, Fingerprint, ShieldCheck } from 'lucide-react'
import type { StartAgain as StartAgainLoss } from '../lib/api'
import { nameFormatProblem, nameProblemText, type Domain } from '../account'
import { passStore, useStore } from '../lib/store'
import { PIN_MAX, PIN_MIN } from '../lib/pin'
import { inviteCodeLooksRight, MOVE_ACCOUNT_ROUTE } from '../lib/invite'
import { isStartingTrial } from '../lib/trial'
import { Button, ErrorText, Field, Logo, PasswordInput, Spinner, useCopy } from '../ui/kit'

function useAction() {
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (fn: () => Promise<unknown>) => {
    setWorking(true); setError(null)
    try { await fn() } catch (e) { setError((e as Error).message) } finally { setWorking(false) }
  }
  return { working, error, setError, run }
}

function AuthFrame({ title, subtitle, children, foot, step }: { title: string; step?: string | null; subtitle?: React.ReactNode; children: React.ReactNode; foot?: React.ReactNode }) {
  return (
    <main className="auth">
      <div className="auth-card">
        <div className="auth-head">
          <Logo size={64} />
          <div className="stack" style={{ gap: 6, alignItems: 'center' }}>
            {step ? <span className="auth-step">{step}</span> : null}
            <h1>{title}</h1>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
        </div>
        {children}
        {foot ? <div className="auth-foot">{foot}</div> : null}
      </div>
    </main>
  )
}

/** Shown above each step's title for people who came from the website to start a trial. */
const trialStep = (n: number) => (isStartingTrial() ? `Business trial · Step ${n} of 3` : null)

export function SignIn() {
  const trial = isStartingTrial()
  const [creating, setCreating] = useState(trial)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const { working, error, setError, run } = useAction()
  const { remember, accountsV2 } = useStore()
  useEffect(() => { void passStore.checkAccounts() }, [])
  // Version 2 accounts are made with a username, on their own screen
  if (creating && accountsV2) return <CreateAccount trial={trial} onSignIn={() => setCreating(false)} />
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (creating && password.length < 10) return setError('Use at least 10 characters.')
    void run(() => creating ? passStore.createCloudAccount(email, password) : passStore.signIn(email, password))
  }
  return (
    <AuthFrame
      step={trialStep(1)}
      title={creating ? (trial ? 'Create your admin account' : 'Create your account') : 'Sign in to VaultSpec Pass'}
      subtitle={trial ? (creating ? 'Free for 14 days. No card needed.' : 'The account you sign in with becomes your organisation’s admin account.')
        : creating ? 'One VaultSpec account for Pass and Authenticator.'
        : accountsV2 ? 'Use your VaultSpec username or address. Signed up with an email before? That works too.'
        : 'Use your VaultSpec account, the same one as VaultSpec Authenticator.'}
      foot={creating
        ? <>Already have an account? <button className="link-btn" onClick={() => { setCreating(false); setError(null) }}>Sign in</button></>
        : <>New to VaultSpec? <button className="link-btn" onClick={() => { setCreating(true); setError(null) }}>Create an account</button>
          {accountsV2 ? <><br />Got an email with a code? <a className="link-btn" href={`#/${MOVE_ACCOUNT_ROUTE}`}>Move your account</a></> : null}</>}
    >
      <form className="stack" style={{ gap: 16 }} onSubmit={submit}>
        <Field label={trial && creating ? 'Work email' : accountsV2 && !creating ? 'Username or email' : 'Email'} hint={trial && creating ? 'This email will be your admin account. You can add more admins later.' : undefined}>
          <input className="input" type={accountsV2 && !creating ? 'text' : 'email'} value={email} onChange={(e) => setEmail(e.target.value)}
            autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus required />
        </Field>
        <Field label="Password" hint={creating ? 'At least 10 characters. Your vault is encrypted with it, so pick one you’ll remember.' : undefined}>
          <PasswordInput value={password} onChange={setPassword} autoComplete={creating ? 'new-password' : 'current-password'} mono={false} />
        </Field>
        <label className="check">
          <input type="checkbox" checked={remember} onChange={(e) => passStore.setRemember(e.target.checked)} />
          <span>Remember this device<span className="hint" style={{ display: 'block' }}>
            {remember ? 'Stay signed in here. Next time you’ll only need your password to unlock.' : 'Sign out when you close this tab. Use this on shared computers.'}
          </span></span>
        </label>
        <ErrorText>{error}</ErrorText>
        <Button size="lg" block working={working} disabled={!email || !password}>{creating ? 'Create Account' : 'Continue'}</Button>
        {creating ? <p className="hint" style={{ textAlign: 'center' }}>By creating an account, you agree to the <a className="link-btn" href="https://vaultspec.me/terms/" target="_blank" rel="noreferrer">terms</a> and <a className="link-btn" href="https://vaultspec.me/privacy/" target="_blank" rel="noreferrer">privacy policy</a>.</p> : null}
      </form>
    </AuthFrame>
  )
}

const DOMAINS: Domain[] = ['vaultspecmail.com', 'vaultspec.me']
type NameCheck = { state: 'idle' | 'checking' } | { state: 'ok'; address: string } | { state: 'bad'; text: string }

/** Whether the typed username can be taken, checked with Cloud as it's typed. */
function useNameCheck(name: string, domain: Domain): NameCheck {
  const [check, setCheck] = useState<NameCheck>({ state: 'idle' })
  useEffect(() => {
    const typed = name.trim()
    if (!typed) return setCheck({ state: 'idle' })
    const problem = nameFormatProblem(typed)
    if (problem) return setCheck({ state: 'bad', text: nameProblemText[problem] })
    setCheck({ state: 'checking' })
    let live = true
    const timer = setTimeout(async () => {
      try {
        const r = await passStore.checkName(typed)
        if (!live) return
        setCheck(r.status === 'available' ? { state: 'ok', address: `${r.name}@${domain}` }
          : r.status === 'taken' ? { state: 'bad', text: 'That name is taken. Try another.' }
          : { state: 'bad', text: nameProblemText[r.problem] })
      } catch {
        if (live) setCheck({ state: 'idle' })
      }
    }, 350)
    return () => { live = false; clearTimeout(timer) }
  }, [name, domain])
  return check
}

/** The username box with its domain, and what the check found. */
function UsernameField({ name, setName, domain, setDomain, check }: { name: string; setName: (v: string) => void; domain: Domain; setDomain: (d: Domain) => void; check: NameCheck }) {
  const other = DOMAINS.find((d) => d !== domain)!
  return (
    <Field label="Username" hint={check.state === 'ok'
      ? <span style={{ color: 'var(--success)' }}>{check.address} is yours to take. {name.trim().toLowerCase()}@{other} comes with it.</span>
      : check.state === 'bad' ? <span style={{ color: 'var(--danger)' }}>{check.text}</span>
      : 'Letters, digits and . - _ · 3 to 32 characters. It’s how you sign in, and your address for VaultSpec Mail.'}>
      <div className="name-field">
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="yourname" aria-label="Username"
          autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={32} autoFocus required />
        <span className="name-at" aria-hidden="true">@</span>
        <select className="select" value={domain} onChange={(e) => setDomain(e.target.value as Domain)} aria-label="Domain">
          {DOMAINS.map((d) => <option key={d}>{d}</option>)}
        </select>
      </div>
    </Field>
  )
}

/** A version 2 account: pick a username, then a password. Keys are made here; the password never leaves. */
function CreateAccount({ trial, onSignIn }: { trial: boolean; onSignIn: () => void }) {
  const [name, setName] = useState('')
  const [domain, setDomain] = useState<Domain>('vaultspecmail.com')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const check = useNameCheck(name, domain)
  const { working, error, setError, run } = useAction()

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (password.length < 10) return setError('Use at least 10 characters.')
    if (password !== confirm) return setError('The passwords don’t match.')
    void run(() => passStore.createAccount(name.trim(), domain, password))
  }
  return (
    <AuthFrame step={trialStep(1)} title={trial ? 'Create your admin account' : 'Create your VaultSpec account'}
      subtitle={trial ? 'Free for 14 days. No card needed.' : 'One account for Pass, Authenticator and the VaultSpec apps to come.'}
      foot={<>Already have an account? <button className="link-btn" onClick={onSignIn}>Sign in</button></>}>
      <form className="stack" style={{ gap: 16 }} onSubmit={submit}>
        <UsernameField name={name} setName={setName} domain={domain} setDomain={setDomain} check={check} />
        <Field label="Password" hint="At least 10 characters. It unlocks your account and your vault, and never reaches VaultSpec.">
          <PasswordInput value={password} onChange={setPassword} autoComplete="new-password" mono={false} />
        </Field>
        <Field label="Type it again">
          <PasswordInput value={confirm} onChange={setConfirm} autoComplete="new-password" mono={false} />
        </Field>
        <ErrorText>{error}</ErrorText>
        <Button size="lg" block working={working} disabled={check.state !== 'ok' || !password || !confirm}>
          {working ? 'Making your keys…' : 'Create Account'}
        </Button>
        <p className="hint" style={{ textAlign: 'center' }}>By creating an account, you agree to the <a className="link-btn" href="https://vaultspec.me/terms/" target="_blank" rel="noreferrer">terms</a> and <a className="link-btn" href="https://vaultspec.me/privacy/" target="_blank" rel="noreferrer">privacy policy</a>.</p>
      </form>
    </AuthFrame>
  )
}

/**
 * Moving an older account to a VaultSpec account, from the invite email (pass.vaultspec.me/#/move-account): the email
 * and the code, the current password, then a username. The email isn't in the link, so it's typed here.
 */
export function MoveAccount() {
  const [step, setStep] = useState<'code' | 'password' | 'username'>('code')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [totp, setTotp] = useState(false)
  const [password, setPassword] = useState('')
  const [totpCode, setTotpCode] = useState('')
  const [name, setName] = useState('')
  const [domain, setDomain] = useState<Domain>('vaultspecmail.com')
  const check = useNameCheck(name, domain)
  const { working, error, setError, run } = useAction()
  const leave = () => { location.hash = '' }
  const steps = { code: 1, password: 2, username: 3 }
  const foot = <>Not moving now? <button className="link-btn" onClick={leave}>Sign in</button></>

  if (step === 'code') {
    const submit = (e: FormEvent) => {
      e.preventDefault()
      if (!inviteCodeLooksRight(code)) return setError('Enter the 6-character code from the email.')
      void run(async () => { setTotp((await passStore.checkInvite(email, code)).totp); setStep('password') })
    }
    return (
      <AuthFrame step={`Step ${steps.code} of 3`} title="Move to your VaultSpec account"
        subtitle="Get a username and your own addresses. Your password stays the same, and your vault comes with you." foot={foot}>
        <form className="stack" style={{ gap: 16 }} onSubmit={submit}>
          <Field label="Email" hint="The address the invite was sent to.">
            <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)}
              autoComplete="email" autoCapitalize="none" spellCheck={false} autoFocus required />
          </Field>
          <Field label="Code from the email">
            <input className="input mono" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="ABC 234"
              autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false} maxLength={9} required style={{ letterSpacing: 4 }} />
          </Field>
          <ErrorText>{error}</ErrorText>
          <Button size="lg" block working={working} disabled={!email || !code}>Continue</Button>
        </form>
      </AuthFrame>
    )
  }

  if (step === 'password') {
    const submit = (e: FormEvent) => {
      e.preventDefault()
      void run(async () => { await passStore.checkInvitePassword(password, totp ? totpCode : undefined); setStep('username') })
    }
    return (
      <AuthFrame step={`Step ${steps.password} of 3`} title="Enter your password" subtitle={<>The one you use now for {email.trim()}.</>}
        foot={<button className="link-btn" onClick={() => { setStep('code'); setError(null) }}><ArrowLeft size={14} /> Back</button>}>
        <form className="stack" style={{ gap: 16 }} onSubmit={submit}>
          <Field label="Current password">
            <PasswordInput value={password} onChange={setPassword} autoComplete="current-password" mono={false} />
          </Field>
          {totp ? (
            <Field label="Authenticator code" hint="Two-step sign-in is on: the 6-digit code from your authenticator app, or a recovery code.">
              <input className="input mono" value={totpCode} onChange={(e) => setTotpCode(e.target.value)} inputMode="numeric"
                autoComplete="one-time-code" spellCheck={false} maxLength={16} required />
            </Field>
          ) : null}
          <ErrorText>{error}</ErrorText>
          <Button size="lg" block working={working} disabled={!password || (totp && !totpCode)}>Continue</Button>
        </form>
      </AuthFrame>
    )
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    void run(async () => { await passStore.finishInvite(name.trim(), domain); leave() })
  }
  return (
    <AuthFrame step={`Step ${steps.username} of 3`} title="Choose your username"
      subtitle="You’ll sign in with it from now on. Your email keeps working too.">
      <form className="stack" style={{ gap: 16 }} onSubmit={submit}>
        <UsernameField name={name} setName={setName} domain={domain} setDomain={setDomain} check={check} />
        <p className="hint">Create signs you out of every other device and app, so you'll sign in again there with your username.
          {totp ? ' It also turns two-step sign-in off: you’ll set it up again afterwards with VaultSpec Authenticator, the same way as before.' : ''}</p>
        <ErrorText>{error}</ErrorText>
        <Button size="lg" block working={working} disabled={check.state !== 'ok'}>{working ? 'Moving your account…' : 'Create'}</Button>
      </form>
    </AuthFrame>
  )
}

export function VerifyCode({ email, totp }: { email: string; totp: boolean }) {
  const [recovery, setRecovery] = useState(false)
  if (totp && recovery) return <RecoveryCodeSignIn onBack={() => setRecovery(false)} />
  return <CodeDigits key={String(totp)} email={email} totp={totp} onRecovery={() => setRecovery(true)} />
}

/** Waiting for the phone: the user picks this number in VaultSpec Authenticator. */
export function ApproveSignIn({ email, number, requestId, expiresAt }: { email: string; number: number; requestId: string; expiresAt: string }) {
  const [problem, setProblem] = useState<string | null>(null)
  const [left, setLeft] = useState(() => Math.max(0, Math.round((Date.parse(expiresAt) - Date.now()) / 1000)))
  const { working, error, run } = useAction()

  useEffect(() => {
    setProblem(null)
    let stopped = false
    let late = 0
    let timer: ReturnType<typeof setTimeout>
    const check = async () => {
      try {
        if (await passStore.checkApproval()) return
      } catch (e) {
        // Signed-in errors after approval (e.g. unlocking) and denials both end the wait
        if (!stopped) setProblem((e as Error).message)
        return
      }
      if (stopped) return
      // It may have been approved just in time, so the server says when it's too late; a few tries if it can't be reached
      if (Date.now() >= Date.parse(expiresAt) && ++late > 5) return setProblem('The request expired before it was approved.')
      timer = setTimeout(check, 2000)
    }
    timer = setTimeout(check, 1500)
    const tick = setInterval(() => setLeft(Math.max(0, Math.round((Date.parse(expiresAt) - Date.now()) / 1000))), 1000)
    return () => { stopped = true; clearTimeout(timer); clearInterval(tick) }
  }, [requestId, expiresAt])

  return (
    <AuthFrame title={problem ? 'Not approved' : 'Approve on your phone'}
      subtitle={problem
        ? problem
        : <>Open the notification from <b style={{ color: 'var(--text)' }}>VaultSpec Authenticator</b> and tap this number to sign in as <b style={{ color: 'var(--text)' }}>{email}</b>.</>}
      foot={<button className="link-btn" onClick={() => passStore.backToSignIn()}><ArrowLeft size={14} style={{ verticalAlign: -2 }} /> Use a different account</button>}>
      <div className="stack" style={{ gap: 18 }}>
        {problem ? (
          <Button size="lg" block working={working} onClick={() => run(() => passStore.requestApprovalAgain())}>Send a New Request</Button>
        ) : (
          <>
            <div className="approve-number" aria-label={`Number ${number}`}>{number}</div>
            <p className="hint approve-wait" aria-live="polite"><span className="approve-dot" aria-hidden="true" />Waiting for your phone · {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</p>
          </>
        )}
        <ErrorText>{error}</ErrorText>
        <p className="hint" style={{ textAlign: 'center' }}>
          {problem ? 'Or ' : 'No notification? Open VaultSpec Authenticator, or '}
          <button type="button" className="link-btn" onClick={() => run(() => passStore.useCodeInstead())}>use a code instead</button>
        </p>
      </div>
    </AuthFrame>
  )
}

/** Signing in with a recovery code when the authenticator app isn't to hand. */
function RecoveryCodeSignIn({ onBack }: { onBack: () => void }) {
  const [code, setCode] = useState('')
  const { working, error, run } = useAction()
  return (
    <AuthFrame title="Use a recovery code" subtitle="Enter one of the recovery codes you saved when you set up your authenticator app. Each code works once."
      foot={<button className="link-btn" onClick={onBack}><ArrowLeft size={14} style={{ verticalAlign: -2 }} /> Use the authenticator app</button>}>
      <form className="stack" style={{ gap: 18 }} onSubmit={(e) => { e.preventDefault(); if (code.trim()) void run(() => passStore.verify(code)) }}>
        <Field label="Recovery code">
          <input className="input mono" value={code} onChange={(e) => setCode(e.target.value)} placeholder="xxxxx-xxxxx"
            autoComplete="off" autoCapitalize="none" spellCheck={false} autoFocus />
        </Field>
        <ErrorText>{error}</ErrorText>
        <Button size="lg" block working={working} disabled={!code.trim()}>Sign In</Button>
        <p className="hint" style={{ textAlign: 'center' }}>Lost your app and your recovery codes? Your data is encrypted, so we can’t restore access for you.</p>
      </form>
    </AuthFrame>
  )
}

function CodeDigits({ email, totp, onRecovery }: { email: string; totp: boolean; onRecovery: () => void }) {
  const [digits, setDigits] = useState<string[]>(Array(6).fill(''))
  const refs = useRef<(HTMLInputElement | null)[]>([])
  const { working, error, run } = useAction()
  const [sent, setSent] = useState(false)
  const code = digits.join('')

  useEffect(() => { if (code.length === 6 && !working) void run(() => passStore.verify(code)) }, [code]) // eslint-disable-line react-hooks/exhaustive-deps

  const put = (i: number, raw: string) => {
    const chars = raw.replace(/\D/g, '').split('')
    if (!chars.length) { setDigits((d) => d.map((x, j) => (j === i ? '' : x))); return }
    setDigits((d) => {
      const next = [...d]
      chars.slice(0, 6 - i).forEach((c, k) => { next[i + k] = c })
      return next
    })
    refs.current[Math.min(i + chars.length, 5)]?.focus()
  }

  return (
    <AuthFrame
      step={trialStep(1)}
      title={totp ? 'Enter your authenticator code' : 'Check your email'}
      subtitle={totp
        ? <>Open the authenticator app you set up for <b style={{ color: 'var(--text)' }}>{email}</b> and enter its 6-digit code.</>
        : <>We sent a 6-digit code to <b style={{ color: 'var(--text)' }}>{email}</b>.</>}
      foot={<button className="link-btn" onClick={() => passStore.backToSignIn()}><ArrowLeft size={14} style={{ verticalAlign: -2 }} /> Use a different account</button>}>
      <form className="stack" style={{ gap: 18 }} onSubmit={(e) => { e.preventDefault(); if (code.length === 6) void run(() => passStore.verify(code)) }}>
        <div className="code-inputs" onPaste={(e) => { e.preventDefault(); put(0, e.clipboardData.getData('text')) }}>
          {digits.map((d, i) => (
            <input key={i} ref={(el) => { refs.current[i] = el }} value={d} inputMode="numeric" autoComplete={i === 0 ? 'one-time-code' : 'off'}
              aria-label={`Digit ${i + 1}`} autoFocus={i === 0} maxLength={6}
              onChange={(e) => put(i, e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Backspace' && !d && i > 0) { refs.current[i - 1]?.focus(); setDigits((x) => x.map((v, j) => (j === i - 1 ? '' : v))) } }} />
          ))}
        </div>
        <ErrorText>{error}</ErrorText>
        <Button size="lg" block working={working} disabled={code.length !== 6}>Verify</Button>
        <p className="hint" style={{ textAlign: 'center' }}>
          {totp
            ? <>Don’t have your app? <button type="button" className="link-btn" onClick={onRecovery}>Use a recovery code</button></>
            : sent ? 'A new code is on its way.' : <>Didn’t get it? <button type="button" className="link-btn" onClick={() => run(async () => { await passStore.resendCode(); setSent(true) })}>Send a new code</button></>}
        </p>
      </form>
    </AuthFrame>
  )
}

export function RecoveryKit({ recoveryKey, kind = 'pass' }: { recoveryKey: string; kind?: 'pass' | 'account' }) {
  const [saved, setSaved] = useState(false)
  const { working, error, run } = useAction()
  const copy = useCopy()
  const account = kind === 'account'
  const download = () => {
    const text = account
      ? `VaultSpec recovery kit\n\nAccount: ${passStore.email}\nRecovery key: ${recoveryKey}\n\nKeep this somewhere safe and offline. If you forget your password, it gets you back into your VaultSpec account and every VaultSpec app, your Pass vault included.\n`
      : `VaultSpec Pass recovery kit\n\nAccount: ${passStore.email}\nRecovery key: ${recoveryKey}\n\nKeep this somewhere safe and offline. With it you can get back into your vault if you forget your password.\n`
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
    a.download = account ? 'VaultSpec Recovery Kit.txt' : 'VaultSpec Pass Recovery Kit.txt'
    a.click()
    URL.revokeObjectURL(a.href)
  }
  return (
    <AuthFrame step={trialStep(2)} title="Save your recovery key" subtitle={account
      ? 'If you forget your password, this key gets you back into your VaultSpec account and your vault. We can’t reset it for you.'
      : 'If you forget your password, this key is the only way back into your vault. We can’t reset it for you.'}>
      <div className="recovery-key" aria-label="Recovery key">{recoveryKey}</div>
      <div className="row" style={{ justifyContent: 'center' }}>
        <Button variant="secondary" size="sm" onClick={() => copy(recoveryKey, 'Recovery key copied')}>Copy</Button>
        <Button variant="secondary" size="sm" onClick={download}><Download size={15} />Download</Button>
      </div>
      <label className="check">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        <span>I’ve saved my recovery key somewhere safe.</span>
      </label>
      <ErrorText>{error}</ErrorText>
      <Button size="lg" block disabled={!saved} working={working} onClick={() => run(() => passStore.finishSignUp())}>
        <ShieldCheck size={18} />{isStartingTrial() || account ? 'Continue' : 'Create My Vault'}
      </Button>
    </AuthFrame>
  )
}

export function Unlock({ mode, previous }: { mode: 'account' | 'second_password'; previous: boolean }) {
  const store = useStore()
  const [password, setPassword] = useState('')
  const [forgot, setForgot] = useState(false)
  const [usePassword, setUsePassword] = useState(false)
  const [pinGone, setPinGone] = useState<string | null>(null)
  const { working, error, run } = useAction()
  if (forgot) return <ForgotUnlock mode={mode} onBack={() => setForgot(false)} />
  if (store.pinReady && !usePassword && !pinGone) return <PinUnlock onPassword={(why) => { setPinGone(why ?? null); setUsePassword(true) }} />
  return (
    <AuthFrame
      title="Unlock your vault"
      subtitle={previous
        ? 'Your account password changed since this vault was last opened. Enter your previous account password.'
        : mode === 'second_password' ? <>Enter your second password for <b style={{ color: 'var(--text)' }}>{store.email}</b>.</> : <>Enter the password for <b style={{ color: 'var(--text)' }}>{store.email}</b>.</>}
      foot={<>Not you? <button className="link-btn" onClick={() => store.switchAccount()}>Sign out</button></>}
    >
      <form className="stack" style={{ gap: 16 }} onSubmit={(e) => { e.preventDefault(); void run(() => passStore.unlock(password)) }}>
        <Field label={mode === 'second_password' ? 'Second password' : previous ? 'Previous account password' : 'Password'}>
          <PasswordInput value={password} onChange={setPassword} autoFocus mono={false} />
        </Field>
        <ErrorText>{error ?? pinGone}</ErrorText>
        <Button size="lg" block working={working} disabled={!password}>{working ? 'Unlocking…' : 'Unlock'}</Button>
        {mode === 'second_password' || previous
          ? <p className="hint" style={{ textAlign: 'center' }}><button type="button" className="link-btn" onClick={() => setForgot(true)}>
              {mode === 'second_password' ? 'Forgot your second password?' : 'Forgot your previous password?'}</button></p>
          : null}
      </form>
    </AuthFrame>
  )
}

/** Unlock with the PIN set on this computer. */
function PinUnlock({ onPassword }: { onPassword: (why?: string) => void }) {
  const store = useStore()
  const [pin, setPin] = useState('')
  const { working, error, run } = useAction()
  const [reading, setReading] = useState(false)
  const finger = store.fingerprintReady
  const useFinger = () => {
    if (reading) return
    setReading(true)
    void run(async () => { try { await passStore.unlockWithFingerprint() } finally { setReading(false) } })
  }
  // Like Touch ID: ask for a finger as soon as the screen shows
  useEffect(() => { if (finger) useFinger() }, [finger]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <AuthFrame
      title="Unlock your vault"
      subtitle={<>{reading ? 'Touch the fingerprint reader, or enter' : 'Enter'} your PIN for <b style={{ color: 'var(--text)' }}>{store.email}</b>.</>}
      foot={<>Not you? <button className="link-btn" onClick={() => store.switchAccount()}>Sign out</button></>}
    >
      <form className="stack" style={{ gap: 16 }} onSubmit={(e) => {
        e.preventDefault()
        void run(async () => {
          try { await passStore.unlockWithPin(pin) } catch (err) {
            setPin('')
            if (!passStore.pinReady) onPassword((err as Error).message)
            throw err
          }
        })
      }}>
        <Field label="PIN">
          <input className="input mono" type="password" inputMode="numeric" autoComplete="off" autoFocus value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, PIN_MAX))} style={{ letterSpacing: '0.3em', textAlign: 'center' }} />
        </Field>
        <ErrorText>{error}</ErrorText>
        <Button size="lg" block working={working && !reading} disabled={pin.length < PIN_MIN}>{working && !reading ? 'Unlocking…' : 'Unlock'}</Button>
        {finger && !reading ? <Button type="button" variant="secondary" block onClick={useFinger}><Fingerprint size={16} /> Use fingerprint</Button> : null}
        <p className="hint" style={{ textAlign: 'center' }}><button type="button" className="link-btn" onClick={() => onPassword()}>Use password instead</button></p>
      </form>
    </AuthFrame>
  )
}

/**
 * Forgot the password that opens the vault. We can't reset it: it never reaches us. It can be replaced on a
 * device where the vault is still open, or with the recovery key; without either, the vault stays locked.
 */
function ForgotUnlock({ mode, onBack }: { mode: 'account' | 'second_password'; onBack: () => void }) {
  const [step, setStep] = useState<'options' | 'key' | 'code' | 'again'>('options')
  const [key, setKey] = useState('')
  const [code, setCode] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [unlockMode, setUnlockMode] = useState<'second_password' | 'account'>(mode === 'second_password' ? 'second_password' : 'account')
  const { working, error, setError, run } = useAction()
  const what = mode === 'second_password' ? 'second password' : 'previous account password'
  const back = <button className="link-btn" onClick={onBack}><ArrowLeft size={14} style={{ verticalAlign: '-2px' }} /> Back to unlock</button>

  if (step === 'options') {
    return (
      <AuthFrame title={`Forgot your ${what}?`} subtitle="It encrypts your vault and never reaches VaultSpec, so we can’t reset it for you." foot={back}>
        <div className="stack" style={{ gap: 14 }}>
          {mode === 'second_password' ? <div className="auth-option">
            <b>On a device where Pass is open</b>
            <p className="hint">If your vault is open on another device, or opens there with Face ID, Touch ID or your fingerprint, set a new
              second password there: Settings, Second password, Forgot it. You’ll need your account password.</p>
          </div> : null}
          <div className="auth-option">
            <b>With your recovery key</b>
            <p className="hint">The key you saved when you set up Pass. We’ll email a code to your account’s address.</p>
            <Button variant="secondary" onClick={() => setStep('key')}>Use Recovery Key</Button>
          </div>
          <div className="auth-option">
            <b>Start again</b>
            <p className="hint">If you have neither, your vault can’t be opened, and no one at VaultSpec can open it for you. You can start again with
              new keys. Your personal vaults are erased; vaults at work come back once an admin there confirms you.</p>
            <Button variant="secondary" onClick={() => setStep('again')}>See What You’d Lose</Button>
          </div>
        </div>
      </AuthFrame>
    )
  }

  if (step === 'again') return <StartAgain back={back} />

  if (step === 'key') {
    return (
      <AuthFrame title="Enter your recovery key" subtitle="52 characters, from the recovery kit you saved." foot={back}>
        <form className="stack" style={{ gap: 16 }} onSubmit={(e) => { e.preventDefault(); void run(async () => { await passStore.recoverStart(key); setStep('code') }) }}>
          <Field label="Recovery key"><input className="input mono" value={key} onChange={(e) => setKey(e.target.value)} autoFocus autoComplete="off" spellCheck={false} /></Field>
          <ErrorText>{error}</ErrorText>
          <Button size="lg" block working={working} disabled={!key.trim()}>Continue</Button>
        </form>
      </AuthFrame>
    )
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (unlockMode === 'second_password') {
      if (next.length < 10) return setError('Use at least 10 characters.')
      if (next !== confirm) return setError('The passwords don’t match.')
    }
    void run(() => passStore.recoverFinish(code, next, unlockMode))
  }
  return (
    <AuthFrame title="Choose how your vault unlocks" subtitle="We emailed a 6-digit code to your account’s address. Every other device will be signed out." foot={back}>
      <form className="stack" style={{ gap: 16 }} onSubmit={submit}>
        <Field label="Code from the email"><input className="input mono" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" autoFocus /></Field>
        <div className="segmented" role="group">
          <button type="button" aria-pressed={unlockMode === 'second_password'} onClick={() => setUnlockMode('second_password')}>New second password</button>
          <button type="button" aria-pressed={unlockMode === 'account'} onClick={() => setUnlockMode('account')}>My account password</button>
        </div>
        {unlockMode === 'second_password' ? <>
          <Field label="New second password" hint="At least 10 characters, different from your account password."><PasswordInput value={next} onChange={setNext} autoComplete="new-password" mono={false} /></Field>
          <Field label="Confirm"><PasswordInput value={confirm} onChange={setConfirm} autoComplete="new-password" mono={false} /></Field>
        </> : <Field label="Account password" hint="Your current VaultSpec account password."><PasswordInput value={next} onChange={setNext} mono={false} /></Field>}
        <ErrorText>{error}</ErrorText>
        <Button size="lg" block working={working} disabled={code.length !== 6 || !next}>Open Vault</Button>
      </form>
    </AuthFrame>
  )
}

/** Both the password and the recovery key are lost. Says what goes before anything does. */
function StartAgain({ back }: { back: ReactNode }) {
  const [lost, setLost] = useState<StartAgainLoss | null>(null)
  const [password, setPassword] = useState('')
  const [kit, setKit] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [understood, setUnderstood] = useState(false)
  const [code, setCode] = useState('')
  const { working, error, run } = useAction()
  const copy = useCopy()
  const asked = useRef(false)
  useEffect(() => {
    if (asked.current) return                                   // once: it sends an email
    asked.current = true
    void run(async () => setLost(await passStore.startAgain()))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  if (!lost) return <AuthFrame title="Start again" subtitle="Checking what your account has." foot={back}>{error ? <ErrorText>{error}</ErrorText> : <div className="empty"><Spinner /></div>}</AuthFrame>
  if (lost.last_owner_of.length) {
    return (
      <AuthFrame title="You can’t start again yet" foot={back}
        subtitle={`You’re the only owner of ${lost.last_owner_of.join(' and ')}, so nobody could confirm your new keys and its vaults would be lost.`}>
        <p className="hint">Look for your recovery key or a device where Pass is still open. If you have neither, contact VaultSpec support.</p>
      </AuthFrame>
    )
  }
  if (kit) {
    return (
      <AuthFrame title="Save your new recovery key" subtitle="Next time you forget your password, this gets you back in without losing anything." foot={back}>
        <form className="stack" style={{ gap: 16 }} onSubmit={(e) => { e.preventDefault(); void run(() => passStore.startAgainFinish(code)) }}>
          <div className="recovery-key" aria-label="Recovery key">{kit}</div>
          <div className="row" style={{ justifyContent: 'center' }}><Button type="button" variant="secondary" size="sm" onClick={() => copy(kit, 'Recovery key copied')}>Copy</Button></div>
          <label className="check"><input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} /><span>I’ve saved my recovery key somewhere safe.</span></label>
          <Field label="Code from the email" hint="We sent a 6-digit code to your account’s address."><input className="input mono" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" /></Field>
          <ErrorText>{error}</ErrorText>
          <Button size="lg" block variant="danger" working={working} disabled={!saved || code.length !== 6}>Erase and Start Again</Button>
        </form>
      </AuthFrame>
    )
  }
  const vaults = (n: number) => `${n} vault${n === 1 ? '' : 's'}`
  return (
    <AuthFrame title="What starting again does" subtitle="This can’t be undone." foot={back}>
      <form className="stack" style={{ gap: 16 }} onSubmit={(e) => { e.preventDefault(); void run(async () => setKit(await passStore.startAgainPrepare(password))) }}>
        <ul className="lose">
          <li><b>{lost.personal_vaults ? `Your ${vaults(lost.personal_vaults)}${lost.orgs.length ? ' outside work' : ''} and everything in ${lost.personal_vaults === 1 ? 'it' : 'them'} will be erased for good,` : 'You have no personal vaults to lose.'}</b>{lost.personal_vaults ? ' also for anyone you shared them with.' : null}</li>
          {lost.shared_with_me ? <li>{vaults(lost.shared_with_me)} other people shared with you {lost.shared_with_me === 1 ? 'goes' : 'go'} away until they share {lost.shared_with_me === 1 ? 'it' : 'them'} again.</li> : null}
          {lost.orgs.length ? <li>Vaults at {lost.orgs.join(' and ')} come back once an admin there confirms your new keys.</li> : null}
          <li>Every other device is signed out.</li>
        </ul>
        <Field label="Account password" hint="It opens your vault from now on. You can set a second password again later."><PasswordInput value={password} onChange={setPassword} mono={false} /></Field>
        <label className="check"><input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} /><span>{lost.personal_vaults ? 'I understand my personal vaults can’t be brought back.' : 'I understand this can’t be undone.'}</span></label>
        <ErrorText>{error}</ErrorText>
        <Button size="lg" block working={working} disabled={!password || !understood}>Continue</Button>
      </form>
    </AuthFrame>
  )
}
