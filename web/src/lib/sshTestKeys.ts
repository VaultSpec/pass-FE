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
