import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { sha512 } from '@noble/hashes/sha2.js'
import * as V from '../crypto/vsp'
import { fingerprint, keyTypeOf, readPrivateKey, RSA_SHA2_256, RSA_SHA2_512, sign, sshString } from './sshKeys'
import { hasSshKeygen, makeKeys } from './sshTestKeys'

const keys = hasSshKeygen ? makeKeys() : ({} as ReturnType<typeof makeKeys>)

/** An SSHSIG signature file (PROTOCOL.sshsig), so OpenSSH itself can check what we signed. */
async function sshsig(key: Awaited<ReturnType<typeof readPrivateKey>>, message: Uint8Array, flags = 0) {
  const ns = 'vaultspec-test'
  const toSign = V.concat(V.utf8('SSHSIG'), sshString(ns), sshString(''), sshString('sha512'), sshString(sha512(message)))
  const signature = await sign(key, toSign, flags)
  const blob = V.concat(V.utf8('SSHSIG'), new Uint8Array([0, 0, 0, 1]), sshString(key.blob), sshString(ns), sshString(''), sshString('sha512'), sshString(signature))
  const b64 = btoa(String.fromCharCode(...blob)).match(/.{1,70}/g)!.join('\n')
  return `-----BEGIN SSH SIGNATURE-----\n${b64}\n-----END SSH SIGNATURE-----\n`
}

function opensshAccepts(sig: string, message: Uint8Array) {
  const dir = mkdtempSync(join(tmpdir(), 'vsp-ssh-'))
  writeFileSync(join(dir, 'sig'), sig)
  try {
    execFileSync('ssh-keygen', ['-Y', 'check-novalidate', '-n', 'vaultspec-test', '-s', join(dir, 'sig')], { input: message, stdio: ['pipe', 'pipe', 'pipe'] })
    return true
  } catch { return false }
}

describe.skipIf(!hasSshKeygen)('SSH keys for the agent', () => {
  for (const [name, k] of Object.entries(keys)) {
    it(`reads ${name} and matches its public key`, async () => {
      const key = await readPrivateKey(k.priv)
      const [type, b64, comment] = k.pub.split(' ')
      expect(V.b64(key.blob)).toBe(V.b64(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))))
      expect(key.type).toBe(type)
      expect(keyTypeOf(key.blob)).toBe(type)
      expect(key.comment).toBe(comment)
      expect(fingerprint(key.blob)).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/)
    })
    it(`signs with ${name} so OpenSSH accepts it`, async () => {
      const key = await readPrivateKey(k.priv)
      const message = V.utf8(`hello from ${name}`)
      const flags = name.startsWith('rsa') ? RSA_SHA2_512 : 0
      const sig = await sshsig(key, message, flags)
      expect(opensshAccepts(sig, message)).toBe(true)
      expect(opensshAccepts(sig, V.utf8('something else'))).toBe(false)
    })
  }

  it('names the RSA algorithm from the flags', async () => {
    const key = await readPrivateKey(keys.rsa2048.priv)
    const name = async (flags: number) => new TextDecoder().decode((await sign(key, V.utf8('x'), flags)).subarray(4, 4 + 12)).replace(/\0/g, '')
    expect(await name(RSA_SHA2_256)).toBe('rsa-sha2-256')
    expect(await name(RSA_SHA2_512)).toBe('rsa-sha2-512')
  })

  it('says why a key can’t be used', async () => {
    await expect(readPrivateKey('')).rejects.toThrow('no private key')
    await expect(readPrivateKey('-----BEGIN RSA PRIVATE KEY-----\nAAAA\n-----END RSA PRIVATE KEY-----')).rejects.toThrow('OpenSSH private keys')
    await expect(readPrivateKey('nonsense')).rejects.toThrow('couldn’t be read')
  })
})
