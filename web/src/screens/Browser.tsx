import { useEffect, useRef, useState } from 'react'
import { AppWindow, Copy, Globe, KeyRound, KeySquare, Trash2, TriangleAlert } from 'lucide-react'
import { PIN_MAX, PIN_MIN } from '../lib/pin'
import { passStore, useStore } from '../lib/store'
import type { Pairing } from '../lib/browserLink'
import type { KeyStatus } from '../lib/sshAgent'
import { Button, ErrorText, Field, IconButton, Modal, PasswordInput, Toggle, useCopy, useToast } from '../ui/kit'

/** A browser asks to connect (compare the codes) or to unlock (the PIN or the password, as Touch ID is on a Mac). */
export function BrowserApproval() {
  const store = useStore()
  const pending = store.browserAsk
  if (store.sshAsk) return <SshApproval key={`ssh-${store.sshAsk.ask.client.appKey}`} />
  if (!pending) return null
  return pending.ask.kind === 'pair'
    ? <PairAsk key="pair" browser={pending.ask.browser} code={pending.ask.code} />
    : <UnlockAsk key="unlock" browser={pending.ask.browser} />
}

function PairAsk({ browser, code }: { browser: string; code: string }) {
  return (
    <Modal title={`Connect ${browser}?`} dismissable={false} onClose={() => passStore.answerBrowser(false)} footer={<>
      <Button variant="secondary" onClick={() => passStore.answerBrowser(false)}>Don’t Connect</Button>
      <Button onClick={() => passStore.answerBrowser(true)}>Connect</Button>
    </>}>
      <p className="muted small">The VaultSpec Pass extension in {browser} wants to unlock with this app. Connect only if {browser} shows the same code:</p>
      <p className="mono" style={{ fontSize: 28, fontWeight: 600, textAlign: 'center', letterSpacing: '0.12em', margin: '8px 0' }}>{code}</p>
      <p className="muted small">Each unlock still asks you here first.</p>
    </Modal>
  )
}

function UnlockAsk({ browser }: { browser: string }) {
  const store = useStore()
  const c = useConfirm()
  c.onFinger.current = () => passStore.answerBrowser(true)
  const submit = async () => { if (await c.confirm()) passStore.answerBrowser(true) }
  return (
    <Modal title={`Unlock VaultSpec Pass in ${browser}?`} dismissable={false} onClose={() => passStore.answerBrowser(false)} footer={<>
      <Button variant="secondary" onClick={() => passStore.answerBrowser(false)} disabled={c.working}>Don’t Allow</Button>
      <Button onClick={() => void submit()} working={c.working} disabled={!c.ready}>Unlock</Button>
    </>}>
      <form onSubmit={(e) => { e.preventDefault(); void submit() }} className="stack" style={{ gap: 12 }}>
        <p className="muted small">{store.phase.name === 'unlocked' ? `Confirm it’s you to unlock the extension in ${browser}.` : `This unlocks VaultSpec Pass here and in ${browser}.`}</p>
        {c.fields}
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}

/** Settings ▸ Browser extensions: on or off, and the browsers connected. */
export function BrowserSettings({ Section, Row }: {
  Section: (p: { title: string; description?: string; children: React.ReactNode }) => React.ReactElement
  Row: (p: { icon: React.ReactNode; title: string; description?: React.ReactNode; children?: React.ReactNode }) => React.ReactElement
}) {
  const store = useStore()
  const toast = useToast()
  const hosts = store.desktop?.browserHosts
  const link = store.browserLink
  const [on, setOn] = useState<boolean | null>(null)
  const [pairs, setPairs] = useState<Pairing[]>(() => link?.pairings ?? [])
  useEffect(() => { hosts?.get().then(setOn).catch(() => setOn(false)) }, [hosts])
  if (!hosts || !link || on == null) return null
  return (
    <Section title="Browser extensions" description="Unlock the VaultSpec Pass extension in Chrome, Firefox, Brave, Edge or Vivaldi with this app. Each unlock asks here first.">
      <div className="group">
        <Row icon={<Globe size={17} />} title="Connect browser extensions" description={on ? 'Browsers on this computer can ask to connect.' : 'Off: no browser can reach this app.'}>
          <Toggle label="Connect browser extensions" checked={on} onChange={(v) => {
            setOn(v)
            hosts.set(v).then(() => { if (!v) { link.unpairAll(); setPairs([]) } }).catch(() => { setOn(!v); toast('That couldn’t be changed') })
          }} />
        </Row>
        {on ? pairs.map((p) => (
          <Row key={p.publicKey} icon={<AppWindow size={17} />} title={p.browser} description={`Connected ${new Date(p.at).toLocaleDateString()}`}>
            <IconButton label={`Disconnect ${p.browser}`} onClick={() => { link.unpair(p.publicKey); setPairs(link.pairings); toast(`${p.browser} disconnected`) }}><Trash2 size={16} /></IconButton>
          </Row>
        )) : null}
      </div>
    </Section>
  )
}

/** The PIN or the password, to confirm it's you (and to unlock the vault if it's locked). */
function useConfirm() {
  const store = useStore()
  const [usePassword, setUsePassword] = useState(!store.pinReady)
  const [secret, setSecret] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  /** What to do after a matched finger: the same as after the PIN. */
  const onFinger = useRef<(() => void) | null>(null)
  const withPin = store.pinReady && !usePassword
  const second = store.account?.unlock_mode === 'second_password'
  const [reading, setReading] = useState(false)
  const finger = async (): Promise<boolean> => {
    setReading(true); setError(null)
    try { await passStore.confirmWithFingerprint(); return true } catch (e) { setError((e as Error).message); return false } finally { setReading(false) }
  }
  const confirm = async (): Promise<boolean> => {
    setWorking(true); setError(null)
    try {
      if (withPin) await passStore.confirmWithPin(secret)
      else await passStore.confirmWithPassword(secret)
      return true
    } catch (e) {
      setSecret('')
      setError((e as Error).message)
      if (withPin && !passStore.pinReady) setUsePassword(true)
      return false
    } finally {
      setWorking(false)
    }
  }
  const fields = <>
    {withPin ? (
      <Field label="PIN">
        <input className="input mono" type="password" inputMode="numeric" autoComplete="off" autoFocus value={secret}
          onChange={(e) => setSecret(e.target.value.replace(/\D/g, '').slice(0, PIN_MAX))} style={{ letterSpacing: '0.3em', textAlign: 'center' }} />
      </Field>
    ) : (
      <Field label={second ? 'Second password' : 'Password'}><PasswordInput value={secret} onChange={setSecret} autoFocus mono={false} /></Field>
    )}
    <ErrorText>{error}</ErrorText>
    {store.fingerprintReady && withPin ? <p className="hint" style={{ textAlign: 'center' }}>
      <button type="button" className="link-btn" disabled={reading} onClick={() => void finger().then((ok) => ok && onFinger.current?.())}>
        {reading ? 'Touch the fingerprint reader…' : 'Use fingerprint'}</button></p> : null}
    {store.pinReady ? <p className="hint" style={{ textAlign: 'center' }}>
      <button type="button" className="link-btn" onClick={() => { setUsePassword(!usePassword); setSecret(''); setError(null) }}>
        {usePassword ? 'Use PIN instead' : 'Use password instead'}</button></p> : null}
  </>
  return { fields, confirm, working: working || reading, ready: withPin ? secret.length >= PIN_MIN : secret.length > 0, onFinger }
}

/** A program wants to use an SSH key. While the vault is locked, the answer unlocks it too. */
function SshApproval() {
  const store = useStore()
  const pending = store.sshAsk!
  const locked = store.phase.name !== 'unlocked'
  const c = useConfirm()
  c.onFinger.current = () => passStore.answerSsh('once')
  const { key, client } = pending.ask
  const answer = async (a: 'once' | 'locked') => {
    if (locked && !(await c.confirm())) return
    passStore.answerSsh(a)
  }
  const from = client.app && client.app !== client.name ? `${client.name} in ${client.app}` : client.name
  return (
    <Modal title={`Allow ${client.name} to use “${key}”?`} dismissable={false} onClose={() => passStore.answerSsh(null)} footer={<>
      <Button variant="secondary" onClick={() => passStore.answerSsh(null)} disabled={c.working}>Don’t Allow</Button>
      <Button variant="secondary" onClick={() => void answer('once')} working={c.working} disabled={locked && !c.ready}>Allow Once</Button>
      <Button onClick={() => void answer('locked')} working={c.working} disabled={locked && !c.ready}>Allow Until Locked</Button>
    </>}>
      <form onSubmit={(e) => { e.preventDefault(); void answer('once') }} className="stack" style={{ gap: 12 }}>
        <p className="muted small">Asked by <b style={{ color: 'var(--text)' }}>{from}</b>. “Allow Until Locked” lets {client.app || client.name} use this key without asking until VaultSpec Pass locks.</p>
        {locked ? <>{c.fields}<button type="submit" hidden /></> : null}
      </form>
    </Modal>
  )
}

/** Settings ▸ SSH agent: on or off, and the line to add to your shell. */
export function SshSettings({ Section, Row }: {
  Section: (p: { title: string; description?: string; children: React.ReactNode }) => React.ReactElement
  Row: (p: { icon: React.ReactNode; title: string; description?: React.ReactNode; children?: React.ReactNode }) => React.ReactElement
}) {
  const store = useStore()
  const toast = useToast()
  const copy = useCopy()
  const setting = store.desktop?.sshAgent
  const [on, setOn] = useState<boolean | null>(null)
  const [socket, setSocket] = useState('')
  const [keys, setKeys] = useState<KeyStatus[] | null>(null)
  useEffect(() => {
    setting?.get().then(setOn).catch(() => setOn(false))
    setting?.socket().then(setSocket).catch(() => setSocket(''))
  }, [setting])
  const unlocked = store.phase.name === 'unlocked'
  useEffect(() => {
    if (!on || !unlocked) { setKeys(null); return }
    let live = true
    store.sshAgent?.statuses().then((k) => { if (live) setKeys(k) }).catch(() => {})
    return () => { live = false }
  }, [on, unlocked, store.items]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!setting || on == null) return null
  const line = `export SSH_AUTH_SOCK="${socket}"`
  const count = keys ? keys.filter((k) => !k.problem).length : store.sshAgent?.remembered.length ?? 0
  return (
    <Section title="SSH agent" description="ssh and git use the SSH keys in your vaults, asking here each time. Turning it on makes it your SSH agent (in ~/.ssh/config and your login session); turning it off puts back the agent you had. The private keys never leave VaultSpec Pass.">
      <div className="group">
        <Row icon={<KeySquare size={17} />} title="Use as SSH agent" description={on ? `${count} key${count === 1 ? '' : 's'} offered.` : 'Off.'}>
          <Toggle label="Use as SSH agent" checked={on} onChange={(v) => {
            setOn(v)
            setting.set(v).then(async () => {
              if (!v) return toast('SSH agent off: ssh uses the agent it had before')
              // Read the keys now, so ssh sees them straight away (and while locked later)
              const usable = (await store.sshAgent?.keys())?.length ?? 0
              setKeys((await store.sshAgent?.statuses()) ?? null)
              toast(`SSH agent on: ${usable} key${usable === 1 ? '' : 's'} offered`)
            }).catch(() => { setOn(!v); toast('That couldn’t be changed') })
          }} />
        </Row>
        {on && socket ? (
          <Row icon={<Copy size={17} />} title="Agent socket (already set for ssh and your login session)" description={<span className="mono" style={{ wordBreak: 'break-all' }}>{line}</span>}>
            <IconButton label="Copy line" onClick={() => copy(line, 'Copied')}><Copy size={16} /></IconButton>
          </Row>
        ) : null}
        {on && keys ? keys.map((k) => (
          <Row key={k.id} icon={k.problem ? <TriangleAlert size={17} style={{ color: 'var(--warning, #b45309)' }} /> : <KeyRound size={17} />} title={k.title}
            description={k.problem ?? <span className="mono" style={{ wordBreak: 'break-all' }}>{k.type} · {k.fingerprint}</span>} />
        )) : null}
        {on && keys && !keys.length ? <Row icon={<KeyRound size={17} />} title="No SSH keys in your vaults" description="Add an SSH key item to use it here." /> : null}
      </div>
    </Section>
  )
}
