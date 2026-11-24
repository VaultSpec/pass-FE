import { argon2id } from 'hash-wasm'
import type { Kdf } from './vsp'

/** Argon2id, version 0x13, 32-byte output. Runs wherever it's called (use kdf.ts in the app). */
export async function argon2Direct(password: Uint8Array, salt: Uint8Array, kdf: Kdf): Promise<Uint8Array> {
  if (kdf.alg !== 'argon2id') throw new Error('Unsupported KDF')
  return argon2id({
    password, salt, parallelism: kdf.p, iterations: kdf.t, memorySize: kdf.m, hashLength: 32, outputType: 'binary',
  })
}
