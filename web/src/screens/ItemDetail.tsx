import { createContext, useContext, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowLeft, Braces, Download, ExternalLink, Eye, EyeOff, FileText, FolderInput, Image, KeyRound, Paperclip, Pencil, Star, Trash2, X } from 'lucide-react'
import {
  displayTitle, formatBytes, formatCode, groupCardNumber, host, isSecret, kindOf, parseTotp, passkeysOf, sections, text, totpCode,
  totpRemaining, TYPES, typeLabel, typeOf,
} from '../lib/items'
import type { Attachment, CustomField, FieldKind, FieldSpec, Passkey } from '../lib/items'
import { useStore } from '../lib/store'
import type { Item } from '../lib/store'
import { saveBlob } from '../lib/export'
import { Confirm, CopyButton, ErrorText, IconButton, Spinner, useCopy, useToast } from '../ui/kit'
import { ItemIcon } from '../ui/itemIcons'
import { MoveItemModal } from './Vaults'
import { bankNamed, networkNamed, promotingLegacyCardType } from '../lib/cards'
import { BankLogo, NetworkLogo } from '../ui/itemIcons'
import { variablesOf, writeDotEnv, writeReference } from '../lib/env'

/** Tells a work vault's organisation that a secret of this item was shown or copied (lib/activity.ts). */
const Report = createContext<(what: 'item.viewed' | 'item.copied') => void>(() => {})

export function ItemDetail({ item, onBack, onEdit, onMoved }: { item: Item; onBack: () => void; onEdit: () => void; onMoved: (i: Item) => void }) {
  const store = useStore()
  const toast = useToast()
  const p = promotingLegacyCardType(item.payload)
  const type = typeOf(p)
  const vault = store.vault(item.vaultId)
  const canEdit = !!vault?.canEdit
  const [moving, setMoving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const canMove = canEdit && store.vaults.some((v) => v.canEdit && v.id !== item.vaultId)

  const builtin = (type ? TYPES[type].fields : []).map((s) => [s, text(p, s.key)] as [FieldSpec, string]).filter(([, v]) => v)
  const groups = sections(p.fields)

  return (
    <>
      <div className="detail-head">
        <IconButton className="mobile-only" label="Back" onClick={onBack}><ArrowLeft size={20} /></IconButton>
        <div className="grow" />
        {canEdit ? (
          <IconButton label={p.favorite ? 'Remove from favorites' : 'Add to favorites'} className={p.favorite ? 'on' : ''}
            onClick={() => store.toggleFavorite(item).catch((e) => toast((e as Error).message))}>
            <Star size={16} strokeWidth={1.75} fill={p.favorite ? 'currentColor' : 'none'} />
          </IconButton>
        ) : null}
        {canMove ? <IconButton label="Move to vault" onClick={() => setMoving(true)}><FolderInput size={16} strokeWidth={1.75} /></IconButton> : null}
        {canEdit ? <IconButton label="Delete" onClick={() => setDeleting(true)}><Trash2 size={16} strokeWidth={1.75} /></IconButton> : null}
        {canEdit ? <button className="btn btn-secondary btn-sm" onClick={onEdit} style={{ marginLeft: 4 }}><Pencil size={14} />Edit</button> : null}
      </div>
      <Report value={(what) => store.report(what, item)}><article className="detail">
        <header className="detail-hero">
          <ItemIcon payload={p} size={44} />
          <div className="grow">
            <h1>{displayTitle(p)}</h1>
            <div className="meta">
              <span>{typeLabel(p)}</span>
              {vault ? <><span>·</span><span>{vault.name}</span></> : null}
            </div>
          </div>
        </header>

        <div className="fields">
          {builtin.length || (p.urls?.length && type === 'login') ? (
            <div className="group">
              {builtin.map(([spec, value]) => <ValueRow key={spec.key} label={spec.label} kind={spec.kind} value={value} cardNumber={spec.key === 'number'} leading={fieldLogo(spec.key, value)} />)}
              {type === 'login' && p.urls?.length ? <Websites urls={p.urls} /> : null}
            </div>
          ) : null}

          {type === 'environment' ? <Variables item={item} vaultName={vault?.name ?? ''} /> : null}

          {passkeysOf(p).length ? <Passkeys item={item} canEdit={canEdit} /> : null}

          {groups.map(([name, fields]) => (
            <div key={name || '_'} className="section" style={{ gap: 8 }}>
              {name ? <div className="group-title">{name}</div> : null}
              <div className="group">
                {fields.map((f: CustomField) => <ValueRow key={f.id} label={f.label} kind={kindOf(f.kind)} value={f.value} />)}
              </div>
            </div>
          ))}

          {p.attachments?.length ? <Files item={item} files={p.attachments} /> : null}

          {p.notes ? (
            <div className="section" style={{ gap: 8 }}>
              <div className="group-title">Notes</div>
              <div className="card" style={{ padding: '16px 18px', whiteSpace: 'pre-wrap', wordBreak: 'break-word', userSelect: 'text' }}>{p.notes}</div>
            </div>
          ) : null}

          <p className="faint tiny" style={{ textAlign: 'center', marginTop: 8 }}>
            Last updated {new Date(item.updatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
          </p>
        </div>
      </article></Report>
      {moving ? <MoveItemModal item={item} onClose={() => setMoving(false)} onMoved={(m) => { setMoving(false); onMoved(m); toast(`Moved to ${store.vault(m.vaultId)?.name}`) }} /> : null}
      {deleting ? (
        <Confirm title={`Delete ${displayTitle(p)}?`} danger action="Delete"
          message="It’s removed from every device that can see this vault, along with its files. This can’t be undone."
          onClose={() => setDeleting(false)} onConfirm={async () => { await store.remove(item); onBack(); toast('Item deleted') }} />
      ) : null}
    </>
  )
}

function Websites({ urls }: { urls: string[] }) {
  const [open, setOpen] = useState(false)
  const shown = open ? urls : urls.slice(0, 1)
  return shown.map((url, i) => (
    <ValueRow key={`${url}-${i}`} label={i === 0 ? 'Website' : 'Website'} kind="url" value={url}
      display={host(url) || url} title={url}
      more={!open && i === 0 && urls.length > 1 ? urls.length - 1 : 0} onMore={() => setOpen(true)} />
  ))
}

/** An Environment's variables, each with a vs:// reference to copy. */
function Variables({ item, vaultName }: { item: Item; vaultName: string }) {
  const copy = useCopy()
  const vars = variablesOf(item.payload)
  const ref = (key: string) => writeReference({ vault: vaultName, item: displayTitle(item.payload), field: key })
  return (
    <div className="section" style={{ gap: 8 }}>
      <div className="group-title">Variables</div>
      <div className="group">
        {vars.length ? vars.map((v) => (
          <ValueRow key={v.key} label={v.key} kind={v.secret ? 'concealed' : 'text'} value={v.value} mono
            after={<IconButton label={`Copy reference ${ref(v.key)}`} onClick={() => copy(ref(v.key), 'Reference copied')}><Braces size={15} strokeWidth={1.75} /></IconButton>} />
        )) : <div className="field-row muted small">No variables yet. Edit to add some, or import a .env file.</div>}
      </div>
      {vars.length ? (
        <button type="button" className="link-btn small" style={{ alignSelf: 'flex-start' }}
          onClick={() => copy(writeDotEnv(vars.map((v) => [v.key, ref(v.key)])), '.env.vsp copied')}>
          Copy as .env.vsp (references only, safe to commit)
        </button>
      ) : null}
    </div>
  )
}

/** The network's or bank's logo beside a Card Type or Bank value it names. */
function fieldLogo(key: string, value: string): ReactNode {
  const network = key === 'card_type' ? networkNamed(value) : null
  if (network) return <NetworkLogo network={network} size={30} />
  const bank = key === 'bank_name' ? bankNamed(value) : null
  return bank ? <BankLogo bank={bank} size={30} /> : null
}

function ValueRow({ label, kind, value, cardNumber, display: displayOverride, title, more, onMore, mono: monoAlways, after, leading }: {
  label: string; kind: FieldKind; value: string; cardNumber?: boolean; display?: string; title?: string; more?: number; onMore?: () => void
  mono?: boolean; after?: ReactNode; leading?: ReactNode
}) {
  const [shown, setShown] = useState(false)
  const copy = useCopy(), report = useContext(Report)
  if (kind === 'totp') return <TotpRow label={label} value={value} />
  const secret = isSecret(kind)
  const display = secret && !shown ? '•'.repeat(Math.min(14, Math.max(8, value.length))) : cardNumber ? groupCardNumber(value) : (displayOverride ?? value)
  const copied = secret ? () => report('item.copied') : undefined
  const mono = secret && shown || kind === 'number' || (!!monoAlways && (!secret || shown))
  let extra: ReactNode = null
  if (kind === 'url') {
    const href = value.includes('://') ? value : `https://${value}`
    extra = <IconButton label="Open" onClick={() => window.open(href, '_blank', 'noopener,noreferrer')}><ExternalLink size={15} strokeWidth={1.75} /></IconButton>
  }
  return (
    <div className="field-row">
      {leading}
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="k">{label}</div>
        <div className={`v copyable ${mono ? 'mono' : ''}`} onClick={() => { void copy(value, `${label} copied`); copied?.() }} title={title ?? 'Click to copy'}>
          {kind === 'email' ? <span>{value}</span> : display}
        </div>
      </div>
      <div className="actions">
        {more ? <button type="button" className="more-count" onClick={onMore}>+{more}</button> : null}
        {secret ? <IconButton label={shown ? 'Hide' : 'Reveal'} onClick={() => { if (!shown) report('item.viewed'); setShown(!shown) }}>{shown ? <EyeOff size={15} strokeWidth={1.75} /> : <Eye size={15} strokeWidth={1.75} />}</IconButton> : null}
        {extra}
        {after}
        <CopyButton value={value} what={`${label} copied`} onCopy={copied} />
      </div>
    </div>
  )
}

function TotpRow({ label, value }: { label: string; value: string }) {
  const totp = parseTotp(value)
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [])
  const copy = useCopy(), report = useContext(Report)
  if (!totp) return <ValueRow label={label} kind="text" value={value} />
  const code = totpCode(totp, now)
  const left = totpRemaining(totp, now)
  const r = 11, c = 2 * Math.PI * r
  const color = left <= 5 ? 'var(--danger)' : left <= 10 ? 'var(--warning)' : 'var(--accent-text)'
  return (
    <div className="field-row">
      <div className="grow">
        <div className="k">{label}</div>
        <div className="totp">
          <span className="code copyable" style={{ cursor: 'pointer', color }} onClick={() => { void copy(code, 'Code copied'); report('item.copied') }}>{formatCode(code)}</span>
          <svg className="ring" width="28" height="28" viewBox="0 0 28 28" aria-label={`${left} seconds left`}>
            <circle cx="14" cy="14" r={r} fill="none" stroke="var(--strong)" strokeWidth="3" />
            <circle cx="14" cy="14" r={r} fill="none" stroke={color} strokeWidth="3" strokeLinecap="round"
              strokeDasharray={c} strokeDashoffset={c * (1 - left / totp.period)} transform="rotate(-90 14 14)" style={{ transition: 'stroke-dashoffset 1s linear' }} />
            <text x="14" y="18" textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--muted)">{left}</text>
          </svg>
        </div>
      </div>
      <div className="actions"><CopyButton value={code} what="Code copied" onCopy={() => report('item.copied')} /></div>
    </div>
  )
}

function Passkeys({ item, canEdit }: { item: Item; canEdit: boolean }) {
  const store = useStore()
  const toast = useToast()
  const [removing, setRemoving] = useState<Passkey | null>(null)
  const keys = passkeysOf(item.payload)
  return (
    <div className="section" style={{ gap: 8 }}>
      <div className="group-title">{keys.length > 1 ? 'Passkeys' : 'Passkey'}</div>
      <div className="group">
        {keys.map((k) => (
          <div key={k.id ?? k.credential_id} className="passkey-row">
            <span className="fico"><KeyRound size={18} /></span>
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="truncate" style={{ fontWeight: 600 }}>{k.user_display_name || k.user_name || 'Passkey'}</div>
              <div className="muted small truncate">
                {[k.rp_name && k.rp_name !== k.rp_id ? `${k.rp_name} (${k.rp_id})` : k.rp_id,
                  k.created ? `Created ${new Date(k.created).toLocaleDateString(undefined, { dateStyle: 'medium' })}` : ''].filter(Boolean).join(' · ')}
              </div>
            </div>
            {canEdit ? <IconButton label="Remove passkey" onClick={() => setRemoving(k)}><X size={17} /></IconButton> : null}
          </div>
        ))}
      </div>
      <p className="faint tiny" style={{ padding: '0 4px' }}>Sign in with passkeys from the VaultSpec Pass app on iPhone, iPad or Android.</p>
      {removing ? (
        <Confirm title="Remove this passkey?" danger action="Remove"
          message={`You won’t be able to sign in to ${removing.rp_id} with it any more. Remove it from your account on the site too.`}
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            const rest = keys.filter((k) => k !== removing)
            const payload = { ...item.payload }
            if (rest.length) payload.passkeys = rest; else delete payload.passkeys
            await store.save(payload, item, item.vaultId)
            setRemoving(null)
            toast('Passkey removed')
          }} />
      ) : null}
    </div>
  )
}

export function fileIcon(mime: string) {
  if (mime.startsWith('image/')) return Image
  if (mime === 'application/pdf' || mime.startsWith('text/')) return FileText
  return Paperclip
}

const PREVIEWABLE = /^(image\/(png|jpe?g|gif|webp|avif)|application\/pdf|text\/plain)$/

function Files({ item, files }: { item: Item; files: Attachment[] }) {
  const store = useStore()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const act = async (file: Attachment, mode: 'open' | 'save') => {
    setBusy(file.id); setError(null)
    // Open the tab now, while we still have the click, so pop-up blockers allow it
    const tab = mode === 'open' && PREVIEWABLE.test(file.mime) ? window.open('', '_blank') : null
    try {
      const blob = await store.openFile(item, file)
      if (tab) {
        const url = URL.createObjectURL(blob)
        tab.location.href = url
        setTimeout(() => URL.revokeObjectURL(url), 60_000)
      } else saveBlob(blob, file.name)
    } catch (e) {
      tab?.close()
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }
  return (
    <div className="section" style={{ gap: 8 }}>
      <div className="group-title">Files</div>
      <div className="group">
        {files.map((f) => {
          const Icon = fileIcon(f.mime)
          return (
            <div key={f.id} className="file-row">
              <span className="fico">{busy === f.id ? <Spinner /> : <Icon size={18} />}</span>
              <button className="grow" style={{ textAlign: 'left' }} onClick={() => act(f, 'open')} disabled={!!busy}>
                <span className="truncate" style={{ display: 'block', fontWeight: 600 }}>{f.name}</span>
                <span className="muted small">{formatBytes(f.size)}</span>
              </button>
              <IconButton label={`Download ${f.name}`} onClick={() => act(f, 'save')} disabled={!!busy}><Download size={17} /></IconButton>
            </div>
          )
        })}
      </div>
      <ErrorText>{error}</ErrorText>
    </div>
  )
}
