import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AccountError } from '../account'
import { ApiError } from './api'
import { passStore } from './store'

/** Waiting for the phone: only the server's answer ends the wait, not a dropped connection. */
describe('approving a sign-in on the phone', () => {
  const approved = vi.fn<() => Promise<boolean>>()
  const complete = vi.fn()
  const finish = vi.fn<() => Promise<void>>()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const store = passStore as any

  beforeEach(() => {
    for (const f of [approved, complete, finish]) f.mockReset()
    complete.mockResolvedValue({})
    finish.mockResolvedValue()
    store.finishSignInV2 = finish
    store.phase = { name: 'approve', email: 'alex', number: 41, requestId: 'r1', pollToken: 't', expiresAt: '' }
    store.pending = { password: 'p', twoFactor: complete, phone: { requestId: 'r1', number: 41, code: 't', expiresAt: '', approved } }
  })

  it('keeps waiting while VaultSpec can’t be reached', async () => {
    approved.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockRejectedValueOnce(new AccountError(503, 'error', '')).mockResolvedValue(true)
    expect(await passStore.checkApproval()).toBe(false)
    expect(await passStore.checkApproval()).toBe(false)
    expect(await passStore.checkApproval()).toBe(true)
    expect(finish).toHaveBeenCalledTimes(1)
  })

  it('uses an approval once when the connection drops after it', async () => {
    approved.mockResolvedValue(true)
    finish.mockRejectedValueOnce(new ApiError(0, 'offline', ''))
    expect(await passStore.checkApproval()).toBe(false)
    expect(await passStore.checkApproval()).toBe(true)
    expect(complete).toHaveBeenCalledTimes(1)
  })

  it('stops when the phone said no', async () => {
    approved.mockRejectedValue(new AccountError(401, 'approval_denied', 'The sign-in was denied on your phone.'))
    await expect(passStore.checkApproval()).rejects.toThrow('denied')
  })

  it('leaves a sign-in the screen has moved on from', async () => {
    approved.mockImplementation(async () => { store.phase = { name: 'verify', email: 'alex', totp: true }; return true })
    expect(await passStore.checkApproval()).toBe(false)
    expect(complete).not.toHaveBeenCalled()
  })
})
