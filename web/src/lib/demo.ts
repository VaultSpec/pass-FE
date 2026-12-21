/**
 * Demo vault for screenshots (`npm run dev`, then open /?demo). Development builds only: main.tsx imports this
 * behind import.meta.env.DEV, so it never ships. Nothing here talks to a server; every secret is made up.
 */
import { passStore } from './store'
import type { Item, VaultInfo } from './store'
import type { Payload } from './items'

const EMAIL = 'demo.user@vaultspec.dev'

const vault = (id: string, name: string, icon: string, isOwner = true): VaultInfo => ({
  id, name, icon, role: isOwner ? 'owner' : 'editor', key: new Uint8Array(32), epoch: 1, canEdit: true, canRename: isOwner,
  canShare: isOwner, isOwner, addedBy: isOwner ? null : 'demo-owner', invitesReady: 0, wrapped: '',
  orgId: null, kind: null, canDelete: isOwner, canLeave: !isOwner, needsNewKey: false, keyProblem: null, through: [], isDirect: true,
})

const passkey = (rp: string, name: string) => ({
  id: `pk-${rp}`, credential_id: 'ZGVtby1jcmVkZW50aWFs', rp_id: rp, rp_name: rp, user_handle: 'ZGVtbw', user_name: name,
  user_display_name: 'Demo User', key: 'ZGVtbw', created: '2026-10-02T09:14:00Z',
})

const VAULTS = [vault('v-personal', 'Personal', 'personal'), vault('v-work', 'Work', 'work'), vault('v-family', 'Family', 'family', false), vault('v-finance', 'Finance', 'finance')]

const ITEMS: [string, Payload][] = [
  ['v-personal', { type: 'login', title: 'GitHub', username: 'demo-user', password: 'gh-Demo#2026-Vault', urls: ['https://github.com'],
                   favorite: true, totp: 'otpauth://totp/GitHub:demo-user?secret=JBSWY3DPEHPK3PXP&issuer=GitHub',
                   passkeys: [passkey('github.com', 'demo-user')], notes: 'Recovery codes are in the attached file.' }],
  ['v-personal', { type: 'login', title: 'Google', username: EMAIL, password: 'Mail!Demo-99-Spec', urls: ['https://accounts.google.com'],
                   favorite: true, totp: 'otpauth://totp/Google:demo?secret=KRSXG5CTMVRXEZLU&issuer=Google',
                   passkeys: [passkey('google.com', EMAIL)] }],
  ['v-personal', { type: 'login', title: 'Netflix', username: EMAIL, password: 'Pop-corn-42-night', urls: ['https://netflix.com'] }],
  ['v-personal', { type: 'login', title: 'Spotify', username: EMAIL, password: 'Lo-fi-beats-2026', urls: ['https://spotify.com'] }],
  ['v-personal', { type: 'login', title: 'Amazon', username: EMAIL, password: 'Prime-Day-Demo-7', urls: ['https://amazon.com'],
                   passkeys: [passkey('amazon.com', EMAIL)] }],
  ['v-personal', { type: 'login', title: 'Apple ID', username: EMAIL, password: 'Orchard-Demo-31', urls: ['https://apple.com'] }],
  ['v-personal', { type: 'card', title: 'Visa Signature', cardholder: 'Demo User', number: '4242424242424242', expiry: '08/29', cvv: '123' }],
  ['v-personal', { type: 'wifi', title: 'Home Wi-Fi', ssid: 'HomeNet-5G', password: 'welcome-home-2026', security: 'WPA3' }],
  ['v-personal', { type: 'note', title: 'Travel checklist', notes: 'Passport\nCharger\nHeadphones\nTravel adapter' }],
  ['v-personal', { type: 'identity', title: 'Me', full_name: 'Demo User', email: EMAIL, phone: '+1 555 0100' }],
  ['v-personal', { type: 'one_time_code', title: 'Discord', issuer: 'Discord', username: 'demo#2026',
                   totp: 'otpauth://totp/Discord:demo?secret=MFRGGZDFMZTWQ2LK&issuer=Discord' }],
  ['v-work', { type: 'environment', title: 'Acme API', project: 'acme-api', stage: 'development', variables: [
    { key: 'DATABASE_URL', value: 'postgres://acme:demo-pg-pass@localhost:5432/acme', secret: true },
    { key: 'STRIPE_SECRET_KEY', value: 'sk_test_demo_51Hx', secret: true },
    { key: 'PORT', value: '3000', secret: false },
    { key: 'NODE_ENV', value: 'development', secret: false },
  ] }],
  ['v-work', { type: 'login', title: 'Slack', username: 'demo@acme.dev', password: 'Ship-it-Friday-9', urls: ['https://acme.slack.com'],
               favorite: true, totp: 'otpauth://totp/Slack:demo?secret=GEZDGNBVGY3TQOJQ&issuer=Slack' }],
  ['v-work', { type: 'login', title: 'AWS Console', username: 'demo-admin', password: 'Cloud-Demo-Root-1', urls: ['https://aws.amazon.com'],
               totp: 'otpauth://totp/AWS:demo-admin?secret=ONSWG4TFOQ2DCMZU&issuer=AWS' }],
  ['v-work', { type: 'login', title: 'Figma', username: 'demo@acme.dev', password: 'Frames-and-Vectors', urls: ['https://figma.com'],
               passkeys: [passkey('figma.com', 'demo@acme.dev')] }],
  ['v-work', { type: 'server', title: 'Staging server', url: 'https://staging.acme.dev', username: 'deploy', password: 'stg-Demo-7788' }],
  ['v-work', { type: 'api_credential', title: 'Stripe test key', credential: 'sk_test_DEMO1234567890', key_type: 'secret', hostname: 'api.stripe.com' }],
  ['v-work', { type: 'database', title: 'Postgres', db_type: 'postgres', hostname: 'db.acme.dev', port: '5432', database: 'app',
               username: 'app', password: 'dev-db-pass' }],
  ['v-work', { type: 'ssh_key', title: 'Build box', key_type: 'ed25519', public_key: 'ssh-ed25519 AAAADEMO demo@acme', passphrase: 'demo' }],
  ['v-family', { type: 'login', title: 'Disney+', username: 'family@vaultspec.dev', password: 'Mickey-Demo-2026', urls: ['https://disneyplus.com'] }],
  ['v-family', { type: 'bank_account', title: 'Joint savings', bank_name: 'Demo Bank', account_number: '000123456789' }],
  // Card networks, Indian banks and VaultSpec's own sites (same as the Apple apps' demo vault)
  ["v-finance", {"type": "card", "title": "HDFC Millennia", "cardholder": "Demo User", "number": "4111111111111111", "expiry": "04/29", "cvv": "123", "card_type": "Visa", "bank_name": "HDFC Bank", "favorite": true}],
  ["v-finance", {"type": "card", "title": "SBI SimplyCLICK", "cardholder": "Demo User", "number": "5105105105105100", "expiry": "11/28", "cvv": "123", "bank_name": "State Bank of India", "favorite": false}],
  ["v-finance", {"type": "card", "title": "ICICI Amazon Pay", "cardholder": "Demo User", "number": "4012888888881881", "expiry": "07/30", "cvv": "123", "card_type": "Visa", "bank_name": "ICICI Bank", "favorite": false}],
  ["v-finance", {"type": "card", "title": "Axis Ace", "cardholder": "Demo User", "number": "4000056655665556", "expiry": "02/29", "cvv": "123", "bank_name": "Axis Bank", "favorite": false}],
  ["v-finance", {"type": "card", "title": "Kotak 811 Debit", "cardholder": "Demo User", "number": "6070810000000006", "expiry": "09/31", "cvv": "123", "card_type": "RuPay", "bank_name": "Kotak Mahindra Bank", "favorite": false}],
  ["v-finance", {"type": "card", "title": "IDFC First Wealth", "cardholder": "Demo User", "number": "5555555555554444", "expiry": "12/29", "cvv": "123", "card_type": "Mastercard", "bank_name": "IDFC First Bank", "favorite": false}],
  ["v-finance", {"type": "card", "title": "Canara RuPay Platinum", "cardholder": "Demo User", "number": "6521530000000006", "expiry": "06/30", "cvv": "123", "bank_name": "Canara Bank", "favorite": false}],
  ["v-finance", {"type": "card", "title": "Amex Platinum Travel", "cardholder": "Demo User", "number": "378282246310005", "expiry": "01/30", "cvv": "123", "favorite": false}],
  ["v-finance", {"type": "card", "title": "World Mastercard", "cardholder": "Demo User", "number": "2223003122003222", "expiry": "03/29", "cvv": "123", "favorite": false}],
  ["v-finance", {"type": "card", "title": "RuPay Select", "cardholder": "Demo User", "number": "8171000000000004", "expiry": "10/28", "cvv": "123", "favorite": false}],
  ["v-finance", {"type": "card", "title": "Discover it", "cardholder": "Demo User", "number": "6011111111111117", "expiry": "05/28", "cvv": "123", "favorite": false}],
  ["v-finance", {"type": "card", "title": "Diners Club Black", "cardholder": "Demo User", "number": "36227206271667", "expiry": "08/30", "cvv": "123", "favorite": false}],
  ["v-finance", {"type": "card", "title": "JCB Platinum", "cardholder": "Demo User", "number": "3530111333300000", "expiry": "12/28", "cvv": "123", "favorite": false}],
  ["v-finance", {"type": "card", "title": "Debit Card", "cardholder": "Demo User", "number": "4000000000000002", "expiry": "09/27", "cvv": "123", "fields": [{"id": "f-type", "label": "type", "kind": "text", "value": "Visa"}], "favorite": false}],
  ["v-finance", {"type": "bank_account", "title": "PNB Savings", "bank_name": "Punjab National Bank", "account_holder": "Demo User", "account_number": "0123000100045678", "routing_code": "PUNB0012300", "favorite": false}],
  ["v-finance", {"type": "bank_account", "title": "Salary account", "bank_name": "Union Bank of India", "account_holder": "Demo User", "account_number": "520101234567890", "routing_code": "UBIN0552011", "favorite": false}],
  ["v-personal", {"type": "login", "title": "VaultSpec", "username": "demo.user@vaultspec.dev", "password": "Demo-Vault-Spec-2026!", "urls": ["https://vaultspec.me"], "favorite": true}],
  ["v-work", {"type": "login", "title": "VaultSpec Pass (web)", "username": "demo.user@vaultspec.dev", "password": "Pass-Web-Demo-2026", "urls": ["https://pass.vaultspec.me"], "favorite": false}],
]

export function loadDemo() {
  const s = passStore as unknown as Record<string, unknown>
  s.email = EMAIL
  s.fingerprint = 'K7Q2 9DXM 4RTA 8VNE'
  s.vaults = VAULTS
  // A throwaway key so the generator history works; with no account nothing is written to storage
  s.accountKey = crypto.getRandomValues(new Uint8Array(32))
  s.items = ITEMS.map(([vaultId, payload], i): Item => ({
    id: `item-${i}`, vaultId, version: 1, updatedAt: new Date(Date.now() - i * 3_600_000).toISOString(), payload,
  }))
  // No server behind the demo
  s.sync = async () => {}
  s.loadShared = async () => {}
  s.storageUsage = async () => ({ used: 48_000_000, limit: 1_000_000_000, max_file_size: 100_000_000 })
  s.sessions = async () => [{ id: 'web', device_name: 'Web browser', created_at: new Date().toISOString(), current: true }]
  // Two-step sign-in, in memory: any 6 digits turn it on
  let twoFactor = { totp: false, enabledAt: null as string | null, recoveryCodesLeft: 0, approvers: 0 }
  let setupMethod = 'other'
  const codes = () => Array.from({ length: 10 }, () => `${Math.random().toString(36).slice(2, 7)}-${Math.random().toString(36).slice(2, 7)}`)
  s.twoFactor = async () => twoFactor
  // Demo: VaultSpec Authenticator "scans" the QR a few seconds after it's shown
  let setupAt = 0
  s.totpSetup = async (_password: string, method: string) => {
    setupMethod = method; setupAt = Date.now()
    const extra = method === 'vaultspec' ? '&vsapprove=demo-claim-token' : ''
    return { method, secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', uri: `otpauth://totp/VaultSpec%20Pass:${encodeURIComponent(EMAIL)}?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=VaultSpec%20Pass${extra}` }
  }
  s.totpSetupClaimed = async () => setupMethod === 'vaultspec' && Date.now() - setupAt > 6000
  s.totpEnable = async (code?: string) => {
    twoFactor = { totp: true, enabledAt: new Date().toISOString(), recoveryCodesLeft: 10, approvers: !code && setupMethod === 'vaultspec' ? 1 : 0 }
    return { ...twoFactor, recoveryCodes: codes() }
  }
  s.totpDisable = async () => { twoFactor = { totp: false, enabledAt: null, recoveryCodesLeft: 0, approvers: 0 }; return twoFactor }
  s.newRecoveryCodes = async () => { twoFactor = { ...twoFactor, recoveryCodesLeft: 10 }; return { ...twoFactor, recoveryCodes: codes() } }
  // Sharing, in memory: Work is shared with two people and has one invitation waiting
  const pass = (email: string, print: string, keyStatus: 'new' | 'same' | 'changed' = 'same') =>
    ({ userId: `u-${email}`, email, keys: null, keyVersion: 1, keyHash: '', fingerprint: print, keyStatus })
  const members = new Map<string, { email: string; role: string; grant: string; by: string | null; print: string; keyStatus?: 'changed' }[]>([
    ['v-work', [
      { email: EMAIL, role: 'owner', grant: 'owner', by: null, print: 'K7Q2 9DXM 4RTA 8VNE' },
      { email: 'maya@example.com', role: 'admin', grant: 'verified', by: EMAIL, print: '3HCW P0LZ 7MUE 2QKD' },
      { email: 'ben@example.com', role: 'viewer', grant: 'unverified', by: EMAIL, print: 'X9RE 1TBN 6FYA 0SMG', keyStatus: 'changed' },
    ]],
  ])
  const invites = new Map([['v-work', [
    { id: 'i-1', email: 'carol@example.com', role: 'editor', invited_by: 'me', expires_at: new Date(Date.now() + 9 * 864e5).toISOString(), user_id: 'u-carol' },
    { id: 'i-2', email: 'dan@example.com', role: 'viewer', invited_by: 'me', expires_at: new Date(Date.now() + 13 * 864e5).toISOString(), user_id: null },
  ]]])
  VAULTS[1].invitesReady = 1
  s.members = async (v: VaultInfo) => ({
    members: (members.get(v.id) ?? [{ email: EMAIL, role: v.isOwner ? 'owner' : v.role, grant: 'owner', by: null, print: 'K7Q2 9DXM 4RTA 8VNE' }]).map((m) => ({
      userId: `u-${m.email}`, email: m.email, role: m.role, isMe: m.email === EMAIL, addedByEmail: m.by, grant: m.grant,
      person: pass(m.email, m.print, m.keyStatus),
    })),
    invites: invites.get(v.id) ?? [],
  })
  s.myGrant = async (v: VaultInfo) => v.isOwner ? { by: null, status: 'unverified' }
    : { by: pass('olive@example.com', 'M2VA 8KQT 5NWE 1RZD'), status: 'verified' }
  s.findPerson = async (email: string) => email.startsWith('new') ? null : pass(email.trim(), 'B4TQ 7WEX 2NMA 9KRC', email.startsWith('changed') ? 'changed' : 'new')
  s.invitedPerson = async () => pass('carol@example.com', 'R8DN 3PVE 6QWA 1XKT', 'new')
  s.share = async () => {}
  s.changeRole = async () => {}
  s.removeMember = async () => {}
  s.invite = async () => {}
  s.cancelInvite = async () => {}
  s.phase = { name: 'unlocked' }
}
