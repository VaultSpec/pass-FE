/** Invitations to organisations (business plan B2): from the emailed link, or waiting in the app. */
import { useState } from 'react'
import { Building2, EyeOff, History, Info, KeyRound, ShieldCheck } from 'lucide-react'
import type { MyOrgInvite } from '../lib/api'
import { orgRoleLabel } from '../lib/orgs'
import { withheldText } from '../lib/recovery'
import { isReadOnly, longDate } from '../lib/billing'
import { seesBilling } from '../lib/orgs'
import { navigate } from './Home'
import { useStore } from '../lib/store'
import { Button, Confirm, ErrorText, Modal, Spinner } from '../ui/kit'
import { OrgBadge } from './Admin'

export interface InviteLink { invite: string; log: string | null }

/** `#/join/<invite id>/<log hash>`, which main.tsx makes from the emailed `/join?invite=…&log=…`. */
export function readInviteLink(hash: string): InviteLink | null {
  const m = hash.match(/^#\/join\/([0-9a-f-]{36})(?:\/([0-9a-f]{64}))?$/i)
  return m ? { invite: m[1].toLowerCase(), log: m[2]?.toLowerCase() ?? null } : null
}

export function JoinModal({ link, onClose }: { link: InviteLink; onClose: () => void }) {
  const store = useStore()
  const [accepted, setAccepted] = useState<MyOrgInvite | null>(null)
  const [declining, setDeclining] = useState(false)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const invite = accepted ?? store.orgInvites.find((i) => i.id === link.invite)

  if (!invite) {
    return (
      <Modal title="Invitation" onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
        {store.syncing ? <div className="empty"><Spinner /></div>
          : <p className="muted">There’s no open invitation here for <b style={{ color: 'var(--text)' }}>{store.email}</b>. It may have expired, been cancelled or already been accepted, or it was sent to another email address.</p>}
      </Modal>
    )
  }
  if (accepted) {
    return (
      <Modal title={`You’ve accepted`} onClose={onClose} footer={<Button onClick={onClose}>Done</Button>}>
        <div className="row"><OrgBadge name={invite.org_name} logo={invite.logo} size={44} /><b className="grow">{invite.org_name}</b></div>
        <p className="muted">Someone at {invite.org_name} now confirms you. They may ask you to read out your fingerprint:</p>
        <code className="mono" style={{ fontSize: 15, letterSpacing: '0.04em', lineHeight: 1.6 }}>{store.fingerprint}</code>
        <p className="muted">Your work vaults appear here once they have. We’ll email you too.</p>
      </Modal>
    )
  }
  if (declining) {
    return <Confirm title={`Decline ${invite.org_name}’s invitation?`} danger action="Decline" onClose={() => setDeclining(false)}
      message="To join later, you’ll need a new one." onConfirm={async () => { await store.declineOrgInvite(invite); onClose() }} />
  }
  const accept = async () => {
    setWorking(true); setError(null)
    try { await store.acceptOrgInvite(invite, link.log ?? undefined); setAccepted(invite) } catch (e) { setError((e as Error).message) }
    setWorking(false)
  }
  return (
    <Modal title={`Join ${invite.org_name}?`} onClose={onClose} dismissable={!working} footer={<>
      <Button variant="danger" onClick={() => setDeclining(true)} disabled={working} style={{ marginRight: 'auto' }}>Decline</Button>
      <Button variant="secondary" onClick={onClose} disabled={working}>Later</Button>
      <Button onClick={accept} working={working}><ShieldCheck size={17} />Accept</Button>
    </>}>
      <div className="row">
        <OrgBadge name={invite.org_name} logo={invite.logo} size={44} />
        <span className="grow"><span style={{ display: 'block', fontWeight: 600 }}>{invite.org_name}</span>
          <span className="muted small">Invited by {invite.invited_by} as {orgRoleLabel(invite.role)}</span></span>
      </div>
      <div className="group">
        <div className="group-row"><span className="ico"><Building2 size={17} /></span><span className="grow">You get a private work vault. Colleagues can’t see it, but {invite.org_name}’s owners can open it with the recovery key, for example if you leave.</span></div>
        <div className="group-row"><span className="ico"><EyeOff size={17} /></span><span className="grow">Your personal vaults stay yours. {invite.org_name} can’t open or see them unless you share them.</span></div>
        <div className="group-row"><span className="ico"><KeyRound size={17} /></span><span className="grow">Its admins can sign you out of VaultSpec Pass on all your devices, for example if one is lost.</span></div>
        <div className="group-row"><span className="ico"><History size={17} /></span><span className="grow">Its owners, admins and auditors can see when you sign in, and when you open, copy, use or export something from a work vault.</span></div>
      </div>
      <ErrorText>{error}</ErrorText>
    </Modal>
  )
}

/** Shown above the vault: an invitation to answer, or what you're waiting for. */
export function OrgNotices({ onJoin }: { onJoin: (link: InviteLink) => void }) {
  const store = useStore()
  const invite = store.orgInvites[0]
  const waiting = store.orgs.find((o) => o.status === 'waiting'), suspended = store.orgs.find((o) => o.status === 'suspended')
  const problem = store.orgs.find((o) => o.problem), held = store.orgs.find((o) => o.withheld?.length)
  const unpaid = store.orgs.find((o) => o.status === 'active' && isReadOnly(o))
  const ending = store.orgs.find((o) => o.status === 'active' && o.delete_at)
  if (!invite && !waiting && !suspended && !problem && !held && !unpaid && !ending) return null
  return (
    <div style={{ padding: '0 12px 8px', display: 'grid', gap: 8 }}>
      {invite ? (
        <div className="notice info" style={{ padding: 12 }}>
          <OrgBadge name={invite.org_name} logo={invite.logo} size={28} />
          <span className="grow small"><b>{invite.org_name}</b> invited you</span>
          <Button size="sm" onClick={() => onJoin({ invite: invite.id, log: null })}>View</Button>
        </div>
      ) : null}
      {ending ? <div className="notice small" role="status" style={{ padding: 12, flexWrap: 'wrap' }}><Info size={16} /><span style={{ flex: '1 1 200px' }}>{ending.name} will be deleted on {longDate(ending.delete_at!)}, with all its work vaults. Copy anything you need before then.</span>
        {ending.role === 'owner' ? <Button size="sm" onClick={() => navigate('admin')}>Admin</Button> : null}</div> : null}
      {waiting ? <div className="notice info small" style={{ padding: 12 }}><Info size={16} /><span>Waiting for {waiting.name} to confirm you.</span></div> : null}
      {suspended ? <div className="notice small" style={{ padding: 12 }}><Info size={16} /><span>{suspended.name} suspended your access, so its vaults aren’t shown.</span></div> : null}
      {held ? (
        <div className="notice small" role="status" style={{ padding: 12 }}><Info size={16} /><span className="grow">To open {held.name}’s vaults, {withheldText(held.withheld!)}.</span>
          {held.withheld!.some((w) => w !== 'app') ? <Button size="sm" onClick={() => navigate('settings')}>Settings</Button> : null}</div>
      ) : null}
      {unpaid ? <div className="notice small" role="status" style={{ padding: 12 }}><Info size={16} /><span className="grow">{unpaid.name}’s vaults are read-only until its plan is paid for. You can still open and copy everything.</span>
        {seesBilling(unpaid.role) ? <Button size="sm" onClick={() => navigate('admin')}>Billing</Button> : null}</div> : null}
      {problem ? <div className="notice small" role="alert" style={{ padding: 12 }}><Info size={16} /><span><b>{problem.name}:</b> {problem.problem}</span></div> : null}
    </div>
  )
}
