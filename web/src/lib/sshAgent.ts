/**
 * The SSH agent of the desktop apps. The app speaks the agent protocol on its socket and asks this window for the
 * keys and for each signature; the private keys stay here.
 *
 * - Keys: every `ssh_key` item with an OpenSSH private key. Their public halves are remembered (not secret), so `ssh`
 *   can see them while the vault is locked; using one then unlocks the vault first.
 * - Approvals: each use asks, naming the program and the app it runs in. "Until locked" covers that app (the same
 *   process, by its start time) for that key until the vault locks.
 */
import * as V from '../crypto/vsp'
import { readPrivateKey, sign, type SigningKey } from './sshKeys'
import type { Item, KeyValue } from './store'

export const SSH_KEYS_KEY = 'vsp.sshKeys'

export interface AgentClient {
  /** The program that asked, such as ssh or git. */
  name: string
  /** The app it runs in, such as konsole or code. */
  app: string
  /** That app's process and start time: approvals don't carry over to another process with the same name. */
  appKey: string
}

export type AgentRequest =
  | { id: number; kind: 'list' }
  | { id: number; kind: 'sign'; blob: string; data: string; flags: number; client: AgentClient }

/** The desktop app's side of the agent. */
export interface AgentChannel {
  onRequest(fn: (req: AgentRequest) => void): void
  reply(id: number, result: unknown): Promise<void>
}

export interface SshAsk { kind: 'ssh'; key: string; client: AgentClient }
export type SshAnswer = 'once' | 'locked' | null

export interface AgentDeps {
  local: KeyValue | null
  unlocked(): boolean
  items(): Item[]
  /** Shows the request; the vault is open after an approved answer. */
  approve(ask: SshAsk): Promise<SshAnswer>
}

interface Remembered { blob: string; comment: string; title: string }
interface Loaded { item: Item; key: SigningKey }

export class SshAgent {
  private cache = new Map<string, { version: number; key: SigningKey | null }>()
  private approvals = new Set<string>()
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private channel: AgentChannel, private deps: AgentDeps) {
    channel.onRequest((req) => void this.handle(req))
  }

  /** Locking ends every "until locked" approval. */
  locked() { this.approvals.clear() }

  get remembered(): Remembered[] {
    try { return JSON.parse(this.deps.local?.getItem(SSH_KEYS_KEY) ?? '[]') as Remembered[] } catch { return [] }
  }

  /** The keys the agent can use now, from the open vault. */
  async keys(): Promise<Loaded[]> {
    const out: Loaded[] = []
    for (const item of this.deps.items()) {
      if (item.payload.type !== 'ssh_key' || typeof item.payload.private_key !== 'string' || !item.payload.private_key.trim()) continue
      let cached = this.cache.get(item.id)
      if (!cached || cached.version !== item.version) {
        let key: SigningKey | null = null
        try { key = await readPrivateKey(item.payload.private_key as string, String(item.payload.title ?? '')) } catch { key = null }
        cached = { version: item.version, key }
        this.cache.set(item.id, cached)
      }
      if (cached.key) out.push({ item, key: cached.key })
    }
    const list: Remembered[] = out.map(({ item, key }) => ({ blob: V.b64(key.blob), comment: key.comment, title: String(item.payload.title ?? '') }))
    try { this.deps.local?.setItem(SSH_KEYS_KEY, JSON.stringify(list)) } catch { /* storage blocked */ }
    return out
  }

  forget() {
    this.cache.clear()
    this.approvals.clear()
    try { this.deps.local?.removeItem(SSH_KEYS_KEY) } catch { /* storage blocked */ }
  }

  private async handle(req: AgentRequest) {
    let result: unknown = null
    try {
      if (req.kind === 'list') {
        result = this.deps.unlocked()
          ? (await this.keys()).map(({ key }) => ({ blob: V.b64(key.blob), comment: key.comment }))
          : this.remembered.map(({ blob, comment }) => ({ blob, comment }))
      } else {
        // One prompt at a time, in order
        const run = this.queue.then(() => this.signFor(req))
        this.queue = run.catch(() => null)
        result = await run
      }
    } catch { result = null }
    await this.channel.reply(req.id, result).catch(() => {})
  }

  private async signFor(req: Extract<AgentRequest, { kind: 'sign' }>): Promise<string | null> {
    const wanted = req.blob
    const title = this.remembered.find((r) => r.blob === wanted)?.title
      ?? (this.deps.unlocked() ? (await this.keys()).find(({ key }) => V.b64(key.blob) === wanted)?.item.payload.title as string | undefined : undefined)
    if (title == null) return null
    const grant = `${wanted}|${req.client.appKey}`
    if (!this.deps.unlocked() || !this.approvals.has(grant)) {
      const answer = await this.deps.approve({ kind: 'ssh', key: title || 'SSH key', client: req.client })
      if (!answer || !this.deps.unlocked()) return null
      if (answer === 'locked') this.approvals.add(grant)
    }
    const found = (await this.keys()).find(({ key }) => V.b64(key.blob) === wanted)
    if (!found) return null
    return V.b64(await sign(found.key, V.unb64(req.data), req.flags))
  }
}
