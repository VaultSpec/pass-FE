import { useId, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import { ArrowLeft, Building2, Dices, Minus, Plus, QrCode, Sparkles, Trash2, X } from 'lucide-react'
import { ATTACHMENT_MAX_BYTES } from '../crypto/vsp'
import {
  CUSTOM_KINDS, FIELD_KIND_LABEL, formatBytes, generatePassword, generatePin, generateUsername, isSecret, kindOf, newPayload, otpauthLabel, strength, totpProblem, TYPES,
  typeOf,
} from '../lib/items'
import type { Attachment, CustomField, FieldKind, ItemType, Payload, UsernameOptions } from '../lib/items'
import { Failure, useStore } from '../lib/store'
import type { Item, NewFile } from '../lib/store'
import { Button, Confirm, ErrorText, IconButton, PasswordInput, Toggle, useOutside, useToast } from '../ui/kit'
import { vaultGroups, workSiteOrg } from '../lib/orgs'
import { ItemIcon } from '../ui/itemIcons'
import { fileIcon } from './ItemDetail'
import { ScanQrModal } from '../ui/ScanQr'
import { ALL_BANKS, ALL_NETWORKS, BANKS, detectNetwork, NETWORKS, promotingLegacyCardType } from '../lib/cards'
import { keysProblem, variablesOf, withVariables } from '../lib/env'
import { cleaned, editable as editableVariables, EnvVariablesEditor } from './EnvVariables'
import type { EditableVariable } from './EnvVariables'

const GEN_KEYS = new Set(['password', 'credential', 'passphrase'])
type Generate = 'password' | 'username' | 'pin'
const generatorFor = (type: ItemType, key: string): Generate | undefined =>
  GEN_KEYS.has(key) ? 'password' : key === 'pin' ? 'pin' : key === 'username' && type !== 'one_time_code' ? 'username' : undefined

/** The Generator screen's last choices, so the editor's buttons make the same kind of username or PIN. */
function generatorPref<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v == null ? fallback : { ...fallback, ...JSON.parse(v) } } catch { return fallback }
}
const newUsername = () => generateUsername(generatorPref<UsernameOptions>('vsp.web.gen.username', { words: 2, separator: '', capitalize: true, digits: true }))
const newPin = () => {
  let n = 6
  try { n = Number(JSON.parse(localStorage.getItem('vsp.web.gen.pin') ?? '6')) } catch { /* default */ }
  return generatePin(Number.isInteger(n) && n >= 3 && n <= 16 ? n : 6)
}

export function ItemEditor({ item, type, prefill, onCancel, onSaved, onDeleted }: {
  item: Item | null; type: ItemType; prefill?: Partial<Payload>; onCancel: () => void; onSaved: (i: Item) => void; onDeleted: () => void
}) {
  const store = useStore()
  const toast = useToast()
  const base: Payload = item ? promotingLegacyCardType(item.payload) : { ...newPayload(type), ...prefill }
  const editType = typeOf(base)
  const specs = editType ? TYPES[editType].fields : []
  const editable = store.vaults.filter((v) => v.canEdit)

  const [title, setTitle] = useState(base.title ?? '')
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(specs.map((s) => [s.key, typeof base[s.key] === 'string' ? base[s.key] as string : ''])))
  const [urls, setUrls] = useState<string[]>(base.urls?.length ? base.urls : [''])
  const [notes, setNotes] = useState(base.notes ?? '')
  const [favorite, setFavorite] = useState(!!base.favorite)
  const [fields, setFields] = useState<CustomField[]>(base.fields ?? [])
  const [variables, setVariables] = useState<EditableVariable[]>(() => editableVariables(variablesOf(base)))
  const [kept, setKept] = useState<Attachment[]>(base.attachments ?? [])
  const [added, setAdded] = useState<NewFile[]>([])
  const [vaultId, setVaultId] = useState(() => item?.vaultId
    ?? (store.selectedVault && editable.some((v) => v.id === store.selectedVault) ? store.selectedVault : editable[0]?.id ?? ''))
  const chosen = store.vaults.find((v) => v.id === vaultId)
  const chosenOrg = chosen?.orgId ? store.orgs.find((o) => o.id === chosen.orgId) : null
  // New logins for a work site belong in a work vault: suggested, never moved without asking
  const workOrg = !item && editType === 'login' ? workSiteOrg(store.orgs.filter((o) => o.status === 'active'), urls, values.username) : null
  const workVault = workOrg ? editable.find((v) => v.orgId === workOrg.id && v.kind === 'private') ?? editable.find((v) => v.orgId === workOrg.id) : null
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [dragging, setDragging] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  const set = (key: string, v: string) => setValues((x) => ({ ...x, [key]: v }))

  /** A scanned otpauth:// link: fill in what's still empty from its label. */
  const scanned = (link: string) => {
    const { issuer, account } = otpauthLabel(link)
    if (!title.trim() && issuer) setTitle(issuer)
    setValues((x) => ({
      ...x,
      ...(specs.some((s) => s.key === 'issuer') && !x.issuer?.trim() && issuer ? { issuer } : {}),
      ...(specs.some((s) => s.key === 'username') && !x.username?.trim() && account ? { username: account } : {}),
    }))
  }

  const addFiles = async (list: FileList | File[]) => {
    const files = [...list]
    if (kept.length + added.length + files.length > 50) return setError('An item can have up to 50 files.')
    const tooBig = files.find((f) => f.size > ATTACHMENT_MAX_BYTES)
    if (tooBig) return setError(`“${tooBig.name}” is over 25 MB.`)
    const read = await Promise.all(files.map(async (f) => ({
      id: crypto.randomUUID(), name: f.name, mime: f.type || 'application/octet-stream', data: new Uint8Array(await f.arrayBuffer()),
    })))
    setAdded((a) => [...a, ...read])
    setError(null)
  }

  const save = async () => {
    const badTotp = [
      ...specs.filter((s) => s.kind === 'totp').map((s) => [s.label, values[s.key] ?? ''] as const),
      ...fields.filter((f) => f.kind === 'totp').map((f) => [f.label || 'One-Time Password', f.value] as const),
    ].map(([label, v]) => [label, totpProblem(v)] as const).find(([, problem]) => problem)
    if (badTotp) return setError(`${badTotp[0]}: ${badTotp[1]}`)
    const badKeys = editType === 'environment' ? keysProblem(variables.map((v) => v.key)) : null
    if (badKeys) return setError(badKeys)
    setWorking(true); setError(null)
    try {
      let payload: Payload = { ...base, title: title.trim(), favorite }
      if (editType === 'environment') payload = withVariables(payload, cleaned(variables))
      for (const s of specs) {
        const v = values[s.key] ?? ''
        if (v.trim()) payload[s.key] = s.kind === 'multiline' || s.kind === 'concealed_multiline' ? v : v.trim()
        else delete payload[s.key]
      }
      if (editType === 'login') {
        const clean = urls.map((u) => u.trim()).filter(Boolean)
        if (clean.length) payload.urls = clean; else delete payload.urls
      }
      if (notes.trim()) payload.notes = notes; else delete payload.notes
      const cleanFields = fields.filter((f) => f.label.trim() || f.value.trim())
      if (cleanFields.length) payload.fields = cleanFields; else delete payload.fields
      if (kept.length) payload.attachments = kept; else delete payload.attachments
      const removed = (base.attachments ?? []).filter((a) => !kept.some((k) => k.id === a.id))
      const saved = await store.save(payload, item, vaultId, added, removed)
      toast(item ? 'Saved' : 'Item added')
      onSaved(saved)
    } catch (e) {
      setError(e instanceof Failure ? e.message : (e as Error).message)
      setWorking(false)
    }
  }

  const sectionNames = [...new Set(fields.map((f) => (f.section ?? '').trim()).filter(Boolean))]
  const addField = (kind: FieldKind, section = '') =>
    setFields((fs) => [...fs, { id: crypto.randomUUID(), label: FIELD_KIND_LABEL[kind], kind, value: '', ...(section ? { section } : {}) }])

  const onDrop = (e: DragEvent) => {
    e.preventDefault(); setDragging(false)
    if (e.dataTransfer.files.length) void addFiles(e.dataTransfer.files)
  }

  return (
    <div onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true) } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false) }} onDrop={onDrop} style={{ minHeight: '100%' }}>
      <div className="detail-head">
        <IconButton label="Cancel" onClick={onCancel} disabled={working}><ArrowLeft size={20} /></IconButton>
        <span className="muted small">{working && added.length ? 'Encrypting and uploading…' : item ? 'Editing' : `New ${editType ? TYPES[editType].label : 'Item'}`}</span>
        <div className="grow" />
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={working}>Cancel</Button>
        <Button size="sm" onClick={save} working={working} disabled={!vaultId}>Save</Button>
      </div>
      <form className="editor" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <div className="row" style={{ gap: 16 }}>
          <ItemIcon payload={{ ...base, ...values, title, urls }} size={44} />
          <input className="editor-title" placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus={!item} aria-label="Title" />
        </div>

        {!item && editable.length > 1 ? (
          <label>
            <span className="label">Vault</span>
            <select className="select" value={vaultId} onChange={(e) => setVaultId(e.target.value)}>
              {vaultGroups({ vaults: editable, orgs: store.orgs }).map(({ org, vaults }, _, all) => all.length === 1
                ? vaults.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)
                : <optgroup key={org?.id ?? 'personal'} label={org?.name ?? 'Personal'}>{vaults.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</optgroup>)}
            </select>
            {chosenOrg ? <span className="hint" style={{ display: 'block', marginTop: 6 }}>{chosenOrg.name}’s owners can open this vault.</span> : null}
          </label>
        ) : null}

        {!item && workOrg && workVault && chosen?.orgId !== workOrg.id ? (
          <div className="notice info" style={{ alignItems: 'center' }}>
            <Building2 size={18} />
            <span className="grow">This looks like a work login for {workOrg.name}. Save it in your work vault?</span>
            <Button type="button" size="sm" variant="secondary" onClick={() => setVaultId(workVault.id)}>Use “{workVault.name}”</Button>
          </div>
        ) : null}

        {specs.length || editType === 'login' ? (
          <div className="card form-group">
            {specs.map((s) => (
              <label key={s.key}>
                <span className="label">{s.label}</span>
                <FieldInput kind={s.kind} value={values[s.key] ?? ''} onChange={(v) => set(s.key, v)} generate={generatorFor(type, s.key)} onScanned={scanned}
                  {...choicesFor(editType, s.key, values)} />
              </label>
            ))}
            {editType === 'login' ? (
              <div>
                <span className="label">Websites</span>
                <div className="stack" style={{ gap: 8 }}>
                  {urls.map((u, i) => (
                    <div key={i} className="row" style={{ gap: 6 }}>
                      <input className="input" value={u} placeholder="https://example.com" inputMode="url" spellCheck={false}
                        onChange={(e) => setUrls((x) => x.map((y, j) => (j === i ? e.target.value : y)))} aria-label={`Website ${i + 1}`} />
                      {urls.length > 1 ? <IconButton label="Remove website" onClick={() => setUrls((x) => x.filter((_, j) => j !== i))}><Minus size={17} /></IconButton> : null}
                    </div>
                  ))}
                  <button type="button" className="link-btn small" style={{ alignSelf: 'flex-start' }} onClick={() => setUrls((x) => [...x, ''])}>+ Add another website</button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {editType === 'environment' ? <EnvVariablesEditor rows={variables} onChange={setVariables} /> : null}

        {['', ...sectionNames].map((section) => {
          const inSection = fields.filter((f) => (f.section ?? '').trim() === section)
          if (section === '' && !inSection.length) return null
          return (
            <div key={section || '_'} className="section" style={{ gap: 8 }}>
              {section ? <div className="group-title">{section}</div> : null}
              <div className="group">
                {inSection.map((f) => (
                  <div key={f.id} className="custom-field">
                    <div className="head">
                      <input className="input" value={f.label} onChange={(e) => setFields((fs) => fs.map((x) => (x.id === f.id ? { ...x, label: e.target.value } : x)))} aria-label="Field name" />
                      <span className="badge" style={{ flex: 'none' }}>{FIELD_KIND_LABEL[kindOf(f.kind)]}</span>
                      <IconButton label="Remove field" onClick={() => setFields((fs) => fs.filter((x) => x.id !== f.id))}><X size={17} /></IconButton>
                    </div>
                    <FieldInput kind={kindOf(f.kind)} value={f.value} generate={kindOf(f.kind) === 'concealed' ? 'password' : undefined} onScanned={scanned}
                      onChange={(v) => setFields((fs) => fs.map((x) => (x.id === f.id ? { ...x, value: v } : x)))} />
                  </div>
                ))}
                {section ? <AddFieldRow label={`Add field to ${section}`} onAdd={(k) => addField(k, section)} /> : null}
              </div>
            </div>
          )
        })}

        <div className="group">
          <AddFieldRow label="Add Field" onAdd={(k) => addField(k)} />
          <AddSectionRow onAdd={(name) => addField('text', name)} existing={sectionNames} />
        </div>

        <div className="section" style={{ gap: 8 }}>
          <div className="group-title">Files</div>
          <div className={`group ${dragging ? 'dropping' : ''}`} style={dragging ? { borderColor: 'var(--accent-text)' } : undefined}>
            {kept.map((f) => <FileLine key={f.id} name={f.name} mime={f.mime} detail={formatBytes(f.size)} onRemove={() => setKept((k) => k.filter((x) => x.id !== f.id))} />)}
            {added.map((f) => <FileLine key={f.id} name={f.name} mime={f.mime} detail={`${formatBytes(f.data.length)} · new`} onRemove={() => setAdded((a) => a.filter((x) => x.id !== f.id))} />)}
            <button type="button" className="add-row" onClick={() => fileInput.current?.click()} disabled={working}>
              <span className="plus"><Plus size={15} /></span>
              <span className="grow">Add Files</span>
              <span className="muted small" style={{ fontWeight: 400 }}>or drop them here · up to 25 MB each</span>
            </button>
          </div>
          <input ref={fileInput} type="file" multiple hidden onChange={(e) => { if (e.target.files) void addFiles(e.target.files); e.target.value = '' }} />
        </div>

        <label>
          <span className="label">Notes</span>
          <textarea className="textarea" value={notes} onChange={(e) => setNotes(e.target.value)} rows={editType === 'note' ? 10 : 4} />
        </label>

        <div className="card row" style={{ padding: '14px 16px' }}>
          <span className="grow" style={{ fontWeight: 600 }}>Favorite</span>
          <Toggle checked={favorite} onChange={setFavorite} label="Favorite" />
        </div>

        <ErrorText>{error}</ErrorText>

        {item ? (
          <Button type="button" variant="danger" onClick={() => setDeleting(true)} disabled={working}><Trash2 size={16} />Delete Item</Button>
        ) : null}
        <button type="submit" hidden />
      </form>
      {deleting && item ? (
        <Confirm title="Delete this item?" danger action="Delete" onClose={() => setDeleting(false)}
          message="It’s removed from every device that can see this vault, along with its files. This can’t be undone."
          onConfirm={async () => { await store.remove(item); toast('Item deleted'); onDeleted() }} />
      ) : null}
    </div>
  )
}

/** Card Type and Bank: a list to pick from (networks, Indian banks); typing anything else still works. */
function choicesFor(type: ItemType | null, key: string, values: Record<string, string>): { choices?: string[]; placeholder?: string } {
  if (type === 'card' && key === 'card_type') {
    const detected = detectNetwork(values.number ?? '')
    return { choices: ALL_NETWORKS.map((n) => NETWORKS[n].name), placeholder: detected ? `${NETWORKS[detected].name} (from the number)` : 'Choose or type' }
  }
  if ((type === 'card' || type === 'bank_account') && key === 'bank_name') {
    return { choices: ALL_BANKS.map((b) => BANKS[b].name), placeholder: 'Choose or type a bank' }
  }
  return {}
}

function FieldInput({ kind, value, onChange, generate, onScanned, choices, placeholder }: {
  kind: FieldKind; value: string; onChange: (v: string) => void; generate?: Generate; onScanned?: (link: string) => void
  choices?: string[]; placeholder?: string
}) {
  const listId = useId()
  const store = useStore()
  const [scanning, setScanning] = useState(false)
  if (kind === 'totp') {
    return (
      <div className="row" style={{ gap: 6 }}>
        <input className="input mono" value={value} onChange={(e) => onChange(e.target.value)} spellCheck={false} autoComplete="off"
          placeholder="Setup key or otpauth:// link" />
        <IconButton label="Scan QR code" onClick={() => setScanning(true)}><QrCode size={18} /></IconButton>
        {scanning ? <ScanQrModal onClose={() => setScanning(false)} onResult={(link) => { setScanning(false); onChange(link); onScanned?.(link) }} /> : null}
      </div>
    )
  }
  if (kind === 'multiline') return <textarea className="textarea" value={value} onChange={(e) => onChange(e.target.value)} rows={3} />
  if (kind === 'concealed_multiline') return <textarea className="textarea mono" value={value} onChange={(e) => onChange(e.target.value)} rows={4} spellCheck={false} />
  if (isSecret(kind)) {
    const s = strength(value)
    return (
      <div>
        <PasswordInput value={value} onChange={onChange} autoComplete="new-password"
          extra={generate ? <IconButton label={generate === 'pin' ? 'Generate PIN' : 'Generate password'} onClick={() => {
            const secret = generate === 'pin' ? newPin() : generatePassword(20, { digits: true, symbols: true })
            onChange(secret)
            void store.rememberGenerated(secret)
          }}><Dices size={17} /></IconButton> : null} />
        {generate === 'password' && value ? <div className="strength" data-s={s.score} title={s.label}><i /><i /><i /><i /></div> : null}
      </div>
    )
  }
  if (generate === 'username') {
    return (
      <div className="row" style={{ gap: 6 }}>
        <input className="input" value={value} onChange={(e) => onChange(e.target.value)} spellCheck={false} autoComplete="off" />
        <IconButton label="Generate username" onClick={() => onChange(newUsername())}><Sparkles size={17} /></IconButton>
      </div>
    )
  }
  if (choices) {
    return (
      <>
        <input className="input" value={value} onChange={(e) => onChange(e.target.value)} list={listId} placeholder={placeholder}
          spellCheck={false} autoComplete="off" />
        <datalist id={listId}>{choices.map((c) => <option key={c} value={c} />)}</datalist>
      </>
    )
  }
  const type = kind === 'date' ? 'date' : kind === 'month_year' ? 'month' : kind === 'email' ? 'email' : kind === 'phone' ? 'tel' : kind === 'url' ? 'url' : 'text'
  return (
    <input className={`input ${kind === 'number' ? 'mono' : ''}`} type={type} value={value} onChange={(e) => onChange(e.target.value)}
      inputMode={kind === 'number' ? 'numeric' : undefined} spellCheck={kind === 'text'} />
  )
}

function AddFieldRow({ label, onAdd }: { label: string; onAdd: (k: FieldKind) => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useOutside(ref, () => setOpen(false), open)
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button type="button" className="add-row" onClick={() => setOpen(!open)}>
        <span className="plus"><Plus size={15} /></span>{label}
      </button>
      {open ? (
        <div className="menu" style={{ left: 12, top: 50 }}>
          {CUSTOM_KINDS.map((k) => <button type="button" key={k} onClick={() => { onAdd(k); setOpen(false) }}>{FIELD_KIND_LABEL[k]}</button>)}
        </div>
      ) : null}
    </div>
  )
}

function AddSectionRow({ onAdd, existing }: { onAdd: (name: string) => void; existing: string[] }) {
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState('')
  if (!naming) {
    return <button type="button" className="add-row" onClick={() => setNaming(true)}><span className="plus"><Plus size={15} /></span>Add Section</button>
  }
  const done = () => {
    const n = name.trim()
    if (n && !existing.includes(n)) onAdd(n)
    setNaming(false); setName('')
  }
  return (
    <div className="row" style={{ padding: '10px 12px 10px 16px' }}>
      <input className="input" autoFocus placeholder="Section name" value={name} onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); done() } if (e.key === 'Escape') setNaming(false) }} />
      <Button type="button" size="sm" onClick={done} disabled={!name.trim()}>Add</Button>
    </div>
  )
}

function FileLine({ name, mime, detail, onRemove }: { name: string; mime: string; detail: string; onRemove: () => void }) {
  const Icon = fileIcon(mime)
  return (
    <div className="file-row">
      <span className="fico"><Icon size={18} /></span>
      <span className="grow">
        <span className="truncate" style={{ display: 'block', fontWeight: 600 }}>{name}</span>
        <span className="muted small">{detail}</span>
      </span>
      <IconButton label={`Remove ${name}`} onClick={onRemove}><X size={17} /></IconButton>
    </div>
  )
}
