/** Deleting an organisation: an owner asks, everyone is told, and any owner can stop it for a week. */
import { useState } from 'react'
import { AlertTriangle, Trash2 } from 'lucide-react'
import { longDate } from '../lib/billing'
import { useStore } from '../lib/store'
import type { OrgInfo } from '../lib/store'
import { Button, ErrorText, Field, Modal, useToast } from '../ui/kit'
import { usePasswordGate } from './AdminSecurity'

/** On every tab of the admin panel while the week runs. */
export function DeletionNotice({ org }: { org: OrgInfo }) {
  const store = useStore()
  const toast = useToast()
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!org.delete_at) return null
  const keep = async () => {
    setWorking(true); setError(null)
    try { await store.stopOrgDeletion(org.id); toast(`${org.name} won’t be deleted`) } catch (e) { setError((e as Error).message) }
    setWorking(false)
  }
  return <>
    <div className="notice" role="status" style={{ flexWrap: 'wrap', borderColor: 'color-mix(in srgb, var(--danger) 45%, var(--outline))' }}>
      <AlertTriangle size={18} style={{ color: 'var(--danger)' }} />
      <span style={{ flex: '1 1 220px' }}><b>{org.name} will be deleted on {longDate(org.delete_at)}.</b> Until then everything still works, so copy anything you need. {org.role === 'owner' ? 'Any owner can stop it.' : 'Only an owner can stop it.'}</span>
      {org.role === 'owner' ? <Button size="sm" variant="secondary" onClick={keep} working={working}>Keep Organisation</Button> : null}
    </div>
    <ErrorText>{error}</ErrorText>
  </>
}

/** At the end of Settings, for owners. */
export function DeleteOrg({ org }: { org: OrgInfo }) {
  const [asking, setAsking] = useState(false)
  if (org.delete_at || org.frozen) return null
  return (
    <section className="section">
      <div style={{ padding: '0 4px' }}>
        <h2 style={{ fontSize: 16 }}>Delete organisation</h2>
        <p className="muted small">Erases {org.name} and all its work vaults for everyone, a week after you ask.</p>
      </div>
      <div><Button variant="danger" onClick={() => setAsking(true)}><Trash2 size={16} />Delete Organisation</Button></div>
      {asking ? <DeleteDialog org={org} onClose={() => setAsking(false)} /> : null}
    </section>
  )
}

function DeleteDialog({ org, onClose }: { org: OrgInfo; onClose: () => void }) {
  const store = useStore()
  const toast = useToast()
  const { run, gate } = usePasswordGate()
  const [name, setName] = useState('')
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const right = name.trim() === org.name
  const submit = async () => {
    if (!right || working) return
    setWorking(true); setError(null)
    try {
      await run(() => store.askOrgDeletion(org.id, org.name))
      toast('Everyone has been told by email')
      onClose()
    } catch (e) { setError((e as Error).message); setWorking(false) }
  }
  return <>
    {gate}
    <Modal title={`Delete ${org.name}?`} onClose={onClose} dismissable={!working} footer={<>
      <Button variant="secondary" onClick={onClose} disabled={working}>Cancel</Button>
      <Button variant="danger" onClick={submit} working={working} disabled={!right}>Delete Organisation</Button>
    </>}>
      <p className="muted">In 7 days, these are erased for good. We can’t bring them back.</p>
      <ul className="muted" style={{ margin: '0 0 4px', paddingLeft: 20, display: 'grid', gap: 6 }}>
        <li>Every work vault with its items and files, including everyone’s private work vault</li>
        <li>People, teams, policies and the activity log</li>
      </ul>
      <p className="muted">A paid plan is cancelled now, and nothing more is charged. We keep only the invoices, because the law requires it. Personal vaults and accounts aren’t affected.</p>
      <p className="muted">Everyone gets an email today. Until the 7 days are over, everything still works and any owner can stop it.</p>
      <form onSubmit={(e) => { e.preventDefault(); void submit() }}>
        <Field label={`Type “${org.name}” to confirm`}>
          <input className="input" value={name} maxLength={80} autoFocus autoComplete="off" spellCheck={false} disabled={working} onChange={(e) => setName(e.target.value)} />
        </Field>
      </form>
      <ErrorText>{error}</ErrorText>
    </Modal>
  </>
}
