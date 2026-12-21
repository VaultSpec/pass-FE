/**
 * Teams (business plan B3; api.md "Teams", protocol.md §8). Plain functions, so they can be tested without a server;
 * PassStore does the calls.
 *
 * A team has its own key pair. A vault's key is wrapped once for the team, and the team's key (its seed) once for each
 * member, so adding someone opens every vault the team can. The organisation's signed log says which key is a team's
 * and who belongs, so neither is taken from the server.
 */
import * as V from '../crypto/vsp'
import * as Org from '../crypto/org'
import type { OrgState } from '../crypto/org'
import type { RemoteTeam } from './api'
import type { Me } from './orgs'

export type TeamRole = 'member' | 'manager'
type User = { userId: string; keyVersion: number }

const seedBinding = (teamId: string, epoch: number, kind: 'user' | 'recovery', recipientId: string, recipientEpoch: number): Org.Binding =>
  ({ what: 'team-key', keyId: teamId, epoch, kind, recipientId, recipientEpoch })

export const wrapSeed = (to: User & { keys: { xwing: Uint8Array } }, seed: Uint8Array, teamId: string, epoch: number) =>
  Org.wrapKey(to.keys.xwing, seed, seedBinding(teamId, epoch, 'user', to.userId, to.keyVersion))
export const openSeed = (me: Me, wrapped: V.WrappedKey, teamId: string, epoch: number) =>
  Org.unwrapKey(me.priv.xwing, wrapped, seedBinding(teamId, epoch, 'user', me.userId, me.keyVersion))
export const openSeedWithRecovery = (recoverySeed: Uint8Array, wrapped: V.WrappedKey, teamId: string, epoch: number, orgId: string, recoveryEpoch: number) =>
  Org.unwrapKey(recoverySeed, wrapped, seedBinding(teamId, epoch, 'recovery', orgId, recoveryEpoch))
export const vaultForTeam = (vaultId: string, epoch: number, teamId: string, teamEpoch: number): Org.Binding =>
  ({ what: 'vault-key', keyId: vaultId, epoch, kind: 'team', recipientId: teamId, recipientEpoch: teamEpoch })

export interface Recovery { xwing: Uint8Array; epoch: number }

/** A new key for a team: its first, or the one after `epoch`. */
export async function newSeed(orgId: string, teamId: string, epoch: number, recovery: Recovery) {
  const seed = V.random(32), xwing = V.xwingPublicKey(seed)
  return {
    seed, epoch, hash: Org.xwingKeyHash(xwing), public: V.b64(xwing),
    recovery: { epoch: recovery.epoch, wrapped: await Org.wrapKey(recovery.xwing, seed, seedBinding(teamId, epoch, 'recovery', orgId, recovery.epoch)) },
  }
}

/** The team's current public key, if it's the one the log names; null means don't use it. */
export function checkedPublic(team: Pick<RemoteTeam, 'id' | 'epoch' | 'public'>, state: OrgState): Uint8Array | null {
  const known = state.teams[team.id], text = team.public[team.epoch]
  if (!known || !text || known.epoch !== team.epoch) return null
  const xwing = V.unb64(text)
  return Org.xwingKeyHash(xwing) === known.key_hash ? xwing : null
}

/** A vault's key for a team, with the signed grant (§8.3). */
export async function vaultKeyForTeam(team: { id: string; epoch: number; xwing: Uint8Array }, role: 'viewer' | 'editor' | 'admin',
  vault: { id: string; orgId: string | null; key: Uint8Array; epoch: number }, me: Me) {
  return {
    wrapped_key: await Org.wrapKey(team.xwing, vault.key, vaultForTeam(vault.id, vault.epoch, team.id, team.epoch)),
    team_epoch: team.epoch,
    grant_signature: V.sign(me.priv, Org.grantMessage({ orgId: vault.orgId, vaultId: vault.id, epoch: vault.epoch, kind: 'team',
      recipientId: team.id, recipientEpoch: team.epoch, role, signerId: me.userId }, vault.key)),
  }
}

/** The role the log gives you in a team. */
export const teamRole = (state: OrgState | undefined, teamId: string, userId: string) =>
  state?.teams[teamId]?.members[userId] as TeamRole | undefined
