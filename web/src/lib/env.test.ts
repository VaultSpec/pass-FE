import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  looksSecret, parseDotEnv, parseReference, resolveReference, variablesOf, withVariables, writeDotEnv, writeReference,
  type RefItem,
} from './env'
import { subtitle, type Payload } from './items'

const vectors = JSON.parse(readFileSync(new URL('../../../spec/env-vectors.json', import.meta.url), 'utf8'))

describe('environment vectors (spec/env-vectors.json)', () => {
  it('parses .env files', () => {
    for (const v of vectors.dotenv_parse) {
      const parsed = parseDotEnv(v.input)
      expect(parsed.variables, v.name).toEqual(v.variables)
      expect(parsed.invalidLines, v.name).toEqual(v.invalid_lines)
    }
  })

  it('writes .env files that read back', () => {
    for (const v of vectors.dotenv_write) {
      const out = writeDotEnv(v.variables)
      expect(out).toBe(v.output)
      expect(parseDotEnv(out)).toEqual({ variables: v.variables, invalidLines: [] })
    }
  })

  it('guesses which values are secret', () => {
    for (const [key, value, secret] of vectors.looks_secret) expect(looksSecret(key, value), key).toBe(secret)
  })

  it('parses and writes references', () => {
    for (const v of vectors.references) {
      const r = parseReference(v.ref)
      if (v.error) expect(r, v.ref).toBe(v.error)
      else expect(r, v.ref).toEqual({ vault: v.vault, item: v.item, field: v.field })
    }
    for (const [[vault, item, field], text] of vectors.reference_writing) {
      expect(writeReference({ vault, item, field })).toBe(text)
      expect(parseReference(text)).toEqual({ vault, item, field })
    }
  })

  it('resolves references', () => {
    const r = vectors.resolve
    const items: RefItem[] = r.items.map((i: { id: string; vault: string; payload: Payload }) => ({ id: i.id, vaultId: i.vault, payload: i.payload }))
    for (const c of r.cases) {
      const ref = parseReference(c.ref)
      if (typeof ref === 'string') throw new Error(`${c.ref}: ${ref}`)
      const found = resolveReference(ref, r.vaults, items)
      if (c.error) {
        expect('code' in found && found.code, c.ref).toBe(c.error)
        if (c.ids) expect('ids' in found && found.ids, c.ref).toEqual(c.ids)
      } else {
        expect(found, c.ref).toMatchObject({ value: c.value, field: c.field, secret: c.secret })
      }
    }
  })
})

describe('environment items', () => {
  it('keeps order, drops duplicates and keeps unknown properties', () => {
    const p: Payload = { type: 'environment', title: 'x', variables: [{ key: 'A', value: '1', note: 'from v2' }, { key: 'A', value: 'dup' }, { key: 'B', value: '2', secret: false }] }
    expect(variablesOf(p).map((v) => [v.key, v.value, v.secret])).toEqual([['A', '1', true], ['B', '2', false]])
    expect(subtitle(p)).toBe('2 variables')
    const next = withVariables(p, variablesOf(p).map((v) => (v.key === 'A' ? { ...v, value: '9' } : v)))
    expect(next.variables).toEqual([{ key: 'A', value: '9', secret: true, note: 'from v2' }, { key: 'B', value: '2', secret: false }])
    expect(withVariables(p, []).variables).toBeUndefined()
  })
})
