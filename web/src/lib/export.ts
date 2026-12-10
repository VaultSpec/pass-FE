import { strToU8, zipSync } from 'fflate'
import type { VaultSpecExport } from '../import/sources'
import { displayTitle, text, TYPES, typeOf } from './items'
import type { Attachment, Payload } from './items'
import type { Item, VaultInfo } from './store'
import { argon2 } from '../crypto/kdf'
import { encryptExport } from './exportCrypto'

export type ExportFormat = 'json' | 'zip' | 'csv'

const stamp = () => new Date().toISOString().slice(0, 10)

export function exportJSON(vaults: VaultInfo[], items: Item[], stripKeys: boolean): VaultSpecExport {
  return {
    format: 'vaultspec-pass-export',
    version: 1,
    exported_at: new Date().toISOString(),
    vaults: vaults.map((v) => ({
      name: v.name,
      icon: v.icon || undefined,
      items: items.filter((i) => i.vaultId === v.id).map((i) => {
        if (!i.payload.attachments?.length) return i.payload
        // File keys are useless outside VaultSpec; the ZIP carries the files themselves.
        const attachments = i.payload.attachments.map(({ key: _k, ...a }) => (void _k, stripKeys ? { ...a, file: fileName(i, a as Attachment) } : a))
        return { ...i.payload, attachments } as Payload
      }),
    })),
  }
}

function fileName(_item: Item, a: Pick<Attachment, 'id' | 'name'>) {
  const safe = a.name.replace(/[\\/:*?"<>|\0]/g, '_').slice(0, 120) || 'file'
  return `files/${a.id.slice(0, 8)}-${safe}`
}

function csvCell(v: string) {
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
}

/** Logins and everything else as one flat CSV that most password managers can read. */
export function exportCSV(vaults: VaultInfo[], items: Item[]): string {
  const names = new Map(vaults.map((v) => [v.id, v.name]))
  const header = ['folder', 'type', 'name', 'url', 'username', 'password', 'totp', 'notes', 'fields', 'favorite']
  const rows = items.filter((i) => names.has(i.vaultId)).map((i) => {
    const p = i.payload
    const t = typeOf(p)
    const builtin = t ? TYPES[t].fields.filter((s) => !['username', 'password', 'totp'].includes(s.key)) : []
    const extra = [
      ...builtin.map((s) => [s.label, text(p, s.key)]),
      ...(p.fields ?? []).map((x) => [x.section ? `${x.section} / ${x.label}` : x.label, x.value]),
    ].filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n')
    return [
      names.get(i.vaultId) ?? '', p.type, displayTitle(p), (p.urls ?? []).join(','), text(p, 'username'),
      text(p, 'password'), text(p, 'totp'), p.notes ?? '', extra, p.favorite ? '1' : '',
    ].map((v) => csvCell(String(v)))
  })
  return [header.join(','), ...rows.map((r) => r.join(','))].join('\r\n') + '\r\n'
}

export async function buildExport(
  format: ExportFormat, vaults: VaultInfo[], items: Item[],
  openFile: (item: Item, file: Attachment) => Promise<Blob>,
  onFile?: (done: number, total: number) => void,
  password?: string,
): Promise<{ blob: Blob; name: string }> {
  const plain = await buildPlainExport(format, vaults, items, openFile, onFile)
  if (!password || format === 'csv') return plain
  // Password-protected: the JSON or ZIP sealed inside a small JSON wrapper (FE/spec/protocol.md, "Encrypted exports")
  const sealed = await encryptExport(new Uint8Array(await plain.blob.arrayBuffer()), format, password, argon2)
  return { blob: new Blob([JSON.stringify(sealed)], { type: 'application/json' }), name: `vaultspec-pass-${stamp()}-encrypted.json` }
}

async function buildPlainExport(
  format: ExportFormat, vaults: VaultInfo[], items: Item[],
  openFile: (item: Item, file: Attachment) => Promise<Blob>,
  onFile?: (done: number, total: number) => void,
): Promise<{ blob: Blob; name: string }> {
  const chosen = items.filter((i) => vaults.some((v) => v.id === i.vaultId))
  if (format === 'csv') {
    return { blob: new Blob([exportCSV(vaults, chosen)], { type: 'text/csv' }), name: `vaultspec-pass-${stamp()}.csv` }
  }
  if (format === 'json') {
    const json = JSON.stringify(exportJSON(vaults, chosen, false), null, 2)
    return { blob: new Blob([json], { type: 'application/json' }), name: `vaultspec-pass-${stamp()}.json` }
  }
  const zip: Record<string, Uint8Array> = {
    'vaultspec-export.json': strToU8(JSON.stringify(exportJSON(vaults, chosen, true), null, 2)),
  }
  const withFiles = chosen.flatMap((i) => (i.payload.attachments ?? []).map((a) => [i, a] as const))
  let done = 0
  for (const [i, a] of withFiles) {
    const blob = await openFile(i, a)
    zip[fileName(i, a)] = new Uint8Array(await blob.arrayBuffer())
    onFile?.(++done, withFiles.length)
  }
  const out = zipSync(zip, { level: 6 })
  return { blob: new Blob([out as BlobPart], { type: 'application/zip' }), name: `vaultspec-pass-${stamp()}.zip` }
}

export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
