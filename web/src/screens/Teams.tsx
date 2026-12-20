/** Teams in the admin panel, and what each person can open (business plan B3). The work happens in PassStore. */
import { useCallback, useEffect, useState } from 'react'
import { ChevronRight, KeyRound, Plus, ShieldAlert, UserPlus, Users, X } from 'lucide-react'
import { isManager } from '../lib/orgs'
import { useStore } from '../lib/store'
import type { OrgInfo, OrgMemberView, TeamView } from '../lib/store'
import type { TeamRole } from '../lib/teams'
import { Button, Confirm, ErrorText, Field, IconButton, Modal, Spinner, Toggle, useToast } from '../ui/kit'

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const roleName = (role: string) => ({ viewer: 'Can view', editor: 'Can edit', admin: 'Admin', owner: 'Owner' })[role] ?? role

export function TeamsTab({ org }: { org: OrgInfo }) {
  const store = useStore()
  const [teams, setTeams] = useState<TeamView[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const manager = isManager(org.role) && !org.frozen && !org.problem
  const load = useCallback(async () => {
    try { setTeams(await store.orgTeams(org.id)); setError(null) } catch (e) { setError((e as Error).message) }
  }, [store, org.id])
  useEffect(() => { void load() }, [load, org.log_seq])
  const open = teams?.find((t) => t.id === openId)

  return <>
    <div className="row">
      <span className="grow muted small">Share a vault with a team, and everyone in it can open it. People who join later can too.</span>
      {manager ? <Button size="sm" style={{ height: 40 }} onClick={() => setCreating(true)}><Plus size={16} />Create Team</Button> : null}
    </div>
    <ErrorText>{error}</ErrorText>
    {!teams ? (error ? null : <div className="empty"><Spinner /></div>) : teams.length ? (
      <div className="group">
        {teams.map((t) => (
          <button key={t.id} className="group-row" onClick={() => setOpenId(t.id)}>
            <span className="ico"><Users size={17} /></span>
            <span className="grow">
              <span className="truncate" style={{ display: 'block', fontWeight: 600 }}>{t.name}</span>
              <span className={t.verified ? 'muted small' : 'small'} style={t.verified ? undefined : { color: 'var(--danger)' }}>
                {t.verified ? `${count(t.members.length, 'person', 'people')} · ${count(t.vaults, 'vault', 'vaults')}` : 'Doesn’t match the signed record'}
              </span>
            </span>
            {t.stale ? <span className="badge">Changing its key</span> : t.is_default ? <span className="badge">New people join</span> : null}
            <ChevronRight size={18} className="muted" />
          </button>
        ))}
      </div>
    ) : (
      <div className="card empty" style={{ padding: 32 }}>
        <h3>No teams yet</h3>
        <p style={{ maxWidth: 420 }}>Make one for each group that shares the same logins, like Engineering or Finance.</p>
      </div>
    )}
    {creating ? <CreateTeam org={org} onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); void load().then(() => setOpenId(id)) }} /> : null}
    {open ? <TeamModal org={org} team={open} onClose={() => setOpenId(null)} onChanged={load} /> : null}
  </>
}

function DefaultToggle({ checked, onChange, disabled }: { checked: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <div className="group"><div className="group-row">
      <span className="grow"><span style={{ display: 'block', fontWeight: 600 }}>New people join this team</span>
        <span className="muted small">Everyone you confirm from now on is added to it.</span></span>
      <Toggle checked={checked} onChange={(on) => { if (!disabled) onChange(on) }} label="New people join this team" />
    </div></div>
  )
}

function CreateTeam({ org, onClose, onCreated }: { org: OrgInfo; onClose: () => void; onCreated: (id: string) => void }) {
  const store = useStore()
  const [name, setName] = useState('')
  const [isDefault, setDefault] = useState(false)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const create = async () => {
    setWorking(true); setError(null)
    try { onCreated(await store.createTeam(org.id, name, isDefault)) } catch (e) { setError((e as Error).message); setWorking(false) }
  }
  return (
    <Modal title="Create Team" onClose={onClose} dismissable={!working} footer={<>
      <Button variant="secondary" onClick={onClose} disabled={working}>Cancel</Button>
      <Button onClick={create} working={working} disabled={!name.trim()}>Create</Button>
    </>}>
      <Field label="Name" hint="Everyone in the organisation sees team names, and so does VaultSpec.">
        <input className="input" value={name} maxLength={80} autoFocus placeholder="Engineering" onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && name.trim() && !working) void create() }} />
      </Field>
      <DefaultToggle checked={isDefault} onChange={setDefault} disabled={working} />
      <p className="muted small">You’ll be its first manager. Managers add and remove people.</p>
      <ErrorText>{error}</ErrorText>
    </Modal>
  )
}

function TeamModal({ org, team, onClose, onChanged }: { org: OrgInfo; team: TeamView; onClose: () => void; onChanged: () => Promise<void> }) {
  const store = useStore()
  const toast = useToast()
  const [name, setName] = useState(team.name)
  const [everyone, setEveryone] = useState<OrgMemberView[] | null>(null)
  const [adding, setAdding] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [asking, setAsking] = useState<{ remove: TeamView['members'][number] } | 'delete' | null>(null)
  const admin = isManager(org.role) && !org.frozen && !org.problem, me = store.account?.user_id
  useEffect(() => { if (team.canAdd) store.orgPeople(org.id).then(setEveryone).catch((e: Error) => setError(e.message)) }, [store, org.id, team.canAdd])
  const others = everyone?.filter((p) => p.status === 'active' && !team.members.some((m) => m.user_id === p.user_id))

  const act = async (id: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(id); setError(null)
    try { await fn(); toast(done); await onChanged() } catch (e) { setError((e as Error).message) }
    setBusy(null)
  }
  if (asking === 'delete') return <Confirm title={`Delete ${team.name}?`} danger action="Delete Team" onClose={() => setAsking(null)}
    onConfirm={async () => { await store.removeTeam(org.id, team.id); toast(`${team.name} deleted`); await onChanged(); onClose() }}
    message={<>Its vaults stay, but people who could open them only through this team lose them on their next sync.</>} />
  if (asking) return <Confirm title={asking.remove.user_id === me ? `Leave ${team.name}?` : `Remove ${asking.remove.email}?`} danger
    action={asking.remove.user_id === me ? 'Leave' : 'Remove'} onClose={() => setAsking(null)}
    onConfirm={async () => {
      await store.changeTeamRole(org.id, team.id, asking.remove.user_id, 'none')
      toast(asking.remove.user_id === me ? `You left ${team.name}` : `${asking.remove.email} removed`); setAsking(null); await onChanged()
    }}
    message={<>The team’s vaults close on their next sync unless they’re shared another way, and get new keys. They may have copied passwords they could see, so change the ones that matter.</>} />

  return (
    <Modal title={team.name} onClose={onClose} dismissable={!busy} footer={<>
      <Button variant="secondary" onClick={onClose} disabled={!!busy}>Close</Button>
      {admin && name.trim() && name.trim() !== team.name
        ? <Button working={busy === 'name'} onClick={() => act('name', () => store.updateTeam(org.id, team.id, { name: name.trim() }), 'Renamed')}>Save Name</Button> : null}
    </>}>
      {!team.verified ? (
        <div className="notice" role="alert" style={{ borderColor: 'color-mix(in srgb, var(--danger) 45%, var(--outline))' }}>
          <ShieldAlert size={18} style={{ color: 'var(--danger)' }} /><span><b>This team doesn’t match the signed record.</b> Sync and look again. If it stays, contact VaultSpec support before sharing with it.</span>
        </div>
      ) : team.stale ? (
        <div className="notice info"><KeyRound size={18} /><span>Someone left this team, so it’s getting a new key. That happens the next time one of its managers, or an owner or admin, has Pass open.</span></div>
      ) : null}
      {admin ? <Field label="Name"><input className="input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></Field> : null}
      <div className="group">
        {team.members.map((m) => {
          const mine = m.user_id === me, canRemove = mine || admin || (team.canManage && m.role === 'member')
          return (
            <div key={m.user_id} className="group-row">
              <span className="avatar" aria-hidden>{m.email[0]?.toUpperCase()}</span>
              <span className="grow truncate" style={{ fontWeight: 600 }}>{m.email}{mine ? <span className="muted"> (you)</span> : null}</span>
              {admin ? (
                <select className="select" style={{ width: 130 }} value={m.role} disabled={!!busy} aria-label={`Role of ${m.email} in the team`}
                  onChange={(e) => act(m.user_id, () => store.changeTeamRole(org.id, team.id, m.user_id, e.target.value as TeamRole), 'Role changed')}>
                  <option value="member">Member</option><option value="manager">Manager</option>
                </select>
              ) : <span className="badge">{m.role === 'manager' ? 'Manager' : 'Member'}</span>}
              {canRemove ? <IconButton label={mine ? `Leave ${team.name}` : `Remove ${m.email}`} disabled={!!busy} onClick={() => setAsking({ remove: m })}><X size={16} /></IconButton> : null}
            </div>
          )
        })}
        {!team.members.length ? <div className="group-row muted small">Nobody is in this team.</div> : null}
        {team.canAdd ? (
          <form className="group-row" onSubmit={(e) => { e.preventDefault(); const p = others?.find((x) => x.user_id === adding); if (p) void act('add', () => store.addToTeam(org.id, team.id, p.user_id), `${p.email} added`).then(() => setAdding('')) }}>
            <select className="select grow" value={adding} disabled={!others?.length || !!busy} aria-label="Person to add" onChange={(e) => setAdding(e.target.value)}>
              <option value="" disabled>{!others ? 'Loading…' : others.length ? 'Choose a person to add' : `Everyone at ${org.name} is in this team`}</option>
              {others?.map((p) => <option key={p.user_id} value={p.user_id}>{p.email}</option>)}
            </select>
            <Button size="sm" disabled={!adding} working={busy === 'add'}><UserPlus size={15} />Add</Button>
          </form>
        ) : null}
      </div>
      {team.canManage && !team.canAdd ? <p className="muted small">To add people, you need this team’s key: ask one of its managers or an owner to add you first.</p> : null}
      {admin ? <DefaultToggle checked={team.is_default} disabled={!!busy}
        onChange={(on) => act('default', () => store.updateTeam(org.id, team.id, { is_default: on }), on ? 'New people will join' : 'New people won’t join')} /> : null}
      <ErrorText>{error}</ErrorText>
      {admin ? <Button variant="danger" style={{ alignSelf: 'flex-start' }} disabled={!!busy} onClick={() => setAsking('delete')}>Delete Team</Button> : null}
    </Modal>
  )
}

/** Every work vault someone can open, and whether it's through a team. */
export function PersonAccessList({ org, userId }: { org: OrgInfo; userId: string }) {
  const store = useStore()
  const [list, setList] = useState<Awaited<ReturnType<typeof store.personAccess>> | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { store.personAccess(org.id, userId).then(setList).catch((e: Error) => setError(e.message)) }, [store, org.id, userId])
  if (error) return <ErrorText>{error}</ErrorText>
  const named = list?.filter((a) => a.name).sort((a, b) => a.name!.localeCompare(b.name!)) ?? [], hidden = (list?.length ?? 0) - named.length
  return (
    <div>
      <span className="label">Can open</span>
      {!list ? <Spinner /> : !list.length ? <span className="muted small">No work vaults</span> : (
        <div className="group">
          {named.map((a) => (
            <div key={a.vault_id} className="group-row">
              <span className="grow"><span className="truncate" style={{ display: 'block', fontWeight: 600 }}>{a.name}</span>
                <span className="muted small">{a.routes.map((r) => r.team_id ? `Through ${r.team_name}` : 'Shared directly').join(' · ')}</span></span>
              <span className="badge">{a.kind === 'private' ? 'Private' : roleName(a.role)}</span>
            </div>
          ))}
          {hidden ? <div className="group-row muted small">{named.length ? 'And ' : ''}{count(hidden, 'vault', 'vaults')} you can’t open, so {hidden === 1 ? 'its name is' : 'their names are'} hidden from you.</div> : null}
        </div>
      )}
    </div>
  )
}
