/**
 * SSH keys from `ssh_key` items, for the desktop apps' SSH agent: reads unencrypted OpenSSH private keys (what
 * ssh-keygen writes) and signs as the agent protocol asks (draft-miller-ssh-agent). Ed25519 and ECDSA with noble,
 * RSA with WebCrypto. Signing happens here, in the window; the desktop app only carries the agent protocol.
 */
import { ed25519 } from '@noble/curves/ed25519.js'
import { p256, p384, p521 } from '@noble/curves/nist.js'
import { sha256 } from '@noble/hashes/sha2.js'
import * as V from '../crypto/vsp'

export class KeyProblem extends Error {}

type Material =
  | { kind: 'ed25519'; seed: Uint8Array }
  | { kind: 'ecdsa'; curve: 'nistp256' | 'nistp384' | 'nistp521'; scalar: Uint8Array }
  | { kind: 'rsa'; pkcs8: Uint8Array }

export interface SigningKey {
  /** `string type || …`: the bytes of an authorized_keys line. */
  blob: Uint8Array
  comment: string
  type: string
  material: Material
}

// ─── SSH wire format ───

class Reader {
  private at = 0
  constructor(private b: Uint8Array) {}
  uint32() {
    if (this.at + 4 > this.b.length) throw new KeyProblem('This private key couldn’t be read.')
    const v = ((this.b[this.at] << 24) | (this.b[this.at + 1] << 16) | (this.b[this.at + 2] << 8) | this.b[this.at + 3]) >>> 0
    this.at += 4
    return v
  }
  take(n: number) {
    if (this.at + n > this.b.length) throw new KeyProblem('This private key couldn’t be read.')
    const v = this.b.subarray(this.at, this.at + n)
    this.at += n
    return v
  }
  string() { return this.take(this.uint32()) }
  text() { return V.fromUtf8(this.string()) }
  get done() { return this.at >= this.b.length }
}

const u32 = (n: number) => new Uint8Array([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255])
export const sshString = (b: Uint8Array | string) => { const d = typeof b === 'string' ? V.utf8(b) : b; return V.concat(u32(d.length), d) }
const mpint = (b: Uint8Array) => {
  let i = 0
  while (i < b.length - 1 && b[i] === 0) i++
  const d = b.subarray(i)
  return sshString(d[0] & 0x80 ? V.concat(new Uint8Array([0]), d) : d)
}

export const keyTypeOf = (blob: Uint8Array) => new Reader(blob).text()

export function fingerprint(blob: Uint8Array) {
  return 'SHA256:' + btoa(String.fromCharCode(...sha256(blob))).replace(/=+$/, '')
}

// ─── Reading keys ───

const MAGIC = 'openssh-key-v1\0'
const CURVE_BYTES = { nistp256: 32, nistp384: 48, nistp521: 66 } as const

function pemBody(text: string, label: string): Uint8Array | null {
  const m = text.match(new RegExp(`-----BEGIN ${label}-----([\\s\\S]*?)-----END ${label}-----`))
  if (!m) return null
  const b64 = m[1].replace(/\s+/g, '')
  const bin = atob(b64)
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}

export async function readPrivateKey(text: string, fallbackComment = ''): Promise<SigningKey> {
  const trimmed = text.replace(/\r\n?/g, '\n').trim()
  if (!trimmed) throw new KeyProblem('This item has no private key.')
  if (/ENCRYPTED/.test(trimmed) && !trimmed.includes('OPENSSH PRIVATE KEY')) throw new KeyProblem('Keys protected by a passphrase can’t be used by the agent yet.')
  let data: Uint8Array | null
  try { data = pemBody(trimmed, 'OPENSSH PRIVATE KEY') } catch { data = null }
  if (!data) throw new KeyProblem(trimmed.includes('-----BEGIN') ? 'Only OpenSSH private keys (from ssh-keygen) work with the agent for now.' : 'This private key couldn’t be read.')
  const r = new Reader(data)
  if (V.fromUtf8(r.take(MAGIC.length)) !== MAGIC) throw new KeyProblem('This private key couldn’t be read.')
  const cipher = r.text()
  r.string(); r.string()
  if (r.uint32() !== 1) throw new KeyProblem('This private key couldn’t be read.')
  const blob = new Uint8Array(r.string())
  const section = r.string()
  if (cipher !== 'none') throw new KeyProblem('Keys protected by a passphrase can’t be used by the agent yet.')
  const p = new Reader(section)
  if (p.uint32() !== p.uint32()) throw new KeyProblem('This private key couldn’t be read.')
  const type = p.text()
  let material: Material
  if (type === 'ssh-ed25519') {
    p.string()
    const secret = p.string()
    if (secret.length !== 64) throw new KeyProblem('This private key couldn’t be read.')
    material = { kind: 'ed25519', seed: new Uint8Array(secret.subarray(0, 32)) }
  } else if (type.startsWith('ecdsa-sha2-')) {
    const curve = p.text()
    if (!(curve in CURVE_BYTES)) throw new KeyProblem(`${curve} keys can’t be used by the agent.`)
    p.string()
    const d = p.string()
    const size = CURVE_BYTES[curve as keyof typeof CURVE_BYTES]
    const scalar = new Uint8Array(size)
    const trimmedD = d.subarray(Math.max(0, d.length - size))
    scalar.set(trimmedD, size - trimmedD.length)
    material = { kind: 'ecdsa', curve: curve as keyof typeof CURVE_BYTES, scalar }
  } else if (type === 'ssh-rsa') {
    const n = p.string(), e = p.string(), d = p.string(), iqmp = p.string(), pp = p.string(), q = p.string()
    material = { kind: 'rsa', pkcs8: rsaPkcs8(n, e, d, pp, q, iqmp) }
  } else {
    throw new KeyProblem(`${type} keys can’t be used by the agent.`)
  }
  const comment = p.done ? '' : (() => { try { return p.text() } catch { return '' } })()
  return { blob, comment: comment || fallbackComment, type, material }
}

// ─── RSA: OpenSSH numbers to PKCS#8, for WebCrypto ───

const big = (b: Uint8Array) => b.length ? BigInt('0x' + Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')) : 0n
const bytesOf = (n: bigint) => { let h = n.toString(16); if (h.length % 2) h = '0' + h; return Uint8Array.from(h.match(/../g)!, (x) => parseInt(x, 16)) }

function tlv(tag: number, content: Uint8Array) {
  const n = content.length
  const len = n < 0x80 ? new Uint8Array([n]) : (() => { const b = bytesOf(BigInt(n)); return V.concat(new Uint8Array([0x80 | b.length]), b) })()
  return V.concat(new Uint8Array([tag]), len, content)
}
const derInt = (b: Uint8Array) => {
  let i = 0
  while (i < b.length - 1 && b[i] === 0) i++
  const d = b.length ? b.subarray(i) : new Uint8Array([0])
  return tlv(0x02, d[0] & 0x80 ? V.concat(new Uint8Array([0]), d) : d)
}

function rsaPkcs8(n: Uint8Array, e: Uint8Array, d: Uint8Array, p: Uint8Array, q: Uint8Array, iqmp: Uint8Array) {
  const D = big(d)
  const dp = bytesOf(D % (big(p) - 1n)), dq = bytesOf(D % (big(q) - 1n))
  const pkcs1 = tlv(0x30, V.concat(...[new Uint8Array([0]), n, e, d, p, q, dp, dq, iqmp].map(derInt)))
  // AlgorithmIdentifier rsaEncryption (1.2.840.113549.1.1.1), NULL
  const alg = tlv(0x30, V.concat(tlv(0x06, new Uint8Array([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01])), new Uint8Array([0x05, 0x00])))
  return tlv(0x30, V.concat(derInt(new Uint8Array([0])), alg, tlv(0x04, pkcs1)))
}

// ─── Signing ───

/** SSH_AGENT_RSA_SHA2_256 and _512. */
export const RSA_SHA2_256 = 2
export const RSA_SHA2_512 = 4

/** The signature blob for SSH_AGENT_SIGN_RESPONSE: `string algorithm || string signature`. */
export async function sign(key: SigningKey, data: Uint8Array, flags = 0): Promise<Uint8Array> {
  const m = key.material
  if (m.kind === 'ed25519') return V.concat(sshString('ssh-ed25519'), sshString(ed25519.sign(data, m.seed)))
  if (m.kind === 'ecdsa') {
    const curve = m.curve === 'nistp256' ? p256 : m.curve === 'nistp384' ? p384 : p521
    const raw = curve.sign(data, m.scalar)
    const half = raw.length / 2
    return V.concat(sshString(`ecdsa-sha2-${m.curve}`), sshString(V.concat(mpint(raw.subarray(0, half)), mpint(raw.subarray(half)))))
  }
  const [name, hash] = flags & RSA_SHA2_512 ? ['rsa-sha2-512', 'SHA-512'] : flags & RSA_SHA2_256 ? ['rsa-sha2-256', 'SHA-256'] : ['ssh-rsa', 'SHA-1']
  const k = await crypto.subtle.importKey('pkcs8', m.pkcs8 as BufferSource, { name: 'RSASSA-PKCS1-v1_5', hash }, false, ['sign'])
  return V.concat(sshString(name), sshString(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', k, data as BufferSource))))
}
