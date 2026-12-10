import { useMemo, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import { AlertTriangle, ArrowLeft, Check, CheckCircle2, FileUp, Info, Layers, Search, ShieldCheck, X } from 'lucide-react'
import { ImportError } from '../import/util'
import { readFile, SOURCES } from '../import/sources'
import type { ImportFormat, ImportSource, ParseResult } from '../import/sources'
import { formatBytes, TYPES, typeOf } from '../lib/items'
import type { ItemType } from '../lib/items'
import { useStore } from '../lib/store'
import { argon2 } from '../crypto/kdf'
import { fromUtf8 } from '../crypto/vsp'
import { asEncryptedExport, decryptExport, WrongExportPassword } from '../lib/exportCrypto'
import { Button, ErrorText, Field, IconButton, Modal, PasswordInput } from '../ui/kit'
import { VaultBadge } from '../ui/itemIcons'
import { Page } from './Page'

const NEW_VAULT = '__new__'

type Stage =
  | { name: 'choose' }
  | { name: 'file' }
  | { name: 'importing'; done: number; total: number; label: string }
  | { name: 'done'; imported: number; failed: number; skipped: number; vaults: number; notes: string[]; firstVault: string }

export function ImportPage({ onMenu, onDone }: { onMenu: () => void; onDone: (vaultId: string | null) => void }) {
  const store = useStore()
  const [stage, setStage] = useState<Stage>({ name: 'choose' })
  const [source, setSource] = useState<ImportSource | null>(null)
  const [format, setFormat] = useState<ImportFormat | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const editable = store.vaults.filter((v) => v.canEdit)
  const [dest, setDest] = useState<string>(() => (store.selectedVault && editable.some((v) => v.id === store.selectedVault) ? store.selectedVault : editable[0]?.id) ?? NEW_VAULT)
  const [newName, setNewName] = useState('')
  const [parsing, setParsing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [parsed, setParsed] = useState<ParseResult | null>(null)
  /** The chosen file is a password-protected VaultSpec export: ask for its password before reading it. */
  const [sealed, setSealed] = useState(false)
  const [filePassword, setFilePassword] = useState('')

  const pick = (s: ImportSource) => {
    setSource(s); setFormat(s.formats[0]); setFile(null); setError(null); setNewName(`${s.name.split(' /')[0]} Import`)
    setStage({ name: 'file' })
  }

  const runImport = async () => {
    if (!file || !format) return
    setParsing(true); setError(null)
    try {
      let read = await readFile(file)
      const envelope = file.name.toLowerCase().endsWith('.json') ? asEncryptedExport(read.text()) : null
      if (envelope) {
        if (!sealed || !filePassword) { setSealed(true); return }
        const { contents, data } = await decryptExport(envelope, filePassword, argon2)
        let cached: string | null = null
        read = { name: `vaultspec-export.${contents}`, data: new Uint8Array(data), text: () => (cached ??= fromUtf8(data)) }
      }
      // Whatever source was picked, a protected VaultSpec export is read as VaultSpec
      const reader = envelope ? SOURCES.find((s) => s.id === 'vaultspec')!.formats[0] : format
      const result = await reader.parse(read)
      const named = result.groups.filter((g) => g.name && g.items.length)
      if (named.length > 1) setParsed(result)
      else await process(result, false)
    } catch (e) {
      setError(e instanceof ImportError || e instanceof WrongExportPassword ? e.message : `This file couldn’t be read. ${(e as Error).message}`)
    } finally {
      setParsing(false)
    }
  }

  /** separate: each named group becomes its own new vault (names may be edited). */
  const process = async (result: ParseResult, separate: boolean, names?: Record<string, string>) => {
    setParsed(null)
    const total = result.groups.reduce((n, g) => n + g.items.length, 0)
    setStage({ name: 'importing', done: 0, total, label: 'Preparing…' })
    let done = 0, failed = 0, created = 0
    let destId = dest
    try {
      const needsDest = !separate || result.groups.some((g) => !g.name)
      if (needsDest && dest === NEW_VAULT) { destId = await store.createVault(newName.trim() || 'Imported', 'folder'); created++ }
      const plan: { vaultId: string; items: typeof result.groups[number]['items']; label: string }[] = []
      for (const g of result.groups) {
        if (!g.items.length) continue
        if (separate && g.name) {
          const name = (names?.[g.name] ?? g.name).trim() || g.name
          setStage({ name: 'importing', done, total, label: `Creating “${name}”…` })
          const id = await store.createVault(name, 'folder')
          created++
          plan.push({ vaultId: id, items: g.items, label: name })
        } else {
          plan.push({ vaultId: destId, items: g.items, label: store.vault(destId)?.name ?? 'vault' })
        }
      }
      for (const step of plan) {
        const start = done
        setStage({ name: 'importing', done, total, label: `Encrypting into ${step.label}…` })
        failed += await store.importItems(step.vaultId, step.items, (n) => {
          done = start + n
          setStage({ name: 'importing', done, total, label: `Encrypting into ${step.label}…` })
        })
      }
      setStage({ name: 'done', imported: total - failed, failed, skipped: result.skipped, vaults: created, notes: result.notes, firstVault: plan[0]?.vaultId ?? destId })
    } catch (e) {
      setError((e as Error).message)
      setStage({ name: 'file' })
      await store.sync()
    }
  }

  const steps = ['Password manager', 'File', 'Import']
  const at = stage.name === 'choose' ? 0 : stage.name === 'file' ? 1 : 2

  return (
    <Page title="Import" onMenu={onMenu}
      subtitle="Bring your passwords from another app. Everything is read and encrypted in this browser; the file is never uploaded.">
      <div className="steps" aria-label="Progress">
        {steps.map((s, i) => (
          <span key={s} style={{ display: 'contents' }}>
            {i ? <span className="sep" /> : null}
            <span className={`step ${i === at ? 'on' : i < at ? 'done' : ''}`}>
              <span className="num">{i < at ? <Check size={13} /> : i + 1}</span>{s}
            </span>
          </span>
        ))}
      </div>

      {stage.name === 'choose' ? <ChooseSource onPick={pick} selected={source?.id} /> : null}

      {stage.name === 'file' && source && format ? (
        <div className="section" style={{ gap: 20 }}>
          <div className="row">
            <IconButton label="Choose another app" onClick={() => setStage({ name: 'choose' })}><ArrowLeft size={18} /></IconButton>
            <span className="source" style={{ border: 0, background: 'none', padding: 0 }}>
              <span className="mono-tile" style={{ ['--tile' as string]: source.tint }}>{source.monogram}</span>
            </span>
            <h2 style={{ fontSize: 20 }} className="grow">{source.name}</h2>
          </div>

          {source.formats.length > 1 ? (
            <div>
              <span className="label">File format</span>
              <div className="segmented" role="group" aria-label="File format">
                {source.formats.map((f) => (
                  <button key={f.id + f.label} aria-pressed={format === f} onClick={() => { setFormat(f); setFile(null); setError(null) }}>{f.label}</button>
                ))}
              </div>
            </div>
          ) : null}

          <div className="card" style={{ padding: '16px 18px' }}>
            <div style={{ fontWeight: 600, marginBottom: 8 }}>Export from {source.name}</div>
            <ol className="instructions">{format.steps.map((s) => <li key={s}>{s}</li>)}</ol>
          </div>

          <FilePicker file={file} accept={format.accept} onFile={(f) => { setFile(f); setError(null); setSealed(false); setFilePassword('') }} />
          {sealed ? (
            <Field label="Export password" hint="This export is password-protected. Enter the password chosen when it was exported.">
              <PasswordInput value={filePassword} onChange={(v) => { setFilePassword(v); setError(null) }} autoFocus mono={false} />
            </Field>
          ) : null}

          <label>
            <span className="label">Import into</span>
            <select className="select" value={dest} onChange={(e) => setDest(e.target.value)}>
              {editable.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              <option value={NEW_VAULT}>New vault…</option>
            </select>
          </label>
          {dest === NEW_VAULT ? (
            <label>
              <span className="label">New vault name</span>
              <input className="input" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={60} />
            </label>
          ) : null}
          <p className="hint" style={{ marginTop: -8 }}>If the file has several vaults or folders, you’ll choose whether to keep them separate next.</p>

          <ErrorText>{error}</ErrorText>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <Button size="lg" onClick={runImport} working={parsing} disabled={!file || (sealed && !filePassword) || (dest === NEW_VAULT && !newName.trim())}>
              <FileUp size={18} />Import
            </Button>
          </div>
        </div>
      ) : null}

      {stage.name === 'importing' ? (
        <div className="card stack" style={{ padding: 24, gap: 14 }}>
          <div className="row"><ShieldCheck size={20} style={{ color: 'var(--accent-text)' }} /><span className="grow" style={{ fontWeight: 600 }}>{stage.label}</span>
            <span className="muted small mono">{stage.done} / {stage.total}</span></div>
          <div className="progress"><i style={{ width: `${stage.total ? (stage.done / stage.total) * 100 : 0}%` }} /></div>
          <p className="hint">Keep this tab open until it finishes.</p>
        </div>
      ) : null}

      {stage.name === 'done' ? (
        <div className="section" style={{ gap: 20 }}>
          <div className="card stack" style={{ padding: 24, alignItems: 'center', textAlign: 'center', gap: 10 }}>
            <CheckCircle2 size={40} style={{ color: 'var(--success)' }} />
            <h2 style={{ fontSize: 22 }}>Import complete</h2>
            <p className="muted">{stage.imported} item{stage.imported === 1 ? ' is' : 's are'} now encrypted in your vault{stage.vaults > 1 ? 's' : ''}.</p>
          </div>
          <div className="stat-row">
            <div className="stat"><div className="n">{stage.imported}</div><div className="l">Imported</div></div>
            <div className="stat"><div className="n">{stage.vaults}</div><div className="l">New vaults</div></div>
            {stage.skipped ? <div className="stat"><div className="n">{stage.skipped}</div><div className="l">Skipped (unsupported)</div></div> : null}
            {stage.failed ? <div className="stat"><div className="n" style={{ color: 'var(--danger)' }}>{stage.failed}</div><div className="l">Failed</div></div> : null}
          </div>
          {stage.notes.map((n) => <div key={n} className="notice info"><Info size={18} /><span>{n}</span></div>)}
          {sealed ? null : <div className="notice"><AlertTriangle size={18} /><span>The export file you imported isn’t encrypted. Delete it from your computer and empty the trash.</span></div>}
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <Button variant="secondary" onClick={() => { setStage({ name: 'choose' }); setFile(null); setSource(null); setSealed(false); setFilePassword('') }}>Import Another</Button>
            <Button onClick={() => onDone(stage.vaults > 1 ? null : stage.firstVault)}>View Items</Button>
          </div>
        </div>
      ) : null}

      {parsed ? <MultiVaultChoice result={parsed} destName={dest === NEW_VAULT ? newName : store.vault(dest)?.name ?? ''}
        onCancel={() => setParsed(null)} onChoose={(separate, names) => void process(parsed, separate, names)} /> : null}
    </Page>
  )
}

function ChooseSource({ onPick, selected }: { onPick: (s: ImportSource) => void; selected?: string }) {
  const [q, setQ] = useState('')
  const list = useMemo(() => SOURCES.filter((s) => s.name.toLowerCase().includes(q.trim().toLowerCase())), [q])
  return (
    <div className="section" style={{ gap: 14 }}>
      <div className="row">
        <h2 style={{ fontSize: 18 }} className="grow">Which app are you moving from?</h2>
      </div>
      <div className="search" style={{ margin: 0 }}>
        <Search size={17} />
        <input className="input" placeholder="Search apps" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search apps" />
      </div>
      <div className="source-grid">
        {list.map((s) => (
          <button key={s.id} className="source" aria-pressed={selected === s.id} onClick={() => onPick(s)}>
            <span className="mono-tile" style={{ ['--tile' as string]: s.tint }}>{s.monogram}</span>
            <span className="nm">{s.name}</span>
          </button>
        ))}
      </div>
      {!list.length ? <p className="muted">Not listed? Choose <button className="link-btn" onClick={() => onPick(SOURCES[SOURCES.length - 1])}>Other (CSV)</button>; most apps can export a CSV file.</p> : null}
    </div>
  )
}

function FilePicker({ file, accept, onFile }: { file: File | null; accept: string[]; onFile: (f: File | null) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const drop = (e: DragEvent) => {
    e.preventDefault(); setOver(false)
    const f = e.dataTransfer.files[0]
    if (f) onFile(f)
  }
  if (file) {
    return (
      <div className="dropzone has-file" style={{ flexDirection: 'row', justifyContent: 'flex-start', padding: '14px 16px', textAlign: 'left' }}>
        <span className="fico" style={{ width: 40, height: 40, borderRadius: 12, display: 'grid', placeItems: 'center', background: 'var(--well)', border: '1px solid var(--outline)' }}><FileUp size={18} /></span>
        <span className="grow"><span style={{ display: 'block', fontWeight: 600 }} className="truncate">{file.name}</span><span className="muted small">{formatBytes(file.size)}</span></span>
        <IconButton label="Remove file" onClick={() => onFile(null)}><X size={18} /></IconButton>
      </div>
    )
  }
  return (
    <div className={`dropzone ${over ? 'over' : ''}`} role="button" tabIndex={0}
      onClick={() => input.current?.click()} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.current?.click() } }}
      onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={drop}>
      <span className="disc" style={{ width: 48, height: 48, color: 'var(--accent-text)' }}><FileUp size={22} /></span>
      <div style={{ fontWeight: 600 }}>Choose your export file</div>
      <div className="muted small">or drop it here · {accept.join(', ')}</div>
      <input ref={input} type="file" hidden accept={accept.join(',')} onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = '' }} />
    </div>
  )
}

function MultiVaultChoice({ result, destName, onChoose, onCancel }: {
  result: ParseResult; destName: string; onCancel: () => void; onChoose: (separate: boolean, names: Record<string, string>) => void
}) {
  const named = result.groups.filter((g) => g.name && g.items.length)
  const loose = result.groups.filter((g) => !g.name).reduce((n, g) => n + g.items.length, 0)
  const total = result.groups.reduce((n, g) => n + g.items.length, 0)
  const [separate, setSeparate] = useState(true)
  const [names, setNames] = useState<Record<string, string>>(() => Object.fromEntries(named.map((g) => [g.name, g.name])))
  const byType = useMemo(() => {
    const m = new Map<string, number>()
    for (const g of result.groups) for (const p of g.items) { const t = typeOf(p); const l = t ? TYPES[t as ItemType].label : 'Other'; m.set(l, (m.get(l) ?? 0) + 1) }
    return [...m].sort((a, b) => b[1] - a[1])
  }, [result])
  return (
    <Modal wide title={`This file has ${named.length} vaults`} onClose={onCancel} footer={<>
      <Button variant="secondary" onClick={onCancel}>Cancel</Button>
      <Button onClick={() => onChoose(separate, names)} disabled={separate && named.some((g) => !names[g.name]?.trim())}>
        Import {total} Item{total === 1 ? '' : 's'}
      </Button>
    </>}>
      <p className="muted small">{byType.map(([l, n]) => `${n} ${l}${n === 1 ? '' : 's'}`).join(' · ')}</p>
      <button className="choice" aria-pressed={separate} onClick={() => setSeparate(true)}>
        <span className="radio" />
        <span className="grow">
          <span className="t" style={{ display: 'block' }}>Create separate vaults</span>
          <span className="d" style={{ display: 'block' }}>
            Each one becomes a new VaultSpec vault, so things stay organised the way they were.
            {loose ? ` ${loose} item${loose === 1 ? '' : 's'} not in any vault or folder go to ${destName || 'the vault you chose'}.` : ''}
          </span>
          {separate ? (
            <span className="group-list" onClick={(e) => e.stopPropagation()}>
              {named.map((g) => (
                <span key={g.name} className="g">
                  <VaultBadge icon="folder" size={32} />
                  <input className="input" value={names[g.name] ?? ''} aria-label={`Name for ${g.name}`} maxLength={60}
                    onChange={(e) => setNames((n) => ({ ...n, [g.name]: e.target.value }))} />
                  <span className="muted small" style={{ flex: 'none', width: 72, textAlign: 'right' }}>{g.items.length} item{g.items.length === 1 ? '' : 's'}</span>
                </span>
              ))}
            </span>
          ) : null}
        </span>
      </button>
      <button className="choice" aria-pressed={!separate} onClick={() => setSeparate(false)}>
        <span className="radio" />
        <span className="grow">
          <span className="t" style={{ display: 'block' }}>Keep everything in one vault</span>
          <span className="d" style={{ display: 'block' }}>All {total} items go to <b style={{ color: 'var(--text)' }}>{destName || 'the vault you chose'}</b>.</span>
        </span>
        <Layers size={20} className="muted" />
      </button>
    </Modal>
  )
}
