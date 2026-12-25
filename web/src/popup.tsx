/**
 * The desktop apps' approval popup: a small window of its own asking whether a program may use an SSH key, as the
 * Mac app's panel. It shows only the question; the answer goes back to the main window, which holds the keys.
 */
import { StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import type { SshAsk } from './lib/sshAgent'
import { applyTheme, THEME_KEY } from './screens/Settings'
import { Button } from './ui/kit'
import './styles.css'

export type PopupAnswer = 'once' | 'locked' | null

function SshPopup({ ask, answer }: { ask: SshAsk; answer: (a: PopupAnswer) => void }) {
  const { key, client } = ask
  const from = client.app && client.app !== client.name ? `${client.name} in ${client.app}` : client.name
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') answer(null)
      if (e.key === 'Enter') answer('once')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [answer])
  return (
    <div className="stack" style={{ gap: 14, padding: '22px 24px', height: '100vh', boxSizing: 'border-box', background: 'var(--bg)' }}>
      <h2 style={{ margin: 0, fontSize: 19, lineHeight: 1.3 }}>Allow {client.name} to use “{key}”?</h2>
      <p className="muted small" style={{ margin: 0 }}>
        Asked by <b style={{ color: 'var(--text)' }}>{from}</b>. “Allow Until Locked” lets {client.app || client.name} use this key without asking until VaultSpec Pass locks.
      </p>
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 'auto' }}>
        <Button variant="secondary" onClick={() => answer(null)}>Don’t Allow</Button>
        <Button variant="secondary" onClick={() => answer('once')} autoFocus>Allow Once</Button>
        <Button onClick={() => answer('locked')}>Allow Until Locked</Button>
      </div>
    </div>
  )
}

/** Renders the popup for `ask` into #root; `answer` is called once. */
export function mountApproval(ask: SshAsk, answer: (a: PopupAnswer) => void) {
  try { applyTheme(localStorage.getItem(THEME_KEY) ?? 'system') } catch { /* ignore */ }
  let done = false
  const once = (a: PopupAnswer) => { if (!done) { done = true; answer(a) } }
  createRoot(document.getElementById('root')!).render(<StrictMode><SshPopup ask={ask} answer={once} /></StrictMode>)
}
