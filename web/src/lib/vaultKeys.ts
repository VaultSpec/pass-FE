/**
 * Changing a vault's key (business plan B3; api.md "Changing a vault's key", protocol.md §8.2). Plain functions, so they
 * can be tested without a server; PassStore does the calls.
 */
import * as V from '../crypto/vsp'
import * as Org from '../crypto/org'
import type { RemoteItem, RemoteOrg, RotateVaultKeyBody } from './api'
import { recoveryKey, vaultBinding } from './orgs'
import type { Me } from './orgs'
import { checkGrant, grant } from './sharing'
import type { GrantStatus, Person } from './sharing'
import { vaultKeyForTeam } from './teams'

export interface KeyedVault { id: string; orgId: string | null; key: Uint8Array; epoch: number }

/** The role a grant names: a personal vault's owner signs "admin" for themselves from epoch 2 on (§8.3). */
export const grantRole = (role: string) => (role === 'owner' ? 'admin' : role) as 'viewer' | 'editor' | 'admin'

/**
 * Everything that used the vault's key, under a new one. `members` are the current members with keys already checked.
 * Throws if any item doesn't open, rather than leave something behind that nobody can read again.
 */
export async function newVaultKey(vault: KeyedVault, metadata: V.Envelope, items: RemoteItem[],
  members: { person: Pick<Person, 'userId' | 'keyVersion' | 'keys'>; role: string }[], me: Me,
  organisation: { org: RemoteOrg; state: Org.OrgState } | null,
  teams: { id: string; epoch: number; xwing: Uint8Array; role: 'viewer' | 'editor' | 'admin' }[] = []): Promise<RotateVaultKeyBody> {
  const key = V.random(32), epoch = vault.epoch + 1, aad = V.AAD.vault(vault.id)
  const body: RotateVaultKeyBody = {
    from_epoch: vault.epoch, metadata: await V.seal(key, await V.open(vault.key, metadata, aad), aad), members: {}, items: {}, recovery_key: null,
  }
  for (const { person, role } of members) {
    body.members[person.userId] = {
      wrapped_key: await Org.wrapKey(person.keys.xwing, key, vaultBinding(vault.id, epoch, person)),
      key_version: person.keyVersion,
      grant_signature: V.sign(me.priv, Org.grantMessage(grant(vault.id, epoch, person, grantRole(role), me.userId, vault.orgId), key)),
    }
  }
  if (teams.length) body.teams = {}
  for (const t of teams) body.teams![t.id] = await vaultKeyForTeam(t, t.role, { ...vault, key, epoch }, me)
  if (organisation) {
    const { org } = organisation, recovery = recoveryKey(org, organisation.state)
    const to = { kind: 'recovery' as const, recipientId: org.id, recipientEpoch: recovery.epoch }
    body.recovery_key = {
      epoch: recovery.epoch,
      wrapped: await Org.wrapKey(recovery.xwing, key, { what: 'vault-key', keyId: vault.id, epoch, ...to }),
      grant_signature: V.sign(me.priv, Org.grantMessage({ orgId: org.id, vaultId: vault.id, epoch, ...to, role: 'recovery', signerId: me.userId }, key)),
    }
  }
  for (const item of items) {
    const data = await Org.rewrapItem(vault.key, vault.epoch, key, vault.id, item.id, item.data!)
    // A version 2 item's contents don't change, so only its key is sent
    body.items[item.id] = { version: item.version, ...(item.data!.v === 2 ? { k: data.k } : { data }) }
  }
  return body
}

/** Whether `signer` gave you this exact key (§8.3). */
export function checkVaultKey(vault: KeyedVault & { role: string }, signature: V.Signature | null | undefined,
  signer: Pick<Person, 'userId' | 'keys'>, me: { userId: string; keyVersion: number }): GrantStatus {
  return checkGrant(signature, signer.keys, vault.key, {
    orgId: vault.orgId, vaultId: vault.id, epoch: vault.epoch, kind: 'user', recipientId: me.userId, role: grantRole(vault.role), signerId: signer.userId,
  }, me.keyVersion)
}
