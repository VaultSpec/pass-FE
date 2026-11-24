import { useEffect, useState } from 'react'
import { Copy, RefreshCw } from 'lucide-react'
import { generatePassword, strength } from '../lib/items'
import { Button, Toggle, useCopy } from '../ui/kit'
import { Page } from './Page'

function load<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v) } catch { return fallback }
}

export function Generator({ onMenu }: { onMenu: () => void }) {
  const [length, setLength] = useState(() => load('vsp.web.gen.length', 20))
  const [digits, setDigits] = useState(() => load('vsp.web.gen.digits', true))
  const [symbols, setSymbols] = useState(() => load('vsp.web.gen.symbols', true))
  const [value, setValue] = useState('')
  const copy = useCopy()
  const regenerate = () => setValue(generatePassword(length, { digits, symbols }))
  useEffect(() => {
    regenerate()
    try {
      localStorage.setItem('vsp.web.gen.length', JSON.stringify(length))
      localStorage.setItem('vsp.web.gen.digits', JSON.stringify(digits))
      localStorage.setItem('vsp.web.gen.symbols', JSON.stringify(symbols))
    } catch { /* ignore */ }
  }, [length, digits, symbols]) // eslint-disable-line react-hooks/exhaustive-deps
  const s = strength(value)
  return (
    <Page title="Password Generator" subtitle="Strong, random passwords made in your browser." onMenu={onMenu}>
      <div className="section">
        <div className="generated" aria-live="polite">
          {[...value].map((c, i) => <span key={i} className={/\d/.test(c) ? 'd' : /[^A-Za-z0-9]/.test(c) ? 's' : undefined}>{c}</span>)}
        </div>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span className="muted small">{s.label} · {length} characters</span>
          <div className="row" style={{ gap: 8 }}>
            <Button variant="secondary" onClick={regenerate}><RefreshCw size={16} />Regenerate</Button>
            <Button onClick={() => copy(value, 'Password copied')}><Copy size={16} />Copy</Button>
          </div>
        </div>
      </div>
      <div className="group">
        <div className="group-row" style={{ flexWrap: 'wrap' }}>
          <span className="grow" style={{ fontWeight: 600 }}>Length</span>
          <span className="mono" style={{ width: 32, textAlign: 'right' }}>{length}</span>
          <input type="range" min={8} max={64} value={length} onChange={(e) => setLength(Number(e.target.value))} aria-label="Length" style={{ flexBasis: '100%' }} />
        </div>
        <div className="group-row"><span className="grow" style={{ fontWeight: 600 }}>Numbers</span><Toggle checked={digits} onChange={setDigits} label="Numbers" /></div>
        <div className="group-row"><span className="grow" style={{ fontWeight: 600 }}>Symbols</span><Toggle checked={symbols} onChange={setSymbols} label="Symbols" /></div>
      </div>
    </Page>
  )
}
