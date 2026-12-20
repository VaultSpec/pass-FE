/** The activity log (business plan B5). Entries are put into words in lib/activity.ts. */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Download, Info } from 'lucide-react'
import type { EventFilter, OrgEvent, OrgVault } from '../lib/api'
import { activityCSV, actorOf, dayStart, describe } from '../lib/activity'
import type { Names } from '../lib/activity'
import { saveBlob } from '../lib/export'
import { displayTitle } from '../lib/items'
import { useStore } from '../lib/store'
import type { OrgInfo, OrgMemberView } from '../lib/store'
import { Button, ErrorText, Spinner, useToast } from '../ui/kit'

const PAGE = 50
/** A CSV this long is already more than most spreadsheets open comfortably. */
const CSV_MOST = 50_000
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })

export function ActivityTab({ org }: { org: OrgInfo }) {
  const store = useStore()
  const toast = useToast()
  const [people, setPeople] = useState<OrgMemberView[]>([])
  const [vaults, setVaults] = useState<(OrgVault & { name: string | null })[]>([])
  const [person, setPerson] = useState('')
  const [vault, setVault] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [events, setEvents] = useState<OrgEvent[] | null>(null)
  const [more, setMore] = useState(false)
  const [working, setWorking] = useState<'more' | 'csv' | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void Promise.all([store.orgPeople(org.id), store.orgVaults(org.id)]).then(([p, v]) => { setPeople(p); setVaults(v) }).catch(() => { /* only the filters need them */ })
  }, [store, org.id])
  const names = useMemo<Names>(() => {
    const known = new Map(vaults.map((v) => [v.vault_id, v.name ?? (v.holder_email ? `${v.holder_email}’s private work vault` : null)]))
    const items = new Map(store.items.map((i) => [i.id, i]))
    return {
      vault: (id) => store.vault(id)?.name ?? known.get(id) ?? null,
      item: (id) => { const i = items.get(id); return i ? displayTitle(i.payload) : null },
    }
  }, [store, vaults, store.items])
  const filter = useMemo<EventFilter>(() => ({
    person: person || undefined, vault: vault || undefined, since: from ? dayStart(from) : undefined, until: to ? dayStart(to, 1) : undefined,
  }), [person, vault, from, to])

  useEffect(() => {
    let current = true
    setEvents(null); setError(null)
    store.orgEvents(org.id, { ...filter, limit: PAGE })
      .then((e) => { if (current) { setEvents(e); setMore(e.length === PAGE) } })
      .catch((e: Error) => { if (current) { setError(e.message); setEvents([]); setMore(false) } })
    return () => { current = false }
  }, [store, org.id, filter])

  const loadMore = async () => {
    setWorking('more'); setError(null)
    try {
      const next = await store.orgEvents(org.id, { ...filter, limit: PAGE, before: events!.at(-1)!.id })
      setEvents((e) => [...(e ?? []), ...next]); setMore(next.length === PAGE)
    } catch (e) { setError((e as Error).message) }
    setWorking(null)
  }
  const download = async () => {
    setWorking('csv'); setError(null)
    try {
      const all: OrgEvent[] = []
      for (;;) {
        const page = await store.orgEvents(org.id, { ...filter, limit: 500, before: all.at(-1)?.id })
        all.push(...page)
        if (page.length < 500 || all.length >= CSV_MOST) break
      }
      saveBlob(new Blob([activityCSV(all, names)], { type: 'text/csv' }), `${org.name.replace(/[^\p{L}\p{N} _-]/gu, '') || 'Organisation'} activity.csv`)
      toast(all.length >= CSV_MOST ? `The newest ${all.length.toLocaleString()} entries were downloaded. Choose dates to get older ones.` : 'Activity downloaded')
    } catch (e) { setError((e as Error).message) }
    setWorking(null)
  }
  const filtered = !!(person || vault || from || to)
  const days = useMemo(() => {
    const groups: [string, OrgEvent[]][] = []
    for (const e of events ?? []) {
      const d = day(e.created_at)
      if (groups.at(-1)?.[0] === d) groups.at(-1)![1].push(e); else groups.push([d, [e]])
    }
    return groups
  }, [events])
  const label = useCallback((v: OrgVault & { name: string | null }) => names.vault(v.vault_id) ?? `Vault you can’t open (${v.vault_id.slice(0, 8)})`, [names])

  return <>
    <div className="activity-filters">
      <label><span className="label">Person</span>
        <select className="select" value={person} onChange={(e) => setPerson(e.target.value)}>
          <option value="">Everyone</option>
          {people.map((p) => <option key={p.user_id} value={p.user_id}>{p.email}</option>)}
        </select></label>
      <label><span className="label">Vault</span>
        <select className="select" value={vault} onChange={(e) => setVault(e.target.value)}>
          <option value="">All vaults</option>
          {vaults.map((v) => <option key={v.vault_id} value={v.vault_id}>{label(v)}</option>)}
        </select></label>
      <label><span className="label">From</span><input className="input" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></label>
      <label><span className="label">To</span><input className="input" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></label>
    </div>
    <div className="row">
      <div className="grow">{filtered ? <button className="link-btn small" onClick={() => { setPerson(''); setVault(''); setFrom(''); setTo('') }}>Clear filters</button> : null}</div>
      <Button variant="secondary" size="sm" onClick={download} working={working === 'csv'} disabled={!events?.length}><Download size={15} />Download CSV</Button>
    </div>
    <div className="notice info small"><Info size={16} /><span>Entries marked “from the app” are reported by the person’s own Pass. Vaults are stored on each device, so our server can’t see an item being opened or copied, and an app that’s offline or modified may not report it. The log goes back one year.</span></div>
    <ErrorText>{error}</ErrorText>
    {!events ? <div className="empty"><Spinner /></div>
      : !events.length ? (error ? null : <div className="card empty" style={{ padding: 32 }}><p className="muted">{filtered ? 'Nothing matches these filters.' : 'Nothing has happened yet.'}</p></div>)
      : days.map(([d, list]) => (
        <section key={d} className="section" style={{ gap: 6 }}>
          <h2 className="group-title" style={{ margin: '0 4px' }}>{d}</h2>
          <ul className="group activity">
            {list.map((e) => {
              const who = actorOf(e)
              return (
                <li key={e.id}>
                  <time dateTime={e.created_at}>{time(e.created_at)}</time>
                  <span className="what">{who ? <><b>{who}</b> {describe(e, names)}</> : describe(e, names)}
                    {e.device || e.detail.reported ? <span className="muted small">{[e.device, e.detail.reported ? 'from the app' : null].filter(Boolean).join(' · ')}</span> : null}</span>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    {more && events ? <Button variant="secondary" style={{ alignSelf: 'center' }} onClick={loadMore} working={working === 'more'}>Show Older</Button> : null}
  </>
}
