import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDownUp, Building2, Check, ChevronDown, Download, FolderCog, HeartPulse, KeyRound, Layers, Lock, Menu, Plus, RefreshCw, Search, Settings as SettingsIcon,
  RectangleEllipsis, Share2, Star, Timer, Upload,
} from 'lucide-react'
import { ALL_TYPES, displayTitle, matches, subtitle, totpsOf, TYPES } from '../lib/items'
import type { ItemType, Payload } from '../lib/items'
import { useStore } from '../lib/store'
import type { Item } from '../lib/store'
import { Button, IconButton, Logo, Modal, useOutside } from '../ui/kit'
import { ItemIcon, TYPE_ICON, VaultBadge, vaultIcon } from '../ui/itemIcons'
import { Ph } from '../ui/phosphor'
import { markTourSeen, Tour, tourSeen } from '../ui/Tour'
import type { TourStep } from '../ui/Tour'
import { ItemDetail } from './ItemDetail'
import { ItemEditor } from './ItemEditor'
import { NewItemModal, orgAccess, VaultPicker, VaultsModal } from './Vaults'
import { Generator } from './Generator'
import { Settings } from './Settings'
import { ImportPage } from './Import'
import { ExportPage } from './Export'
import { Codes } from './Codes'
import { PasswordHealth } from './Health'
import { Shared } from './Shared'
import { Admin, OrgBadge } from './Admin'
import { JoinModal, OrgNotices, readInviteLink } from './Join'
import type { InviteLink } from './Join'
import { seesPanel, vaultGroups } from '../lib/orgs'
import { isStartingTrial } from '../lib/trial'

export type Route = 'vault' | 'codes' | 'shared' | 'health' | 'generator' | 'settings' | 'import' | 'export' | 'admin'
type Filter = 'all' | 'favorites' | ItemType

function readRoute(): Route {
  if (isStartingTrial()) return 'admin'
  const r = location.hash.replace(/^#\/?/, '')
  return (['codes', 'shared', 'health', 'generator', 'settings', 'import', 'export', 'admin'] as Route[]).includes(r as Route) ? r as Route : 'vault'
}

export function navigate(route: Route) {
  location.hash = route === 'vault' ? '' : `/${route}`
}

type Editing = { item: Item | null; type: ItemType; prefill?: Partial<Payload> } | null

export function Home() {
  const store = useStore()
  const [route, setRoute] = useState<Route>(readRoute)
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editing, setEditing] = useState<Editing>(null)
  const [newItem, setNewItem] = useState(false)
  const [pickingVault, setPickingVault] = useState(false)
  const [managing, setManaging] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [sort, setSort] = useState<'name' | 'recent'>(() => (localStorage.getItem('vsp.web.sort') as 'recent') ?? 'name')
  const [joining, setJoining] = useState<InviteLink | null>(() => readInviteLink(location.hash))
  const searchRef = useRef<HTMLInputElement>(null)
  const [touring, setTouring] = useState(false)
  const who = store.email || 'vault'

  useEffect(() => {
    const on = () => { setRoute(readRoute()); setSidebarOpen(false); const link = readInviteLink(location.hash); if (link) setJoining(link) }
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, select, [contenteditable]') || document.querySelector('.scrim') || touring) return
      if (e.key === '/' && route === 'vault') { e.preventDefault(); searchRef.current?.focus() }
      if (e.key === 'n' && !e.metaKey && !e.ctrlKey && route === 'vault' && !editing) { e.preventDefault(); setNewItem(true) }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [route, editing, touring])

  // The first time this account opens its vault in this browser, a short tour of where things are
  const tourChecked = useRef(false)
  useEffect(() => {
    if (tourChecked.current || route !== 'vault' || store.moveNotice || joining) return
    if (tourSeen(who)) { tourChecked.current = true; return }
    const t = setTimeout(() => { tourChecked.current = true; setTouring(true) }, 700)
    return () => clearTimeout(t)
  }, [who, route, store.moveNotice, joining])

  // Refresh when the tab comes back into view
  useEffect(() => {
    const on = () => { if (document.visibilityState === 'visible') void store.sync() }
    document.addEventListener('visibilitychange', on)
    return () => document.removeEventListener('visibilitychange', on)
  }, [store])

  const inVault = store.visibleItems
  const visible = useMemo(() => {
    const list = inVault.filter((i) =>
      (filter === 'all' || (filter === 'favorites' ? i.payload.favorite : i.payload.type === filter)) && matches(i.payload, query))
    return sort === 'recent'
      ? list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      : list.sort((a, b) => displayTitle(a.payload).localeCompare(displayTitle(b.payload), undefined, { sensitivity: 'base' }))
  }, [inVault, filter, query, sort])

  const selected = store.items.find((i) => i.id === selectedId) ?? null
  const go = (r: Route) => { navigate(r); setSidebarOpen(false) }
  const startNew = (type: ItemType) => { setNewItem(false); setEditing({ item: null, type }); setSelectedId(null); go('vault') }

  const sidebar = (
    <Sidebar
      open={sidebarOpen} route={route} filter={filter}
      onFilter={(f) => { setFilter(f); go('vault') }}
      onVault={(id) => { store.selectVault(id); setSelectedId(null); go('vault') }}
      onManage={() => setManaging(true)} onNew={() => setNewItem(true)} onGo={go}
    />
  )

  const openItem = (i: Item) => { setEditing(null); setSelectedId(i.id); go('vault') }
  const page = route === 'shared' ? <Shared onMenu={() => setSidebarOpen(true)} onOpen={openItem} />
    : route === 'health' ? <PasswordHealth onMenu={() => setSidebarOpen(true)} onOpen={openItem}
        onChange={(i) => { setSelectedId(i.id); setEditing({ item: i, type: i.payload.type as ItemType }); go('vault') }} />
    : route === 'codes' ? (
    <Codes onMenu={() => setSidebarOpen(true)} onOpen={openItem}
      onAdd={() => { go('vault'); startNew('one_time_code') }} />
  ) : route === 'generator' ? <Generator onMenu={() => setSidebarOpen(true)}
      onSave={(prefill) => { go('vault'); setSelectedId(null); setEditing({ item: null, type: 'login', prefill }) }} />
    : route === 'settings' ? <Settings onMenu={() => setSidebarOpen(true)} onManageVaults={() => setManaging(true)}
        onTour={() => { navigate('vault'); setTouring(true) }} />
      : route === 'import' ? <ImportPage onMenu={() => setSidebarOpen(true)} onDone={(vault) => { store.selectVault(vault); go('vault') }} />
        : route === 'export' ? <ExportPage onMenu={() => setSidebarOpen(true)} />
          : route === 'admin' ? <Admin onMenu={() => setSidebarOpen(true)} />
            : null

  const detailOpen = !!(editing || selected)

  // On a phone the sidebar is a menu that slides in: open it for the stops that live there
  const narrow = () => matchMedia('(max-width: 960px)').matches
  const one = (sel: string) => document.querySelector(sel)
  const inMenu = () => setSidebarOpen(narrow())
  // Keyboard hints only where there's likely a keyboard
  const keys = !matchMedia('(pointer: coarse)').matches
  const tourSteps: TourStep[] = [
    { id: 'intro', title: 'A quick look around',
      text: 'Your vault is encrypted in this browser before anything is saved. Here’s where things are; it takes under a minute.',
      before: () => { navigate('vault'); setSidebarOpen(false); setFilter('all'); setQuery(''); setSelectedId(null); setEditing(null); setNewItem(false) } },
    { id: 'search', title: 'Find anything',
      text: `Search titles, usernames and websites.${keys ? ' Press / from anywhere in the vault to jump here.' : ''}`,
      before: () => { setSidebarOpen(false); setSelectedId(null); setEditing(null) }, target: () => one('[data-tour="search"]') },
    { id: 'codes', title: 'Codes live with their logins',
      text: 'One-Time Codes shows every two-factor code in one place, counting down. Each one also sits on the login it belongs to, ready after the password.',
      before: inMenu, target: () => one('[data-tour="codes"]') },
    { id: 'item', title: 'Copy in one click',
      text: 'Pick an item to see everything in it. Every field copies with one click, and nothing is shown until you ask.',
      before: () => setSidebarOpen(false), target: () => one('[data-tour="item"]') },
    { id: 'new', title: 'Add something',
      text: `Save a login, card, API key or note${keys ? ', or press N' : ''}. It’s encrypted here before it’s saved. Import brings everything over from another password manager.`,
      before: inMenu, target: () => one('[data-tour="new"]') },
    { id: 'health', title: 'Password Health',
      text: 'Health points out weak and reused passwords, and checks for ones in known breaches without your passwords leaving this browser.',
      before: inMenu, target: () => one('[data-tour="health"]') },
    { id: 'settings', title: 'Make it yours',
      text: 'Two-step sign-in, your password, theme and devices are in Settings. You can replay this tour from there.',
      before: inMenu, target: () => one('[data-tour="settings"]') },
  ]
  const endTour = useCallback(() => { setTouring(false); setSidebarOpen(false); markTourSeen(who) }, [who])

  return (
    <div className={`shell ${page ? 'no-list' : ''}`} data-view={detailOpen ? 'detail' : 'list'}>
      {sidebar}
      {sidebarOpen ? <div className="sidebar-scrim" onClick={() => setSidebarOpen(false)} /> : null}
      {page ?? <>
        <section className="pane list-pane" aria-label="Items">
          <div className="pane-head">
            <IconButton className="mobile-only" label="Menu" onClick={() => setSidebarOpen(true)}><Menu size={20} /></IconButton>
            <VaultSwitcher onClick={() => setPickingVault(true)} />
            <div className="grow" />
            <SortMenu sort={sort} onSort={(s) => { setSort(s); localStorage.setItem('vsp.web.sort', s) }} />
          </div>
          <div className="search" data-tour="search">
            <Search size={17} />
            <input ref={searchRef} className="input" placeholder={filter === 'all' ? 'Search' : `Search ${filterLabel(filter).toLowerCase()}`}
              value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { setQuery(''); e.currentTarget.blur() } }}
              aria-label="Search items" />
            {!query ? <kbd>/</kbd> : null}
          </div>
          {filter !== 'all' ? (
            <div className="row" style={{ padding: '0 16px 8px', gap: 8 }}>
              <span className="badge accent">{filterLabel(filter)}</span>
              <button className="link-btn small" onClick={() => setFilter('all')}>Show all</button>
            </div>
          ) : null}
          <OrgNotices onJoin={setJoining} />
          <ItemList items={visible} sort={sort} selectedId={editing ? editing.item?.id ?? null : selectedId}
            onSelect={(i) => { setEditing(null); setSelectedId(i.id) }}
            empty={inVault.length === 0
              ? { title: store.selectedVault ? 'This vault is empty' : 'Your vault is empty', text: 'Add a login, card, note or anything else. It’s encrypted in your browser before it’s saved.', action: () => setNewItem(true) }
              : { title: 'No matches', text: query ? `Nothing matches “${query}”.` : 'Nothing in this category yet.' }} />
        </section>
        <section className="pane detail-pane" aria-label="Item">
          {editing ? (
            <ItemEditor key={editing.item?.id ?? `new-${editing.type}`} item={editing.item} type={editing.type} prefill={editing.prefill}
              onCancel={() => setEditing(null)}
              onSaved={(saved) => { setEditing(null); setSelectedId(saved.id) }}
              onDeleted={() => { setEditing(null); setSelectedId(null) }} />
          ) : selected ? (
            <ItemDetail key={selected.id} item={selected} onBack={() => setSelectedId(null)}
              onEdit={() => setEditing({ item: selected, type: selected.payload.type as ItemType })}
              onMoved={(moved) => { if (store.selectedVault) store.selectVault(moved.vaultId); setSelectedId(moved.id) }} />
          ) : (
            <div className="empty" style={{ height: '100%' }}>
              {store.items.length ? null : <Logo size={40} />}
              <h3>{store.items.length ? 'Select an item' : 'Welcome to VaultSpec Pass'}</h3>
              <p style={{ maxWidth: 340 }}>{store.items.length
                ? 'Choose something from the list to see it here.'
                : 'Add your first item, or bring everything over from your current password manager.'}</p>
              {store.items.length ? <p className="keys"><span><kbd>/</kbd> Search</span><span><kbd>N</kbd> New item</span></p> : null}
              {!store.items.length ? (
                <div className="row" style={{ justifyContent: 'center', marginTop: 6 }}>
                  <button className="btn btn-primary" onClick={() => setNewItem(true)}><Plus size={18} />New Item</button>
                  <button className="btn btn-secondary" onClick={() => go('import')}><Download size={17} />Import</button>
                </div>
              ) : null}
            </div>
          )}
        </section>
      </>}
      {newItem ? <NewItemModal onPick={startNew} onClose={() => setNewItem(false)} /> : null}
      {pickingVault ? <VaultPicker onClose={() => setPickingVault(false)} onManage={() => { setPickingVault(false); setManaging(true) }}
        onPick={(id) => { store.selectVault(id); setSelectedId(null); setPickingVault(false) }} /> : null}
      {managing ? <VaultsModal onClose={() => setManaging(false)} /> : null}
      {joining ? <JoinModal link={joining} onClose={() => { setJoining(null); if (readInviteLink(location.hash)) navigate('vault') }} /> : null}
      {store.moveNotice ? <MovedNotice twoStepWasOn={store.moveNotice.twoStepWasOn} /> : null}
      {touring ? <Tour steps={tourSteps} onDone={endTour} /> : null}
    </div>
  )
}

/** Right after moving to a VaultSpec account: what changed, and two-step sign-in to set up again. */
function MovedNotice({ twoStepWasOn }: { twoStepWasOn: boolean }) {
  const store = useStore()
  const close = () => store.dismissMoveNotice()
  return (
    <Modal title="You're on your VaultSpec account" onClose={close} dismissable={!twoStepWasOn}
      footer={twoStepWasOn
        ? <><Button variant="secondary" onClick={close}>Later</Button><Button onClick={() => { close(); navigate('settings') }}>Set Up Two-Step Sign-In</Button></>
        : <Button onClick={close}>Done</Button>}>
      <div className="stack" style={{ gap: 12 }}>
        <p>Every other device and app was signed out. Sign in again on each with your username, {store.address ?? 'your new address'}, and the same password.</p>
        {twoStepWasOn ? (
          <p><b>Two-step sign-in is off for now.</b> Until you turn it back on, your password alone signs in to your account. Set it up again in Settings, under Authenticator app: scan the code with VaultSpec Authenticator, the same way as before.</p>
        ) : null}
      </div>
    </Modal>
  )
}

function filterLabel(f: Filter) {
  return f === 'all' ? 'All Items' : f === 'favorites' ? 'Favorites' : TYPES[f].label + (f === 'identity' ? '' : 's')
}

function SortMenu({ sort, onSort }: { sort: 'name' | 'recent'; onSort: (s: 'name' | 'recent') => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useOutside(ref, () => setOpen(false), open)
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <IconButton label="Sort" onClick={() => setOpen(!open)}><ArrowDownUp size={16} strokeWidth={1.75} /></IconButton>
      {open ? (
        <div className="menu" style={{ right: 0, top: 42 }}>
          {(['name', 'recent'] as const).map((s) => (
            <button key={s} onClick={() => { onSort(s); setOpen(false) }} aria-pressed={sort === s}>
              <span className="grow">{s === 'name' ? 'Name' : 'Recently updated'}</span>
              {sort === s ? <Check size={15} aria-hidden /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function VaultSwitcher({ onClick }: { onClick: () => void }) {
  const store = useStore()
  const v = store.selectedVault ? store.vault(store.selectedVault) : null
  return (
    <button className="vault-switch" onClick={onClick} aria-label={`Vault: ${v?.name ?? 'All Vaults'}. Switch vault`}>
      <VaultBadge icon={v?.icon} all={!v} size={22} />
      <span className="name truncate">{v?.name ?? 'All Vaults'}</span>
      <ChevronDown size={14} className="muted" style={{ flex: 'none' }} />
    </button>
  )
}

function ItemList({ items, sort, selectedId, onSelect, empty }: {
  items: Item[]; sort: 'name' | 'recent'; selectedId: string | null; onSelect: (i: Item) => void
  empty: { title: string; text: string; action?: () => void }
}) {
  const store = useStore()
  if (!items.length) {
    return (
      <div className="empty" style={{ flex: 1 }}>
        <span className="disc" style={{ width: 40, height: 40 }}><KeyRound size={18} strokeWidth={1.75} /></span>
        <h3>{empty.title}</h3>
        <p style={{ maxWidth: 280 }}>{empty.text}</p>
        {empty.action ? <button className="btn btn-primary btn-sm" onClick={empty.action}><Plus size={16} />New Item</button> : null}
      </div>
    )
  }
  const rows: ({ head: string } | { item: Item })[] = []
  let last = ''
  for (const item of items) {
    if (sort === 'name') {
      const ch = displayTitle(item.payload)[0]?.toUpperCase() ?? '#'
      const head = /[A-Z]/.test(ch) ? ch : '#'
      if (head !== last) { rows.push({ head }); last = head }
    }
    rows.push({ item })
  }
  const showVault = !store.selectedVault && store.vaults.length > 1
  const first = items[0]?.id
  return (
    <div className="list-scroll" role="listbox" aria-label="Items">
      {rows.map((r) => 'head' in r ? <div key={`h-${r.head}`} className="list-section">{r.head}</div> : (
        <button key={r.item.id} className="list-row" role="option" data-tour={r.item.id === first ? 'item' : undefined} aria-selected={r.item.id === selectedId} onClick={() => onSelect(r.item)}>
          <ItemIcon payload={r.item.payload} size={28} />
          <span className="grow">
            <span className="title truncate" style={{ display: 'block' }}>{displayTitle(r.item.payload)}</span>
            <span className="sub truncate" style={{ display: 'block' }}>
              {[subtitle(r.item.payload), showVault ? store.vault(r.item.vaultId)?.name : ''].filter(Boolean).join(' · ') || TYPES[r.item.payload.type as ItemType]?.label}
            </span>
          </span>
          {r.item.payload.favorite ? <Star size={12} className="fav" fill="currentColor" /> : null}
        </button>
      ))}
    </div>
  )
}

function Sidebar({ open, route, filter, onFilter, onVault, onManage, onNew, onGo }: {
  open: boolean; route: Route; filter: Filter; onFilter: (f: Filter) => void; onVault: (id: string | null) => void
  onManage: () => void; onNew: () => void; onGo: (r: Route) => void
}) {
  const store = useStore()
  const inVault = store.visibleItems
  const types = ALL_TYPES.filter((t) => inVault.some((i) => i.payload.type === t))
  const favs = inVault.filter((i) => i.payload.favorite).length
  const onVaultRoute = route === 'vault'
  const managed = store.orgs.filter((o) => o.status === 'active' && seesPanel(o.role))
  const panel = managed.length > 0 || route === 'admin'
  const waiting = managed.reduce((n, o) => n + o.waiting, 0)
  return (
    <aside className={`sidebar ${open ? 'open' : ''}`} aria-label="Navigation">
      <div className="sidebar-head">
        <Logo size={24} />
        <span className="name grow">VaultSpec Pass</span>
        <IconButton label={store.syncing ? 'Syncing' : 'Sync now'} onClick={() => store.sync()} disabled={store.syncing}>
          <RefreshCw size={15} strokeWidth={1.75} style={store.syncing ? { animation: 'spin 0.9s linear infinite' } : undefined} />
        </IconButton>
      </div>
      <button className="btn btn-primary btn-block" onClick={onNew} data-tour="new"><Plus size={15} strokeWidth={1.75} />New Item</button>
      {store.syncError ? <p className="error-text" style={{ padding: '8px 18px 0' }}>{store.syncError}</p> : null}
      <nav className="sidebar-scroll">
        <div className="side-title"><span>Vaults</span><button onClick={onManage}><FolderCog size={13} style={{ verticalAlign: -2 }} /> Manage</button></div>
        <button className="side-item" aria-current={onVaultRoute && !store.selectedVault} onClick={() => onVault(null)}>
          <Layers size={15} strokeWidth={1.75} />All Vaults<span className="count">{store.items.length}</span>
        </button>
        {vaultGroups(store).map(({ org, vaults }) => (
          <div key={org?.id ?? 'personal'} role="group" aria-label={org?.name ?? 'Personal'}>
            {org ? <div className="side-org" title={orgAccess(org.name)}><OrgBadge name={org.name} logo={org.logo} size={16} /><span className="truncate">{org.name}</span></div> : null}
            {vaults.map((v) => (
              <button key={v.id} className="side-item" aria-current={onVaultRoute && store.selectedVault === v.id} onClick={() => onVault(v.id)}>
                <Ph name={vaultIcon(v.icon)} size={16} /><span className="truncate">{v.name}</span>
                <span className="count">{store.items.filter((i) => i.vaultId === v.id).length}</span>
              </button>
            ))}
          </div>
        ))}

        <div className="side-title"><span>Categories</span></div>
        <button className="side-item" aria-current={onVaultRoute && filter === 'all'} onClick={() => onFilter('all')}>
          <KeyRound size={15} strokeWidth={1.75} />All Items<span className="count">{inVault.length}</span>
        </button>
        <button className="side-item" aria-current={onVaultRoute && filter === 'favorites'} onClick={() => onFilter('favorites')}>
          <Star size={15} strokeWidth={1.75} />Favorites<span className="count">{favs}</span>
        </button>
        {types.map((t) => {
          return (
            <button key={t} className="side-item" aria-current={onVaultRoute && filter === t} onClick={() => onFilter(t)}>
              <Ph name={TYPE_ICON[t].icon} size={16} /><span className="truncate">{TYPES[t].label}</span>
              <span className="count">{inVault.filter((i) => i.payload.type === t).length}</span>
            </button>
          )
        })}

        <div className="side-title"><span>Tools</span></div>
        <button className="side-item" aria-current={route === 'codes'} onClick={() => onGo('codes')} data-tour="codes">
          <Timer size={15} strokeWidth={1.75} />One-Time Codes<span className="count">{inVault.filter((i) => totpsOf(i.payload).length).length || ''}</span>
        </button>
        {store.hasShared || route === 'shared' ? (
          <button className="side-item" aria-current={route === 'shared'} onClick={() => onGo('shared')}>
            <Share2 size={15} strokeWidth={1.75} />Shared<span className="count">{store.links.filter((l) => l.status === 'active').length + store.sharedVaults.length || ''}</span>
          </button>
        ) : null}
        <button className="side-item" aria-current={route === 'health'} onClick={() => onGo('health')} data-tour="health"><HeartPulse size={15} strokeWidth={1.75} />Password Health</button>
        <button className="side-item" aria-current={route === 'generator'} onClick={() => onGo('generator')}><RectangleEllipsis size={15} strokeWidth={1.75} />Generator</button>
        <button className="side-item" aria-current={route === 'import'} onClick={() => onGo('import')}><Download size={15} strokeWidth={1.75} />Import</button>
        <button className="side-item" aria-current={route === 'export'} onClick={() => onGo('export')}><Upload size={15} strokeWidth={1.75} />Export</button>
        {panel ? <button className="side-item" aria-current={route === 'admin'} onClick={() => onGo('admin')}><Building2 size={15} strokeWidth={1.75} />Admin Panel{waiting ? <span className="count">{waiting}</span> : null}</button> : null}
      </nav>
      <div className="side-foot">
        <span className="avatar">{(store.address ?? store.email)[0]?.toUpperCase()}</span>
        <span className="grow truncate small" title={store.address ?? store.email}>{store.address ?? store.email}</span>
        <IconButton label="Settings" className={route === 'settings' ? 'on' : ''} onClick={() => onGo('settings')} data-tour="settings"><SettingsIcon size={15} strokeWidth={1.75} /></IconButton>
        <IconButton label="Lock" onClick={() => store.lock()}><Lock size={15} strokeWidth={1.75} /></IconButton>
      </div>
    </aside>
  )
}
