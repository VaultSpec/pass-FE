/**
 * Environment items, .env files and secret references (protocol.md §6, Environments).
 * Mirrors Model/Environment.swift; checked against spec/env-vectors.json.
 */
import { TYPES, isSecret, kindOf, text, typeOf, type Payload } from './items'

/** One `KEY=value` pair of an Environment item. Unknown properties are kept as they are. */
export interface EnvVariable { key: string; value: string; secret: boolean; [k: string]: unknown }

const KEY = /^[A-Za-z_][A-Za-z0-9_.-]*$/
export const isValidKey = (key: string) => KEY.test(key)

/** An Environment item's variables, in order; later duplicates of a key are ignored. */
export function variablesOf(p: Payload): EnvVariable[] {
  if (!Array.isArray(p.variables)) return []
  const seen = new Set<string>()
  const out: EnvVariable[] = []
  for (const raw of p.variables as unknown[]) {
    if (!raw || typeof raw !== 'object' || typeof (raw as { key?: unknown }).key !== 'string') continue
    const v = raw as Record<string, unknown>
    const key = v.key as string
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push({ ...v, key, value: typeof v.value === 'string' ? v.value : '', secret: typeof v.secret === 'boolean' ? v.secret : true })
  }
  return out
}

/** The payload with these variables; empty keys and later duplicates are dropped. */
export function withVariables(p: Payload, variables: EnvVariable[]): Payload {
  const seen = new Set<string>()
  const clean = variables.filter((v) => v.key && !seen.has(v.key) && seen.add(v.key))
  const next: Payload = { ...p }
  if (clean.length) next.variables = clean.map((v) => ({ ...v }))
  else delete next.variables
  return next
}

/** What's wrong with a list of keys being edited, if anything. */
export function keysProblem(keys: string[]): string | null {
  const named = keys.filter(Boolean)
  const bad = named.find((k) => !isValidKey(k))
  if (bad) return `“${bad}” isn’t a valid name: letters, digits, _ . - and not starting with a digit.`
  const seen = new Set<string>()
  const dup = named.find((k) => seen.has(k) || !seen.add(k))
  return dup ? `${dup} is there twice.` : null
}

// MARK: .env files

export interface ParsedEnv { variables: [string, string][]; invalidLines: number[] }

const isBlank = (c: string | undefined) => c === ' ' || c === '\t'
const dropBlanks = (s: string) => s.replace(/^[ \t]+/, '')

function unquoted(rest: string): string {
  let end = rest.length
  for (let i = 1; i < rest.length; i++) {
    if (rest[i] === '#' && isBlank(rest[i - 1])) { end = i; break }
  }
  return rest.slice(0, end).replace(/[ \t]+$/, '')
}

/** Reads a .env file (protocol §6, `.env` files). */
export function parseDotEnv(input: string): ParsedEnv {
  const lines = input.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l))
  const variables: [string, string][] = []
  const invalid: number[] = []
  const put = (k: string, v: string) => {
    const at = variables.findIndex(([key]) => key === k)
    if (at >= 0) variables[at][1] = v
    else variables.push([k, v])
  }
  let index = 0
  while (index < lines.length) {
    const number = index + 1
    let line = dropBlanks(lines[index])
    index++
    if (!line || line.startsWith('#')) continue
    if (line.startsWith('export ')) line = dropBlanks(line.slice(7))
    const eq = line.indexOf('=')
    if (eq < 0) { invalid.push(number); continue }
    const key = line.slice(0, eq).replace(/^[ \t]+|[ \t]+$/g, '')
    if (!isValidKey(key)) { invalid.push(number); continue }
    let rest = dropBlanks(line.slice(eq + 1))
    const quote = rest[0]
    if (quote !== '"' && quote !== "'") { put(key, unquoted(rest)); continue }

    // A quoted value, which may continue on the following lines.
    rest = rest.slice(1)
    let value = ''
    let closed = false
    let after = ''
    scan: for (;;) {
      const chars = Array.from(rest)
      for (let i = 0; i < chars.length; i++) {
        const c = chars[i]
        if (c === quote) { closed = true; after = chars.slice(i + 1).join(''); break scan }
        if (quote === '"' && c === '\\') {
          const next = chars[++i]
          if (next === undefined) { value += '\\'; break }
          switch (next) {
            case 'n': value += '\n'; break
            case 'r': value += '\r'; break
            case 't': value += '\t'; break
            case '"': value += '"'; break
            case '\\': value += '\\'; break
            case '$': value += '$'; break
            default: value += '\\' + next
          }
        } else {
          value += c
        }
      }
      if (index >= lines.length) break
      value += '\n'
      rest = lines[index]
      index++
    }
    const tail = dropBlanks(after)
    if (closed && (!tail || tail.startsWith('#'))) {
      put(key, value)
    } else {
      invalid.push(number)
      if (!closed) break
    }
  }
  return { variables, invalidLines: invalid }
}

const PLAIN = /^[A-Za-z0-9_./:@%+,=-]*$/

export function quoteEnvValue(value: string): string {
  if (PLAIN.test(value)) return value
  let out = '"'
  for (const c of value) {
    switch (c) {
      case '\\': out += '\\\\'; break
      case '"': out += '\\"'; break
      case '\n': out += '\\n'; break
      case '\r': out += '\\r'; break
      case '$': out += '\\$'; break
      default: out += c
    }
  }
  return out + '"'
}

/** Writes variables as a .env file that `parseDotEnv` reads back unchanged. */
export function writeDotEnv(variables: [string, string][], header: string[] = []): string {
  return header.map((h) => `# ${h}\n`).join('') + variables.map(([k, v]) => `${k}=${quoteEnvValue(v)}\n`).join('')
}

/** Whether an imported variable should be hidden until revealed. */
export function looksSecret(key: string, value: string): boolean {
  const upper = key.toUpperCase()
  if (['SECRET', 'TOKEN', 'PASSWORD', 'PASS', 'KEY', 'PRIVATE', 'CREDENTIAL', 'AUTH', 'DSN'].some((w) => upper.includes(w))) return true
  if (upper.endsWith('_URL') || upper.endsWith('URI')) {
    try { if (new URL(value).password) return true } catch { /* not a URL */ }
  }
  return false
}

// MARK: Secret references

export const SCHEME = 'vs://'
export type ReferenceError = 'not_a_reference' | 'wrong_shape' | 'bad_encoding'
export interface SecretReference { vault: string; item: string; field: string }

export const isReference = (s: string) => s.trim().toLowerCase().startsWith(SCHEME)

export function parseReference(input: string): SecretReference | ReferenceError {
  const trimmed = input.trim()
  if (!trimmed.toLowerCase().startsWith(SCHEME)) return 'not_a_reference'
  const parts = trimmed.slice(SCHEME.length).split('/')
  if (parts.length !== 3 || parts.some((p) => !p)) return 'wrong_shape'
  const decoded: string[] = []
  for (const part of parts) {
    let value: string
    try { value = decodeURIComponent(part) } catch { return 'bad_encoding' }
    if (!value) return 'bad_encoding'
    decoded.push(value)
  }
  return { vault: decoded[0], item: decoded[1], field: decoded[2] }
}

// What a reference leaves as typed: URL path characters, and spaces; `%`, `/`, `?` and `#` are encoded.
const KEEP = /[A-Za-z0-9!$&'()*+,\-.:;=@_~ ]/
const encodePart = (s: string) =>
  Array.from(s).map((c) => (KEEP.test(c) ? c : Array.from(new TextEncoder().encode(c), (b) => '%' + b.toString(16).toUpperCase().padStart(2, '0')).join(''))).join('')

export const writeReference = (r: SecretReference) => SCHEME + [r.vault, r.item, r.field].map(encodePart).join('/')

export interface RefVault { id: string; name: string }
export interface RefItem { id: string; vaultId: string; payload: Payload }
export interface Resolved { vaultId: string; itemId: string; field: string; value: string; secret: boolean }
export type ResolveError =
  | { code: 'vault_not_found' | 'item_not_found' | 'field_not_found'; name: string }
  | { code: 'ambiguous'; what: string; name: string; ids: string[] }

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

function pick<T>(stages: T[][], id: (t: T) => string, what: string, name: string, missing: ResolveError): T | ResolveError {
  for (const stage of stages) {
    if (!stage.length) continue
    if (stage.length > 1) return { code: 'ambiguous', what, name, ids: stage.map(id) }
    return stage[0]
  }
  return missing
}

const isError = (x: unknown): x is ResolveError => !!x && typeof x === 'object' && 'code' in x

/** Finds a reference's value: IDs before names, names ignoring case; more than one match is an error. */
export function resolveReference(ref: SecretReference, vaults: RefVault[], items: RefItem[]): Resolved | ResolveError {
  const v = pick([vaults.filter((x) => x.id === ref.vault), vaults.filter((x) => same(x.name, ref.vault))],
    (x) => x.id, 'vault', ref.vault, { code: 'vault_not_found', name: ref.vault })
  if (isError(v)) return v
  const inVault = items.filter((i) => i.vaultId === v.id)
  const entry = pick([inVault.filter((i) => i.id === ref.item), inVault.filter((i) => same(i.payload.title ?? '', ref.item))],
    (i) => i.id, 'item', ref.item, { code: 'item_not_found', name: ref.item })
  if (isError(entry)) return entry
  const p = entry.payload
  type Candidate = { id: string; name: string; value: string; secret: boolean }
  const vars: Candidate[] = variablesOf(p).map((x) => ({ id: x.key, name: x.key, value: x.value, secret: x.secret }))
  const t = typeOf(p)
  const specs = [...(t ? TYPES[t].fields : []), { key: 'notes', label: 'Notes', kind: 'text' as const }]
  const builtIns = specs.map((s) => ({ s, value: s.key === 'notes' ? (p.notes ?? '') : text(p, s.key) })).filter((b) => b.value)
    .map(({ s, value }) => ({ s, c: { id: s.key, name: s.key, value, secret: isSecret(s.kind) } }))
  const custom = (p.fields ?? []).map((f) => ({ f, c: { id: f.id, name: f.label, value: f.value, secret: isSecret(kindOf(f.kind)) } }))
  const found = pick<Candidate>([
    vars.filter((x) => x.name === ref.field),
    vars.filter((x) => same(x.name, ref.field)),
    builtIns.filter((b) => b.s.key === ref.field).map((b) => b.c),
    builtIns.filter((b) => same(b.s.label, ref.field)).map((b) => b.c),
    custom.filter((x) => x.f.id === ref.field).map((x) => x.c),
    custom.filter((x) => same(x.f.label, ref.field)).map((x) => x.c),
  ], (c) => c.id, 'field', ref.field, { code: 'field_not_found', name: ref.field })
  if (isError(found)) return found
  return { vaultId: v.id, itemId: entry.id, field: found.name, value: found.value, secret: found.secret }
}
