import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { applyTheme, THEME_KEY } from './screens/Settings'
import './styles.css'

try { applyTheme(localStorage.getItem(THEME_KEY) ?? 'system') } catch { /* ignore */ }

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
