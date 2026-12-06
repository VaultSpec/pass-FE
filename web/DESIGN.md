---
name: VaultSpec
description: Open-source security apps, printed like a security document.
colors:
  intaglio-navy: "#0e1a2b"
  navy-panel: "#142640"
  security-paper: "#eef2f7"
  sheet-white: "#ffffff"
  raised-paper: "#e4eaf2"
  ink-muted: "#45556b"
  ink-faint: "#5a6a80"
  rule: "#d3dbe6"
  rule-strong: "#b7c3d3"
  link-cobalt: "#2a54d6"
  on-navy: "#eef2f7"
  on-navy-muted: "#a9b8cc"
  on-navy-faint: "#8597b1"
  navy-rule: "rgba(169, 190, 225, .16)"
  navy-rule-strong: "rgba(169, 190, 225, .32)"
  navy-link: "#9db8ff"
  ember: "#d83a16"
  ember-deep: "#bf3010"
  focus-cobalt: "#3d6bff"
  iris-cobalt: "#4f7bff"
  iris-violet: "#8a6bff"
  iris-magenta: "#ff3d86"
  iris-ember: "#ff6a45"
  mrz-ink: "#4a5a70"
  mrz-paper: "#f7f9fc"
  device-bezel: "#10151f"
  store-black: "#0b111c"
typography:
  display:
    fontFamily: "Schibsted Grotesk, ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "clamp(2.75rem, 7vw, 6rem)"
    fontWeight: 700
    lineHeight: 0.98
    letterSpacing: "-0.038em"
    fontFeature: "ss01"
  closing:
    fontFamily: "Schibsted Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(2.25rem, 5vw, 4.25rem)"
    fontWeight: 700
    lineHeight: 1.02
    letterSpacing: "-0.035em"
  headline:
    fontFamily: "Schibsted Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(2rem, 4.2vw, 3.5rem)"
    fontWeight: 700
    lineHeight: 1.04
    letterSpacing: "-0.032em"
  title:
    fontFamily: "Schibsted Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(1.625rem, 2.8vw, 2.375rem)"
    fontWeight: 700
    lineHeight: 1.08
    letterSpacing: "-0.026em"
  title-ruled:
    fontFamily: "Schibsted Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(1.25rem, 2vw, 1.625rem)"
    fontWeight: 650
    lineHeight: 1.2
    letterSpacing: "-0.018em"
  lede:
    fontFamily: "Schibsted Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(1.125rem, 1.7vw, 1.3125rem)"
    fontWeight: 400
    lineHeight: 1.55
  body:
    fontFamily: "Schibsted Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 400
    lineHeight: 1.6
    fontFeature: "ss01"
  label:
    fontFamily: "Schibsted Grotesk, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 600
    lineHeight: 1.4
  mrz:
    fontFamily: "ui-monospace, SF Mono, SFMono-Regular, Menlo, Consolas, monospace"
    fontSize: "clamp(0.6875rem, 1.05vw, 0.9375rem)"
    fontWeight: 500
    lineHeight: 1.5
    letterSpacing: "0.18em"
  code:
    fontFamily: "ui-monospace, SF Mono, SFMono-Regular, Menlo, Consolas, monospace"
    fontSize: "0.9375rem"
    fontWeight: 500
    lineHeight: 1.75
rounded:
  code: "5px"
  sm: "8px"
  md: "10px"
  lg: "12px"
  panel: "14px"
  doc: "18px"
  sealed: "20px"
  card: "22px"
  phone: "38px"
  pill: "999px"
spacing:
  page-pad: "clamp(20px, 4vw, 40px)"
  wrap: "1200px"
  section: "clamp(72px, 10vw, 132px)"
  spread: "clamp(48px, 7vw, 88px)"
  block-gap: "clamp(40px, 6vw, 64px)"
  card-pad: "clamp(26px, 3vw, 38px)"
  gutter: "20px"
  actions-gap: "12px"
components:
  button-primary:
    backgroundColor: "{colors.ember}"
    textColor: "{colors.sheet-white}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "0 22px"
    height: "46px"
  button-primary-hover:
    backgroundColor: "{colors.ember-deep}"
  button-small:
    backgroundColor: "{colors.ember}"
    textColor: "{colors.sheet-white}"
    rounded: "{rounded.sm}"
    padding: "0 14px"
    height: "38px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.intaglio-navy}"
    rounded: "{rounded.md}"
    padding: "0 22px"
    height: "46px"
  button-ghost-on-navy:
    backgroundColor: "transparent"
    textColor: "{colors.on-navy}"
    rounded: "{rounded.md}"
    padding: "0 22px"
    height: "46px"
  store-badge:
    backgroundColor: "{colors.store-black}"
    textColor: "{colors.sheet-white}"
    rounded: "{rounded.lg}"
    padding: "0 18px 0 14px"
    height: "52px"
  platform-chip:
    backgroundColor: "transparent"
    textColor: "{colors.ink-muted}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "3px 10px"
  release-pill:
    backgroundColor: "transparent"
    textColor: "{colors.on-navy-muted}"
    rounded: "{rounded.pill}"
    padding: "6px 14px 6px 6px"
  product-card:
    backgroundColor: "{colors.sheet-white}"
    textColor: "{colors.intaglio-navy}"
    rounded: "{rounded.card}"
    padding: "{spacing.card-pad}"
  site-header:
    backgroundColor: "{colors.intaglio-navy}"
    textColor: "{colors.on-navy-muted}"
    height: "68px"
  nav-dropdown:
    backgroundColor: "{colors.sheet-white}"
    textColor: "{colors.intaglio-navy}"
    rounded: "{rounded.panel}"
    padding: "10px"
  sealed-panel:
    backgroundColor: "{colors.navy-panel}"
    textColor: "{colors.on-navy}"
    typography: "{typography.code}"
    rounded: "{rounded.sealed}"
  mrz-strip:
    backgroundColor: "{colors.mrz-paper}"
    textColor: "{colors.mrz-ink}"
    typography: "{typography.mrz}"
    padding: "14px 18px 16px"
---

# Design System: VaultSpec

## Overview

**Creative North Star: "The Security Print"**

The marketing site for vaultspec.me (home, /pass/, /authenticator/, with /docs/ and /privacy/ sharing its chrome and reading styles) is printed like a passport or a banknote. Its material is the vocabulary of documents that are hard to forge: fine-line guilloche rosettes and bands generated as SVG, an iris ink that runs cobalt to violet to magenta to ember, a microtext rule that reads as a plain line until you look closely, and product screenshots set as the data page of a passport with a machine-readable zone underneath. Security is shown through mechanism (plaintext beside ciphertext, protocol names set in mono) rather than through shields, padlocks or glow.

The page alternates two stocks. Deep intaglio navy carries the cover, the security spread, the closing panel and all chrome; cool security-paper white carries the reading sections. Density is calm and editorial: one strong headline per section, generous section padding, and content organised by hairline rules rather than boxes. Ember, the logo's own colour, is the only action ink.

The world rejects the category's dark-hero-plus-gradient-glow template and shield or padlock clip-art. Guilloche is the only ornament, and it is always fine line.

**Key Characteristics:**
- Two stocks: intaglio navy (#0e1a2b) and security paper (#eef2f7), switched by section.
- Iris ink appears only as fine line: guilloche art and the one wavy underline per page.
- Ember (#d83a16) is reserved for primary actions and the release pill badge.
- One typeface, Schibsted Grotesk, for every role; mono only for the MRZ, ciphertext, protocol specs and code.
- Hairline-ruled lists over cards; cards appear only for products and for screenshot documents.
- One orchestrated draw-in per page (the rosette), then stillness.

## Colors

A two-stock palette (navy and paper) with a single action ink and an iris used as line, never as fill.

### Primary
- **Ember** (#d83a16): the logo's colour and the only action ink. Primary buttons (`.btn-primary`), the Mac download link styled as a button, the header "Get Pass" button, and the small badge inside the release pill. Hovers deepen to **Ember Deep** (#bf3010).

### Secondary
- **Iris** (#4f7bff → #8a6bff → #ff3d86 → #ff6a45, as `linear-gradient(90deg, …)` with stops at 0/40/75/100%): the security-print iris. Exists only as stroke in the rosette and seals, and as the wave-masked underline under one headline phrase per page.
- **Link Cobalt** (#2a54d6): inline links, `.link-arrow`, list markers and the "Soon" tag on paper. On navy it lightens to **Navy Link** (#9db8ff).
- **Focus Cobalt** (#3d6bff): the 2px focus ring everywhere, the selection tint on paper, and the stroke of the dark guilloche band.

### Neutral
- **Intaglio Navy** (#0e1a2b): the dark stock (cover, security spread, closing, header, footer, code blocks) and the text colour on paper. Header uses it at 92% with a 14px blur.
- **Navy Panel** (#142640): the raised field of the sealed plaintext/ciphertext panel.
- **Security Paper** (#eef2f7): page background for reading sections; doubles as text on navy (`on-navy`).
- **Sheet White** (#ffffff): product cards, screenshot documents, dropdown panels, callouts.
- **Raised Paper** (#e4eaf2): inline code background and docs sidebar hover.
- **Ink Muted** (#45556b) and **Ink Faint** (#5a6a80): body copy under headings, and meta/labels.
- **Rule** (#d3dbe6) and **Rule Strong** (#b7c3d3): hairlines; strong opens a ruled list, regular separates its rows.
- **On-Navy Muted** (#a9b8cc), **On-Navy Faint** (#8597b1), **Navy Rule** (rgba(169,190,225,.16)) and **Navy Rule Strong** (.32): the same roles on the dark stock.
- **MRZ Paper** (#f7f9fc) and **MRZ Ink** (#4a5a70): the machine-readable strip under screenshot documents.
- **Device Bezel** (#10151f) and **Store Black** (#0b111c): phone frames around mobile screenshots, and the App Store / Google Play badges.

### Named Rules
**The One Action Ink Rule.** Ember is for doing: primary buttons and the release badge. Never for headings, icons, decoration or borders.

**The Iris Is Line Rule.** The iris never fills a surface, a button or a text glyph. It runs as guilloche stroke and as one wave underline per page, the way iris printing runs under a passport's text.

**The Two Stocks Rule.** A section is either navy or paper; there are no mid-tone grey bands and no gradient backgrounds beyond the navy scrims that fade the rosette behind cover and closing text.

## Typography

**Display Font:** Schibsted Grotesk (self-hosted variable woff2, weights 400 to 900; fallback ui-sans-serif, system-ui)
**Body Font:** Schibsted Grotesk, with `font-feature-settings: "ss01"`
**Label/Mono Font:** ui-monospace stack (SF Mono, Menlo, Consolas), for the MRZ, ciphertext, protocol specs and code only

**Character:** A Scandinavian news grotesk set tight and heavy at the top, open and plain below. One family keeps the voice plain; the mono appears only where the page is showing a mechanism.

### Hierarchy
- **Display** (700, clamp(2.75rem, 7vw, 6rem), 0.98, -0.038em): cover headline, max 13ch. Carries the one iris phrase.
- **Closing** (700, clamp(2.25rem, 5vw, 4.25rem), 1.02, -0.035em): the centred closing-panel headline, max 16ch.
- **Headline** (700, clamp(2rem, 4.2vw, 3.5rem), 1.04, -0.032em): section heads (`.section-head h2`, `.h2`). Pair headings and legal/docs h1 sit a step smaller (clamp to 2.5–3.25rem).
- **Title** (700, clamp(1.625rem, 2.8vw, 2.375rem), 1.08, -0.026em): feature-spread headings.
- **Title, ruled** (650, clamp(1.25rem, 2vw, 1.625rem), 1.2, -0.018em): the left column of ruled rows; download rows use 650 at 1.1875rem.
- **Lede** (400, clamp(1.125rem, 1.7vw, 1.3125rem), 1.55): cover and section intros, max 58–62ch, in muted ink.
- **Body** (400, 1.0625rem, 1.6): running copy; reading pages use 1.65 and a 72ch measure.
- **Label** (600, 0.8125rem): dropdown and menu group labels, docs sidebar heading. Sentence case, no tracking.
- **MRZ** (500 mono, clamp(0.6875rem, 1.05vw, 0.9375rem), 0.18em tracking, uppercase by content): the machine-readable zone only.
- **Code** (500 mono, 0.9375rem, 1.75): sealed panel; docs pre at 0.875rem/1.65; specs at 0.875rem/0.02em.

### Named Rules
**The One Iris Phrase Rule.** Each page underlines exactly one headline phrase with the iris wave (`.iris`). A second iris phrase dilutes the mark.

**The Mono Means Mechanism Rule.** Monospace appears only where the page shows how something works: ciphertext, MRZ, algorithm names, commands. Never for labels, tags or decoration.

## Layout

A centred 1200px column (`.wrap`, `min(100% - 2 × pad, 1200px)`) with fluid side padding clamp(20px, 4vw, 40px). Sections breathe at clamp(72px, 10vw, 132px) vertical padding; blocks inside a section start clamp(40px, 6vw, 64px) below the section head.

Recurring grids: the ruled row is 5fr/7fr (heading left, copy right), collapsing to one column at 760px. Feature spreads are 5fr/7fr with a `.flip` variant at 7fr/5fr, gap clamp(32px, 6vw, 96px), stacked below 860px. The home product grid is 12 columns: Pass spans 7, Authenticator 5, Business 12; all span 12 below 900px. Paired facts are 1fr/1fr. Docs use a 200px sticky sidebar beside a 72ch column.

The cover places the headline left on navy with the rosette bleeding off the right edge, faded by a left-to-right navy scrim; below 760px the rosette moves to the top and the scrim turns vertical. On product pages the screenshot document hangs off the cover and crosses into the next section by clamp(120px, 16vw, 220px). Header collapses to a menu button at 960px. Scroll padding is 84px for the sticky 68px header.

## Elevation & Depth

Mostly flat paper with two lifted objects: product cards and screenshot documents. Depth on navy comes from tone (navy to navy-panel) and from the guilloche behind scrims, not from shadows. Shadows are cool navy-tinted, long and soft, never hard or offset.

### Shadow Vocabulary
- **Card** (`0 1px 2px rgba(14,26,43,.06), 0 18px 40px -18px rgba(14,26,43,.28)`): product cards and spread screenshots.
- **Document** (`0 2px 6px rgba(14,26,43,.08), 0 50px 100px -40px rgba(5,10,20,.6)`): the cover screenshot document and phone frames.
- **Dropdown** (`0 2px 6px rgba(5,10,20,.2), 0 30px 60px -20px rgba(5,10,20,.55)`): header menu panels.
- **Ember lift** (`0 1px 2px rgba(120,25,5,.3), 0 10px 24px -12px rgba(216,58,22,.7)`): primary buttons only.

### Named Rules
**The Few Boxes Rule.** Lists of claims, limits and facts are hairline-ruled rows, not cards. A box earns its border only when it holds a product, a screenshot or a code sample.

## Shapes

Gently rounded, getting rounder as objects get larger: 5px on inline code, 8px on small buttons and nav items, 10px on buttons, 12px on store badges and code blocks, 14px on dropdowns and callouts, 18px on screenshot documents, 20px on the sealed panel, 22px on product cards, 38px phone frames, and full pills for platform chips and the release note. Borders are 1px hairlines in the stock's rule colour. The guilloche art supplies all curvature beyond that: rosettes (cover and closing), seals (product cards and spreads, at 26–45% opacity, cropped off a corner), tileable bands (above the footer and as the sealed seam), and the 8px microtext rule.

## Components

### Buttons
- **Shape:** gently rounded (10px), 46px tall, 0 22px padding, 600 weight; small variant 38px, 8px radius.
- **Primary:** Ember fill, white text, ember lift shadow. Hover deepens to Ember Deep; active nudges down 1px.
- **Ghost:** transparent with a Rule Strong border and navy text on paper; on navy the border is Navy Rule Strong and text On-Navy. Hover sets the border to the text colour.
- **Link arrow:** Link Cobalt, 600, with a masked arrow that slides 3px on hover.
- **Store badge:** Store Black, 52px, 12px radius, white hairline border at 22% that brightens to 50% on hover; two-line label.

### Chips
- **Platform chip:** pill, 1px Rule border, 0.8125rem 500 muted text. Static, not interactive.
- **Soon tag:** pill, link-cobalt text on a 10% cobalt tint, 0.6875rem 600.
- **Release pill:** pill on navy, Navy Rule Strong border, with an ember badge inside naming the release.

### Cards / Containers
- **Product card:** Sheet White, 22px radius, Rule border, Card shadow, padding clamp(26px, 3vw, 38px); a guilloche seal crops off the top-right corner; the screenshot bleeds out of the bottom edge.
- **Business strip:** the same 22px shape on navy, grid of seal / copy / ghost button.
- **Screenshot document:** Sheet White, 18px radius, Document shadow, a browser bar on top and the MRZ strip beneath.

### Inputs / Fields
The marketing site has no form fields; businesses are invited by email.

### Navigation
- **Header:** sticky, 68px, navy at 92% with a 14px backdrop blur and a Navy Rule bottom line. Brand left; Products, Security, Resources, Business as 0.9688rem 500 On-Navy Muted items, hover to On-Navy on a 6% white wash; Sign in and a small primary button right.
- **Dropdowns:** native `<details>`, one open at a time, closing on link, Escape or outside click (menu.js). White panel, 14px radius, Dropdown shadow, 0.22s drop-in.
- **Mobile:** below 960px a 42px bordered menu button opens a full-width navy panel of ruled links with group labels and a primary button.
- **Footer:** navy, a guilloche band above, four columns (brand + three link groups), a microtext rule and a faint base line.

### Sealed Panel (signature)
Plaintext beside ciphertext across a guilloche seam: two `pre` columns on Navy Panel, 20px radius, Navy Rule Strong border, the dark band running vertically as a 64px seam (horizontal below 760px). Keys in #ff9d85, values in #b7ccff, comments faint, ciphertext in #8a9dbd. Side by side, never a toggle.

### Ruled List (signature)
A Rule Strong top line, then rows of heading (5fr) and copy (7fr) separated by Rule hairlines. Used for principles, limits, security facts and FAQ (as `<details>` with a rotating plus).

### Download Rows
Ruled rows of icon tile (44px, Sheet White, 12px radius), name, note and action. Unavailable platforms show a dashed-border status, never a disabled button.

## Do's and Don'ts

### Do:
- **Do** switch stocks by section: navy for cover, security spread, closing and chrome; paper for reading.
- **Do** keep Ember (#d83a16) for primary actions and the release badge only.
- **Do** put exactly one `.iris` phrase in each page's cover headline.
- **Do** set screenshots as documents: Sheet White frame, 18px radius, and an MRZ line in the mono at 0.18em tracking.
- **Do** show the mechanism in mono (ciphertext, algorithm names, commands) next to the plain-language claim.
- **Do** organise claims as hairline-ruled rows (5fr/7fr) rather than boxed cards.
- **Do** generate new guilloche art with `scripts/guilloche.py` so line weight and iris stops stay consistent.
- **Do** keep motion to one draw-in (the rosette, revealed from its centre) and the scroll-driven settle (18px, entry 0–45%), both off under prefers-reduced-motion.

### Don't:
- **Don't** use shield, padlock or vault-door clip-art, or a gradient glow behind the hero.
- **Don't** fill a surface, button or headline text with the iris gradient.
- **Don't** add a second typeface; Schibsted Grotesk carries every role.
- **Don't** use monospace for labels, tags or small caps decoration.
- **Don't** add a grey mid-tone band between navy and paper.
- **Don't** animate the rosette continuously or add a flip/toggle to the sealed panel.
- **Don't** use hard offset shadows; shadows are long, soft and navy-tinted.
