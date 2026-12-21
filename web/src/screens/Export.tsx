import { useState } from 'react'
import { AlertTriangle, FileArchive, FileJson, FileSpreadsheet, LockKeyhole, Upload } from 'lucide-react'
import { buildExport, saveBlob } from '../lib/export'
import { EXPORT_PASSWORD_MIN } from '../lib/exportCrypto'
import type { ExportFormat } from '../lib/export'
import { useStore } from '../lib/store'
import { Button, ErrorText, Field, Modal, PasswordInput, useToast } from '../ui/kit'
import { VaultBadge } from '../ui/itemIcons'
import { Page } from './Page'

const FORMATS: { id: ExportFormat; title: string; detail: string; icon: typeof FileJson }[] = [
  { id: 'json', title: 'VaultSpec JSON', detail: 'Every item type and field, grouped by vault. Best for moving to VaultSpec on another account.', icon: FileJson },
  { id: 'zip', title: 'VaultSpec ZIP with files', detail: 'The JSON plus your attached files, decrypted, in one archive.', icon: FileArchive },
  { id: 'csv', title: 'CSV', detail: 'One row per item, readable by most password managers and spreadsheets. Extra fields go in a “fields” column.', icon: FileSpreadsheet },
]

export function ExportPage({ onMenu }: { onMenu: () => void }) {
  const store = useStore()
  const toast = useToast()
  const [format, setFormat] = useState<ExportFormat>('json')
  const blocked = store.rules.noExport, allowed = store.vaults.filter((v) => !v.orgId || !blocked.includes(v.orgId))
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(allowed.map((v) => v.id)))
  const [confirming, setConfirming] = useState(false)
  const [password, setPassword] = useState('')
  const [working, setWorking] = useState(false)
  const [progress, setProgress] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [protect, setProtect] = useState(true)
  const [filePassword, setFilePassword] = useState('')
  const [filePassword2, setFilePassword2] = useState('')
  const [fileError, setFileError] = useState<string | null>(null)

  const vaults = allowed.filter((v) => chosen.has(v.id))
  const items = store.items.filter((i) => vaults.some((v) => v.id === i.vaultId))
  const files = items.reduce((n, i) => n + (i.payload.attachments?.length ?? 0), 0)
  const encrypted = protect && format !== 'csv'

  const start = () => {
    if (encrypted) {
      if (filePassword.length < EXPORT_PASSWORD_MIN) return setFileError(`Use at least ${EXPORT_PASSWORD_MIN} characters.`)
      if (filePassword !== filePassword2) return setFileError('The passwords don’t match.')
    }
    setFileError(null)
    setConfirming(true)
  }

  const run = async () => {
    setWorking(true); setError(null)
    try {
      if (!(await store.checkPassword(password))) throw new Error('That password isn’t right.')
      const { blob, name } = await buildExport(format, vaults, items, (i, f) => store.openFile(i, f),
        (done, total) => setProgress(`Decrypting files ${done} of ${total}…`), encrypted ? filePassword : undefined)
      saveBlob(blob, name)
      void store.reportExport(vaults)
      toast('Export downloaded')
      setConfirming(false); setPassword(''); setFilePassword(''); setFilePassword2('')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setWorking(false); setProgress(null)
    }
  }

  return (
    <Page title="Export" onMenu={onMenu} subtitle="Download a copy of your vaults. Protect it with a password to keep it safe wherever you store it.">
      <section className="section">
        <div className="group-title">Format</div>
        {FORMATS.map((f) => (
          <button key={f.id} className="choice" aria-pressed={format === f.id} onClick={() => setFormat(f.id)}>
            <span className="radio" />
            <span className="grow"><span className="t" style={{ display: 'block' }}>{f.title}</span><span className="d" style={{ display: 'block' }}>{f.detail}</span></span>
            <f.icon size={22} className="muted" />
          </button>
        ))}
      </section>

      <section className="section">
        <div className="row"><div className="group-title grow" style={{ margin: '0 4px' }}>Vaults</div>
          <button className="link-btn small" onClick={() => setChosen(chosen.size === allowed.length ? new Set() : new Set(allowed.map((v) => v.id)))}>
            {chosen.size === allowed.length ? 'Select none' : 'Select all'}
          </button>
        </div>
        <div className="group">
          {allowed.map((v) => (
            <label key={v.id} className="group-row" style={{ cursor: 'pointer' }}>
              <VaultBadge icon={v.icon} size={36} />
              <span className="grow"><span style={{ display: 'block', fontWeight: 600 }}>{v.name}</span>
                <span className="muted small">{store.items.filter((i) => i.vaultId === v.id).length} items</span></span>
              <input type="checkbox" style={{ width: 18, height: 18, accentColor: 'var(--accent)' }} checked={chosen.has(v.id)}
                onChange={(e) => setChosen((s) => { const n = new Set(s); if (e.target.checked) n.add(v.id); else n.delete(v.id); return n })} />
            </label>
          ))}
        </div>
        {allowed.length < store.vaults.length ? <p className="muted small" style={{ margin: '4px 4px 0' }}>{store.orgs.filter((o) => blocked.includes(o.id)).map((o) => o.name).join(' and ')} doesn’t allow exporting its vaults.</p> : null}
      </section>

      {format !== 'csv' ? (
        <section className="section">
          <div className="group-title">Protection</div>
          <label className="group-row" style={{ cursor: 'pointer' }}>
            <LockKeyhole size={22} className="muted" />
            <span className="grow"><span style={{ display: 'block', fontWeight: 600 }}>Protect with a password</span>
              <span className="muted small">Encrypted with AES-256-GCM. Imports back into VaultSpec Pass on any device or account.</span></span>
            <input type="checkbox" style={{ width: 18, height: 18, accentColor: 'var(--accent)' }} checked={protect} onChange={(e) => setProtect(e.target.checked)} />
          </label>
          {protect ? (
            <div className="stack" style={{ gap: 12 }}>
              <Field label="Export password" hint={`At least ${EXPORT_PASSWORD_MIN} characters. You’ll need it to import the file; we can’t recover it.`}>
                <PasswordInput value={filePassword} onChange={(v) => { setFilePassword(v); setFileError(null) }} autoComplete="new-password" mono={false} />
              </Field>
              <Field label="Confirm export password">
                <PasswordInput value={filePassword2} onChange={(v) => { setFilePassword2(v); setFileError(null) }} autoComplete="new-password" mono={false} />
              </Field>
              <ErrorText>{fileError}</ErrorText>
            </div>
          ) : null}
        </section>
      ) : null}

      <div className="notice"><AlertTriangle size={18} /><span>
        {encrypted
          ? 'Keep the export password somewhere other than this vault. Without it, nobody, including us, can open the file.'
          : format === 'csv'
            ? 'CSV can’t be encrypted. Anyone with the file can read everything in it, so delete it once you’ve used it.'
            : 'Anyone with the exported file can read everything in it.'}
        {format !== 'zip' && files ? ` ${files} attached file${files === 1 ? ' isn’t' : 's aren’t'} included; choose ZIP to include them.` : ''}
      </span></div>

      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <span className="muted small grow">{items.length} item{items.length === 1 ? '' : 's'} from {vaults.length} vault{vaults.length === 1 ? '' : 's'}</span>
        <Button size="lg" disabled={!items.length} onClick={start}><Upload size={18} />Export</Button>
      </div>

      {confirming ? (
        <Modal title="Confirm it’s you" onClose={() => !working && setConfirming(false)} dismissable={!working} footer={<>
          <Button variant="secondary" onClick={() => setConfirming(false)} disabled={working}>Cancel</Button>
          <Button onClick={run} working={working} disabled={!password}>Download</Button>
        </>}>
          <p className="muted small">Enter your {store.account?.unlock_mode === 'second_password' ? 'second password' : 'password'} to export {items.length} items{encrypted ? ' in a password-protected file' : ' unencrypted'}.</p>
          <Field label={store.account?.unlock_mode === 'second_password' ? 'Second password' : 'Password'}>
            <PasswordInput value={password} onChange={setPassword} autoFocus mono={false} />
          </Field>
          {progress ? <p className="hint">{progress}</p> : null}
          <ErrorText>{error}</ErrorText>
        </Modal>
      ) : null}
    </Page>
  )
}
