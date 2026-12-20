/** Policies, the recovery key, and people who leave (business plan B4). The work happens in PassStore. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronRight, Download, Info, KeyRound, ShieldCheck, X } from 'lucide-react'
import type { Departure, OrgVault, RemoteRecovery } from '../lib/api'
import { ApiError } from '../lib/api'
import { displayTitle, hasSecret, subtitle } from '../lib/items'
import { isManager } from '../lib/orgs'
import type { NewOrg } from '../lib/orgs'
import { kitFile, NO_POLICIES } from '../lib/recovery'
import type { Policies } from '../lib/recovery'
import { useStore } from '../lib/store'
import type { OrgInfo, OrgMemberView } from '../lib/store'
import { Button, ErrorText, Field, IconButton, Modal, PasswordInput, Spinner, Toggle, useCopy, useToast } from '../ui/kit'

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

// ─── The password again ──────────────────────────────────────────────────────

/**
 * Runs something the server may want the password for first. If it does, this asks, then runs it again.
 * Render `gate` anywhere in the screen.
 */
export function usePasswordGate() {
  const store = useStore()
  const [asking, setAsking] = useState<{ resolve: () => void; reject: (e: Error) => void } | null>(null)
  const [password, setPassword] = useState('')
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T> => {
    try { return await fn() } catch (e) {
      if (!(e instanceof ApiError) || e.code !== 'confirm_password') throw e
      await new Promise<void>((resolve, reject) => { setPassword(''); setError(null); setAsking({ resolve, reject }) })
      return await fn()
    }
  }, [])
  const submit = async () => {
    setWorking(true); setError(null)
    try { await store.confirmPassword(password); setAsking(null); setPassword(''); asking?.resolve() } catch (e) { setError((e as Error).message); setPassword('') }
    setWorking(false)
  }
  const cancel = () => { setAsking(null); setPassword(''); asking?.reject(new Error('Not done: it needs your password.')) }
  // At the end of the page, so it lies over a dialog that's already open
  const gate = asking ? createPortal(
    <Modal title="Enter your password again" onClose={cancel} dismissable={!working} footer={<>
      <Button variant="secondary" onClick={cancel} disabled={working}>Cancel</Button>
      <Button onClick={submit} working={working} disabled={!password}>Continue</Button>
    </>}>
      <form onSubmit={(e) => { e.preventDefault(); if (password) void submit() }}>
        <Field label={store.account?.unlock_mode === 'second_password' ? 'Second password' : 'Password'} hint="So nobody can do this from a computer you left unlocked.">
          <PasswordInput value={password} onChange={setPassword} autoFocus mono={false} />
        </Field>
      </form>
      <ErrorText>{error}</ErrorText>
    </Modal>, document.body,
  ) : null
  return { run, gate }
}

// ─── The Security tab ────────────────────────────────────────────────────────

export function SecurityTab({ org }: { org: OrgInfo }) {
  return <>
    <PolicyForm org={org} />
    {org.role === 'owner' ? <RecoverySection org={org} /> : null}
  </>
}

function Rule({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <div className="group-row">
      <span className="grow"><span style={{ display: 'block', fontWeight: 600 }}>{title}</span><span className="muted small">{text}</span></span>
      {children}
    </div>
  )
}

function Pick<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <select className="select rule-select" aria-label={label} value={String(value)} onChange={(e) => onChange(options.find(([v]) => String(v) === e.target.value)![0])}>
      {options.map(([v, text]) => <option key={String(v)} value={String(v)}>{text}</option>)}
    </select>
  )
}

const WHO: ['admins' | 'everyone', string][] = [['admins', 'Owners and admins'], ['everyone', 'Everyone']]

function PolicyForm({ org }: { org: OrgInfo }) {
  const store = useStore()
  const toast = useToast()
  const { run, gate } = usePasswordGate()
  const saved = { ...NO_POLICIES, ...org.policies }
  const [p, setP] = useState<Policies>(saved)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (change: Partial<Policies>) => setP((now) => ({ ...now, ...change }))
  const changed = (Object.keys(p) as (keyof Policies)[]).some((k) => p[k] !== saved[k])
  // Someone who isn't set up yet loses the vaults the moment this is saved, so say so first
  const tighter = (p.two_step && !saved.two_step) || (p.second_password && !saved.second_password) || p.min_app > saved.min_app
  const save = async () => {
    setWorking(true); setError(null)
    try {
      const now = await run(() => store.setPolicies(org.id, p))
      setP(now)
      toast(now.two_owners && !p.two_owners ? 'Saved. Another owner has to approve turning the second owner off.' : 'Policies saved')
    } catch (e) { setError((e as Error).message) }
    setWorking(false)
  }
  return <>
    {gate}
    <section className="section" style={{ gap: 6 }}>
      <h2 className="group-title" style={{ margin: '0 4px' }}>Checked by VaultSpec</h2>
      <p className="muted small" style={{ margin: '0 4px 4px' }}>Our server enforces these. A device that doesn’t meet the first three doesn’t get {org.name}’s vaults. Personal vaults aren’t affected.</p>
      <div className="group">
        <Rule title="Two-step sign-in" text="Everyone signs in to VaultSpec with an authenticator app as well as their password. Checked when they sign in.">
          <Toggle checked={p.two_step} onChange={(v) => set({ two_step: v })} label="Two-step sign-in" /></Rule>
        <Rule title="Second password" text="Everyone unlocks Pass with a password that isn’t their account password.">
          <Toggle checked={p.second_password} onChange={(v) => set({ second_password: v })} label="Second password" /></Rule>
        <Rule title="Apps that follow policies" text="Older versions of Pass don’t get work vaults. The app reports its own version, so a modified one could lie.">
          <Toggle checked={p.min_app === 4} onChange={(v) => set({ min_app: v ? 4 : 0 })} label="Only apps that follow policies" /></Rule>
        <Rule title="Who makes work vaults" text="Everyone always has their own private work vault.">
          <Pick label="Who makes work vaults" value={p.create_vaults} options={WHO} onChange={(v) => set({ create_vaults: v })} /></Rule>
        <Rule title="Who moves items out of work vaults" text="Stops moving, not copying: someone who can read a password can always write it down.">
          <Pick label="Who moves items out of work vaults" value={p.move_out} options={WHO} onChange={(v) => set({ move_out: v })} /></Rule>
      </div>
    </section>
    <section className="section" style={{ gap: 6 }}>
      <h2 className="group-title" style={{ margin: '0 4px' }}>Followed by our apps</h2>
      <p className="muted small" style={{ margin: '0 4px 4px' }}>VaultSpec’s own apps do what these say. They guard against accidents, not against someone determined to get around them.</p>
      <div className="group">
        <Rule title="Lock after inactivity" text="People can choose a shorter time, not a longer one.">
          <Pick label="Lock after inactivity" value={p.auto_lock ?? 0} onChange={(v) => set({ auto_lock: v || null })}
            options={[[0, 'Their choice'], [1, '1 minute'], [5, '5 minutes'], [15, '15 minutes'], [60, '1 hour']]} /></Rule>
        {p.second_password ? <Rule title="Second password length" text="For second passwords set from now on.">
          <Pick label="Second password length" value={p.second_password_length} onChange={(v) => set({ second_password_length: v })}
            options={[...new Set([10, 12, 14, 16, 20, p.second_password_length])].sort((a, b) => a - b).map((n) => [n, `${n} characters`])} /></Rule> : null}
        <Rule title="Clear copied passwords" text="In browsers this works only while Pass is the page in front.">
          <Pick label="Clear copied passwords" value={p.clear_clipboard ?? 0} onChange={(v) => set({ clear_clipboard: v || null })}
            options={[[0, 'App’s own time'], [30, 'After 30 seconds'], [60, 'After 1 minute'], [90, 'After 90 seconds']]} /></Rule>
        <Rule title="Export work vaults" text="Off leaves work vaults out of exports.">
          <Toggle checked={p.export} onChange={(v) => set({ export: v })} label="Export work vaults" /></Rule>
      </div>
    </section>
    {org.role === 'owner' ? (
      <section className="section" style={{ gap: 6 }}>
        <h2 className="group-title" style={{ margin: '0 4px' }}>The recovery key</h2>
        <div className="group">
          <Rule title="A second owner approves each use" text="If nobody answers in 3 days, it goes ahead, so an owner who can’t be reached doesn’t lock you out. Our server enforces this; the key itself would still work for any one owner.">
            <Toggle checked={p.two_owners} onChange={(v) => set({ two_owners: v })} label="A second owner approves each use of the recovery key" /></Rule>
        </div>
      </section>
    ) : null}
    {changed ? (
      <div className="card save-bar">
        <div className="grow small muted">{error ? <ErrorText>{error}</ErrorText> : tighter ? `Anyone who doesn’t meet this yet loses ${org.name}’s vaults at their next sync, and gets them back once they do.` : 'Not saved yet.'}</div>
        <Button variant="secondary" size="sm" onClick={() => { setP(saved); setError(null) }} disabled={working}>Undo</Button>
        <Button size="sm" onClick={save} working={working}>Save Policies</Button>
      </div>
    ) : null}
  </>
}

// ─── The recovery key ────────────────────────────────────────────────────────

const doing = (r: RemoteRecovery) => ({
  reopen: `Give ${r.for_email} ${count(r.vaults, 'vault')}`, restore: `Give ${r.for_email} back ${count(r.vaults, 'vault')}`,
  new_key: 'Replace the recovery key', one_owner: 'Stop asking a second owner',
})[r.purpose]

function RecoverySection({ org }: { org: OrgInfo }) {
  const store = useStore()
  const toast = useToast()
  const { run, gate } = usePasswordGate()
  const [list, setList] = useState<RemoteRecovery[]>([])
  const [vaults, setVaults] = useState<(OrgVault & { name: string | null })[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reopening, setReopening] = useState<string[] | null>(null)
  const [renewing, setRenewing] = useState<RemoteRecovery | 'new' | null>(null)
  const me = store.account?.user_id
  const load = useCallback(async () => {
    try {
      const [r, v] = await Promise.all([store.recoveries(org.id), store.orgVaults(org.id)])
      setList(r); setVaults(v); setError(null)
    } catch (e) { setError((e as Error).message) }
  }, [store, org.id])
  useEffect(() => { void load() }, [load, org.log_seq, org.policies])
  const act = async (id: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(id); setError(null)
    try { await run(fn); toast(done); await load() } catch (e) { setError((e as Error).message) }
    setBusy(null)
  }
  // Nobody can manage these: everyone who could left, or the person whose private vault it was did
  const closed = vaults?.filter((v) => !v.admins && !(v.kind === 'private' && (v.holder_status === 'active' || v.holder_status === 'waiting'))) ?? []
  const label = (v: OrgVault & { name: string | null }) => v.name ?? (v.holder_email ? `${v.holder_email}’s private work vault` : 'A vault you can’t open')

  return <>
    {gate}
    {list.length ? (
      <section className="section" style={{ gap: 6 }}>
        <h2 className="group-title" style={{ margin: '0 4px' }}>Recovery requests</h2>
        <div className="group">
          {list.map((r) => {
            const mine = r.requested_by === me
            return (
              <div key={r.id} className="group-row">
                <span className="ico"><KeyRound size={17} /></span>
                <span className="grow"><span style={{ display: 'block', fontWeight: 600 }}>{doing(r)}</span>
                  <span className="muted small">{mine ? 'Asked by you' : `Asked by ${r.requested_email ?? 'someone who left'}`} · {r.ready ? `ready until ${when(r.expires_at)}` : `waiting for another owner, or until ${when(r.ready_at)}`}</span></span>
                {!mine && !r.ready ? <Button size="sm" working={busy === r.id} onClick={() => act(r.id, () => store.approveRecovery(org.id, r.id), 'Approved')}>Approve</Button>
                  : mine && r.ready ? <Button size="sm" working={busy === r.id} onClick={() => r.purpose === 'new_key' ? setRenewing(r)
                    : act(r.id, () => r.purpose === 'one_owner' ? store.approveRecovery(org.id, r.id) : store.finishRecovery(org.id, r), 'Done')}>Continue</Button> : null}
                <IconButton label={`Stop: ${doing(r)}`} disabled={!!busy} onClick={() => act(r.id, () => store.cancelRecovery(org.id, r.id), 'Stopped')}><X size={16} /></IconButton>
              </div>
            )
          })}
        </div>
      </section>
    ) : null}
    <section className="section" style={{ gap: 6 }}>
      {closed.length ? <>
        <p className="muted small" style={{ margin: '0 4px 4px' }}>Nobody can manage {closed.length === 1 ? 'this vault' : 'these vaults'} any more. Open {closed.length === 1 ? 'it' : 'them'} with the recovery key and hand {closed.length === 1 ? 'it' : 'them'} to someone.</p>
        <div className="group">
          {closed.map((v) => (
            <div key={v.vault_id} className="group-row">
              <span className="grow"><span className="truncate" style={{ display: 'block', fontWeight: 600 }}>{label(v)}</span>
                <span className="muted small">{count(v.items, 'item')} · {v.people ? `${count(v.people, 'person', 'people')} can open it` : 'nobody can open it'}</span></span>
              <Button variant="secondary" size="sm" onClick={() => setReopening([v.vault_id])}>Open</Button>
            </div>
          ))}
        </div>
      </> : null}
      <div className="group">
        <button className="group-row" onClick={() => setRenewing('new')}>
          <span className="grow"><span style={{ display: 'block', fontWeight: 600 }}>Make a new recovery key</span>
            <span className="muted small">After an owner leaves, or if the printed kit may be lost. The old kit stops working.</span></span>
          <ChevronRight size={17} className="faint" />
        </button>
      </div>
      <p className="muted small" style={{ margin: '4px 4px 0' }}>Each use of the recovery key is written to the activity log and emailed to every owner.</p>
      <ErrorText>{error}</ErrorText>
    </section>
    {reopening ? <HandOver org={org} vaults={reopening} title="Open With the Recovery Key" onClose={() => { setReopening(null); void load() }} /> : null}
    {renewing ? <NewRecoveryKey org={org} request={renewing === 'new' ? null : renewing} onClose={() => { setRenewing(null); void load() }} /> : null}
  </>
}

/** Choose who gets the vaults. They become an admin of each. */
function HandOver({ org, vaults, title, onClose }: { org: OrgInfo; vaults: string[]; title: string; onClose: () => void }) {
  return (
    <Modal title={title} onClose={onClose}>
      <HandOverForm org={org} vaults={vaults} onDone={onClose} />
    </Modal>
  )
}

function HandOverForm({ org, vaults, onDone }: { org: OrgInfo; vaults: string[]; onDone: (waiting: boolean) => void }) {
  const store = useStore()
  const toast = useToast()
  const { run, gate } = usePasswordGate()
  const [people, setPeople] = useState<OrgMemberView[] | null>(null)
  const [to, setTo] = useState(store.account?.user_id ?? '')
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { store.orgPeople(org.id).then((p) => setPeople(p.filter((m) => m.status === 'active' && m.verified !== false))).catch((e: Error) => setError(e.message)) }, [store, org.id])
  const go = async () => {
    setWorking(true); setError(null)
    try {
      const { waiting, skipped } = await run(() => store.recover(org.id, 'reopen', to, vaults))
      toast(waiting ? 'Waiting for another owner to approve' : skipped ? `${count(skipped, 'vault')} couldn’t be opened. Contact VaultSpec support.` : 'Handed over')
      onDone(!!waiting)
    } catch (e) { setError((e as Error).message); setWorking(false) }
  }
  return <>
    {gate}
    <Field label="Give to" hint="They become the vault’s admin: they can open it, change it and share it.">
      <select className="select" value={to} disabled={!people || working} onChange={(e) => setTo(e.target.value)}>
        {people?.map((p) => <option key={p.user_id} value={p.user_id}>{p.email}{p.isMe ? ' (you)' : ''}</option>)}
      </select>
    </Field>
    <div className="notice info"><Info size={18} /><span>This uses {org.name}’s recovery key. It’s written to the activity log, and every owner gets an email.</span></div>
    <ErrorText>{error}</ErrorText>
    <Button onClick={go} working={working} disabled={!people || !to}><KeyRound size={16} />Hand Over {count(vaults.length, 'Vault')}</Button>
  </>
}

function NewRecoveryKey({ org, request, onClose }: { org: OrgInfo; request: RemoteRecovery | null; onClose: () => void }) {
  const store = useStore()
  const toast = useToast()
  const copy = useCopy()
  const { run, gate } = usePasswordGate()
  const [ready, setReady] = useState(request)
  const [made, setMade] = useState<NewOrg | null>(() => request ? store.prepareOrg() : null)
  const [saved, setSaved] = useState(false)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ask = async () => {
    setWorking(true); setError(null)
    try {
      const r = await run(() => store.requestNewRecoveryKey(org.id))
      if (!r.ready) { toast('Waiting for another owner to approve'); return onClose() }
      setReady(r); setMade(store.prepareOrg())
    } catch (e) { setError((e as Error).message) }
    setWorking(false)
  }
  const finish = async () => {
    setWorking(true); setError(null)
    try { await run(() => store.finishNewRecoveryKey(org.id, ready!.id, made!)); toast('New recovery key in use'); onClose() }
    catch (e) { setError((e as Error).message); setWorking(false) }
  }
  const download = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([kitFile(org.name, org.id, store.email, made!.kitText)], { type: 'text/plain' }))
    a.download = `${org.name.replace(/[^\p{L}\p{N} _-]/gu, '') || 'Organisation'} Recovery Kit.txt`
    a.click()
    URL.revokeObjectURL(a.href)
  }
  return <>
    {gate}
    <Modal title={made ? 'Save the New Recovery Kit' : 'Make a New Recovery Key?'} onClose={onClose} dismissable={!working} footer={<>
      <Button variant="secondary" onClick={onClose} disabled={working}>Cancel</Button>
      {made ? <Button onClick={finish} working={working} disabled={!saved}><ShieldCheck size={16} />Use This Key</Button> : <Button onClick={ask} working={working}>Continue</Button>}
    </>}>
      {made ? <>
        <div className="recovery-key" aria-label="Organisation recovery key">{made.kitText}</div>
        <div className="row" style={{ justifyContent: 'center' }}>
          <Button variant="secondary" size="sm" onClick={() => copy(made.kitText, 'Recovery key copied')}>Copy</Button>
          <Button variant="secondary" size="sm" onClick={download}><Download size={15} />Download</Button>
        </div>
        <p className="muted small">It opens every vault in {org.name}. Keep it offline, where only owners can reach it, and destroy the old kit.</p>
        <label className="check"><input type="checkbox" checked={saved} disabled={working} onChange={(e) => setSaved(e.target.checked)} /><span>I’ve saved the new recovery kit somewhere safe.</span></label>
      </> : <p className="muted">Every vault, team and owner of {org.name} moves to a new recovery key in one step. The kit you saved before opens nothing after that, so you’ll save a new one first.</p>}
      <ErrorText>{error}</ErrorText>
    </Modal>
  </>
}

// ─── Someone leaves ──────────────────────────────────────────────────────────

const STEPS = ['Sign out', 'Hand over', 'New keys', 'Passwords']

/** Offboarding: suspend, hand over, remove with new keys, and the list of passwords to change. Can be left and picked up again. */
export function Offboard({ org, person, departure, onClose }:
  { org: OrgInfo; person: { userId: string; email: string }; departure: Departure | null; onClose: () => void }) {
  const store = useStore()
  const { run, gate } = usePasswordGate()
  const [leaving, setLeaving] = useState(departure)
  const [step, setStep] = useState(departure ? (departure.removed_at ? 3 : 1) : 0)
  const [vaults, setVaults] = useState<(OrgVault & { name: string | null })[] | null>(null)
  const [stale, setStale] = useState<number | null>(null)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [waiting, setWaiting] = useState(false)
  const loadVaults = useCallback(() => store.orgVaults(org.id).then(setVaults).catch((e: Error) => setError(e.message)), [store, org.id])
  useEffect(() => { if (step === 1) void loadVaults() }, [step, loadVaults])

  const suspend = async () => {
    setWorking(true); setError(null)
    try { setLeaving(await run(() => store.offboard(org.id, person.userId))); setStep(1) } catch (e) { setError((e as Error).message) }
    setWorking(false)
  }
  const remove = async () => {
    setWorking(true); setError(null)
    try {
      await store.removeFromOrg(org.id, person.userId)
      await store.changeStaleKeys()
      setStale((await store.orgDashboard(org.id)).stale_vaults)
    } catch (e) { setError((e as Error).message) }
    setWorking(false)
  }
  const theirs = vaults?.filter((v) => (v.kind === 'private' && v.holder_id === person.userId) || (v.kind === 'shared' && !v.admins)) ?? []
  const owner = org.role === 'owner'

  return <>
    {gate}
    <Modal title={`${person.email} is leaving`} wide onClose={onClose} dismissable={!working} footer={
      step === 0 ? <>
        <Button variant="secondary" onClick={onClose} disabled={working}>Cancel</Button>
        <Button variant="danger" onClick={suspend} working={working}>Suspend and Sign Out</Button></>
      : step === 1 ? <Button variant={theirs.length && owner && !waiting ? 'secondary' : 'primary'} onClick={() => setStep(2)} disabled={!vaults}>{theirs.length ? 'Continue Without Handing Over' : 'Continue'}</Button>
      : step === 2 ? (stale === null ? <Button variant="danger" onClick={remove} working={working}>Remove and Change Keys</Button> : <Button onClick={() => setStep(3)}>Continue</Button>)
      : <Button onClick={onClose}>Done</Button>}>
      <ol className="steps" aria-label="Steps" style={{ flexWrap: 'wrap', listStyle: 'none', margin: 0, padding: 0 }}>
        {STEPS.map((name, i) => (
          <li key={name} className={`step ${i === step ? 'on' : i < step ? 'done' : ''}`} aria-current={i === step ? 'step' : undefined}>
            <span className="num">{i < step ? <Check size={13} /> : i + 1}</span>{name}{i < STEPS.length - 1 ? <span className="sep" /> : null}
          </li>
        ))}
      </ol>
      {step === 0 ? <>
        <p>They’re signed out of VaultSpec Pass on every device, and can’t open {org.name}’s vaults any more. Their personal vaults stay theirs.</p>
        <p className="muted small">You can stop after this step and come back later from the People tab.</p>
      </> : step === 1 ? (
        !vaults ? <Spinner /> : waiting ? <div className="notice info"><Info size={18} /><span>Another owner has to approve handing over. You’ll find it under Security. You can continue with the next step meanwhile.</span></div>
        : !theirs.length ? <p>Nothing to hand over: every vault they managed has another admin.</p>
        : <>
          <p>Only they could manage {count(theirs.length, 'vault')}:</p>
          <div className="group">{theirs.map((v) => (
            <div key={v.vault_id} className="group-row"><span className="grow"><span style={{ display: 'block', fontWeight: 600 }}>{v.kind === 'private' ? 'Their private work vault' : v.name ?? 'A vault you can’t open'}</span>
              <span className="muted small">{count(v.items, 'item')}</span></span></div>))}</div>
          {owner ? <HandOverForm org={org} vaults={theirs.map((v) => v.vault_id)} onDone={(w) => { setWaiting(w); void loadVaults() }} />
            : <div className="notice info"><Info size={18} /><span>An owner does this part, since it needs the recovery key. They’ll find {count(theirs.length, 'vault')} under Security. Nothing is lost meanwhile.</span></div>}
        </>
      ) : step === 2 ? (stale === null
        ? <p>They’re taken out of {org.name} and its teams, and every vault they could open gets a new key. What they already copied stays readable to them, which is what the next step is for.</p>
        : <div className="notice info"><ShieldCheck size={18} /><span>They’re removed. {stale ? `${count(stale, 'vault')} still ${stale === 1 ? 'waits' : 'wait'} for a new key: it changes when one of the vault’s admins next opens Pass.` : 'Every vault they could open has a new key.'}</span></div>
      ) : leaving ? <Checklist org={org} departure={leaving} /> : null}
      <ErrorText>{error}</ErrorText>
    </Modal>
  </>
}

function Checklist({ org, departure }: { org: OrgInfo; departure: Departure }) {
  const store = useStore()
  const [list, setList] = useState<Awaited<ReturnType<typeof store.departureItems>> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const canTick = isManager(org.role) && !org.frozen
  const load = useCallback(() => store.departureItems(org.id, departure.id).then(setList).catch((e: Error) => setError(e.message)), [store, org.id, departure.id])
  useEffect(() => { void load() }, [load])
  const tick = async (items: string[], done: boolean) => {
    setError(null)
    setList((now) => now?.map((d) => items.includes(d.item_id) ? { ...d, done } : d) ?? null)
    try { await store.tickDepartureItems(org.id, departure.id, items, done) } catch (e) { setError((e as Error).message); void load() }
  }
  if (!list) return error ? <ErrorText>{error}</ErrorText> : <Spinner />
  const secrets = list.filter((d) => d.item && hasSecret(d.item.payload)), plain = list.filter((d) => d.item && !hasSecret(d.item.payload))
  const hidden = list.filter((d) => !d.item), left = secrets.filter((d) => !d.done).length
  const vaults = [...new Map(secrets.map((d) => [d.vault_id, d.vaultName ?? 'Work vault'])).entries()].sort((a, b) => a[1].localeCompare(b[1]))
  return <>
    <p>{departure.email} could see these passwords. Change each one where it’s used, save it in Pass, then tick it off.</p>
    {!secrets.length ? <p className="muted">Nothing to change in the vaults you can open.</p> : <p className="muted small">{left ? `${left} of ${secrets.length} left` : 'All done'}</p>}
    {vaults.map(([id, name]) => (
      <section key={id} className="section" style={{ gap: 6 }}>
        <h3 className="group-title" style={{ margin: '0 4px' }}>{name}</h3>
        <div className="group">
          {secrets.filter((d) => d.vault_id === id).sort((a, b) => displayTitle(a.item!.payload).localeCompare(displayTitle(b.item!.payload))).map((d) => (
            <label key={d.item_id} className="group-row" style={{ cursor: canTick ? 'pointer' : 'default' }}>
              <input type="checkbox" checked={d.done} disabled={!canTick} onChange={(e) => void tick([d.item_id], e.target.checked)} style={{ width: 18, height: 18, accentColor: 'var(--accent)', flex: 'none' }} />
              <span className="grow"><span className="truncate" style={{ display: 'block', fontWeight: 600, textDecoration: d.done ? 'line-through' : undefined }}>{displayTitle(d.item!.payload)}</span>
                <span className="muted small truncate" style={{ display: 'block' }}>{subtitle(d.item!.payload)}</span></span>
              {d.changed && !d.done ? <span className="badge">Edited since</span> : null}
            </label>
          ))}
        </div>
      </section>
    ))}
    {plain.length ? (
      <div className="row">
        <span className="grow muted small">{count(plain.length, 'other item')} {plain.length === 1 ? 'has' : 'have'} no password in {plain.length === 1 ? 'it' : 'them'}.</span>
        {canTick && plain.some((d) => !d.done) ? <Button variant="secondary" size="sm" onClick={() => void tick(plain.map((d) => d.item_id), true)}>Nothing to Change</Button> : null}
      </div>
    ) : null}
    {hidden.length ? <p className="muted small">{count(hidden.length, 'item')} in vaults you can’t open {hidden.length === 1 ? 'isn’t' : 'aren’t'} shown. Ask an admin of those vaults to open this list.</p> : null}
    <ErrorText>{error}</ErrorText>
  </>
}

/** In the People tab: who's leaving, and whose vaults still have to be given back after they started again. */
export function PeopleToFinish({ org, people, onChanged }: { org: OrgInfo; people: OrgMemberView[]; onChanged: () => Promise<void> }) {
  const store = useStore()
  const toast = useToast()
  const { run, gate } = usePasswordGate()
  const [departures, setDepartures] = useState<Departure[]>([])
  const [lost, setLost] = useState<{ user_id: string; target_id: string; kind: 'vault' | 'team' }[]>([])
  const [open, setOpen] = useState<Departure | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const manager = isManager(org.role) && !org.frozen && !org.problem
  const asked = useRef(0)
  const load = useCallback(async () => {
    const mine = ++asked.current
    try {
      const [d, l] = await Promise.all([store.departures(org.id), store.lostAccess(org.id)])
      if (mine === asked.current) { setDepartures(d); setLost(l) }
    } catch (e) { setError((e as Error).message) }
  }, [store, org.id])
  useEffect(() => { void load() }, [load, people])

  const active = people.filter((p) => p.status === 'active' && lost.some((l) => l.user_id === p.user_id))
  const unfinished = departures.filter((d) => !d.removed_at || d.done < d.items)
  const give = async (p: OrgMemberView) => {
    setBusy(p.user_id); setError(null)
    try {
      let left = await store.giveBack(org.id, p.user_id)
      const vaults = (await store.lostAccess(org.id)).filter((l) => l.user_id === p.user_id && l.kind === 'vault').map((l) => l.target_id)
      if (vaults.length && org.role === 'owner') {
        const { waiting, skipped } = await run(() => store.recover(org.id, 'restore', p.user_id, vaults))
        if (waiting) { toast('Waiting for another owner to approve'); setBusy(null); return }
        left += skipped - vaults.length
      }
      toast(left > 0 ? `${count(left, 'thing')} left that you can’t open. Ask an owner.` : `${p.email} has everything back`)
      await Promise.all([load(), onChanged()])
    } catch (e) { setError((e as Error).message) }
    setBusy(null)
  }
  return <>
    {gate}
    {active.length ? (
      <section className="section" style={{ gap: 6 }}>
        <h2 className="group-title" style={{ margin: '0 4px' }}>Waiting to get access back</h2>
        <div className="group">
          {active.map((p) => {
            const mine = lost.filter((l) => l.user_id === p.user_id), v = mine.filter((l) => l.kind === 'vault').length, t = mine.length - v
            return (
              <div key={p.user_id} className="group-row">
                <span className="grow"><span className="truncate" style={{ display: 'block', fontWeight: 600 }}>{p.email}</span>
                  <span className="muted small">Started again with new keys · {[v ? count(v, 'vault') : '', t ? count(t, 'team') : ''].filter(Boolean).join(' and ')} to give back</span></span>
                {manager && !p.isMe || org.role === 'owner' ? <Button size="sm" working={busy === p.user_id} onClick={() => void give(p)}>Give Back</Button> : null}
              </div>
            )
          })}
        </div>
      </section>
    ) : null}
    {unfinished.length ? (
      <section className="section" style={{ gap: 6 }}>
        <h2 className="group-title" style={{ margin: '0 4px' }}>Leaving</h2>
        <div className="group">
          {unfinished.map((d) => (
            <div key={d.id} className="group-row">
              <span className="grow"><span className="truncate" style={{ display: 'block', fontWeight: 600 }}>{d.email}</span>
                <span className="muted small">{d.removed_at ? `${d.done} of ${count(d.items, 'item')} checked` : 'Signed out, not removed yet'}</span></span>
              {manager || d.removed_at ? <Button variant="secondary" size="sm" onClick={() => setOpen(d)}>{d.removed_at ? 'Passwords' : 'Continue'}</Button> : null}
            </div>
          ))}
        </div>
      </section>
    ) : null}
    <ErrorText>{error}</ErrorText>
    {open ? <Offboard org={org} person={{ userId: open.user_id, email: open.email }} departure={open} onClose={() => { setOpen(null); void load(); void onChanged() }} /> : null}
  </>
}

