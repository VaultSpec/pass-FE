import { useEffect, useState } from 'react'
import { lockAfter } from './lib/recovery'
import { AUTO_LOCK_KEY, passStore, useStore } from './lib/store'
import { copyRules, ToastProvider } from './ui/kit'
import { ApproveSignIn, MoveAccount, RecoveryKit, SignIn, Unlock, VerifyCode } from './screens/Auth'
import { isMovingAccount } from './lib/invite'
import { Home } from './screens/Home'
import { BrowserApproval } from './screens/Browser'

/** Locks after the chosen idle time, and when the tab has been hidden that long. */
function useAutoLock(active: boolean) {
  useEffect(() => {
    if (!active) return
    let last = Date.now()
    const touch = () => { last = Date.now() }
    const events = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll', 'wheel'] as const
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }))
    const timer = window.setInterval(() => {
      const minutes = lockAfter(Number(localStorage.getItem(AUTO_LOCK_KEY) ?? 15), passStore.rules.autoLock)
      if (minutes > 0 && Date.now() - last > minutes * 60_000) passStore.lock()
    }, 10_000)
    return () => { events.forEach((e) => window.removeEventListener(e, touch)); window.clearInterval(timer) }
  }, [active])
}

/** Whether the address is #/move-account, the invite email's link. */
function useMovingAccount() {
  const [moving, setMoving] = useState(() => isMovingAccount())
  useEffect(() => {
    const on = () => setMoving(isMovingAccount())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return moving
}

export function App() {
  const store = useStore()
  const moving = useMovingAccount()
  const phase = store.phase
  useAutoLock(phase.name === 'unlocked')
  copyRules.clearAfter = store.rules.clearClipboard
  let screen
  switch (phase.name) {
    case 'signIn': screen = moving ? <MoveAccount /> : <SignIn />; break
    case 'verify': screen = <VerifyCode email={phase.email} totp={phase.totp} />; break
    case 'approve': screen = <ApproveSignIn email={phase.email} number={phase.number} requestId={phase.requestId} expiresAt={phase.expiresAt} />; break
    case 'recoveryKit': screen = <RecoveryKit recoveryKey={phase.recoveryKey} kind={phase.kind} />; break
    case 'unlock': screen = <Unlock key={`${phase.mode}${phase.previous}`} mode={phase.mode} previous={phase.previous} />; break
    case 'unlocked': screen = <Home />; break
  }
  return <ToastProvider>{screen}<BrowserApproval /></ToastProvider>
}
