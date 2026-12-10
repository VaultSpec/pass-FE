/**
 * Password-protected exports (FE/spec/protocol.md, "Encrypted exports"). The VaultSpec JSON, or the ZIP with files,
 * sealed with a key from a password the person chooses when exporting, so the file opens on any device or account.
 */
import { b64, DEFAULT_KDF, hkdf, normalizePassword, open, random, seal, unb64 } from '../crypto/vsp'
import type { Argon2, Envelope, Kdf } from '../crypto/vsp'

export const ENCRYPTED_FORMAT = 'vaultspec-pass-encrypted-export'
export const EXPORT_PASSWORD_MIN = 10

export type ExportContents = 'json' | 'zip'

export interface EncryptedExport {
  format: typeof ENCRYPTED_FORMAT
  version: 1
  kdf: Kdf
  salt: string
  contents: ExportContents
  data: Envelope
}

export class WrongExportPassword extends Error {
  constructor() { super('That password doesn’t open this export.') }
}

export const exportAAD = (contents: ExportContents) => `vsp:v1:export:${contents}`

/** Accepts only parameters a VaultSpec app could have written, so a crafted file can't stall the device. */
function checkKdf(kdf: Kdf) {
  const ok = kdf?.alg === 'argon2id' && Number.isInteger(kdf.m) && Number.isInteger(kdf.t) && Number.isInteger(kdf.p)
    && kdf.m >= 1024 && kdf.m <= 262144 && kdf.t >= 1 && kdf.t <= 10 && kdf.p >= 1 && kdf.p <= 8
  if (!ok) throw new Error('This export uses settings this version of VaultSpec Pass doesn’t support.')
}

async function exportKey(password: string, salt: Uint8Array, kdf: Kdf, argon2: Argon2) {
  return hkdf(await argon2(normalizePassword(password), salt, kdf), 'vsp:v1:export')
}

export async function encryptExport(
  plaintext: Uint8Array, contents: ExportContents, password: string, argon2: Argon2,
  kdf: Kdf = DEFAULT_KDF, salt = random(16), nonce?: Uint8Array,
): Promise<EncryptedExport> {
  const key = await exportKey(password, salt, kdf, argon2)
  return { format: ENCRYPTED_FORMAT, version: 1, kdf, salt: b64(salt), contents, data: await seal(key, plaintext, exportAAD(contents), nonce) }
}

/** The parsed file, if it is a password-protected VaultSpec export. */
export function asEncryptedExport(text: string): EncryptedExport | null {
  if (!text.includes(ENCRYPTED_FORMAT)) return null
  try {
    const v = JSON.parse(text) as EncryptedExport
    return v && v.format === ENCRYPTED_FORMAT ? v : null
  } catch {
    return null
  }
}

export async function decryptExport(file: EncryptedExport, password: string, argon2: Argon2): Promise<{ contents: ExportContents; data: Uint8Array }> {
  if (file.version !== 1 || (file.contents !== 'json' && file.contents !== 'zip')) {
    throw new Error('This export was made by a newer version of VaultSpec Pass.')
  }
  checkKdf(file.kdf)
  const key = await exportKey(password, unb64(file.salt), file.kdf, argon2)
  try {
    return { contents: file.contents, data: await open(key, file.data, exportAAD(file.contents)) }
  } catch {
    throw new WrongExportPassword()
  }
}

