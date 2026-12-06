# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
People who want to protect their own accounts: their passwords, passkeys, two-factor codes and, for developers, SSH keys. Most arrive comparing VaultSpec with 1Password, Bitwarden or Proton Pass and want to know whether they can trust it. Businesses are a coming audience (not served yet): the site may invite them to get in touch, but must not claim business features, plans or customers.

## Product Purpose
vaultspec.me is the company site for VaultSpec, a maker of open-source security apps. The home page is about the company and how it thinks about security. Each product has its own page:
- **VaultSpec Pass** (/pass/): password manager for passwords, passkeys, two-factor codes and SSH keys. iPhone & iPad, Android, Mac (download), web app at pass.vaultspec.me.
- **VaultSpec Authenticator** (/authenticator/): two-factor codes that work offline with no account; optional encrypted cloud backup. iPhone, iPad & Mac on the App Store; Android on Google Play.
Success: a visitor understands what VaultSpec stands for, picks a product, and gets it (download, store, or web app).

## Positioning
Everything is encrypted on the user's device before it syncs; VaultSpec's servers hold only ciphertext. The apps and the protocol are open source (GPL-3.0) on GitHub. No ads, no tracking, no analytics in the apps. Pass uses post-quantum cryptography for sharing vault keys (X-Wing: ML-KEM-768 + X25519) and signed identities (Ed25519 + ML-DSA-65).

## Operating Context
- Static HTML pages built by Vite from pass-FE `web/` and served by Caddy (see `Caddyfile`), with a strict CSP: no third-party scripts, fonts or images.
- Routes: `/` company, `/pass/`, `/authenticator/`, `/docs/` (Pass developer docs: SSH agent, `vsp` CLI, MCP), `/privacy/`, `/download/mac` (redirect to the latest notarized DMG on GitHub).
- `scripts/pass-page.py` (in pass-ios) rewrites the Pass page's release note and "Download x.y" link on each Mac release; keep its markers (`a.release-note`, `<span>Pass x for Mac: …</span>`, `a.inline[href="/download/mac"]`, the "What’s new" link).
- One VaultSpec account signs in to both apps.

## Capabilities and Constraints
- Pass: vaults and sharing, logins with passkeys and TOTP on the same item, password generator, import from 1Password, Bitwarden, LastPass and others, Mac SSH agent with Touch ID approval and commit signing, AutoFill on iOS/Mac, Credential Manager provider on Android 14+, light and dark themes, optional second password, recovery key.
- Authenticator: RFC 6238 codes offline, no account needed, biometric unlock, encrypted backup, QR scan, icons for 3,000+ services.
- Price: free today. Paid plans may come later; say so honestly without numbers.
- Forgotten passwords: VaultSpec can't open a vault. The recovery key is the way back.

## Brand Commitments
- Name: VaultSpec (company), VaultSpec Pass, VaultSpec Authenticator. Logo: `public/logo.svg`.
- Voice: plain, direct, honest. Natural sentences, no hype, no security theatre.
- Structure modelled on proton.me (one company, several products, a Products menu); polish and seriousness in the spirit of 1password.com. Original design, not a copy of either.

## Evidence on Hand
- Real app screenshots: `public/landing/screenshots/` (vault light/dark, mobile detail, codes, generator, SSH prompt, authenticator).
- Source code: github.com/VaultSpec. Contact: support@vaultspec.in.
- No testimonials, press, customer logos, user counts, audits or certifications exist. Never fabricate them.

## Product Principles
1. We can't read your data, by design, not by promise.
2. Show the work: open source and a published protocol.
3. Say what we collect and what we can't do (we can't reset a vault).
4. No ads, no tracking, nothing sold.
5. Built for what comes next: passkeys and post-quantum cryptography.

## Accessibility & Inclusion
WCAG 2.2 AA. Keyboard navigable menus, visible focus, reduced-motion respected.
