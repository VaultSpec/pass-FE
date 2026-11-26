import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { applyTheme, THEME_KEY } from './screens/Settings'
import './styles.css'

try { applyTheme(localStorage.getItem(THEME_KEY) ?? 'system') } catch { /* ignore */ }

const render = () => createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)

// Screenshot vault with made-up data: development builds only, at /?demo
if (import.meta.env.DEV && new URLSearchParams(location.search).has('demo')) {
  void import('./lib/demo').then((m) => { m.loadDemo(); render() })
} else render()
