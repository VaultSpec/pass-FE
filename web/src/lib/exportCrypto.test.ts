import { readFileSync } from 'node:fs'
import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { argon2Direct } from '../crypto/argon2'
import { fromUtf8, utf8 } from '../crypto/vsp'
import { SOURCES } from '../import/sources'
import { asEncryptedExport, decryptExport, encryptExport, WrongExportPassword } from './exportCrypto'

const spec = JSON.parse(readFileSync(new URL('../../../spec/export-vectors.json', import.meta.url), 'utf8'))
const fast = { alg: 'argon2id' as const, m: 1024, t: 2, p: 1 }

describe('password-protected exports', () => {
  it('decrypts the spec vectors, with the password in either Unicode form', async () => {
    for (const v of spec.vectors) {
      for (const pw of [v.password, v.password_nfd]) {
        const { contents, data } = await decryptExport(v.file, pw, argon2Direct)
        expect(contents).toBe(v.file.contents)
        expect(fromUtf8(data)).toBe(v.plaintext)
      }
    }
  })

  it('rejects a wrong password, a changed contents label and unsupported settings', async () => {
    const v = spec.vectors[0]
    await expect(decryptExport(v.file, 'not the password', argon2Direct)).rejects.toBeInstanceOf(WrongExportPassword)
    await expect(decryptExport({ ...v.file, contents: 'zip' }, v.password, argon2Direct)).rejects.toBeInstanceOf(WrongExportPassword)
    await expect(decryptExport({ ...v.file, kdf: { ...v.file.kdf, m: 4_000_000 } }, v.password, argon2Direct)).rejects.toThrow(/doesn’t support/)
    await expect(decryptExport({ ...v.file, version: 2 }, v.password, argon2Direct)).rejects.toThrow(/newer version/)
  })

  it('round-trips JSON and ZIP contents, with a fresh salt and nonce each time', async () => {
    for (const contents of ['json', 'zip'] as const) {
      const plain = utf8(`payload for ${contents}`)
      const a = await encryptExport(plain, contents, 'export password 1', argon2Direct, fast)
      const b = await encryptExport(plain, contents, 'export password 1', argon2Direct, fast)
      expect(a.salt).not.toBe(b.salt)
      expect(a.data.c).not.toBe(b.data.c)
      const text = JSON.stringify(a)
      expect(asEncryptedExport(text)).toEqual(a)
      expect(fromUtf8((await decryptExport(asEncryptedExport(text)!, 'export password 1', argon2Direct)).data)).toBe(`payload for ${contents}`)
    }
    expect(asEncryptedExport('{"format":"vaultspec-pass-export"}')).toBeNull()
  })

  it('imports a decrypted export like a plain one, and explains a protected file', async () => {
    const v = spec.vectors[0]
    const reader = SOURCES.find((s) => s.id === 'vaultspec')!.formats[0]
    const plain = await reader.parse({ name: 'x.json', data: utf8(v.plaintext), text: () => v.plaintext })
    expect(plain.groups[0].items[0].title).toBe('Example')
    const sealed = JSON.stringify(v.file)
    expect(() => reader.parse({ name: 'x.json', data: utf8(sealed), text: () => sealed })).toThrow(/password-protected/)
  })
  it('opens a protected ZIP export the same way', async () => {
    const v = spec.vectors[0]
    const zip = zipSync({ 'vaultspec-export.json': strToU8(v.plaintext), 'files/abc-notes.txt': strToU8('hi') })
    const sealed = await encryptExport(zip, 'zip', 'export password 1', argon2Direct, fast)
    const { contents, data } = await decryptExport(sealed, 'export password 1', argon2Direct)
    const reader = SOURCES.find((s) => s.id === 'vaultspec')!.formats[0]
    const result = await reader.parse({ name: `vaultspec-export.${contents}`, data, text: () => '' })
    expect(result.groups[0].items[0].title).toBe('Example')
  })
})
