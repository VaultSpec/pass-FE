import { useRef, useState } from 'react'
import { FileUp, Lock, LockOpen, Plus, X } from 'lucide-react'
import { keysProblem, looksSecret, parseDotEnv, type EnvVariable } from '../lib/env'
import { IconButton } from '../ui/kit'

/** A variable while it's edited: a stable row id even while its name is typed. */
export interface EditableVariable extends EnvVariable { rowId: string }

export const editable = (vars: EnvVariable[]): EditableVariable[] => vars.map((v) => ({ ...v, rowId: crypto.randomUUID() }))
export const cleaned = (rows: EditableVariable[]): EnvVariable[] =>
  rows.filter((r) => r.key).map(({ rowId: _, ...v }) => v as EnvVariable)

/** The editor's Variables section: names, values, which are hidden, and importing a .env file. */
export function EnvVariablesEditor({ rows, onChange }: { rows: EditableVariable[]; onChange: (rows: EditableVariable[]) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [note, setNote] = useState<string | null>(null)
  const problem = keysProblem(rows.map((r) => r.key))
  const update = (id: string, change: Partial<EnvVariable>) => onChange(rows.map((r) => (r.rowId === id ? { ...r, ...change } : r)))

  const importFile = async (file: File) => {
    const parsed = parseDotEnv(await file.text())
    let next = rows.filter((r) => r.key || r.value)
    let added = 0, updated = 0
    for (const [key, value] of parsed.variables) {
      if (next.some((r) => r.key === key)) { next = next.map((r) => (r.key === key ? { ...r, value } : r)); updated++ }
      else { next = [...next, { key, value, secret: looksSecret(key, value), rowId: crypto.randomUUID() }]; added++ }
    }
    onChange(next)
    const skipped = parsed.invalidLines.length ? ` Skipped line${parsed.invalidLines.length === 1 ? '' : 's'} ${parsed.invalidLines.join(', ')}.` : ''
    setNote(`${file.name}: ${added} added, ${updated} updated.${skipped}`)
  }

  return (
    <div className="section" style={{ gap: 8 }}>
      <div className="group-title">Variables</div>
      <div className="group">
        {rows.map((r) => (
          <div key={r.rowId} className="custom-field">
            <div className="head">
              <input className="input mono" value={r.key} placeholder="NAME" spellCheck={false} autoCapitalize="off" aria-label="Variable name"
                onChange={(e) => update(r.rowId, { key: e.target.value })} />
              <IconButton label={r.secret ? 'Hidden. Click to show it plainly' : 'Shown plainly. Click to hide it'}
                onClick={() => update(r.rowId, { secret: !r.secret })}>
                {r.secret ? <Lock size={15} strokeWidth={1.75} /> : <LockOpen size={15} strokeWidth={1.75} />}
              </IconButton>
              <IconButton label="Remove variable" onClick={() => onChange(rows.filter((x) => x.rowId !== r.rowId))}><X size={17} /></IconButton>
            </div>
            <input className="input mono" type={r.secret ? 'password' : 'text'} value={r.value} placeholder="value" spellCheck={false}
              autoComplete="off" aria-label={`Value of ${r.key || 'variable'}`} onChange={(e) => update(r.rowId, { value: e.target.value })} />
          </div>
        ))}
        {problem ? <p className="error-text small" style={{ padding: '8px 16px', color: 'var(--danger, #F87171)' }}>{problem}</p> : null}
        <button type="button" className="add-row" onClick={() => onChange([...rows, { key: '', value: '', secret: true, rowId: crypto.randomUUID() }])}>
          <span className="plus"><Plus size={15} /></span>
          <span className="grow">Add Variable</span>
        </button>
        <button type="button" className="add-row" onClick={() => input.current?.click()}>
          <span className="plus"><FileUp size={15} /></span>
          <span className="grow">Import .env File</span>
          <span className="muted small" style={{ fontWeight: 400 }}>read in this browser, never uploaded as a file</span>
        </button>
        <input ref={input} type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = '' }} />
      </div>
      {note ? <p className="muted small">{note}</p> : null}
      <p className="faint tiny">On a Mac, <code>vsp run --env-file .env.vsp -- npm start</code> puts these into a command’s environment.</p>
    </div>
  )
}
