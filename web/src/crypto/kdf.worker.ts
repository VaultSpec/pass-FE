import { argon2Direct } from './argon2'

self.onmessage = async (e: MessageEvent) => {
  const { id, password, salt, kdf } = e.data
  try {
    const key = await argon2Direct(password, salt, kdf)
    self.postMessage({ id, key }, { transfer: [key.buffer] })
  } catch (err) {
    self.postMessage({ id, error: String(err) })
  }
}
