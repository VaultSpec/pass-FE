---
version: 1
slug: "index-html"
primary_target: "index.html"
related_targets: ["pass/index.html","authenticator/index.html"]
---

# vaultspec.me marketing site (home, /pass/, /authenticator/)

Scope: the company home page, the Pass and Authenticator product pages, and the shared header/footer reused by /docs/ and /privacy/. Visitor mode: Persuade (product pages and home); docs and privacy are Read and only take the shared chrome and type.

Audience: people comparing password managers and authenticators; developers for Pass's SSH agent; businesses later (contact only). Action: home → pick a product; /pass/ → Get started (web app) or Download for Mac; /authenticator/ → App Store / Google Play.

## Direction contract

THESIS: Security printing. The site is printed like a passport or banknote: fine-line guilloche, iris inks and microtext, the things that make a document hard to forge. It refuses the category's dark-hero-plus-gradient-glow template and the shield/padlock clip-art.

OWN-WORLD: Deep intaglio navy ground (#0e1a2b) for the hero and the security spreads; cool security-paper white (#eef2f7) for reading sections; iris ink running cobalt #2f6bff → violet → rose #c2457a, used only as fine line and one headline highlight. Generated SVG guilloche rosettes and bands, a microtext rule (VAULTSPEC repeated at 7px), product screenshots set as a passport data page with a machine-readable zone line. Schibsted Grotesk for everything; ui-monospace only for the MRZ and code. Hairline rules; few boxes.

STORY: VaultSpec makes security apps you can inspect: encrypted on your device, open source, no tracking. Visitors believe it because the page shows the mechanism (ciphertext vs plaintext, the protocol names) and admits limits (we can't reset your vault). They choose Pass or Authenticator, and businesses leave an email.

FIRST VIEWPORT: Navy field; Proton-style global nav (Products, Security, Resources, Business; Sign in, Get Pass). Headline left at ~96px, iris highlight on one phrase, one-line lede, primary button plus secondary link. A large guilloche rosette, slowly drawing itself, bleeds off the right edge behind it. A microtext rule closes the viewport, with the product row (Pass · Authenticator · Business) starting at the fold.

FORM: Security Print, my top-ranked grounded candidate (1 of 7), chosen by the user as IMPECCABLE’S PICK. seed:d5288a69be770a1b

Signature interaction: the rosette draws in once (stroke-dashoffset) and stays still; on /pass/ the "sealed on your device" spread flips a data page between plaintext and ciphertext. Motion grammar: one orchestrated draw-in per page, fades for section reveals, all disabled under prefers-reduced-motion.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
