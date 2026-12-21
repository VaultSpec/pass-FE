/** Password health: a score, what to change first, and a breach check people start themselves (protocol.md §10). */
import { useMemo, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { checkBreaches, healthOf, scoreWord } from '../lib/health'
import type { Problem } from '../lib/health'
import { displayTitle } from '../lib/items'
import { useStore } from '../lib/store'
import type { Item } from '../lib/store'
import { Button, ErrorText } from '../ui/kit'
import { ItemIcon } from '../ui/itemIcons'
import { Page } from './Page'

/** Kept until the vault locks or the page reloads; only item ids and counts. */
let lastCheck: { account: string; found: Record<string, number>; versions: Record<string, number> } | null = null

function ScoreRing({ score }: { score: number }) {
  const r = 46, c = 2 * Math.PI * r
  const color = score >= 80 ? 'var(--success)' : score >= 50 ? 'var(--warning)' : 'var(--danger)'
  return (
    <svg width="112" height="112" viewBox="0 0 112 112" role="img" aria-label={`Score ${score} out of 100`} style={{ flex: 'none' }}>
      <circle cx="56" cy="56" r={r} fill="none" stroke="var(--raised)" strokeWidth="9" />
      <circle cx="56" cy="56" r={r} fill="none" stroke={color} strokeWidth="9" strokeLinecap={score ? 'round' : 'butt'} strokeDasharray={c}
        strokeDashoffset={c * (1 - score / 100)} transform="rotate(-90 56 56)" className="score-arc" />
      <text x="56" y="66" textAnchor="middle" fontSize="30" fontWeight="700" fill="var(--text)" style={{ fontVariantNumeric: 'tabular-nums' }}>{score}</text>
    </svg>
  )
}

export function PasswordHealth({ onMenu, onOpen, onChange }: { onMenu: () => void; onOpen: (i: Item) => void; onChange: (i: Item) => void }) {
  const store = useStore()
  const [, redraw] = useState(0)
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const check = lastCheck?.account === store.email ? lastCheck : null
  // A password changed since the check isn't the one that was found
  const breached = useMemo(() => Object.fromEntries(Object.entries(check?.found ?? {}).filter(([id]) =>
    store.items.find((i) => i.id === id)?.version === check!.versions[id])), [check, store.items])
  const h = useMemo(() => healthOf(store.items, breached), [store.items, breached])
  const byId = new Map(store.items.map((i) => [i.id, i]))
  const name = (id: string) => displayTitle(byId.get(id)!.payload)

  const why = (p: Problem) => [
    p.breached ? 'Found in a data breach' : '',
    p.reusedWith.length ? `Same password as ${name(p.reusedWith[0])}${p.reusedWith.length > 1 ? ` and ${p.reusedWith.length - 1} more` : ''}` : '',
    p.weak ? 'Easy to guess' : ''].filter(Boolean).join(' · ')

  const run = async () => {
    setProgress(0); setError(null)
    const items = store.items
    try {
      const found = await checkBreaches(items, setProgress)
      lastCheck = { account: store.email, found, versions: Object.fromEntries(items.map((i) => [i.id, i.version])) }
      redraw((n) => n + 1)
    } catch (e) { setError((e as Error).message) }
    setProgress(null)
  }

  if (h.score === null) {
    return (
      <Page title="Password Health" onMenu={onMenu}>
        <div className="empty"><h3>No passwords to check yet</h3><p style={{ maxWidth: 320 }}>Add logins to your vault, and weak or reused passwords show up here.</p></div>
      </Page>
    )
  }
  const seen = h.problems.filter((p) => p.breached).length
  const counts: [number | null, string][] = [
    [h.problems.filter((p) => p.weak).length, 'Weak'], [h.problems.filter((p) => p.reusedWith.length).length, 'Reused'], [check ? seen : null, 'In breaches']]
  return (
    <Page title="Password Health" onMenu={onMenu}>
      <div className="card health-head">
        <ScoreRing score={h.score} />
        <div className="grow">
          <h2>{scoreWord(h.score)}</h2>
          <p className="muted">{h.problems.length ? `${h.problems.length} of your ${h.checked} passwords should be changed.` : `Nothing to change among your ${h.checked} passwords.`}</p>
          <dl className="health-counts">{counts.map(([n, label]) => <div key={label}><dd>{n ?? '–'}</dd><dt>{label}</dt></div>)}</dl>
        </div>
      </div>

      <div className="card row" style={{ padding: '14px 16px', flexWrap: 'wrap' }}>
        <div className="grow" style={{ minWidth: 220 }}>
          <div style={{ fontWeight: 600 }}>{check ? seen ? `${seen} found in known data breaches` : 'None found in known data breaches' : 'Check for data breaches'}</div>
          <p className="hint">Uses Have I Been Pwned. Your passwords never leave this device; only the first 5 characters of a hash are sent.</p>
        </div>
        <Button variant="secondary" size="sm" onClick={run} disabled={progress !== null}>{progress !== null ? `Checking ${Math.round(progress * 100)}%` : check ? 'Check Again' : 'Check Now'}</Button>
        {error ? <div style={{ flexBasis: '100%' }}><ErrorText>{error}</ErrorText></div> : null}
      </div>

      {h.problems.length ? (
        <section className="section" style={{ gap: 8 }}>
          <h2 className="group-title">Change these first</h2>
          <div className="group">
            {h.problems.map((p) => {
              const item = byId.get(p.id)!
              return (
                <div key={p.id} className="shared-row">
                  <button className="shared-main" onClick={() => onOpen(item)}>
                    <ItemIcon payload={item.payload} size={36} />
                    <span className="grow">
                      <span className="truncate" style={{ display: 'block', fontWeight: 600 }}>{name(p.id)}</span>
                      <span className="small" style={{ display: 'block', color: p.breached ? 'var(--danger)' : 'var(--muted)' }}>{why(p)}</span>
                    </span>
                  </button>
                  {store.vault(item.vaultId)?.canEdit ? <Button variant="secondary" size="sm" onClick={() => onChange(item)}>Change</Button> : null}
                </div>
              )
            })}
          </div>
          <p className="hint" style={{ padding: '0 4px' }}>Set the new password on the site first, then save it here. The generator makes strong ones.</p>
        </section>
      ) : (
        <p className="muted row" style={{ justifyContent: 'center', gap: 8 }}><ShieldCheck size={18} style={{ color: 'var(--success)' }} />Every password is strong and used only once.</p>
      )}

      {h.expiring.length ? (
        <section className="section" style={{ gap: 8 }}>
          <h2 className="group-title">Expiring soon</h2>
          <div className="group">
            {h.expiring.map((e) => (
              <button key={e.id} className="group-row" style={{ minHeight: 60 }} onClick={() => onOpen(byId.get(e.id)!)}>
                <ItemIcon payload={byId.get(e.id)!.payload} size={36} />
                <span className="grow truncate" style={{ fontWeight: 600 }}>{name(e.id)}</span>
                <span className="muted small">{e.date.getTime() < Date.now() ? 'Expired' : 'Expires'} {e.date.toLocaleDateString(undefined, { dateStyle: 'medium' })}</span>
              </button>
            ))}
          </div>
        </section>
      ) : null}
    </Page>
  )
}
