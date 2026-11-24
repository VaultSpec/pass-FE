import { describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { SOURCES } from './sources'
import type { ParseResult } from './sources'
import { parseCSV } from './util'

const fmt = (source: string, id?: string) => {
  const s = SOURCES.find((x) => x.id === source)!
  return id ? s.formats.find((f) => f.id === id)! : s.formats[0]
}
const textFile = (name: string, text: string) => ({ name, data: strToU8(text), text: () => text })
const zipFile = (name: string, files: Record<string, string>) => {
  const data = zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])))
  return { name, data, text: () => '' }
}
const all = (r: ParseResult) => r.groups.flatMap((g) => g.items)
const groups = (r: ParseResult) => Object.fromEntries(r.groups.map((g) => [g.name, g.items.length]))

describe('csv', () => {
  it('handles quotes, commas and newlines', () => {
    expect(parseCSV('a,b\n"x, y","line1\nline2 ""q"""\r\n')).toEqual([['a', 'b'], ['x, y', 'line1\nline2 "q"']])
  })
})

describe('importers', () => {
  it('Chrome', async () => {
    const r = await fmt('chrome').parse(textFile('c.csv', 'name,url,username,password,note\nGitHub,https://github.com/login,alex,pw1,hello\n'))
    expect(all(r)).toEqual([{ type: 'login', title: 'GitHub', favorite: false, notes: 'hello', username: 'alex', password: 'pw1', urls: ['https://github.com/login'] }])
  })

  it('rejects the wrong file', async () => {
    await expect(async () => fmt('chrome').parse(textFile('c.csv', 'foo,bar\n1,2\n'))).rejects.toThrow(/doesn’t look like/)
  })

  it('Firefox', async () => {
    const r = await fmt('firefox').parse(textFile('f.csv', '"url","username","password","httpRealm","formActionOrigin","guid","timeCreated","timeLastUsed","timePasswordChanged"\n"https://www.example.com","bob","s3cret",,"https://www.example.com","{x}","1","2","3"\n'))
    expect(all(r)[0]).toMatchObject({ type: 'login', title: 'example.com', username: 'bob', password: 's3cret' })
  })

  it('Apple Passwords', async () => {
    const r = await fmt('apple').parse(textFile('a.csv', 'Title,URL,Username,Password,Notes,OTPAuth\nBank,https://bank.com,me,pw,,otpauth://totp/x?secret=JBSWY3DPEHPK3PXP\n'))
    expect(all(r)[0]).toMatchObject({ type: 'login', totp: 'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP' })
  })

  it('Bitwarden JSON with folders becomes several groups', async () => {
    const data = {
      encrypted: false,
      folders: [{ id: 'f1', name: 'Work' }, { id: 'f2', name: 'Home' }],
      items: [
        { type: 1, name: 'Jira', folderId: 'f1', favorite: true, login: { username: 'a', password: 'b', uris: [{ uri: 'https://jira.com' }] }, fields: [{ name: 'PIN', value: '1234', type: 1 }] },
        { type: 2, name: 'Wi-Fi', folderId: 'f2', notes: 'pass: x' },
        { type: 3, name: 'Visa', card: { cardholderName: 'A B', number: '4111111111111111', expMonth: '8', expYear: '2029', code: '123', brand: 'Visa' } },
        { type: 4, name: 'Me', identity: { firstName: 'Alex', lastName: 'Doe', email: 'a@x.com', address1: '1 Main', city: 'Pune' } },
        { type: 5, name: 'Server key', sshKey: { privateKey: '-----BEGIN OPENSSH PRIVATE KEY-----', publicKey: 'ssh-ed25519 AAAA' } },
      ],
    }
    const r = await fmt('bitwarden', 'json').parse(textFile('b.json', JSON.stringify(data)))
    expect(groups(r)).toEqual({ Work: 1, Home: 1, '': 3 })
    const items = all(r)
    expect(items[0]).toMatchObject({ type: 'login', favorite: true, urls: ['https://jira.com'] })
    expect(items[0].fields?.[0]).toMatchObject({ label: 'PIN', kind: 'concealed', value: '1234' })
    expect(items.find((i) => i.type === 'card')).toMatchObject({ expiry: '08/29', cvv: '123' })
    expect(items.find((i) => i.type === 'identity')).toMatchObject({ full_name: 'Alex Doe', address: '1 Main\nPune' })
    expect(items.find((i) => i.type === 'ssh_key')).toMatchObject({ public_key: 'ssh-ed25519 AAAA' })
  })

  it('Bitwarden passkeys come along on their logins', async () => {
    const pk = { credentialId: '00112233-4455-6677-8899-aabbccddeeff', keyType: 'public-key', keyAlgorithm: 'ECDSA', keyCurve: 'P-256',
      keyValue: 'MIGHAgEAMBMG', rpId: 'github.com', rpName: 'GitHub', userHandle: 'dXNlcg', userName: 'alex', creationDate: '2025-04-01T10:00:00Z' }
    const data = { encrypted: false, items: [
      { type: 1, name: 'GitHub', login: { uris: [{ uri: 'https://github.com' }], fido2Credentials: [pk, { ...pk, keyCurve: 'P-384' }] } },
      { type: 1, name: 'Other', login: { fido2Credentials: [{ ...pk, credentialId: 'b64.AAEC+/8=', rpId: 'x.com' }] } },
    ] }
    const [gh, other] = all(await fmt('bitwarden', 'json').parse(textFile('b.json', JSON.stringify(data))))
    expect(gh.type).toBe('login')
    expect(gh.passkeys).toEqual([{ id: expect.any(String), credential_id: 'ABEiM0RVZneImaq7zN3u_w', rp_id: 'github.com', rp_name: 'GitHub',
      user_handle: 'dXNlcg', user_name: 'alex', key: 'MIGHAgEAMBMG', created: '2025-04-01T10:00:00.000Z' }])
    expect(other).toMatchObject({ type: 'login', passkeys: [{ credential_id: 'AAEC-_8', rp_id: 'x.com' }] })
  })

  it('Bitwarden encrypted export is refused', async () => {
    await expect(async () => fmt('bitwarden', 'json').parse(textFile('b.json', '{"encrypted":true,"items":[]}'))).rejects.toThrow(/password-protected/)
  })

  it('Bitwarden CSV', async () => {
    const r = await fmt('bitwarden', 'csv').parse(textFile('b.csv', 'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\nSocial,1,login,X,,"Recovery: abc",0,https://x.com,me,pw,\n,,note,Secret,body,,,,,,\n'))
    expect(groups(r)).toEqual({ Social: 1, '': 1 })
    expect(all(r)[0]).toMatchObject({ favorite: true, fields: [{ label: 'Recovery', value: 'abc' }] })
  })

  it('LastPass, including a structured card note', async () => {
    const csv = 'url,username,password,totp,extra,name,grouping,fav\n'
      + 'https://a.com,u,p,,,A,Work\\Dev,1\n'
      + 'http://sn,,,,"NoteType:Credit Card\nLanguage:en-US\nName on Card:Alex\nType:Visa\nNumber:4111\nSecurity Code:999\nStart Date:,\nExpiration Date:August,2029\nNotes:my card\nline 2",Card,Finance,0\n'
    const r = await fmt('lastpass').parse(textFile('l.csv', csv))
    expect(groups(r)).toEqual({ 'Work / Dev': 1, Finance: 1 })
    const card = all(r)[1]
    expect(card).toMatchObject({ type: 'card', cardholder: 'Alex', number: '4111', cvv: '999', expiry: '08/29', notes: 'my card\nline 2' })
    expect(card.fields?.find((f) => f.label === 'Type')?.value).toBe('Visa')
  })

  it('1Password 1PUX keeps vaults and maps categories', async () => {
    const data = {
      accounts: [{
        attrs: { accountName: 'Me' },
        vaults: [
          { attrs: { name: 'Private' }, items: [
            { categoryUuid: '001', favIndex: 1, state: 'active', overview: { title: 'GitHub', urls: [{ url: 'https://github.com' }] },
              details: { loginFields: [{ designation: 'username', value: 'alex' }, { designation: 'password', value: 'pw' }], notesPlain: 'n',
                sections: [{ title: '', fields: [{ title: 'one-time password', id: 'TOTP_1', value: { totp: 'otpauth://totp/a?secret=AAAA' } }] }] } },
            { categoryUuid: '002', state: 'active', overview: { title: 'Visa' }, details: { sections: [{ title: '', fields: [
              { id: 'cardholder', title: 'cardholder name', value: { string: 'Alex' } },
              { id: 'ccnum', title: 'number', value: { creditCardNumber: '4111' } },
              { id: 'expiry', title: 'expiry date', value: { monthYear: 202908 } },
              { id: 'bank', title: 'issuing bank', value: { string: 'HDFC' } },
            ] }] } },
          ] },
          { attrs: { name: 'Work' }, items: [
            { categoryUuid: '003', state: 'active', overview: { title: 'Notes' }, details: { notesPlain: 'hi' } },
            { categoryUuid: '001', state: 'trashed', overview: { title: 'Old' }, details: {} },
          ] },
        ],
      }],
    }
    const r = await fmt('1password', '1pux').parse(zipFile('x.1pux', { 'export.data': JSON.stringify(data), 'export.attributes': '{}' }))
    expect(groups(r)).toEqual({ Private: 2, Work: 1 })
    const [login, card] = all(r)
    expect(login).toMatchObject({ type: 'login', username: 'alex', password: 'pw', totp: 'otpauth://totp/a?secret=AAAA', favorite: true, urls: ['https://github.com'] })
    expect(card).toMatchObject({ type: 'card', cardholder: 'Alex', number: '4111', expiry: '08/29' })
    expect(card.fields?.[0]).toMatchObject({ label: 'issuing bank', value: 'HDFC' })
  })

  it('Proton Pass ZIP', async () => {
    const data = { encrypted: false, vaults: {
      a: { name: 'Personal', items: [
        { state: 1, pinned: true, data: { type: 'login', metadata: { name: 'Mail', note: '' }, content: { itemEmail: 'a@p.me', itemUsername: '', password: 'x', urls: ['https://proton.me'], totpUri: '' }, extraFields: [] } },
        { state: 2, data: { type: 'note', metadata: { name: 'trashed' }, content: {} } },
      ] },
      b: { name: 'Work', items: [
        { state: 1, data: { type: 'creditCard', metadata: { name: 'Amex' }, content: { cardholderName: 'A', number: '37', verificationNumber: '1', expirationDate: '2030-01', pin: '' } } },
      ] },
    } }
    const r = await fmt('proton', 'zip').parse(zipFile('p.zip', { 'Proton Pass/data.json': JSON.stringify(data) }))
    expect(groups(r)).toEqual({ Personal: 1, Work: 1 })
    expect(all(r)[0]).toMatchObject({ username: 'a@p.me', favorite: true })
    expect(all(r)[1]).toMatchObject({ type: 'card', expiry: '01/30' })
  })

  it('Dashlane ZIP', async () => {
    const r = await fmt('dashlane').parse(zipFile('d.zip', {
      'credentials.csv': 'username,username2,username3,title,password,note,url,category,otpSecret\nme,,,Site,pw,,https://s.com,,\n',
      'securenotes.csv': 'title,note\nN,body\n',
      'payments.csv': 'type,account_name,account_holder,cc_number,code,expiration_month,expiration_year,routing_number,account_number,country,issuing_bank,note\npayment_card,Visa,Alex,4111,123,8,2029,,,,,\n',
    }))
    expect(all(r).map((i) => i.type)).toEqual(['login', 'note', 'card'])
  })

  it('NordPass', async () => {
    const r = await fmt('nordpass').parse(textFile('n.csv', 'name,url,additional_urls,username,password,note,cardholdername,cardnumber,cvc,pin,expirydate,zipcode,folder,full_name,phone_number,email,address1,address2,city,country,state,type,custom_fields\nWork,,,,,,,,,,,,,,,,,,,,,folder,\nSlack,https://slack.com,,me,pw,,,,,,,,Work,,,,,,,,,password,\nCard,,,,,,Alex,4111,123,,08/29,,,,,,,,,,,credit_card,\n'))
    expect(groups(r)).toEqual({ Work: 1, '': 1 })
    expect(all(r)[1]).toMatchObject({ type: 'card', expiry: '08/29' })
  })

  it('KeePassXC CSV skips the recycle bin', async () => {
    const r = await fmt('keepass', 'csv').parse(textFile('k.csv', '"Group","Title","Username","Password","URL","Notes","TOTP","Icon","Last Modified","Created"\n"Root/Email","Gmail","me","pw","https://gmail.com","","","0","",""\n"Root/Recycle Bin","Gone","x","y","","","","0","",""\n"Root","Top","a","b","","","","0","",""\n'))
    expect(groups(r)).toEqual({ Email: 1, '': 1 })
  })

  it('Keeper CSV (no header) with custom fields', async () => {
    const r = await fmt('keeper', 'csv').parse(textFile('k.csv', 'Work,AWS,me,pw,https://aws.amazon.com,notes,,Account ID,1234,TFC:Keeper,otpauth://totp/x?secret=AAAA\n'))
    expect(all(r)[0]).toMatchObject({ totp: 'otpauth://totp/x?secret=AAAA', fields: [{ label: 'Account ID', value: '1234' }] })
  })

  it('Enpass JSON', async () => {
    const data = { folders: [{ uuid: 'f', title: 'Bank' }], items: [
      { title: 'HDFC', category: 'login', folders: ['f'], favorite: 1, fields: [
        { label: 'Username', type: 'username', value: 'me' }, { label: 'Password', type: 'password', value: 'pw', sensitive: 1 },
        { label: 'Website', type: 'url', value: 'https://hdfc.com' }, { label: 'Customer ID', type: 'text', value: '42' },
      ] },
    ] }
    const r = await fmt('enpass').parse(textFile('e.json', JSON.stringify(data)))
    expect(groups(r)).toEqual({ Bank: 1 })
    expect(all(r)[0]).toMatchObject({ username: 'me', password: 'pw', favorite: true, fields: [{ label: 'Customer ID', value: '42' }] })
  })

  it('Generic CSV maps columns by name and keeps the rest', async () => {
    const r = await fmt('other').parse(textFile('g.csv', 'Account,Login,Pass,Website,Folder,Security question\nBank,me,pw,bank.com,Money,Pet name\n'))
    expect(groups(r)).toEqual({ Money: 1 })
    expect(all(r)[0]).toMatchObject({ title: 'Bank', username: 'me', password: 'pw', urls: ['bank.com'], fields: [{ label: 'Security Question', value: 'Pet name' }] })
  })

  it('VaultSpec round trip drops file references', async () => {
    const data = { format: 'vaultspec-pass-export', version: 1, exported_at: '', vaults: [
      { name: 'A', items: [{ type: 'note', title: 'x', attachments: [{ id: '1', name: 'f.pdf', mime: 'application/pdf', size: 3 }] }] },
      { name: 'B', items: [{ type: 'login', title: 'y', username: 'u' }] },
    ] }
    const r = await fmt('vaultspec').parse(textFile('v.json', JSON.stringify(data)))
    expect(groups(r)).toEqual({ A: 1, B: 1 })
    expect(all(r)[0].attachments).toBeUndefined()
    expect(r.notes[0]).toMatch(/1 attached file/)
  })
})
