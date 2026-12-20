/**
 * A vault's sharing screen (business plan B1): members, roles, invitations, fingerprints, leaving.
 * The crypto and calls live in PassStore (lib/store.ts) and lib/sharing.ts.
 */
import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, BadgeCheck, Info, Mail, ShieldAlert, UserPlus, X } from 'lucide-react'
import type { MemberRole, RemoteInvite } from '../lib/api'
import type { Person } from '../lib/sharing'
import { useStore } from '../lib/store'
import type { Members, MemberView, OrgMemberView, VaultInfo } from '../lib/store'
import { Button, Confirm, ErrorText, Field, IconButton, Modal, Spinner, Toggle, useToast } from '../ui/kit'
import { VaultBadge } from '../ui/itemIcons'

const ROLES: { role: MemberRole; label: string; hint: string }[] = [
  { role: 'viewer', label: 'Can view', hint: 'Sees and copies items' },
  { role: 'editor', label: 'Can edit', hint: 'Also adds, changes and deletes items' },
  { role: 'admin', label: 'Admin', hint: 'Also shares the vault and manages people' },
]
const roleName = (role: string) => role === 'owner' ? 'Owner' : ROLES.find((r) => r.role === role)?.label ?? role

function RolePicker({ value, onChange, disabled }: { value: MemberRole; onChange: (r: MemberRole) => void; disabled?: boolean }) {
  return (
    <select className="select" value={value} disabled={disabled} aria-label="Role" onChange={(e) => onChange(e.target.value as MemberRole)}>
      {ROLES.map((r) => <option key={r.role} value={r.role}>{r.label}</option>)}
    </select>
  )
}

function Fingerprint({ value, label }: { value: string; label: string }) {
  return (
    <div>
      <span className="label">{label}</span>
      <code className="mono" style={{ display: 'block', fontSize: 15, letterSpacing: '0.04em', lineHeight: 1.6, wordSpacing: '0.2em' }}>{value}</code>
    </div>
  )
}

function GrantLine({ status, by }: { status: MemberView['grant']; by: string | null }) {
  if (status === 'owner') return null
  const who = by ? ` by ${by}` : ''
  if (status === 'verified') return <span className="muted small" style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}><BadgeCheck size={13} style={{ color: 'var(--accent-text)' }} />Added{who} · signed</span>
  if (status === 'failed') return <span className="small" style={{ color: 'var(--danger)', display: 'inline-flex', gap: 4, alignItems: 'center' }}><ShieldAlert size={13} />Added{who} · signature doesn’t match</span>
  return <span className="muted small">Added{who} · not signed</span>
}

/** Confirming a person before sharing: their fingerprint, ours, and what to do if their key changed. */
function ConfirmPerson({ vault, person, role, onRole, onDone, onBack }:
  { vault: VaultInfo; person: Person; role: MemberRole; onRole: (r: MemberRole) => void; onDone: () => void; onBack: () => void }) {
  const store = useStore()
  const toast = useToast()
  const [checked, setChecked] = useState(false)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const changed = person.keyStatus === 'changed'
  const share = async () => {
    setWorking(true); setError(null)
    try {
      await store.share(vault, person, role, checked)
      toast(`Shared with ${person.email}`)
      onDone()
    } catch (e) { setError((e as Error).message); setWorking(false) }
  }
  return (
    <Modal title={`Share “${vault.name}”`} onClose={onBack} dismissable={!working} footer={<>
      <Button variant="secondary" onClick={onBack} disabled={working}>Back</Button>
      <Button variant={changed ? 'danger' : 'primary'} onClick={share} working={working} disabled={changed && !checked}>Share</Button>
    </>}>
      <div>
        <div style={{ fontWeight: 600 }}>{person.email}</div>
        <span className="muted small">{person.keyStatus === 'same' ? 'Same key as last time' : person.keyStatus === 'new' ? 'First time sharing with them from this device' : 'Their key has changed'}</span>
      </div>
      {changed ? (
        <div className="notice" style={{ borderColor: 'color-mix(in srgb, var(--danger) 45%, var(--outline))' }}>
          <ShieldAlert size={18} style={{ color: 'var(--danger)' }} />
          <span><b>Their key is different from the one this device saw before.</b> That happens when someone resets their account, but it’s also what an attack would look like. Call them, or meet, and compare the fingerprint below before you share.</span>
        </div>
      ) : person.keyStatus === 'new' ? (
        <div className="notice info"><Info size={18} /><span>For vaults that matter, compare fingerprints with them on a call or in person. If they match, nobody in between, VaultSpec included, can read what you share.</span></div>
      ) : null}
      <Fingerprint label="Their fingerprint" value={person.fingerprint} />
      <Fingerprint label="Your fingerprint" value={store.myFingerprint} />
      <Field label="Role" hint={ROLES.find((r) => r.role === role)?.hint}><RolePicker value={role} onChange={onRole} disabled={working} /></Field>
      {changed ? (
        <div className="group"><div className="group-row">
          <span className="grow" style={{ fontWeight: 600 }}>I compared fingerprints with them and they match</span>
          <Toggle checked={checked} onChange={setChecked} label="I compared fingerprints with them and they match" />
        </div></div>
      ) : null}
      <ErrorText>{error}</ErrorText>
    </Modal>
  )
}

/** Organisation vaults are shared only inside it, and its signed record already says whose key is whose. */
function AddColleague({ vault, present, onDone, onBack }: { vault: VaultInfo; present: string[]; onDone: () => void; onBack: () => void }) {
  const store = useStore()
  const toast = useToast()
  const org = store.org(vault.orgId!)
  const [people, setPeople] = useState<OrgMemberView[] | null>(null)
  const [chosen, setChosen] = useState('')
  const [role, setRole] = useState<MemberRole>('editor')
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    store.orgPeople(vault.orgId!).then((p) => setPeople(p.filter((m) => m.status === 'active' && !m.isMe && !present.includes(m.user_id))))
      .catch((e: Error) => setError(e.message))
  }, [store, vault.orgId]) // eslint-disable-line react-hooks/exhaustive-deps
  const share = async () => {
    setWorking(true); setError(null)
    try { const to = await store.orgPersonKeys(chosen); await store.share(vault, to, role); toast(`Shared with ${to.email}`); onDone() }
    catch (e) { setError((e as Error).message); setWorking(false) }
  }
  return (
    <Modal title="Add a Person" onClose={onBack} dismissable={!working} footer={<>
      <Button variant="secondary" onClick={onBack} disabled={working}>Cancel</Button>
      <Button onClick={share} working={working} disabled={!chosen}>Share</Button>
    </>}>
      {people && !people.length ? <p className="muted">Everyone at {org?.name} already has this vault. Invite more people in the admin panel.</p> : (
        <Field label={`Someone at ${org?.name ?? 'your organisation'}`}>
          <select className="select" value={chosen} disabled={!people || working} onChange={(e) => setChosen(e.target.value)}>
            <option value="" disabled>{people ? 'Choose a person' : 'Loading…'}</option>
            {people?.map((m) => <option key={m.user_id} value={m.user_id}>{m.email}</option>)}
          </select>
        </Field>
      )}
      <Field label="Role" hint={ROLES.find((r) => r.role === role)?.hint}><RolePicker value={role} onChange={setRole} disabled={working} /></Field>
      <ErrorText>{error}</ErrorText>
    </Modal>
  )
}

function AddPerson({ vault, onDone, onBack }: { vault: VaultInfo; onDone: () => void; onBack: () => void }) {
  const store = useStore()
  const toast = useToast()
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<MemberRole>('editor')
  const [found, setFound] = useState<Person | null>(null)
  const [noAccount, setNoAccount] = useState(false)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())

  const find = async () => {
    setWorking(true); setError(null); setNoAccount(false)
    try {
      const p = await store.findPerson(email)
      if (p) setFound(p); else setNoAccount(true)
    } catch (e) { setError((e as Error).message) }
    setWorking(false)
  }
  const invite = async () => {
    setWorking(true); setError(null)
    try {
      await store.invite(vault, email, role)
      toast(`Invitation sent to ${email.trim()}`)
      onDone()
    } catch (e) { setError((e as Error).message); setWorking(false) }
  }

  if (found) return <ConfirmPerson vault={vault} person={found} role={role} onRole={setRole} onDone={onDone} onBack={() => setFound(null)} />
  return (
    <Modal title="Add a Person" onClose={onBack} dismissable={!working} footer={<>
      <Button variant="secondary" onClick={onBack} disabled={working}>Cancel</Button>
      {noAccount
        ? <Button onClick={invite} working={working}><Mail size={16} />Send Invitation</Button>
        : <Button onClick={find} working={working} disabled={!valid}>Continue</Button>}
    </>}>
      <Field label="Email">
        <input className="input" type="email" autoComplete="off" value={email} autoFocus placeholder="name@example.com"
          onChange={(e) => { setEmail(e.target.value); setNoAccount(false) }}
          onKeyDown={(e) => { if (e.key === 'Enter' && valid && !noAccount) void find() }} />
      </Field>
      <Field label="Role" hint={ROLES.find((r) => r.role === role)?.hint}><RolePicker value={role} onChange={setRole} disabled={working} /></Field>
      {noAccount ? (
        <div className="notice info"><Mail size={18} /><span>{email.trim()} doesn’t use VaultSpec Pass yet. We’ll email them an invitation. Once they set up Pass, this vault shows them here, ready for you to compare fingerprints and share.</span></div>
      ) : null}
      <ErrorText>{error}</ErrorText>
    </Modal>
  )
}

export function SharingModal({ vault, onClose }: { vault: VaultInfo; onClose: () => void }) {
  const store = useStore()
  const toast = useToast()
  const [data, setData] = useState<Members | null>(null)
  const [mine, setMine] = useState<Awaited<ReturnType<typeof store.myGrant>> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [confirming, setConfirming] = useState<{ person: Person; role: MemberRole } | null>(null)
  const [removing, setRemoving] = useState<MemberView | null>(null)
  const [removed, setRemoved] = useState<string | null>(null)
  const [leaving, setLeaving] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [showPrint, setShowPrint] = useState<string | null>(null)

  const load = useCallback(async () => {
    try { setData(await store.members(vault)); setError(null) } catch (e) { setError((e as Error).message) }
  }, [store, vault])
  useEffect(() => { void load() }, [load])
  useEffect(() => { if (!vault.isOwner) store.myGrant(vault).then(setMine).catch(() => {}) }, [store, vault])
  // Removed from the vault meanwhile (on another device, or by an admin)
  const current = store.vault(vault.id)
  useEffect(() => { if (!current) onClose() }, [current, onClose])

  const changeRole = async (m: MemberView, role: MemberRole) => {
    setBusy(m.userId)
    try { await store.changeRole(vault, m, role); toast(`${m.email} is now “${roleName(role)}”`); await load() }
    catch (e) { setError((e as Error).message) }
    setBusy(null)
  }
  const cancelInvite = async (i: RemoteInvite) => {
    setBusy(i.id)
    try { await store.cancelInvite(vault, i); await load() } catch (e) { setError((e as Error).message) }
    setBusy(null)
  }
  const shareInvited = async (i: RemoteInvite) => {
    setBusy(i.id)
    try { setConfirming({ person: await store.invitedPerson(i), role: i.role }) } catch (e) { setError((e as Error).message) }
    setBusy(null)
  }

  if (adding && vault.orgId) return <AddColleague vault={vault} present={data?.members.map((m) => m.userId) ?? []} onBack={() => setAdding(false)} onDone={() => { setAdding(false); void load() }} />
  if (adding) return <AddPerson vault={vault} onBack={() => setAdding(false)} onDone={() => { setAdding(false); void load() }} />
  if (confirming) {
    return <ConfirmPerson vault={vault} person={confirming.person} role={confirming.role}
      onRole={(role) => setConfirming({ ...confirming, role })} onBack={() => setConfirming(null)}
      onDone={() => { setConfirming(null); void load() }} />
  }
  if (removing) {
    return (
      <Confirm title={`Remove ${removing.email}?`} danger action="Remove"
        message={<>They lose access straight away, and their apps delete their copy of “{vault.name}” the next time they sync. They may have copied passwords they could see, so change the ones that matter.</>}
        onClose={() => setRemoving(null)}
        onConfirm={async () => {
          await store.removeMember(vault, removing)
          setRemoved(removing.email); setRemoving(null); await load()
        }} />
    )
  }
  if (leaving) {
    return (
      <Confirm title={`Leave “${vault.name}”?`} danger action="Leave Vault"
        message="It’s removed from all your devices. To get it back, someone who manages it has to share it with you again."
        onClose={() => setLeaving(false)}
        onConfirm={async () => { await store.leave(vault); toast('You left the vault'); onClose() }} />
    )
  }

  const pending = data?.invites ?? []
  return (
    <Modal title="Sharing" onClose={onClose}>
      <div className="row" style={{ gap: 12 }}>
        <VaultBadge icon={vault.icon} size={36} selected />
        <span className="grow">
          <span style={{ display: 'block', fontWeight: 600 }}>{vault.name}</span>
          <span className="muted small">You’re {vault.isOwner ? 'the owner' : `“${roleName(vault.role)}”`}{vault.role === 'viewer' ? '. You can view and copy, not edit.' : ''}</span>
        </span>
      </div>

      {mine && mine.status === 'failed' ? (
        <div className="notice" style={{ borderColor: 'color-mix(in srgb, var(--danger) 45%, var(--outline))' }}>
          <ShieldAlert size={18} style={{ color: 'var(--danger)' }} />
          <span><b>The signature on your access doesn’t match.</b> Don’t trust what’s in this vault until you’ve checked with {mine.by?.email ?? 'whoever shared it'}. You can leave it below.</span>
        </div>
      ) : mine?.by && mine.by.userId !== store.account?.user_id ? (
        <div className="notice info"><Info size={18} /><span>Shared with you by {mine.by.email}{mine.status === 'verified' ? ', signed with their key.' : '. Their app didn’t sign it, so it can’t be checked yet.'} Their fingerprint: <code className="mono">{mine.by.fingerprint}</code></span></div>
      ) : null}

      {removed ? (
        <div className="notice"><AlertTriangle size={18} /><span>{removed} no longer has access. Change the passwords in this vault that they knew, starting with the most important.</span>
          <IconButton label="Dismiss" onClick={() => setRemoved(null)}><X size={16} /></IconButton></div>
      ) : null}

      <div className="group">
        {!data ? <div className="group-row" style={{ justifyContent: 'center' }}>{error ? null : <Spinner />}</div> : data.members.map((m) => {
          const manageable = vault.canShare && !m.isMe && m.role !== 'owner'
          return (
            <div key={m.userId} className="group-row" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <span className="grow" style={{ minWidth: 180 }}>
                <span style={{ display: 'block', fontWeight: 600 }}>{m.email}{m.isMe ? <span className="muted"> (you)</span> : null}</span>
                <GrantLine status={m.grant} by={m.addedByEmail} />
                {m.person?.keyStatus === 'changed' ? <span className="small" style={{ display: 'block', color: 'var(--warning)' }}>Key changed since you last shared with them</span> : null}
                {showPrint === m.userId && m.person ? <code className="mono small" style={{ display: 'block', marginTop: 4 }}>{m.person.fingerprint}</code> : null}
              </span>
              <span className="row" style={{ gap: 6 }}>
                {m.person && !m.isMe ? <Button variant="secondary" size="sm" onClick={() => setShowPrint(showPrint === m.userId ? null : m.userId)}>{showPrint === m.userId ? 'Hide' : 'Fingerprint'}</Button> : null}
                {manageable
                  ? <RolePicker value={m.role as MemberRole} disabled={busy === m.userId} onChange={(r) => changeRole(m, r)} />
                  : <span className="badge">{roleName(m.role)}</span>}
                {manageable ? <IconButton label={`Remove ${m.email}`} onClick={() => setRemoving(m)}><X size={16} /></IconButton> : null}
              </span>
            </div>
          )
        })}
        {vault.canShare ? <button className="add-row" onClick={() => setAdding(true)}><span className="plus"><UserPlus size={15} /></span>Add a Person</button> : null}
      </div>

      {vault.canShare && pending.length ? (
        <div className="section" style={{ gap: 6 }}>
          <div className="group-title" style={{ margin: '4px 4px 0' }}>Invitations</div>
          <div className="group">
            {pending.map((i) => (
              <div key={i.id} className="group-row">
                <span className="grow">
                  <span style={{ display: 'block', fontWeight: 600 }}>{i.email}</span>
                  <span className="muted small">{roleName(i.role)} · {i.user_id ? 'Has set up Pass, ready to share' : `Waiting · expires ${new Date(i.expires_at).toLocaleDateString()}`}</span>
                </span>
                {i.user_id ? <Button size="sm" onClick={() => shareInvited(i)} working={busy === i.id}>Share</Button> : null}
                <IconButton label={`Cancel invitation for ${i.email}`} onClick={() => cancelInvite(i)} disabled={busy === i.id}><X size={16} /></IconButton>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <ErrorText>{error}</ErrorText>
      {vault.canLeave ? <Button variant="danger" onClick={() => setLeaving(true)} style={{ alignSelf: 'flex-start' }}>Leave Vault</Button> : null}
    </Modal>
  )
}
