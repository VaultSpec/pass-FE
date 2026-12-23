#!/usr/bin/env python3
"""Keeps the header, footer and icon sprite the same on every vaultspec.me page.

    python3 scripts/chrome.py          # rewrite them in place
    python3 scripts/chrome.py --check  # fail if any page is out of date

Each page marks the three blocks with <!-- chrome:NAME --> … <!-- /chrome:NAME -->.
Edit them here, never in a page.
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PAGES = ["index.html", "pass/index.html", "authenticator/index.html", "pricing/index.html", "terms/index.html",
         "refunds/index.html", "contact/index.html", "privacy/index.html", "delete-account/index.html",
         "docs/index.html", "docs/ssh/index.html", "docs/vsp/index.html", "docs/mcp/index.html"]

ICON = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"'
SPRITE = f'''<svg width="0" height="0" style="position:absolute" aria-hidden="true">
    <defs>
      <symbol id="i-menu" {ICON}><path d="M4 7h16M4 12h16M4 17h16"/></symbol>
      <symbol id="i-arrow" {ICON}><path d="M5 12h14M13 6l6 6-6 6"/></symbol>
      <symbol id="i-lock" {ICON}><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></symbol>
      <symbol id="i-phone" {ICON}><rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/></symbol>
      <symbol id="i-tablet" {ICON}><rect x="4" y="2" width="16" height="20" rx="2.5"/><path d="M11 18h2"/></symbol>
      <symbol id="i-laptop" {ICON}><rect x="4" y="5" width="16" height="11" rx="2"/><path d="M2 19h20"/></symbol>
      <symbol id="i-globe" {ICON}><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></symbol>
      <symbol id="i-puzzle" {ICON}><path d="M10 4a2 2 0 1 1 4 0v2h4v4h-2a2 2 0 1 0 0 4h2v4h-4v-2a2 2 0 1 0-4 0v2H6v-4h2a2 2 0 1 0 0-4H6V6h4z"/></symbol>
      <symbol id="i-download" {ICON}><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></symbol>
      <symbol id="i-play" viewBox="0 0 24 24" fill="currentColor"><path d="M3 20.5v-17c0-.59.34-1.11.84-1.35L13.69 12l-9.85 9.85c-.5-.25-.84-.76-.84-1.35m13.81-5.38L6.05 21.34l8.49-8.49zm3.35-4.31c.34.27.59.69.59 1.19s-.22.9-.57 1.18l-2.29 1.32-2.5-2.5 2.5-2.5zM6.05 2.66l10.76 6.22-2.27 2.27z"/></symbol>
      <symbol id="i-github" viewBox="0 0 24 24" fill="currentColor"><path d="M12 .3a12 12 0 0 0-3.8 23.38c.6.12.83-.26.83-.57L9 21.07c-3.34.72-4.04-1.61-4.04-1.61-.55-1.39-1.34-1.76-1.34-1.76-1.08-.74.09-.73.09-.73 1.2.09 1.84 1.24 1.84 1.24 1.07 1.83 2.8 1.3 3.49 1 .1-.78.42-1.31.76-1.61-2.66-.3-5.47-1.33-5.47-5.93 0-1.31.47-2.38 1.24-3.22-.14-.3-.54-1.52.1-3.18 0 0 1-.32 3.3 1.23a11.5 11.5 0 0 1 6 0c2.28-1.55 3.29-1.23 3.29-1.23.64 1.66.24 2.88.12 3.18a4.65 4.65 0 0 1 1.23 3.22c0 4.61-2.8 5.63-5.48 5.92.42.36.81 1.1.81 2.22l-.01 3.29c0 .31.2.69.82.57A12 12 0 0 0 12 .3"/></symbol>
    </defs>
  </svg>'''

HEADER = '''<a class="skip" href="#top">Skip to content</a>
  <header class="site-header">
    <div class="wrap">
      <a class="brand" href="/" aria-label="VaultSpec home"><img src="/logo.svg" alt="" width="30" height="30" />VaultSpec</a>
      <nav class="nav-main" aria-label="Site">
        <details class="drop">
          <summary>Products</summary>
          <div class="drop-panel products">
            <a class="drop-item" href="https://mail.vaultspec.me/"><img src="/landing/mail.svg" alt="" width="40" height="40" /><b>VaultSpec Mail</b><span>Encrypted email, sorted on your device</span></a>
            <a class="drop-item" href="/#drive"><img src="/landing/drive.svg" alt="" width="40" height="40" /><b>VaultSpec Drive <span class="soon">11 Feb 2027</span></b><span>Files and photos, encrypted on your device</span></a>
            <a class="drop-item" href="/pass/"><img src="/logo.svg" alt="" width="40" height="40" /><b>VaultSpec Pass</b><span>Passwords, passkeys, codes and SSH keys</span></a>
            <a class="drop-item" href="/authenticator/"><img src="/landing/authenticator.svg" alt="" width="40" height="40" /><b>VaultSpec Authenticator</b><span>Two-factor codes, offline, no account needed</span></a>
            <a class="drop-item" href="/#business"><img src="/landing/art/seal-business.svg" alt="" width="40" height="40" /><b>VaultSpec for Business</b><span>Pass for your whole team, with an admin panel</span></a>
          </div>
        </details>
        <a href="/#security">Security</a>
        <details class="drop">
          <summary>Resources</summary>
          <div class="drop-panel resources">
            <div class="drop-col">
              <p>Get the apps</p>
              <a href="/pass/#download">Download Pass<small>Mac, Windows, Linux, web and phones</small></a>
              <a href="/authenticator/#download">Download Authenticator<small>App Store and Google Play</small></a>
              <a href="https://github.com/VaultSpec/pass-ios/releases">Release notes<small>What changed in each version</small></a>
            </div>
            <div class="drop-col">
              <p>Learn and get help</p>
              <a href="/docs/">Pass for developers<small>SSH, the vsp command, coding agents</small></a>
              <a href="/privacy/">Privacy policy</a>
              <a href="https://github.com/VaultSpec">Source code</a>
              <a href="/contact/">Contact support</a>
            </div>
          </div>
        </details>
        <a href="/#business">Business</a>
        <a href="/pricing/">Pricing</a>
      </nav>
      <div class="nav-cta">
        <a class="signin" href="https://pass.vaultspec.me/">Sign in</a>
        <a class="btn btn-primary btn-small" href="/pass/#download">Get Pass</a>
        <details class="menu">
          <summary aria-label="Menu"><svg aria-hidden="true"><use href="#i-menu" /></svg></summary>
          <nav class="menu-panel" aria-label="Site">
            <p>Products</p>
            <a href="https://mail.vaultspec.me/">VaultSpec Mail</a>
            <a href="/#drive">VaultSpec Drive</a>
            <a href="/pass/">VaultSpec Pass</a>
            <a href="/authenticator/">VaultSpec Authenticator</a>
            <a href="/#business">VaultSpec for Business</a>
            <a href="/pricing/">Pricing</a>
            <p>Resources</p>
            <a href="/pass/#download">Download Pass</a>
            <a href="/authenticator/#download">Download Authenticator</a>
            <a href="/docs/">Pass for developers</a>
            <a href="/privacy/">Privacy policy</a>
            <a href="https://github.com/VaultSpec">Source code</a>
            <p>Company</p>
            <a href="/#security">How we keep your data safe</a>
            <a href="/contact/">Contact</a>
            <a href="https://pass.vaultspec.me/">Sign in to Pass</a>
            <a class="btn btn-primary" href="/pass/#download">Get Pass</a>
          </nav>
        </details>
      </div>
    </div>
  </header>'''

FOOTER = '''<footer class="site-footer">
    <div class="band" aria-hidden="true"></div>
    <div class="wrap">
      <div class="foot-grid">
        <div>
          <a class="brand" href="/"><img src="/logo.svg" alt="" width="30" height="30" />VaultSpec</a>
          <p>Open-source security apps. Encrypted on your device, with no ads and no tracking.</p>
        </div>
        <nav aria-label="Products">
          <b>Products</b>
          <a href="https://mail.vaultspec.me/">VaultSpec Mail</a>
          <a href="/#drive">VaultSpec Drive</a>
          <a href="/pass/">VaultSpec Pass</a>
          <a href="/authenticator/">VaultSpec Authenticator</a>
          <a href="/#business">VaultSpec for Business</a>
          <a href="/pricing/">Pricing</a>
        </nav>
        <nav aria-label="Resources">
          <b>Resources</b>
          <a href="/pass/#download">Download Pass</a>
          <a href="/authenticator/#download">Download Authenticator</a>
          <a href="/docs/">Pass for developers</a>
          <a href="https://github.com/VaultSpec/pass-ios/releases">Release notes</a>
          <a href="https://status.vaultspec.me/">Service status</a>
        </nav>
        <nav aria-label="Company">
          <b>Company</b>
          <a href="/#security">Security</a>
          <a href="/privacy/">Privacy policy</a>
          <a href="/terms/">Terms of service</a>
          <a href="/refunds/">Cancellations and refunds</a>
          <a href="/contact/">Contact</a>
          <a href="https://github.com/VaultSpec">GitHub</a>
        </nav>
      </div>
      <div class="micro on-navy" aria-hidden="true"></div>
      <div class="foot-base"><span>© 2026 VaultSpec</span><span>Apps licensed under GPL-3.0</span></div>
    </div>
  </footer>'''

BLOCKS = {"sprite": SPRITE, "header": HEADER, "footer": FOOTER}


def sync(text: str, page: str) -> str:
    for name, body in BLOCKS.items():
        pattern = re.compile(rf"<!-- chrome:{name} -->.*?<!-- /chrome:{name} -->", re.S)
        if not pattern.search(text):
            sys.exit(f"error: {page} has no <!-- chrome:{name} --> block")
        text = pattern.sub(lambda _: f"<!-- chrome:{name} -->\n  {body}\n  <!-- /chrome:{name} -->", text)
    return text


def main() -> None:
    check = "--check" in sys.argv
    stale = []
    for page in PAGES:
        path = ROOT / page
        old = path.read_text(encoding="utf-8")
        new = sync(old, page)
        if new != old:
            stale.append(page)
            if not check:
                path.write_text(new, encoding="utf-8")
    if check and stale:
        sys.exit("out of date: " + ", ".join(stale))


if __name__ == "__main__":
    main()
