import { unzipSync, strFromU8 } from 'fflate'
import type { CustomField, FieldKind, ItemType, Payload } from '../lib/items'

/** RFC 4180 CSV: quoted fields, doubled quotes, newlines inside quotes, CRLF or LF. */
export function parseCSV(input: string, delimiter = ','): string[][] {
  const s = input.replace(/^﻿/, '')
  const rows: string[][] = []
  let row: string[] = [], field = '', quoted = false
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++ } else quoted = false
      } else field += c
    } else if (c === '"' && field === '') quoted = true
    else if (c === delimiter) { row.push(field); field = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++
      row.push(field); rows.push(row); row = []; field = ''
    } else field += c
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row) }
  return rows.filter((r) => r.some((x) => x.trim() !== ''))
}

/** CSV with a header row → objects keyed by lower-cased header. */
export function csvRecords(input: string): Record<string, string>[] {
  const rows = parseCSV(input)
  if (rows.length < 1) return []
  const header = rows[0].map((h) => h.trim().toLowerCase())
  return rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? '').trim()])))
}

export function csvHeader(input: string): string[] {
  return (parseCSV(input.split(/\r?\n/).slice(0, 5).join('\n'))[0] ?? []).map((h) => h.trim().toLowerCase())
}

export function requireColumns(input: string, needed: string[], source: string) {
  const header = csvHeader(input)
  const missing = needed.filter((n) => !header.includes(n))
  if (missing.length) {
    throw new ImportError(`This doesn’t look like a ${source} CSV export (missing “${missing.join('”, “')}”). Check that you picked the right file.`)
  }
}

export class ImportError extends Error {}

export function readZip(data: Uint8Array): Record<string, Uint8Array> {
  try {
    return unzipSync(data)
  } catch {
    throw new ImportError('This file isn’t a readable ZIP archive.')
  }
}

export const zipText = (files: Record<string, Uint8Array>, test: (name: string) => boolean) => {
  const name = Object.keys(files).find((n) => test(n) && !n.startsWith('__MACOSX'))
  return name ? strFromU8(files[name]) : null
}

export function parseJSON(text: string, source: string): unknown {
  try {
    return JSON.parse(text.replace(/^﻿/, ''))
  } catch {
    throw new ImportError(`This isn’t a valid ${source} JSON export.`)
  }
}

// ─── Building payloads ───────────────────────────────────────────────────────

export function field(label: string, value: unknown, kind: FieldKind = 'text', section?: string): CustomField | null {
  const v = value == null ? '' : String(value).trim()
  if (!v) return null
  return { id: crypto.randomUUID(), label: label.trim() || 'Field', kind, value: v, ...(section ? { section } : {}) }
}

export function looksLikeUrl(s: string) {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(s) || /^[\w-]+(\.[\w-]+)+(\/|$)/.test(s)
}

interface Build {
  title?: string
  notes?: string
  favorite?: boolean
  urls?: (string | undefined | null)[]
  fields?: (CustomField | null)[]
  values?: Record<string, unknown>
}

/** A payload with blanks left out, as the apps write it. */
export function item(type: ItemType, b: Build): Payload {
  const p: Payload = { type, title: (b.title ?? '').trim(), favorite: !!b.favorite }
  const notes = (b.notes ?? '').trim()
  if (notes) p.notes = notes
  for (const [k, v] of Object.entries(b.values ?? {})) {
    const s = v == null ? '' : String(v).trim()
    if (s) p[k] = s
  }
  if (type === 'login') {
    const urls = [...new Set((b.urls ?? []).map((u) => (u ?? '').trim()).filter((u) => u && u !== 'http://' && u !== 'https://'))]
    if (urls.length) p.urls = urls
  }
  const fields = (b.fields ?? []).filter((x): x is CustomField => !!x)
  if (fields.length) p.fields = fields
  return p
}

/** A login, or a note when there's no username, password or website. */
export function loginOrNote(b: Build & { username?: string; password?: string; totp?: string }): Payload {
  const has = [b.username, b.password, b.totp, ...(b.urls ?? [])].some((x) => (x ?? '').trim())
  if (!has) return item('note', b)
  return item('login', { ...b, values: { ...(b.values ?? {}), username: b.username, password: b.password, totp: b.totp } })
}

/** "MM/YY" from a month and a year in any form. */
export function expiry(month: unknown, year: unknown): string {
  const m = String(month ?? '').trim(), y = String(year ?? '').trim()
  if (!m && !y) return ''
  return `${m.padStart(2, '0')}/${y.length === 4 ? y.slice(2) : y}`
}

export const truthy = (v: unknown) => ['1', 'true', 'yes', 'y', 'x'].includes(String(v ?? '').trim().toLowerCase())
