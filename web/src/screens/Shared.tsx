/** Everything shared: links to single items, and vaults other people can open. */
import { useEffect, useState } from 'react'
import { CalendarClock, ChevronRight, Copy, Trash2 } from 'lucide-react'
import { displayTitle, TYPES } from '../lib/items'
import type { ItemType, Payload } from '../lib/items'
import { timeLeft } from '../lib/links'
import { useStore } from '../lib/store'
import type { Item, ItemLink, VaultInfo } from '../lib/store'
import { Confirm, ErrorText, IconButton, useCopy, useToast } from '../ui/kit'
import { ItemIcon, VaultBadge } from '../ui/itemIcons'
import { Page } from './Page'
import { LinkTimeModal } from './ShareItem'
import { SharingModal } from './Sharing'

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

function LinkRow({ link, onOpen }: { link: ItemLink; onOpen: (i: Item) => void }) {
  const store = useStore(), copy = useCopy(), toast = useToast()
  const [changing, setChanging] = useState(false)
  const [ending, setEnding] = useState(false)
  const item = store.items.find((i) => i.id === link.item_id)
  const active = link.status === 'active'
  const title = item ? displayTitle(item.payload) : link.title || 'Shared item'
  const payload = item?.payload ?? { type: link.type && link.type in TYPES ? link.type as ItemType : 'note', title } as Payload
  const state = link.status === 'opened' ? 'Opened once, now ended' : !active ? 'Ended'
    : `${link.once ? 'View once, ends' : 'Ends'} ${timeLeft(link.expires_at)}`
  const seen = link.once ? '' : link.views ? link.views === 1 ? 'Opened once' : `Opened ${link.views} times` : active ? 'Not opened yet' : ''
  return (
    <div className="shared-row" data-ended={!active || undefined}>
      <button className="shared-main" disabled={!item} onClick={() => item && onOpen(item)}>
        <ItemIcon payload={payload} size={36} />
        <span className="grow">
          <span className="truncate" style={{ display: 'block', fontWeight: 600 }}>{title}</span>
          <span className="muted small" style={{ display: 'block' }}>{[state, seen].filter(Boolean).join(' · ')}</span>
          <span className="muted small truncate" style={{ display: 'block' }}>{link.emails.length ? `For ${link.emails.join(', ')}` : 'Anyone with the link'}</span>
        </span>
      </button>
      {active && link.url ? <IconButton label="Copy link" onClick={() => copy(link.url!, 'Link copied')}><Copy size={16} strokeWidth={1.75} /></IconButton> : null}
      {active ? <IconButton label="Change how long it lasts" onClick={() => setChanging(true)}><CalendarClock size={16} strokeWidth={1.75} /></IconButton> : null}
      <IconButton label={active ? 'Stop sharing' : 'Clear from this list'}
        onClick={() => active ? setEnding(true) : store.revokeLink(link.id).catch((e) => toast((e as Error).message))}><Trash2 size={16} strokeWidth={1.75} /></IconButton>
      {changing ? <LinkTimeModal link={link} onClose={() => setChanging(false)} /> : null}
      {ending ? (
        <Confirm title={`Stop sharing ${title}?`} danger action="Stop Sharing"
          message={link.views ? 'The link stops working right away. Someone has already opened it, so change the password too if they shouldn’t have it.' : 'The link stops working right away. Nobody has opened it.'}
          onClose={() => setEnding(false)} onConfirm={async () => { await store.revokeLink(link.id); toast('No longer shared') }} />
      ) : null}
    </div>
  )
}

export function Shared({ onMenu, onOpen }: { onMenu: () => void; onOpen: (i: Item) => void }) {
  const store = useStore()
  const [vault, setVault] = useState<VaultInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { store.loadShared().then(() => setError(null), (e) => setError((e as Error).message)) }, [store])
  const vaults = store.sharedVaults.flatMap((s) => { const v = store.vault(s.id); return v ? [{ v, s }] : [] })
  const active = store.links.filter((l) => l.status === 'active'), ended = store.links.filter((l) => l.status !== 'active')
  return (
    <Page title="Shared" subtitle="What other people can open, and for how long." onMenu={onMenu}>
      <ErrorText>{error}</ErrorText>
      {active.length ? (
        <section className="section" style={{ gap: 8 }}>
          <h2 className="group-title">Items</h2>
          <div className="group">{active.map((l) => <LinkRow key={l.id} link={l} onOpen={onOpen} />)}</div>
        </section>
      ) : null}
      {vaults.length ? (
        <section className="section" style={{ gap: 8 }}>
          <h2 className="group-title">Vaults</h2>
          <div className="group">
            {vaults.map(({ v, s }) => (
              <button key={v.id} className="group-row" style={{ minHeight: 60 }} onClick={() => setVault(v)}>
                <VaultBadge icon={v.icon} size={36} />
                <span className="grow">
                  <span className="truncate" style={{ display: 'block', fontWeight: 600 }}>{v.name}</span>
                  <span className="muted small truncate" style={{ display: 'block' }}>
                    {[v.isOwner || v.canShare ? '' : v.canEdit ? 'You can edit' : 'You can view', s.people ? `With ${count(s.people, 'other person', 'other people')}` : '',
                      s.invites ? count(s.invites, 'invitation') : ''].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <ChevronRight size={16} className="muted" />
              </button>
            ))}
          </div>
        </section>
      ) : null}
      {ended.length ? (
        <section className="section" style={{ gap: 8 }}>
          <h2 className="group-title">Ended</h2>
          <div className="group">{ended.map((l) => <LinkRow key={l.id} link={l} onOpen={onOpen} />)}</div>
        </section>
      ) : null}
      {!error && !active.length && !vaults.length && !ended.length ? (
        <div className="empty"><h3>Nothing shared</h3><p style={{ maxWidth: 320 }}>Open an item and press Share to send someone a link to it, or share a whole vault under Manage vaults.</p></div>
      ) : null}
      {vault ? <SharingModal vault={vault} onClose={() => { setVault(null); void store.loadShared().catch(() => {}) }} /> : null}
    </Page>
  )
}
