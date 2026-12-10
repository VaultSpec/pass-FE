# VaultSpec Pass for the web, and the protocol

VaultSpec Pass is an end-to-end encrypted password manager for passwords, passkeys, two-factor codes and secure
notes. Everything is encrypted on your device before it's synced, so the server only ever stores ciphertext.

This repository has:

- **`web/`**: the web app at [pass.vaultspec.me](https://pass.vaultspec.me), and the vaultspec.me site. React and
  TypeScript; all encryption happens in the browser.
- **`spec/`**: the protocol, the API and the test vectors every client is checked against. Start with
  [`spec/protocol.md`](spec/protocol.md).

The Apple apps are in [pass-ios](https://github.com/VaultSpec/pass-ios) and the Android app in
[pass-android](https://github.com/VaultSpec/pass-android).

## Building the web app

```bash
cd web
npm install
npm run dev      # http://localhost:5173 for the site, /app/ for the web app
npm test         # protocol vectors and the import readers
npm run build
```

`web/Dockerfile` builds it and serves it with Caddy, with strict security headers (`web/Caddyfile`).

## Security

Please report vulnerabilities privately as described in [SECURITY.md](SECURITY.md), not in a public issue.
How Pass keeps your data private: [vaultspec.me/privacy](https://vaultspec.me/privacy/).

## Licence

[GPL-3.0](LICENSE). The site's font, Schibsted Grotesk, is under the
[SIL Open Font License](web/public/landing/fonts/OFL.txt). Item icons are Phosphor (MIT) and card and bank logos
Simple Icons (CC0); see [ICONS.md](ICONS.md).
