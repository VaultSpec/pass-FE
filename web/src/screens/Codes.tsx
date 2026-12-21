import { useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, Plus, Search, Timer } from 'lucide-react'
import { displayTitle, formatCode, matches, parseTotp, subtitle, totpCode, totpRemaining, totpsOf } from '../lib/items'
import { useStore } from '../lib/store'
import type { Item } from '../lib/store'
import { IconButton, useCopy } from '../ui/kit'
import { ItemIcon } from '../ui/itemIcons'
import { Page } from './Page'

/** Every live one-time code in the current vault selection. */
export function Codes({ onMenu, onOpen, onAdd }: { onMenu: () => void; onOpen: (i: Item) => void; onAdd: () => void }) {
  const store = useStore()
  const [query, setQuery] = useState('')
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [])

  const entries = useMemo(() => store.visibleItems
    .filter((i) => matches(i.payload, query))
    .flatMap((item) => totpsOf(item.payload).map((t, n, all) => ({ item, ...t, multi: all.length > 1, n })))
    .sort((a, b) => displayTitle(a.item.payload).localeCompare(displayTitle(b.item.payload), undefined, { sensitivity: 'base' }) || a.n - b.n),
  [store.visibleItems, query])

  const showVault = !store.selectedVault && store.vaults.length > 1
  return (
    <Page title="One-Time Codes" onMenu={onMenu}
      subtitle="Codes for every account with two-factor authentication. Click a code to copy it."
      aside={<button className="btn btn-primary btn-sm" onClick={onAdd}><Plus size={16} />Add Code</button>}>
      <div className="search" style={{ margin: '0 0 16px' }}>
        <Search size={17} />
        <input className="input" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search codes" />
      </div>
      {entries.length ? (
        <div className="codes">
          {entries.map((e) => (
            <CodeCard key={`${e.item.id}:${e.id}`} item={e.item} value={e.value} now={now} onOpen={() => onOpen(e.item)}
              sub={[e.multi ? e.label : subtitle(e.item.payload), showVault ? store.vault(e.item.vaultId)?.name : ''].filter(Boolean).join(' · ')} />
          ))}
        </div>
      ) : (
        <div className="empty" style={{ padding: '56px 0' }}>
          <span className="disc" style={{ width: 56, height: 56 }}><Timer size={24} /></span>
          <h3>{query ? 'No matches' : 'No one-time codes yet'}</h3>
          <p style={{ maxWidth: 340 }}>{query ? `Nothing matches “${query}”.`
            : 'Add a code by scanning the QR code a site shows when you turn on two-factor authentication.'}</p>
          {!query ? <button className="btn btn-primary btn-sm" onClick={onAdd}><Plus size={16} />Add Code</button> : null}
        </div>
      )}
    </Page>
  )
}

function CodeCard({ item, value, sub, now, onOpen }: { item: Item; value: string; sub: string; now: number; onOpen: () => void }) {
  const store = useStore()
  const copy = useCopy()
  const totp = parseTotp(value)!
  const code = totpCode(totp, now)
  const left = totpRemaining(totp, now)
  const color = left <= 5 ? 'var(--danger)' : left <= 10 ? 'var(--warning)' : 'var(--accent-text)'
  return (
    <div className="code-card">
      <div className="head">
        <ItemIcon payload={item.payload} size={28} />
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="truncate" style={{ fontWeight: 600 }}>{displayTitle(item.payload)}</div>
          {sub ? <div className="muted small truncate">{sub}</div> : null}
        </div>
        <IconButton label="Open item" onClick={onOpen}><ArrowUpRight size={17} /></IconButton>
      </div>
      <button className="code copyable" style={{ color, textAlign: 'left' }} onClick={() => { void copy(code, 'Code copied'); store.report('item.copied', item) }}
        aria-label={`Copy code for ${displayTitle(item.payload)}`}>{formatCode(code)}</button>
      <div className="foot">
        <span className="bar"><i style={{ width: `${(left / totp.period) * 100}%`, background: color }} /></span>
        <span className="muted small" style={{ fontVariantNumeric: 'tabular-nums', minWidth: 26, textAlign: 'right' }}>{left}s</span>
      </div>
    </div>
  )
}
