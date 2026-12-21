import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { applyTheme, THEME_KEY } from './screens/Settings'
import './styles.css'

try { applyTheme(localStorage.getItem(THEME_KEY) ?? 'system') } catch { /* ignore */ }

// Links with a path (/admin, /start from the website's trial buttons, and /join?invite=…&log=… from invitation emails) become the app's own # routes
const home = import.meta.env.DEV ? '/app/' : '/'
const page = location.pathname.match(/^\/(admin|start)\/?$/)?.[1]
if (page) history.replaceState(null, '', `${home}#/${page}`)
else if (/^\/join\/?$/.test(location.pathname)) {
  const q = new URLSearchParams(location.search)
  history.replaceState(null, '', `${home}#/join/${[q.get('invite'), q.get('log')].filter(Boolean).map((v) => encodeURIComponent(v!)).join('/')}`)
}

const render = () => createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)

// Screenshot vault with made-up data: development builds only, at /?demo
if (import.meta.env.DEV && new URLSearchParams(location.search).has('demo')) {
  void import('./lib/demo').then((m) => { m.loadDemo(); render() })
} else render()
