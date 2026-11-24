import type { Argon2 } from './vsp'

/** Argon2id off the main thread, so the page stays responsive during the ~1 s derivation. */
let worker: Worker | null = null
let next = 0
const waiting = new Map<number, { resolve: (k: Uint8Array) => void; reject: (e: Error) => void }>()

function getWorker() {
  if (!worker) {
    worker = new Worker(new URL('./kdf.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e) => {
      const p = waiting.get(e.data.id)
      if (!p) return
      waiting.delete(e.data.id)
      if (e.data.error) p.reject(new Error(e.data.error))
      else p.resolve(new Uint8Array(e.data.key))
    }
  }
  return worker
}

export const argon2: Argon2 = (password, salt, kdf) =>
  new Promise((resolve, reject) => {
    const id = ++next
    waiting.set(id, { resolve, reject })
    getWorker().postMessage({ id, password, salt, kdf })
  })
