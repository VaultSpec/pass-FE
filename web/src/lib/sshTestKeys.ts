/** Tests only: throwaway SSH keys made with ssh-keygen, so no private key is checked in. */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const hasSshKeygen = (() => {
  try { execFileSync('ssh-keygen', ['-V'], { stdio: 'ignore' }); return true } catch (e) { return (e as { code?: string }).code !== 'ENOENT' }
})()

const SPECS = { ed25519: ['ed25519', '256'], ecdsa256: ['ecdsa', '256'], ecdsa384: ['ecdsa', '384'], ecdsa521: ['ecdsa', '521'], rsa2048: ['rsa', '2048'] } as const

export function makeKeys(): Record<keyof typeof SPECS, { priv: string; pub: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'vsp-sshkeys-'))
  const out = {} as Record<keyof typeof SPECS, { priv: string; pub: string }>
  for (const [name, [type, bits]] of Object.entries(SPECS) as [keyof typeof SPECS, readonly [string, string]][]) {
    const file = join(dir, name)
    execFileSync('ssh-keygen', ['-q', '-t', type, '-b', bits, '-N', '', '-C', `test-${name}`, '-f', file], { stdio: 'ignore' })
    out[name] = { priv: readFileSync(file, 'utf8'), pub: readFileSync(`${file}.pub`, 'utf8').trim() }
  }
  return out
}

/**
 * The same kinds of keys in the other formats the agent reads: PEM (PKCS#1 RSA, SEC1 EC) and PKCS#8, converted by
 * ssh-keygen, plus an Ed25519 PKCS#8 key from openssl when it's there. `pub` is the public key ssh-keygen derives.
 */
export function makeOtherFormats(): Record<string, { priv: string; pub: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'vsp-sshpem-'))
  const out: Record<string, { priv: string; pub: string }> = {}
  const pubOf = (file: string) => execFileSync('ssh-keygen', ['-y', '-f', file]).toString().trim()
  for (const [type, bits] of [['rsa', '2048'], ['ecdsa', '256'], ['ecdsa', '384'], ['ecdsa', '521']]) {
    for (const format of ['PEM', 'PKCS8']) {
      const file = join(dir, `${type}${bits}-${format}`)
      execFileSync('ssh-keygen', ['-q', '-t', type, '-b', bits, '-N', '', '-m', format, '-f', file], { stdio: 'ignore' })
      out[`${type}${bits} ${format}`] = { priv: readFileSync(file, 'utf8'), pub: pubOf(file) }
    }
  }
  try {
    const file = join(dir, 'ed25519-pkcs8')
    execFileSync('openssl', ['genpkey', '-algorithm', 'ed25519', '-out', file], { stdio: 'ignore' })
    execFileSync('chmod', ['600', file])
    out['ed25519 PKCS8'] = { priv: readFileSync(file, 'utf8'), pub: pubOf(file) }
  } catch { /* no openssl */ }
  return out
}
