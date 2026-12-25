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
  // Headers such as Proc-Type sit before a blank line
  const body = m[1].includes(':') ? m[1].split(/\n\s*\n/).pop()! : m[1]
  try { return Uint8Array.from(atob(body.replace(/\s+/g, '')), (c) => c.charCodeAt(0)) } catch { return null }
}

/** A key pasted onto one line (newlines lost on the way) back into PEM lines, as on the Mac. */
export function normalizeKey(text: string) {
  const stripped = text.replace(/\r\n?/g, '\n').trim()
  const parts = stripped.split('-----')
  if (stripped.includes('\n') || !stripped.startsWith('-----BEGIN ') || parts.length !== 5) return stripped
  const tokens = parts[2].split(/\s+/).filter(Boolean)
  const headers: string[] = []
  while (tokens.length >= 2 && tokens[0].endsWith(':')) headers.push(`${tokens.shift()} ${tokens.shift()}`)
  const data = tokens.join('')
  const width = parts[1] === 'BEGIN OPENSSH PRIVATE KEY' ? 70 : 64
  const chunks = data.match(new RegExp(`.{1,${width}}`, 'g')) ?? []
  return [`-----${parts[1]}-----`, ...headers, ...(headers.length ? [''] : []), ...chunks, `-----${parts[3]}-----`].join('\n')
}

const DAMAGED = 'This private key couldn’t be read.'
const ENCRYPTED = 'Keys protected by a passphrase can’t be used by the agent yet.'

/**
 * Unencrypted OpenSSH (Ed25519, RSA, ECDSA P-256/384/521), PKCS#1 RSA, SEC1 ECDSA and PKCS#8 RSA/ECDSA/Ed25519 keys:
 * the same as the Mac app.
 */
export async function readPrivateKey(text: string, fallbackComment = ''): Promise<SigningKey> {
  const trimmed = normalizeKey(text)
  if (!trimmed) throw new KeyProblem('This item has no private key.')
  if (trimmed.startsWith('PuTTY-User-Key-File')) throw new KeyProblem('PuTTY keys can’t be used by the agent. Convert it with puttygen to OpenSSH.')
  if (trimmed.includes('-----BEGIN OPENSSH PRIVATE KEY-----')) {
    const data = pemBody(trimmed, 'OPENSSH PRIVATE KEY')
    if (!data) throw new KeyProblem(DAMAGED)
    return openSSH(data, fallbackComment)
  }
  if (trimmed.includes('-----BEGIN ENCRYPTED PRIVATE KEY-----') || trimmed.includes('Proc-Type: 4,ENCRYPTED')) throw new KeyProblem(ENCRYPTED)
  let der: Uint8Array | null
  let found: Omit<SigningKey, 'comment'>
  if ((der = pemBody(trimmed, 'RSA PRIVATE KEY'))) found = rsaPkcs1(der)
  else if ((der = pemBody(trimmed, 'EC PRIVATE KEY'))) found = ecSec1(der, null)
  else if ((der = pemBody(trimmed, 'PRIVATE KEY'))) found = pkcs8(der)
  else throw new KeyProblem(trimmed.includes('-----BEGIN') ? 'This kind of private key can’t be used by the agent.' : DAMAGED)
  return { ...found, comment: fallbackComment }
}

// ─── DER, just enough for private keys ───

interface Der { tag: number; content: Uint8Array; whole: Uint8Array }

function derAt(b: Uint8Array, at: number): Der & { end: number } {
  if (at + 2 > b.length) throw new KeyProblem(DAMAGED)
  const tag = b[at]
  let len = b[at + 1], off = at + 2
  if (len & 0x80) {
    const n = len & 0x7f
    if (n < 1 || n > 4 || off + n > b.length) throw new KeyProblem(DAMAGED)
    len = 0
    for (let i = 0; i < n; i++) len = len * 256 + b[off + i]
    off += n
  }
  if (off + len > b.length) throw new KeyProblem(DAMAGED)
  return { tag, content: b.subarray(off, off + len), whole: b.subarray(at, off + len), end: off + len }
}
function derChildren(content: Uint8Array): Der[] {
  const out: Der[] = []
  for (let at = 0; at < content.length;) { const e = derAt(content, at); out.push(e); at = e.end }
  return out
}
const derSeq = (b: Uint8Array) => { const e = derAt(b, 0); if (e.tag !== 0x30) throw new KeyProblem(DAMAGED); return derChildren(e.content) }
const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i])
const unsigned = (b: Uint8Array) => { let i = 0; while (i < b.length - 1 && b[i] === 0) i++; return b.subarray(i) }

const OID = {
  rsa: new Uint8Array([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01]),
  ed25519: new Uint8Array([0x2b, 0x65, 0x70]),
  ec: new Uint8Array([0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01]),
}
const CURVE_OIDS: [Uint8Array, keyof typeof CURVE_BYTES][] = [
  [new Uint8Array([0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07]), 'nistp256'],
  [new Uint8Array([0x2b, 0x81, 0x04, 0x00, 0x22]), 'nistp384'],
  [new Uint8Array([0x2b, 0x81, 0x04, 0x00, 0x23]), 'nistp521'],
]

function rsaPkcs1(der: Uint8Array): Omit<SigningKey, 'comment'> {
  const ints = derSeq(der)
  if (ints.length < 9 || ints.some((i) => i.tag !== 0x02)) throw new KeyProblem(DAMAGED)
  const blob = V.concat(sshString('ssh-rsa'), mpint(ints[2].content), mpint(ints[1].content))
  return { blob, type: 'ssh-rsa', material: { kind: 'rsa', pkcs8: wrapPkcs1(der) } }
}

function ecSec1(der: Uint8Array, curve: keyof typeof CURVE_BYTES | null): Omit<SigningKey, 'comment'> {
  const parts = derSeq(der)
  const priv = parts[1]
  if (!priv || priv.tag !== 0x04) throw new KeyProblem(DAMAGED)
  const named = parts.find((p) => p.tag === 0xa0)
  if (named) {
    const oid = derAt(named.content, 0)
    const match = CURVE_OIDS.find(([o]) => sameBytes(o, oid.content))
    if (!match) throw new KeyProblem('This curve’s keys can’t be used by the agent.')
    curve = match[1]
  }
  if (!curve) throw new KeyProblem(DAMAGED)
  const size = CURVE_BYTES[curve]
  const d = unsigned(priv.content)
  if (d.length > size) throw new KeyProblem(DAMAGED)
  const scalar = new Uint8Array(size)
  scalar.set(d, size - d.length)
  const point = curveOf(curve).getPublicKey(scalar, false)
  const blob = V.concat(sshString(`ecdsa-sha2-${curve}`), sshString(curve), sshString(point))
  return { blob, type: `ecdsa-sha2-${curve}`, material: { kind: 'ecdsa', curve, scalar } }
}

function pkcs8(der: Uint8Array): Omit<SigningKey, 'comment'> {
  const top = derSeq(der)
  if (top.length < 3 || top[1].tag !== 0x30 || top[2].tag !== 0x04) throw new KeyProblem(DAMAGED)
  const alg = derChildren(top[1].content)
  const oid = alg[0]?.content ?? new Uint8Array()
  if (sameBytes(oid, OID.rsa)) return rsaPkcs1(top[2].content)
  if (sameBytes(oid, OID.ed25519)) {
    const inner = derAt(top[2].content, 0)
    if (inner.tag !== 0x04 || inner.content.length !== 32) throw new KeyProblem(DAMAGED)
    const seed = new Uint8Array(inner.content)
    return { blob: V.concat(sshString('ssh-ed25519'), sshString(ed25519.getPublicKey(seed))), type: 'ssh-ed25519', material: { kind: 'ed25519', seed } }
  }
  if (sameBytes(oid, OID.ec)) {
    const match = alg[1] && alg[1].tag === 0x06 ? CURVE_OIDS.find(([o]) => sameBytes(o, alg[1].content)) : undefined
    if (!match) throw new KeyProblem('This curve’s keys can’t be used by the agent.')
    return ecSec1(top[2].content, match[1])
  }
  throw new KeyProblem('This kind of private key can’t be used by the agent.')
}

const curveOf = (c: keyof typeof CURVE_BYTES) => c === 'nistp256' ? p256 : c === 'nistp384' ? p384 : p521

function openSSH(data: Uint8Array, fallbackComment: string): SigningKey {
  const r = new Reader(data)
  if (V.fromUtf8(r.take(MAGIC.length)) !== MAGIC) throw new KeyProblem(DAMAGED)
  const cipher = r.text()
  r.string(); r.string()
  if (r.uint32() !== 1) throw new KeyProblem('This private key couldn’t be read.')
  const blob = new Uint8Array(r.string())
  const section = r.string()
  if (cipher !== 'none') throw new KeyProblem(ENCRYPTED)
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
  return wrapPkcs1(tlv(0x30, V.concat(...[new Uint8Array([0]), n, e, d, p, q, dp, dq, iqmp].map(derInt))))
}

/** PKCS#1 RSAPrivateKey into PKCS#8, which WebCrypto takes: AlgorithmIdentifier rsaEncryption, NULL. */
function wrapPkcs1(pkcs1: Uint8Array) {
  const alg = tlv(0x30, V.concat(tlv(0x06, OID.rsa), new Uint8Array([0x05, 0x00])))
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
    const curve = curveOf(m.curve)
    const raw = curve.sign(data, m.scalar)
    const half = raw.length / 2
    return V.concat(sshString(`ecdsa-sha2-${m.curve}`), sshString(V.concat(mpint(raw.subarray(0, half)), mpint(raw.subarray(half)))))
  }
  const [name, hash] = flags & RSA_SHA2_512 ? ['rsa-sha2-512', 'SHA-512'] : flags & RSA_SHA2_256 ? ['rsa-sha2-256', 'SHA-256'] : ['ssh-rsa', 'SHA-1']
  const k = await crypto.subtle.importKey('pkcs8', m.pkcs8 as BufferSource, { name: 'RSASSA-PKCS1-v1_5', hash }, false, ['sign'])
  return V.concat(sshString(name), sshString(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', k, data as BufferSource))))
}
