/** Links to one item (protocol.md §9): the secret after "#" makes the key and the proof; the server gets neither. */
import { sha256 } from '@noble/hashes/sha2.js'
import * as V from './vsp'
import type { Envelope } from './vsp'

const itemAAD = (id: string) => `vsp:v1:item-link:${id}`
const ownerAAD = (id: string) => `vsp:v1:item-link-owner:${id}`
const itemKey = (secret: Uint8Array) => V.hkdf(secret, 'vsp:v1:item-link:key')
const ownerKey = (accountKey: Uint8Array) => V.hkdf(accountKey, 'vsp:v1:item-link:owner')

/** Shown to the server to open a link. It keeps only the hash. */
export const linkAccess = (secret: Uint8Array) => V.hkdf(secret, 'vsp:v1:item-link:access')
export const accessHash = (secret: Uint8Array) => V.b64(sha256(linkAccess(secret)))

export const sealItem = (secret: Uint8Array, id: string, payload: unknown) => V.encryptJSON(itemKey(secret), payload, itemAAD(id))
export const openItem = <T>(secret: Uint8Array, id: string, data: Envelope) => V.decryptJSON<T>(itemKey(secret), data, itemAAD(id))

/** What the sharer's own devices need to list a link and copy it again. */
export interface LinkOwner { secret: string; title: string; type: string }
export const sealOwner = (accountKey: Uint8Array, id: string, owner: LinkOwner) => V.encryptJSON(ownerKey(accountKey), owner, ownerAAD(id))
export const openOwner = (accountKey: Uint8Array, id: string, box: Envelope) => V.decryptJSON<LinkOwner>(ownerKey(accountKey), box, ownerAAD(id))

export const linkURL = (base: string, id: string, secret: string) => `${base}/s/${id}#${secret}`

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
/** The id and secret of a link, or null if it was cut short or changed on the way. */
export function parseLink(path: string, hash: string): { id: string; secret: Uint8Array } | null {
  const id = path.replace(/\/$/, '').split('/').at(-1)!.toLowerCase()
  try {
    const secret = V.unb64(hash.replace(/^#/, ''))
    return ID.test(id) && secret.length === 32 ? { id, secret } : null
  } catch { return null }
}
