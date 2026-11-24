import { describe, expect, it } from 'vitest'
import { otpauthLabel, parseTotp, totpCode, totpProblem, totpsOf } from './items'

// RFC 6238 appendix B (SHA-1, 8 digits)
const RFC = 'otpauth://totp/x?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&digits=8'

describe('one-time codes', () => {
  it('matches RFC 6238', () => {
    const t = parseTotp(RFC)!
    expect(totpCode(t, 59_000)).toBe('94287082')
    expect(totpCode(t, 1111111109_000)).toBe('07081804')
    expect(totpCode(t, 20000000000_000)).toBe('65353130')
  })

  it('accepts bare keys and rejects what it can’t use', () => {
    expect(totpProblem('jbsw y3dp ehpk 3pxp')).toBeNull()
    expect(totpProblem('otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP&counter=1')).toMatch(/HOTP/)
    expect(totpProblem('otpauth-migration://offline?data=abc')).toMatch(/Google Authenticator/)
    expect(totpProblem('not a key!')).toMatch(/isn’t/)
    expect(parseTotp('otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP')).toBeNull()
  })

  it('reads issuer and account from the label', () => {
    expect(otpauthLabel('otpauth://totp/ACME%20Co:alex%40acme.com?secret=JBSWY3DPEHPK3PXP&issuer=ACME%20Co')).toEqual({ issuer: 'ACME Co', account: 'alex@acme.com' })
    expect(otpauthLabel('otpauth://totp/GitHub:alex?secret=JBSWY3DPEHPK3PXP')).toEqual({ issuer: 'GitHub', account: 'alex' })
    expect(otpauthLabel('otpauth://totp/alex?secret=JBSWY3DPEHPK3PXP&issuer=X')).toEqual({ issuer: 'X', account: 'alex' })
  })

  it('lists every code on an item', () => {
    const p = { type: 'login', title: 'A', totp: 'JBSWY3DPEHPK3PXP', fields: [
      { id: 'f1', label: 'Backup', kind: 'totp', value: 'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP' },
      { id: 'f2', label: 'Bad', kind: 'totp', value: '!!' },
    ] }
    expect(totpsOf(p).map((x) => x.id)).toEqual(['totp', 'f1'])
    expect(totpsOf({ type: 'one_time_code', title: 'B', totp: 'JBSWY3DPEHPK3PXP' })).toHaveLength(1)
    expect(totpsOf({ type: 'note', title: 'C', totp: 'JBSWY3DPEHPK3PXP' })).toHaveLength(0)
  })
})
