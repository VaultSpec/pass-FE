/** The page a link to one item opens (protocol.md §9). It has no vault: only this item, decrypted here. */
import { StrictMode, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { linkAccess, openItem, parseLink } from './crypto/links'
import { b64 } from './crypto/vsp'
import { itemLink } from './lib/api'
import type { LinkLook } from './lib/api'
import { displayTitle, kindOf, sections, typeLabel } from './lib/items'
import type { Payload } from './lib/items'
import { timeLeft } from './lib/links'
import { variablesOf } from './lib/env'
import { ItemIcon } from './ui/itemIcons'
import { Button, ErrorText, Field, Logo, Spinner, ToastProvider } from './ui/kit'
import { BuiltInFields, ValueRow } from './ui/values'
import './styles.css'

try { const t = localStorage.getItem('vsp.web.theme'); if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t } catch { /* storage blocked */ }

const link = parseLink(location.pathname, location.hash)
const access = link ? b64(linkAccess(link.secret)) : ''
type Failure = Error & { code?: string }

function Frame({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return (
    <main className="auth"><div className="auth-card" style={wide ? { maxWidth: 560 } : undefined}>
      {children}
      <p className="auth-foot tiny">Sent with <a href="https://vaultspec.me/pass/">VaultSpec Pass</a>{wide ? '. Decrypted on this device: VaultSpec can’t read it.' : null}</p>
    </div></main>
  )
}

function Message({ title, children }: { title: string; children: ReactNode }) {
  return <Frame><div className="auth-head"><Logo size={48} /><h1>{title}</h1><p>{children}</p></div></Frame>
}

function SharedItem({ payload: p, look }: { payload: Payload; look: LinkLook }) {
  const vars = p.type === 'environment' ? variablesOf(p) : []
  return (
    <Frame wide>
      <header className="detail-hero" style={{ paddingBottom: 0 }}>
        <ItemIcon payload={p} size={44} />
        <div className="grow"><h1>{displayTitle(p)}</h1><div className="meta">{typeLabel(p)} · from {look.sharer}</div></div>
      </header>
      {look.once ? <div className="notice"><span>This link worked once and has now ended. Save what you need before you close this page.</span></div> : null}
      <div className="fields">
        <BuiltInFields payload={p} />
        {vars.length ? <div className="group">{vars.map((v) => <ValueRow key={v.key} label={v.key} kind={v.secret ? 'concealed' : 'text'} value={v.value} mono />)}</div> : null}
        {sections(p.fields).map(([name, fields]) => (
          <div key={name || '_'} className="section" style={{ gap: 8 }}>
            {name ? <div className="group-title">{name}</div> : null}
            <div className="group">{fields.map((f) => <ValueRow key={f.id} label={f.label} kind={kindOf(f.kind)} value={f.value} />)}</div>
          </div>
        ))}
        {p.notes ? <div className="section" style={{ gap: 8 }}><div className="group-title">Notes</div><div className="card" style={{ padding: '16px 18px', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{p.notes}</div></div> : null}
      </div>
    </Frame>
  )
}

function SharePage() {
  const [look, setLook] = useState<LinkLook | null>(null)
  const [item, setItem] = useState<Payload | null>(null)
  const [failed, setFailed] = useState<Failure | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)

  const start = () => { setFailed(null); if (link) itemLink.look(link.id, access).then(setLook, setFailed) }
  useEffect(start, [])

  const act = async (fn: () => Promise<void>) => {
    setWorking(true); setError(null)
    try { await fn() } catch (e) { if ((e as Failure).code === 'link_ended') setFailed(e as Failure); else setError((e as Error).message) }
    setWorking(false)
  }
  const send = () => act(async () => { await itemLink.code(link!.id, access, email.trim()); setSent(true); setCode('') })
  const open = () => act(async () => {
    const r = await itemLink.open(link!.id, access, look!.needs_email ? { email: email.trim(), code } : undefined)
    setItem(await openItem<Payload>(link!.secret, link!.id, r.data))
  })

  if (!link) return <Message title="This link is incomplete">Part of it was cut off on the way. Copy the whole link from the message, or ask for it again.</Message>
  if (failed) {
    return failed.code === 'link_ended'
      ? <Message title="This link has ended">It was already used, ran out or was stopped. Ask the person who sent it for a new one.</Message>
      : <Frame><div className="auth-head"><Logo size={48} /><h1>Couldn’t open the link</h1><p>{failed.message}</p></div><Button block onClick={start}>Try Again</Button></Frame>
  }
  if (!look) return <Frame><div style={{ display: 'grid', placeItems: 'center', padding: 40 }}><Spinner /></div></Frame>
  if (item) return <SharedItem payload={item} look={look} />

  return (
    <Frame>
      <div className="auth-head">
        <Logo size={48} />
        <h1>Something was shared with you</h1>
        <p>From <b style={{ color: 'var(--text)' }}>{look.sharer}</b>. {look.once ? 'It opens once, so open it when you’re ready to save it.' : `The link ends ${timeLeft(look.expires_at)}.`}</p>
      </div>
      {!look.needs_email ? <><ErrorText>{error}</ErrorText><Button block onClick={open} working={working}>Open</Button></> : !sent ? (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void send() }}>
          <Field label="Your email address" hint="It has to be the one it was shared with.">
            <input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" autoFocus />
          </Field>
          <ErrorText>{error}</ErrorText>
          <Button block type="submit" working={working} disabled={!email.trim()}>Email Me a Code</Button>
        </form>
      ) : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void open() }}>
          <Field label="6-digit code" hint={`If it was shared with ${email.trim()}, a code is on its way.`}>
            <input className="input mono" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoComplete="one-time-code" autoFocus />
          </Field>
          <ErrorText>{error}</ErrorText>
          <Button block type="submit" working={working} disabled={code.length !== 6}>Open</Button>
          <div className="row" style={{ justifyContent: 'center', gap: 16 }}>
            <button type="button" className="link-btn small" onClick={send} disabled={working}>Send another code</button>
            <button type="button" className="link-btn small" onClick={() => { setSent(false); setError(null) }}>Use another address</button>
          </div>
        </form>
      )}
    </Frame>
  )
}

// Another link pasted into the same tab only changes what's after "#"
window.addEventListener('hashchange', () => location.reload())
createRoot(document.getElementById('root')!).render(<StrictMode><ToastProvider><SharePage /></ToastProvider></StrictMode>)
