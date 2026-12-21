/**
 * The admin panel (business plan B2), at pass.vaultspec.me/admin: create an organisation, its people and settings.
 * The crypto and calls live in PassStore (lib/store.ts) and lib/orgs.ts.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { AlertTriangle, ChevronRight, Download, FileUp, Globe, Info, KeyRound, LogOut, Mail, Plus, ShieldAlert, ShieldCheck, UserPlus, X } from 'lucide-react'
import type { Billing, InviteResult, OrgDashboard, OrgInvite } from '../lib/api'
import type { OrgRole } from '../crypto/org'
import type { Person } from '../lib/sharing'
import { cleanDomain, isManager, mayManage, orgRoleLabel, parseInvites, ROLES, seesBilling, seesPanel, seesPeople } from '../lib/orgs'
import type { NewOrg } from '../lib/orgs'
import { kitFile } from '../lib/recovery'
import { useStore } from '../lib/store'
import { isStartingTrial } from '../lib/trial'
import type { OrgInfo, OrgMemberView } from '../lib/store'
import { Button, Confirm, ErrorText, Field, IconButton, Modal, Spinner, Toggle, useCopy, useToast } from '../ui/kit'
import { Page } from './Page'
import { Offboard, PeopleToFinish, SecurityTab, usePasswordGate } from './AdminSecurity'
import { ActivityTab } from './AdminActivity'
import { BillingTab, PlanNotice } from './AdminBilling'
import { DeleteOrg, DeletionNotice } from './AdminDelete'
import { PersonAccessList, TeamsTab } from './Teams'

type Tab = 'overview' | 'people' | 'teams' | 'activity' | 'security' | 'billing' | 'settings'
const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`
const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

export function OrgBadge({ name, logo, size = 28 }: { name: string; logo: string | null; size?: number }) {
  return (
    <span className="disc org-badge" aria-hidden style={{ width: size, height: size, fontSize: Math.round(size * 0.45) }}>
      {logo ? <img src={logo} alt="" /> : name.trim()[0]?.toUpperCase()}
    </span>
  )
}

export function Admin({ onMenu }: { onMenu: () => void }) {
  const store = useStore()
  const mine = store.orgs.filter((o) => o.status === 'active' && seesPanel(o.role))
  const [chosen, setChosen] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [picked, setTab] = useState<Tab>('overview')
  const [billing, setBilling] = useState<{ org: string; now: Billing } | null>(null)
  const org = mine.find((o) => o.id === chosen) ?? mine[0]
  const plan = org && billing?.org === org.id ? billing.now : null
  const [planError, setPlanError] = useState<string | null>(null)
  const orgId = org?.id, pays = !!org && seesBilling(org.role)
  useEffect(() => {
    setPlanError(null)
    if (orgId && pays) store.billing(orgId).then((now) => setBilling({ org: orgId, now })).catch((e: Error) => setPlanError(e.message))
  }, [store, orgId, pays])
  const onPlan = useCallback((now: Billing) => setBilling({ org: orgId!, now }), [orgId])
  const tabs: [Tab, string][] = !org ? [] : [
    ...(seesPeople(org.role) ? [['overview', 'Overview'], ['people', 'People'], ['teams', 'Teams'], ['activity', 'Activity']] as [Tab, string][] : []),
    ...(isManager(org.role) ? [['security', 'Security']] as [Tab, string][] : []),
    ...(pays && plan?.enabled ? [['billing', 'Billing']] as [Tab, string][] : []),
    ...(isManager(org.role) ? [['settings', 'Settings']] as [Tab, string][] : []),
  ]
  const tab = tabs.some(([t]) => t === picked) ? picked : tabs[0]?.[0]

  // From the website: straight to naming the organisation, unless they already have one
  const starting = isStartingTrial() && !org
  if (creating || !org) {
    const leave = () => { setCreating(false); if (isStartingTrial()) location.hash = '/admin' }
    return starting && store.syncing && !store.vaults.length ? <div className="empty"><Spinner /></div> : creating || starting
      ? <CreateOrg onMenu={onMenu} trial={starting} onCancel={leave} onCreated={(id) => { setChosen(id); setTab('overview'); leave() }} />
      : (
        <Page title="Admin Panel" subtitle="For companies and teams using VaultSpec Pass." onMenu={onMenu}>
          <div className="card empty" style={{ padding: 40 }}>
            <h3>Create your organisation</h3>
            <p style={{ maxWidth: 440 }}>Invite people, decide who manages what, and share vaults at work. Everyone also gets a private work vault, separate from their personal ones.</p>
            <Button onClick={() => setCreating(true)} disabled={store.syncing && !store.vaults.length}><Plus size={17} />Create Organisation</Button>
          </div>
        </Page>
      )
  }
  return (
    <Page onMenu={onMenu}
      title={org.name}
      subtitle={`Admin panel · you’re ${/^[aeiou]/i.test(orgRoleLabel(org.role)) ? 'an' : 'a'} ${orgRoleLabel(org.role).toLowerCase()}`}
      aside={mine.length > 1 ? (
        <select className="select" style={{ width: 200 }} value={org.id} aria-label="Organisation" onChange={(e) => setChosen(e.target.value)}>
          {mine.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
      ) : <OrgBadge name={org.name} logo={org.logo} size={44} />}>
      {org.problem ? <Danger><b>{org.name} can’t be managed right now.</b> {org.problem}</Danger> : null}
      {org.frozen ? <Danger><b>This organisation has no owner.</b> Its last owner deleted their account, so nothing can be changed. Vaults still work. Contact VaultSpec support to name a new owner.</Danger> : null}
      <DeletionNotice org={org} />
      {tab !== 'billing' && !org.delete_at ? <PlanNotice billing={plan} onOpen={() => setTab('billing')} /> : null}
      {tabs.length > 1 ? <div className="tabs-scroll"><div className="segmented" role="group" aria-label="Section">
        {tabs.map(([t, label]) => (
          <button key={t} ref={tab === t ? showTab : undefined} aria-pressed={tab === t} onClick={() => setTab(t)}>{label}{t === 'people' && org.waiting ? <span className="badge accent" style={{ height: 18, padding: '0 6px' }}>{org.waiting}</span> : null}</button>
        ))}
      </div></div> : null}
      {tab === 'overview' ? <Overview key={org.id} org={org} onOpen={setTab} />
        : tab === 'people' ? <People key={org.id} org={org} />
        : tab === 'teams' ? <TeamsTab key={org.id} org={org} />
        : tab === 'activity' ? <ActivityTab key={org.id} org={org} />
        : tab === 'billing' ? <BillingTab key={org.id} org={org} billing={plan} onChange={onPlan} />
        : !tab ? (plan ? <div className="notice info"><Info size={18} /><span>There’s nothing to pay for {org.name} right now.</span></div> : planError ? <ErrorText>{planError}</ErrorText> : <div className="empty"><Spinner /></div>)
        : tab === 'security' ? <SecurityTab key={org.id} org={org} />
          : <OrgSettings key={org.id} org={org} />}
    </Page>
  )
}

/** On a phone the tabs don't all fit: brings the chosen one into view. */
const showTab = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'nearest', inline: 'center' })

function Danger({ children }: { children: ReactNode }) {
  return (
    <div className="notice" role="alert" style={{ borderColor: 'color-mix(in srgb, var(--danger) 45%, var(--outline))' }}>
      <ShieldAlert size={18} style={{ color: 'var(--danger)' }} /><span>{children}</span>
    </div>
  )
}

// ─── Create ──────────────────────────────────────────────────────────────────

const LOGO_SIDE = 192

/** Any image, fitted into a small square PNG, so it's the same size everywhere. */
async function readLogo(file: File): Promise<string> {
  const image = await createImageBitmap(file).catch(() => { throw new Error('That file isn’t an image this browser can open.') })
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = LOGO_SIDE
  const scale = Math.min(LOGO_SIDE / image.width, LOGO_SIDE / image.height), w = image.width * scale, h = image.height * scale
  canvas.getContext('2d')!.drawImage(image, (LOGO_SIDE - w) / 2, (LOGO_SIDE - h) / 2, w, h)
  const url = [canvas.toDataURL('image/png'), canvas.toDataURL('image/webp', 0.85), canvas.toDataURL('image/jpeg', 0.8)].find((u) => u.length <= 140_000)
  if (!url) throw new Error('That image is too detailed for a logo. Try a simpler one.')
  return url
}

function LogoField({ name, logo, onChange }: { name: string; logo: string | null; onChange: (logo: string | null) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  return (
    <div>
      <span className="label">Logo (optional)</span>
      <div className="row">
        <OrgBadge name={name || '?'} logo={logo} size={48} />
        <Button type="button" variant="secondary" size="sm" onClick={() => input.current?.click()}>{logo ? 'Change' : 'Choose Image'}</Button>
        {logo ? <Button type="button" variant="ghost" size="sm" onClick={() => onChange(null)}>Remove</Button> : null}
        <input ref={input} type="file" accept="image/*" hidden aria-label="Logo image" onChange={async (e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (!file) return
          try { onChange(await readLogo(file)); setError(null) } catch (err) { setError((err as Error).message) }
        }} />
      </div>
      <ErrorText>{error}</ErrorText>
    </div>
  )
}

function CreateOrg({ onMenu, trial, onCancel, onCreated }: { onMenu: () => void; trial?: boolean; onCancel: () => void; onCreated: (id: string) => void }) {
  const store = useStore()
  const toast = useToast()
  const copy = useCopy()
  const [name, setName] = useState('')
  const [logo, setLogo] = useState<string | null>(null)
  const [made, setMade] = useState<NewOrg | null>(null)
  const [saved, setSaved] = useState(false)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const download = () => {
    const text = kitFile(name.trim(), made!.id, store.email, made!.kitText)
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
    a.download = `${name.trim().replace(/[^\p{L}\p{N} _-]/gu, '') || 'Organisation'} Recovery Kit.txt`
    a.click()
    URL.revokeObjectURL(a.href)
  }
  const create = async () => {
    setWorking(true); setError(null)
    try { await store.createOrg(made!, name, logo); toast(`${name.trim()} created`); onCreated(made!.id) }
    catch (e) { setError((e as Error).message); setWorking(false) }
  }

  if (!made) {
    return (
      <Page title={trial ? 'Name your organisation' : 'Create an Organisation'} subtitle={trial ? `Step 3 of 3. ${store.email} will be its admin account.` : 'You become its first owner.'} onMenu={onMenu}>
        <form className="card section" style={{ padding: 20, gap: 18 }} onSubmit={(e) => { e.preventDefault(); if (name.trim()) setMade(store.prepareOrg()) }}>
          <Field label="Name" hint="People see this on their invitation. VaultSpec can read it too, unlike anything in your vaults.">
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={80} placeholder="e.g. Acme" />
          </Field>
          <LogoField name={name} logo={logo} onChange={setLogo} />
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>
            <Button disabled={!name.trim()}>Continue</Button>
          </div>
        </form>
      </Page>
    )
  }
  return (
    <Page title="Save the Recovery Kit" subtitle={`If every owner of ${name.trim()} loses access, this key is the only way back into its vaults.`} onMenu={onMenu}>
      <div className="card section" style={{ padding: 20, gap: 18 }}>
        <div className="recovery-key" aria-label="Organisation recovery key">{made.kitText}</div>
        <div className="row" style={{ justifyContent: 'center' }}>
          <Button variant="secondary" size="sm" onClick={() => copy(made.kitText, 'Recovery key copied')}>Copy</Button>
          <Button variant="secondary" size="sm" onClick={download}><Download size={15} />Download</Button>
        </div>
        <div className="notice"><AlertTriangle size={18} /><span>It opens every vault in {name.trim()}, including people’s private work vaults. Keep it offline, where only owners can reach it. VaultSpec can’t show it again.</span></div>
        <label className="check">
          <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} disabled={working} />
          <span>I’ve saved the recovery kit somewhere safe.</span>
        </label>
        <ErrorText>{error}</ErrorText>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <Button variant="secondary" onClick={onCancel} disabled={working}>Cancel</Button>
          <Button onClick={create} disabled={!saved} working={working}><ShieldCheck size={17} />Create {name.trim()}</Button>
        </div>
      </div>
    </Page>
  )
}

// ─── Overview ────────────────────────────────────────────────────────────────

function Overview({ org, onOpen }: { org: OrgInfo; onOpen: (tab: Tab) => void }) {
  const store = useStore()
  const [data, setData] = useState<OrgDashboard | null>(null)
  const [owners, setOwners] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    Promise.all([store.orgDashboard(org.id), store.orgPeople(org.id)])
      .then(([d, p]) => { setData(d); setOwners(p.filter((m) => m.role === 'owner' && m.status === 'active').length); setError(null) })
      .catch((e: Error) => setError(e.message))
  }, [store, org.id, org.log_seq, org.waiting])
  if (!data) return error ? <ErrorText>{error}</ErrorText> : <div className="empty"><Spinner /></div>

  const todo: { icon: ReactNode; title: string; text: string; tab?: Tab }[] = []
  if (data.recoveries && org.role === 'owner') todo.push({ icon: <KeyRound size={17} />, title: 'Someone asked to use the recovery key', text: 'Another owner can approve or stop it.', tab: 'security' })
  if (data.waiting) todo.push({ icon: <UserPlus size={17} />, title: `${people(data.waiting)} waiting to be confirmed`, text: 'They accepted their invitation. Confirm them so they can use work vaults.' })
  if (data.deleted_accounts) todo.push({ icon: <X size={17} />, title: `${data.deleted_accounts} deleted account${data.deleted_accounts === 1 ? '' : 's'} to clear`, text: 'They deleted their VaultSpec account but are still in the signed record.' })
  if (data.to_restore) todo.push({ icon: <KeyRound size={17} />, title: `${people(data.to_restore)} started again with new keys`, text: 'Confirm them, then give back the work vaults they had.' })
  if (data.departures) todo.push({ icon: <LogOut size={17} />, title: `Passwords to change after ${people(data.departures)} left`, text: 'A list of what they could see is in the People tab.' })
  if (data.recovery_stale && org.role === 'owner') todo.push({ icon: <KeyRound size={17} />, title: 'Make a new recovery key', text: 'Someone who was an owner still knows the old one.', tab: 'security' })
  if (data.people === 1 && !data.invites && !data.waiting && isManager(org.role)) todo.push({ icon: <UserPlus size={17} />, title: 'Invite your people', text: 'Enter their emails or upload a list. They get an email to join.' })
  if (owners === 1) todo.push({ icon: <ShieldCheck size={17} />, title: 'Add a second owner', text: 'If the only owner loses access, the recovery kit is all that’s left. Change someone’s role to Owner.' })

  return <>
    {todo.length ? (
      <section className="section">
        <h2 className="group-title" style={{ margin: '0 4px' }}>To do</h2>
        <div className="group">
          {todo.map((t) => (
            <button key={t.title} className="group-row" onClick={() => onOpen(t.tab ?? 'people')}>
              <span className="ico">{t.icon}</span>
              <span className="grow"><span style={{ display: 'block', fontWeight: 600 }}>{t.title}</span><span className="muted small">{t.text}</span></span>
              <ChevronRight size={18} className="muted" />
            </button>
          ))}
        </div>
      </section>
    ) : null}
    <dl className="org-counts card">
      {([['People', data.people], ['Suspended', data.suspended], ['Open invitations', data.invites], ['Waiting for access', data.waiting],
        ['Work vaults', data.vaults], ['Vaults waiting for a new key', data.stale_vaults]] as [string, number][]).map(([label, n]) => (
        <div key={label}><dt>{label}</dt><dd>{n}</dd></div>
      ))}
    </dl>
  </>
}

// ─── People ──────────────────────────────────────────────────────────────────

const STATUS: Record<string, string> = { waiting: 'Waiting to be confirmed', active: '', suspended: 'Suspended' }

function People({ org }: { org: OrgInfo }) {
  const store = useStore()
  const toast = useToast()
  const [list, setList] = useState<OrgMemberView[] | null>(null)
  const [invites, setInvites] = useState<OrgInvite[]>([])
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [inviting, setInviting] = useState(false)
  const [confirming, setConfirming] = useState<OrgMemberView | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const manager = isManager(org.role) && !org.frozen && !org.problem

  const load = useCallback(async () => {
    try {
      const [p, i] = await Promise.all([store.orgPeople(org.id), store.orgInvitesOf(org.id)])
      setList(p); setInvites(i); setError(null)
    } catch (e) { setError((e as Error).message) }
  }, [store, org.id])
  useEffect(() => { void load() }, [load, org.log_seq, org.waiting])

  const act = async (id: string, done: string, fn: () => Promise<unknown>) => {
    setBusy(id)
    try { await fn(); toast(done); await load() } catch (e) { setError((e as Error).message) }
    setBusy(null)
  }
  const shown = (email: string) => email.toLowerCase().includes(query.trim().toLowerCase())
  const waiting = (list ?? []).filter((m) => m.status === 'waiting' && shown(m.email))
  const joined = (list ?? []).filter((m) => m.status !== 'waiting' && shown(m.email))
  const gone = list && manager ? store.deletedFromOrg(org.id, list) : []
  const open = list?.find((m) => m.user_id === openId)

  return <>
    <div className="row">
      <input className="input grow" style={{ height: 40 }} type="search" placeholder="Search people" aria-label="Search people" value={query} onChange={(e) => setQuery(e.target.value)} />
      {manager ? <Button size="sm" style={{ height: 40 }} onClick={() => setInviting(true)}><Mail size={16} />Invite People</Button> : null}
    </div>
    <ErrorText>{error}</ErrorText>
    {!list ? (error ? null : <div className="empty"><Spinner /></div>) : <>
      {waiting.length ? (
        <section className="section" style={{ gap: 6 }}>
          <h2 className="group-title" style={{ margin: '0 4px' }}>Waiting to be confirmed</h2>
          <div className="group">
            {waiting.map((m) => (
              <div key={m.user_id} className="group-row">
                <PersonName email={m.email} detail={`${orgRoleLabel(m.role)} · ${m.new_keys ? 'started again with new keys' : `accepted ${date(m.joined_at)}`}`} />
                {manager && mayManage(org.role, m.role) ? <>
                  <Button size="sm" onClick={() => setConfirming(m)} disabled={busy === m.user_id}>Confirm</Button>
                  <IconButton label={`Turn away ${m.email}`} disabled={busy === m.user_id}
                    onClick={() => act(m.user_id, `${m.email} turned away`, () => store.removeFromOrg(org.id, m.user_id))}><X size={16} /></IconButton>
                </> : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <PeopleToFinish org={org} people={list} onChanged={load} />

      <section className="section" style={{ gap: 6 }}>
        <h2 className="group-title" style={{ margin: '0 4px' }}>{people(joined.length)}</h2>
        <div className="group">
          {joined.map((m) => (
            <button key={m.user_id} className="group-row" onClick={() => setOpenId(m.user_id)}>
              <PersonName email={m.email} me={m.isMe} detail={m.verified === false ? 'Keys don’t match the signed record' : `${orgRoleLabel(m.role)}${m.needs_update ? ' · needs to update Pass to open team vaults' : ''}`} bad={m.verified === false} />
              {STATUS[m.status] ? <span className="badge">{STATUS[m.status]}</span> : null}
              <ChevronRight size={18} className="muted" />
            </button>
          ))}
          {!joined.length ? <div className="group-row muted small">Nobody matches “{query.trim()}”.</div> : null}
        </div>
      </section>

      {gone.length ? (
        <section className="section" style={{ gap: 6 }}>
          <h2 className="group-title" style={{ margin: '0 4px' }}>Deleted accounts</h2>
          <div className="group">
            {gone.map((id) => (
              <div key={id} className="group-row">
                <span className="grow"><span style={{ display: 'block', fontWeight: 600 }}>Deleted account</span><span className="muted small mono">{id}</span></span>
                <Button variant="secondary" size="sm" working={busy === id} onClick={() => act(id, 'Cleared', () => store.removeFromOrg(org.id, id))}>Clear</Button>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {invites.some((i) => shown(i.email)) ? (
        <section className="section" style={{ gap: 6 }}>
          <h2 className="group-title" style={{ margin: '0 4px' }}>Invitations</h2>
          <div className="group">
            {invites.filter((i) => shown(i.email)).map((i) => (
              <div key={i.id} className="group-row">
                <PersonName email={i.email} detail={`${orgRoleLabel(i.role)} · ${i.has_pass ? 'uses Pass' : 'no Pass account yet'} · expires ${date(i.expires_at)}`} />
                {manager && mayManage(org.role, i.role) ? <>
                  <Button variant="secondary" size="sm" disabled={busy === i.id} onClick={() => act(i.id, `Sent again to ${i.email}`, () => store.resendOrgInvite(org.id, i.id))}>Resend</Button>
                  <IconButton label={`Cancel invitation for ${i.email}`} disabled={busy === i.id}
                    onClick={() => act(i.id, 'Invitation cancelled', () => store.cancelOrgInvite(org.id, i.id))}><X size={16} /></IconButton>
                </> : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </>}
    {inviting ? <InviteModal org={org} onClose={() => { setInviting(false); void load() }} /> : null}
    {confirming ? <ConfirmModal org={org} member={confirming} onClose={() => setConfirming(null)} onDone={() => { setConfirming(null); void load() }} /> : null}
    {open ? <PersonModal org={org} member={open} manager={manager} onClose={() => setOpenId(null)} onChanged={load} /> : null}
  </>
}

function PersonName({ email, detail, me, bad }: { email: string; detail: string; me?: boolean; bad?: boolean }) {
  return <>
    <span className="avatar" aria-hidden>{email[0]?.toUpperCase()}</span>
    <span className="grow">
      <span className="truncate" style={{ display: 'block', fontWeight: 600 }}>{email}{me ? <span className="muted"> (you)</span> : null}</span>
      <span className={bad ? 'small' : 'muted small'} style={bad ? { color: 'var(--danger)' } : undefined}>{detail}</span>
    </span>
  </>
}

function RoleSelect({ mine, value, onChange, disabled }: { mine: OrgRole; value: OrgRole; onChange: (r: OrgRole) => void; disabled?: boolean }) {
  return (
    <Field label="Role" hint={ROLES.find((r) => r.role === value)?.hint}>
      <select className="select" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as OrgRole)}>
        {ROLES.filter((r) => r.role === value || mayManage(mine, r.role)).map((r) => <option key={r.role} value={r.role}>{r.label}</option>)}
      </select>
    </Field>
  )
}

function InviteModal({ org, onClose }: { org: OrgInfo; onClose: () => void }) {
  const store = useStore()
  const input = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const [role, setRole] = useState<OrgRole>('member')
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<InviteResult | null>(null)
  const { rows, problems } = parseInvites(text, role)

  const send = async () => {
    setWorking(true); setError(null)
    try { setResult(await store.inviteToOrg(org.id, rows)) } catch (e) { setError((e as Error).message) }
    setWorking(false)
  }
  if (result) {
    return (
      <Modal title={`${result.invited.length} invitation${result.invited.length === 1 ? '' : 's'} sent`} onClose={onClose} footer={<Button onClick={onClose}>Done</Button>}>
        <p className="muted">They have 14 days to accept. You’ll see them here when they do, to confirm them.</p>
        {result.skipped.length ? (
          <div className="section" style={{ gap: 6 }}>
            <div className="group-title" style={{ margin: '0 4px' }}>Not invited</div>
            <div className="group">{result.skipped.map((s) => (
              <div key={s.email + s.reason} className="group-row"><span className="grow truncate">{s.email}</span><span className="muted small">{s.reason}</span></div>
            ))}</div>
          </div>
        ) : null}
      </Modal>
    )
  }
  return (
    <Modal title={`Invite People to ${org.name}`} onClose={onClose} dismissable={!working} footer={<>
      <Button variant="secondary" onClick={onClose} disabled={working}>Cancel</Button>
      <Button onClick={send} working={working} disabled={!rows.length}>{rows.length > 1 ? `Invite ${rows.length} People` : 'Invite'}</Button>
    </>}>
      <Field label="Email addresses" hint="One on each line. Add a role after a comma, or leave it out to use the one below.">
        <textarea className="textarea" rows={5} value={text} onChange={(e) => setText(e.target.value)} autoFocus spellCheck={false} disabled={working}
          placeholder={'priya@example.com\nsam@example.com, admin'} />
      </Field>
      <div className="row">
        <Button variant="secondary" size="sm" onClick={() => input.current?.click()} disabled={working}><FileUp size={15} />Choose CSV File</Button>
        <span className="muted small">Uses the email and role columns.</span>
        <input ref={input} type="file" accept=".csv,.txt,text/csv,text/plain" hidden aria-label="CSV file" onChange={async (e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file && file.size > 1_000_000) setError('That file is too large for a list of people.')
          else if (file) { setText(await file.text()); setError(null) }
        }} />
      </div>
      <RoleSelect mine={org.role} value={role} onChange={setRole} disabled={working} />
      {problems.length ? (
        <div className="notice"><AlertTriangle size={18} /><span>{problems.length} line{problems.length === 1 ? '' : 's'} will be skipped:
          {problems.slice(0, 5).map((p) => <span key={p.line} style={{ display: 'block' }}>Line {p.line}: {p.reason} <span className="muted">({p.text})</span></span>)}
          {problems.length > 5 ? <span style={{ display: 'block' }}>and {problems.length - 5} more</span> : null}</span></div>
      ) : null}
      <ErrorText>{error}</ErrorText>
    </Modal>
  )
}

/** The moment someone's keys become trusted by the whole organisation, so their fingerprint is shown first. */
function ConfirmModal({ org, member, onClose, onDone }: { org: OrgInfo; member: OrgMemberView; onClose: () => void; onDone: () => void }) {
  const store = useStore()
  const toast = useToast()
  const [person, setPerson] = useState<Person | null>(null)
  const [role, setRole] = useState<OrgRole>(member.role)
  const [checked, setChecked] = useState(false)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { store.orgPersonKeys(member.user_id).then(setPerson).catch((e: Error) => setError(e.message)) }, [store, member.user_id])
  const { run, gate } = usePasswordGate()
  const again = member.new_keys || (!!person && store.replacesKey(org.id, person))
  const changed = again || person?.keyStatus === 'changed'
  const confirm = async () => {
    setWorking(true); setError(null)
    try {
      const missed = await run(() => store.confirmOrgMember(org.id, person!, role, checked))
      toast(missed.length ? `${member.email} confirmed. Ask a manager to add them to ${missed.join(', ')}.` : `${member.email} confirmed`)
      onDone()
    }
    catch (e) { setError((e as Error).message); setWorking(false) }
  }
  return <>
    {gate}
    <Modal title={`Confirm ${member.email}`} onClose={onClose} dismissable={!working} footer={<>
      <Button variant="secondary" onClick={onClose} disabled={working}>Cancel</Button>
      <Button variant={changed ? 'danger' : 'primary'} onClick={confirm} working={working} disabled={!person || (changed && !checked)}>Confirm</Button>
    </>}>
      {changed
        ? again ? <Danger><b>They started again with new keys.</b> They lost their password and recovery key. Someone who got into their email and VaultSpec account could do the same, so compare the fingerprint with them, on a call or in person, before you confirm. Then they get back the work vaults they had.</Danger>
        : <Danger><b>Their key is different from the one this device saw before.</b> That happens when someone resets their account, but it’s also what an attack would look like. Compare the fingerprint with them before you confirm.</Danger>
        : <div className="notice info"><Info size={18} /><span>Once you confirm, everyone at {org.name} trusts this key. Compare the fingerprint with them on a call or in person: they’ll find theirs in Settings, under Key fingerprint.</span></div>}
      <div>
        <span className="label">Their fingerprint</span>
        {person ? <code className="mono" style={{ fontSize: 15, letterSpacing: '0.04em', lineHeight: 1.6 }}>{person.fingerprint}</code> : error ? null : <Spinner />}
      </div>
      <RoleSelect mine={org.role} value={role} onChange={setRole} disabled={working} />
      {changed ? (
        <div className="group"><div className="group-row">
          <span className="grow" style={{ fontWeight: 600 }}>I compared fingerprints with them and they match</span>
          <Toggle checked={checked} onChange={setChecked} label="I compared fingerprints with them and they match" />
        </div></div>
      ) : null}
      <ErrorText>{error}</ErrorText>
    </Modal>
  </>
}

function PersonModal({ org, member, manager, onClose, onChanged }:
  { org: OrgInfo; member: OrgMemberView; manager: boolean; onClose: () => void; onChanged: () => Promise<void> }) {
  const store = useStore()
  const toast = useToast()
  const [role, setRole] = useState<OrgRole>(member.role)
  const [print, setPrint] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [asking, setAsking] = useState<'suspend' | 'remove' | 'offboard' | 'sign-out' | 'owner' | null>(null)
  useEffect(() => { store.orgPersonKeys(member.user_id).then((p) => setPrint(p.fingerprint)).catch(() => {}) }, [store, member.user_id])
  const { run, gate } = usePasswordGate()
  const manages = manager && mayManage(org.role, member.role)
  const suspended = member.status === 'suspended'

  const saveRole = async () => {
    setWorking(true); setError(null)
    try { await run(() => store.changeOrgRole(org.id, member.user_id, role)); toast(`${member.email}: ${orgRoleLabel(role)}`); await onChanged(); onClose() }
    catch (e) { setError((e as Error).message); setWorking(false) }
  }
  const act = async (action: 'suspend' | 'unsuspend' | 'sign-out', done: string) => {
    await store.orgMemberAction(org.id, member.user_id, action)
    toast(done)
    await onChanged()
  }

  if (gate) return gate
  if (asking === 'offboard') return <Offboard org={org} person={{ userId: member.user_id, email: member.email }} departure={null} onClose={() => { onClose(); void onChanged() }} />
  if (asking === 'owner') return <Confirm title={`Make ${member.email} an owner?`} action="Make Owner" onClose={() => setAsking(null)} onConfirm={saveRole}
    message={<>Owners manage everyone, including you, and can open every vault in {org.name} with the recovery key.</>} />
  if (asking === 'suspend') return <Confirm title={`Suspend ${member.email}?`} danger action="Suspend" onClose={() => setAsking(null)} onConfirm={() => act('suspend', `${member.email} suspended`)}
    message={<>Work vaults disappear from their devices on the next sync, and come back if you lift the suspension. Their personal vaults aren’t affected.</>} />
  if (asking === 'sign-out') return <Confirm title={`Sign ${member.email} out everywhere?`} danger action="Sign Out" onClose={() => setAsking(null)} onConfirm={() => act('sign-out', `${member.email} signed out`)}
    message="Every device signed in to VaultSpec Pass is signed out, for example after a laptop is lost. They can sign in again." />
  if (asking === 'remove') return <Confirm title={`Leave ${org.name}?`} danger action="Leave" onClose={() => setAsking(null)}
    onConfirm={async () => { await store.removeFromOrg(org.id, member.user_id); toast(`You left ${org.name}`); onClose() }}
    message={<>Work vaults, including your private work vault, are removed from your devices. What’s in them stays with {org.name}.</>} />

  return (
    <Modal title={member.email} onClose={onClose} dismissable={!working} footer={<>
      <Button variant="secondary" onClick={onClose} disabled={working}>{role !== member.role ? 'Cancel' : 'Close'}</Button>
      {role !== member.role ? <Button working={working} onClick={() => role === 'owner' ? setAsking('owner') : void saveRole()}>Save Role</Button> : null}
    </>}>
      {member.verified === false ? <Danger><b>Their keys don’t match the ones {org.name} confirmed.</b> Don’t share with them until you’ve checked with them. Remove them if you can’t reach them.</Danger> : null}
      {suspended ? <div className="notice"><AlertTriangle size={18} /><span>Suspended{member.suspended_at ? ` since ${date(member.suspended_at)}` : ''}. They can’t open work vaults.</span></div> : null}
      {manages ? <RoleSelect mine={org.role} value={role} onChange={setRole} disabled={working} />
        : <div><span className="label">Role</span>{orgRoleLabel(member.role)}</div>}
      <div><span className="label">Fingerprint</span>{print ? <code className="mono small">{print}</code> : <span className="muted small">…</span>}</div>
      {member.needs_update ? <div className="notice"><AlertTriangle size={18} /><span>They use an older version of VaultSpec Pass on at least one device. Vaults shared through a team don’t show there until they update.</span></div> : null}
      {member.status === 'active' ? <PersonAccessList org={org} userId={member.user_id} /> : null}
      <p className="muted small">Joined {date(member.confirmed_at ?? member.joined_at)}</p>
      <ErrorText>{error}</ErrorText>
      {(manages && !member.isMe) || (member.isMe && !org.frozen) ? (
        <div className="group">
          {manages && !member.isMe ? <>
            <button className="group-row" onClick={() => setAsking('sign-out')}>Sign out of Pass on all devices</button>
            {suspended
              ? <button className="group-row" onClick={() => { void act('unsuspend', `${member.email} can use work vaults again`).catch((e: Error) => setError(e.message)) }}>Lift suspension</button>
              : <button className="group-row" onClick={() => setAsking('suspend')}>Suspend</button>}
          </> : null}
          <button className="group-row" style={{ color: 'var(--danger)' }} onClick={() => setAsking(member.isMe ? 'remove' : 'offboard')}>{member.isMe ? `Leave ${org.name}` : 'They’re leaving…'}</button>
        </div>
      ) : null}
    </Modal>
  )
}

// ─── Settings ────────────────────────────────────────────────────────────────

function OrgSettings({ org }: { org: OrgInfo }) {
  const store = useStore()
  const toast = useToast()
  const [name, setName] = useState(org.name)
  const [logo, setLogo] = useState(org.logo)
  const [domain, setDomain] = useState('')
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const locked = org.frozen || working
  const save = async (change: Parameters<typeof store.updateOrg>[1], done: string) => {
    setWorking(true); setError(null)
    try { await store.updateOrg(org.id, change); toast(done) } catch (e) { setError((e as Error).message) }
    setWorking(false)
  }
  const addDomain = () => {
    const clean = cleanDomain(domain)
    if (!clean) return setError('Enter a domain like acme.com.')
    if (!org.domains.includes(clean)) void save({ domains: [...org.domains, clean] }, `${clean} added`)
    setDomain('')
  }
  return <>
    <form className="card section" style={{ padding: 20, gap: 18 }} onSubmit={(e) => { e.preventDefault(); void save({ name: name.trim(), ...(logo !== org.logo ? { logo } : {}) }, 'Saved') }}>
      <Field label="Name"><input className="input" value={name} maxLength={80} disabled={locked} onChange={(e) => setName(e.target.value)} /></Field>
      <LogoField name={name} logo={logo} onChange={setLogo} />
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <Button working={working} disabled={locked || !name.trim() || (name.trim() === org.name && logo === org.logo)}>Save</Button>
      </div>
    </form>
    <section className="section">
      <div style={{ padding: '0 4px' }}>
        <h2 style={{ fontSize: 16 }}>Work sites</h2>
        <p className="muted small">When someone saves a login for one of these domains, Pass suggests a work vault.</p>
      </div>
      <div className="group">
        {org.domains.map((d) => (
          <div key={d} className="group-row">
            <span className="ico"><Globe size={17} /></span><span className="grow truncate">{d}</span>
            <IconButton label={`Remove ${d}`} disabled={locked} onClick={() => save({ domains: org.domains.filter((x) => x !== d) }, `${d} removed`)}><X size={16} /></IconButton>
          </div>
        ))}
        <form className="group-row" onSubmit={(e) => { e.preventDefault(); addDomain() }}>
          <input className="input grow" style={{ height: 38 }} value={domain} placeholder="acme.com" aria-label="Work domain" disabled={locked} onChange={(e) => { setDomain(e.target.value); setError(null) }} />
          <Button size="sm" variant="secondary" disabled={locked || !domain.trim()}><Plus size={15} />Add</Button>
        </form>
      </div>
    </section>
    <ErrorText>{error}</ErrorText>
    {org.role === 'owner' ? <DeleteOrg org={org} /> : null}
  </>
}
