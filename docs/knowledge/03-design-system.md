# 03 · Design system «MAW»

> One world for the whole ecosystem: cyan fluted glass, ink type, white light and one black mark. The implementation lives in `@degen/ui`. Apps take tokens and components from there and do not invent their own.
> Owner decision 2026-12-20: the MAW look, first built for the pre-launch site, is the design of every app. It replaces «Trench Ops» (olive, bone, stencil type, crate corners), which is retired. The shared rules still apply: palette via tokens, red/green/amber only with meaning, `prefers-reduced-motion`, sound off by default, the bans from §10.

---

## §1. North star

**Calm, expensive, technical.** Light falling through ribbed glass onto a cyan field, black ink type, one black mark in white ripples. The interface is a precise instrument behind frosted glass: dense data stays crisp, everything live is obvious, nothing shouts.

Feelings:
- **0–5 s:** "a serious tool, not a casino";
- **20 s:** "everything is instant, the data is live";
- **on leaving:** "I want to come back".

The brand assets this system follows: the avatar (the ink mark inside white rings on cyan) and the banner (vertical fluted glass with a white light on the right), both in `brand/` and on the pre-launch site.

---

## §2. Color

The token names are older than the brand and stay as they are, because every app already speaks them: **mud** = surfaces, **bone** = text, **chem** = the accent. The table in §2.4 maps every name to its role.

### §2.1 Brand constants

The same in every theme. Mirrored in `MAW_COLORS` (`src/tokens.ts`).

| Role | Token | Value |
|---|---|---|
| Cyan / highlight / deep | `--maw-cyan`, `--maw-cyan-hi`, `--maw-cyan-deep` | `#0AAFE0`, `#3ED4FB`, `#0493C7` |
| Ink (the mark, type, the testnet strip, the footer) | `--maw-ink` | `#04161F` |
| Ice and white (the light) | `--maw-ice`, `--maw-white` | `#F2FDFF`, `#FFFFFF` |
| Black (the halftone field of the ink promo reel) | `--maw-black` | `#03080B` |
| Sky (the paper of the site's ink look, §11.5: white cards stand off it) | `--maw-sky` | `#B0E6FB` |

### §2.2 Glass (the default theme)

```css
:root {
  /* surfaces: the page is a cyan field, cards are frosted ice over it */
  --mud-950: #14B8E9;                    /* page */
  --mud-900: rgba(242, 253, 255, 0.55);  /* glass: cards, panels */
  --mud-850: rgba(242, 253, 255, 0.72);  /* glass: raised, popovers */
  --mud-800: rgba(255, 255, 255, 0.88);  /* glass: inputs, hover */
  --line:        rgba(4, 22, 31, 0.14);
  --line-strong: rgba(4, 22, 31, 0.26);

  /* secondary brand */
  --olive: #0493C7;   /* deep cyan: drawings, chart accents */
  --khaki: #06384D;   /* secondary icons */

  /* text: ink */
  --bone:       #04161F;
  --bone-dim:   #06384D;
  --bone-faint: #08405A;

  /* the accent is ink; the light is white */
  --chem:      #04161F;
  --chem-ink:  #F2FDFF;                   /* text on the accent */
  --chem-glow: rgba(255, 255, 255, 0.6);

  /* semantic text: only with meaning */
  --up:   #013F22;
  --down: #7A0B1F;
  --wait: #4F3000;

  /* semantic fills: Buy and Sell, candles, bars, row flashes */
  --up-fill:   #12A150;
  --down-fill: #F2555F;
  --wait-fill: #F0B429;

  /* tracker palette: labels of tracked wallets (P13); stored with user data, never changes */
  --tag-1: #C792EA; --tag-2: #F78C6C; --tag-3: #89DDFF; --tag-4: #FFCB6B;
  --tag-5: #A6ACCD; --tag-6: #F07178; --tag-7: #C3E88D; --tag-8: #82AAFF;
}
```

Dense screens (`data-density="dense"`) raise the glass fills to 80 %, 90 % and 96 % so tables and order books stay crisp.

### §2.3 Ink (the dark variant)

`<html data-theme="ink">` (or `<AppShell theme="ink">`, or `degenUi({ theme: 'ink' })`; `data-theme="dark"` is an alias for hosts such as Starlight that name their dark theme so). The same brand at night, meant for dense screens such as the terminal and the screener. Surfaces are opaque: glass over a dark field buys nothing but repaints. Mirrored in `INK_COLORS`.

```css
:root[data-theme='ink'],
:root[data-theme='dark'] {
  --mud-950: #04161F;
  --mud-900: #071E2A;
  --mud-850: #0A2635;
  --mud-800: #0E3042;
  --line:        rgba(158, 226, 247, 0.12);
  --line-strong: rgba(158, 226, 247, 0.24);
  --olive: #0493C7;
  --khaki: #A7C6D2;
  --bone:       #EAF9FD;
  --bone-dim:   #A7C6D2;
  --bone-faint: #84A8B7;
  --chem:      #3ED4FB;
  --chem-ink:  #04161F;
  --chem-glow: rgba(62, 212, 251, 0.35);
  --up:   #3FD98A;
  --down: #FF6B7A;
  --wait: #F5B83D;
  --up-fill:   #3FD98A;
  --down-fill: #FF6B7A;
  --wait-fill: #F5B83D;
}
```

`data-theme="maw"`, which the pre-launch pages carried before MAW became the default, is accepted and changes nothing.

### §2.4 Token names and their roles

| Token | Role |
|---|---|
| `--mud-950` | the page |
| `--mud-900` / `--mud-850` / `--mud-800` | glass fills: card, raised, field and hover |
| `--line`, `--line-strong` | hairlines; the stronger one on fields and on the block that holds attention |
| `--bone`, `--bone-dim`, `--bone-faint` | text: primary, secondary, captions and placeholders |
| `--chem`, `--chem-ink`, `--chem-glow` | the accent (primary button, focus, links, active tab), text on it, its glow |
| `--up`, `--down`, `--wait` | semantic text |
| `--up-fill`, `--down-fill`, `--wait-fill` | semantic fills |
| `--olive`, `--khaki` | secondary brand: deep cyan drawings, secondary icons |
| `--maw-*` | brand constants and material (ribs, glass edge, shadow, blur) |

**Rules:**
- The accent is spent sparingly: the main CTA, focus, the active tab or segment. No more than 1–2 accent-filled elements per screen.
- `--up` and `--down` are used only for price, trade direction and tx status; the Buy and Sell buttons are filled with `--up-fill` and `--down-fill`, with ink text. The live dot is `--up-fill` (the network is up).
- Text contrast AA everywhere: every text token passes 4.5:1 on the page and on every glass fill (glass over the page), in both themes; ink text passes on every fill. `test/tokens.test.ts` enforces it.
- Gradients exist only as light: the page light (a white bloom top right, a deep pool bottom left), the fluted glass of `GlassBackdrop`, the ripple. No colour gradients on controls or text.

---

## §3. Typography

| Role | Font | Usage |
|---|---|---|
| Display | **Geist** 600 | heroes, page and section titles, big stat numbers. Sentence case, tight tracking (−0.04 to −0.055 em). On a hero the second word of a name can drop to 400 and ink-dim ("MAW Chain") |
| UI | **Geist** 400/500/600 | the whole interface |
| Mono | **Geist Mono** 400/500 | prices, amounts, addresses, TAs, hashes, timers, labels; always `font-variant-numeric: tabular-nums` |

Self-hosted from `packages/ui/fonts/` (OFL). The `degenUi()` Vite plugin preloads Geist 400 and Geist Mono 400.

**Scale:**
- UI: 12 / 13 / 14 / 16 / 18 / 22 / 28 / 36;
- Display: `clamp(56px, 11vw, 168px)` in a hero, 34–64 in sections.

**Labels and eyebrows:** mono 11–12px, uppercase, `letter-spacing: .08em`, ink-dim or ink-faint, no brackets: `LIVE`, `ON CURVE`, `TESTNET`. `<Eyebrow index="01">` adds an index and a short rule; `<StencilLabel>` (a historic name) is the inline status label. `unbracket()` turns a label written for the old look (`[ LIVE ]`) into `LIVE`.

---

## §4. Shapes and material

- **Radii:** 8 px small pieces, 12 px fields, 20 px cards, 24 px panels and sheets, pill buttons, pill tabs, pill badges. No cut corners (`--notch` is 0 and stays only for old call sites). In Tailwind: `rounded-sm`, `rounded-input`, `rounded-card`, `rounded-panel`, `rounded-pill`; `shadow-glass`, `shadow-pop`; `bg-mud-solid`, `bg-up-fill`, `border-glass-edge`, `tracking-display`.
- **Glass:** cards are frosted ice: a `--mud-900` fill, a white 1 px edge (`--maw-glass-edge`), an inner top highlight and a soft deep-cyan shadow (`--shadow-glass`), `backdrop-filter: blur(18px) saturate(1.2)`. Popovers, menus and toasts use `--mud-850` and `--shadow-pop`. Never more than two layers of glass on glass.
- **Lines:** 1 px `--line`. Fields and the block that holds attention get `--line-strong`.
- **Shadows:** a soft ink contact line under buttons (`--shadow-stamp`); glass shadows as above. No hard black stamps.
- **Background:**
  - in apps: the cyan field with its light (`html` background, scrolls with the page);
  - in heroes: `<GlassBackdrop variant="hero|page|band">`, fluted glass (vertical ribs, a 28 px period, a lit edge and a shaded edge) over a slow drifting white light, CSS gradients only;
  - in empty states: the same ribs, flat (`.dg-crosses`, a historic class name);
  - emblems: `<MawRipple>`, the ink mark inside white rings that follow its outline and fade outwards.
- **The mark:** two triangles, one up and one down, overlapping in the middle (`MAW_MARK_PATH`). On cyan and glass it is ink; on ink it is cyan-highlight. The top bar shows the mark, "MAW" and the app name.
- **App icons (`Insignia`).** Each app has a monochrome line glyph on a 24 px grid with a 1.5 px stroke and one small accent dot. They sit on small glass tiles (`.dg-patch`) in the app switcher, and the current app's tile is filled with the accent.

  | App | Glyph |
  |---|---|
  | Hub | compass |
  | Wallet | wallet |
  | Swap | two opposed arrows |
  | Bridge | arch over water |
  | Pump | rocket |
  | Terminal | candles in a crosshair |
  | Screener | radar |
  | Market | framed picture |
  | Scan | magnifier |
  | Faucet | drop |
  | Names | at sign tag |
  | Quests | star badge |
  | Docs | open book |
  | Bot | chat bubble |
  | Waitlist (pre-launch site) | ticket |
- **Utility icons:** Lucide at a 1.5–1.75 px stroke in `--bone-dim`. Emoji are forbidden in the UI; the emoji address (§6) is the one exception.

---

## §5. Motion and sound

- **Durations:** micro 120 ms, panels 180 ms, sheets 240 ms. Easing `cubic-bezier(.22,1,.36,1)`. Springs without bounce: this is a tool, not a toy.
- **Live data:**
  - a new trade: the row flashes `--up-fill`/`--down-fill` at about 20 % and fades over 600 ms;
  - a price change: the digits roll rather than flicker;
  - a new card in a live feed slides in from the top in 180 ms.
- **Live indicator:** a green dot (`--up-fill`) with a soft pulse every 2 s. If the WS drops, the dot turns `--wait-fill` and the word "Reconnecting" appears next to it.
- **Light:** the fluted-glass light drifts slowly (22 s, alternate); ripples fade in once.
- **Boot** only in the hub: "Connecting to the network… / Syncing block {height}…" for no more than 3 s, skippable, shown once per session.
- **Sound** is synthesized with WebAudio (a soft click when a trade executes, a quiet tick on copy), off by default, with a toggle in settings.
- With `prefers-reduced-motion` flashes, rolls, drifts and pulses are turned off; values change instantly.

---

## §6. Data and numbers

- **Compact numbers:** `1.24K`, `3.4M`, `1.02B`. The full value is shown in a tooltip.
- **Small prices with subscript zeros:** `0.0₅4231` (5 zeros after the point). Implementation: `formatPrice()` in the SDK, rendering in `<Price/>`.
- **Percentages:** with a sign and color, `+12.4%` / `−3.1%` (a typographic minus).
- **Addresses:** `maw1` + 4 characters + `…` + the last 4 (`maw1qx8k…k9p4`). One-click copy: a "Copied" toast and a short accent pulse around the icon. If there is a name, `anon.degen` is shown and the address moves to the tooltip.
- **TA** is displayed the same way, plus a `TA` marker badge on hover to tell a token from a wallet.
- **Emoji address** (02 §8.1, owner decision 2026-12-20): the only emoji allowed in the UI. `<EmojiAddress>` from `@degen/ui` shows all 22 emoji in the system emoji font (`--font-emoji`), wrapping between emoji, with its own copy button ("Copy emoji address"); `display="short"` shows the first and last four. It sits next to the `maw1…` address, never instead of it, and where an emoji address is typed the resolved `maw1…` is shown next to it (`<AddressInput>`). Screen readers hear "Emoji address" (`role="img"`), not 22 emoji names. QR codes and links keep `maw1…`. Glyphs differ by platform (iOS, Android, Windows): the code points are what count.
- **Time:** relative (`12s`, `4m`, `3h`, `2d`) in tables, absolute in the tooltip.
- **Currency:** the main unit is the native coin (its own mono coin icon, not an emoji). USD appears only when `simUsdRate != null` and only with a `SIM` badge.

**Charts (Lightweight Charts):**
- transparent background on a glass panel, a `--line` grid at 50 %, axis text `--bone-faint` (Geist Mono 11);
- candles `--up-fill`/`--down-fill`, volume in the same colors at 35 %;
- a dashed accent crosshair with accent labels, an accent last-price line;
- markers of your own trades are up/down arrows labeled with the amount;
- colours follow the page theme (`useTheme()`, `themeColors()`), so a chart is right on glass and on ink;
- no watermarks.

**Sparklines** are drawn in our own SVG: 1.5px, colored by the sign of the change.

---

## §7. Density

| Mode | Where | Table row | Base text |
|---|---|---|---|
| **dense** | Terminal, Screener, Scan, pools in Swap | 32 px | 13 px |
| **comfort** | Pump, Market, Wallet, Names, Bridge, Faucet, Quests, Hub | 44–56 px | 14–16 px |

Switched with the `data-density` attribute on `<html>`; spacing tokens come from `@degen/ui`. Dense raises the glass fills (§2.2). Touch screens never get tap targets under 44 px.

---

## §8. The shared "chrome" in all apps

1. **The TESTNET strip**, 24px high at the top, ink with ice type: `TESTNET  Tokens have no value · {chainId} · block {height}`, the tag in cyan-highlight. It cannot be hidden in any app. The one exception is the pre-launch site (§11.4).
2. **Top bar**, frosted glass: the MAW mark, "MAW" and the app name → **app switcher** (a grid of app icons on glass tiles) → section links as pills → global search ⌘K → network status (a live dot and the block height in a glass pill) → the wallet button.
3. **Wallet button:** `Connect` → after connecting, the name or address, the balance, a menu (Copy, Scan, Portfolio, Disconnect).
4. **On mobile:** a frosted bottom tab bar (4–5 items, 56px high plus the safe area); the active item's icon sits in an accent pill. Trade panels open as bottom sheets.
5. **Footer**, ink with ice type: `Testnet. Not financial advice. Tokens have no monetary value.` and links to Docs, Status, X, Telegram.
6. **Tx toasts** on glass, each with a round tone chip: `Pending…` (wait) → `Confirmed in block N` (up, a link to Scan) or `Failed: {humanized}` (down).

---

## §9. Copy

- The language is English: plain, calm and short. Headings up to 6 words in sentence case, explanatory text up to 20 words. No military or trench vocabulary.
- Actions are named plainly:

  | Action | Button text |
  |---|---|
  | Create a token | **Launch coin** |
  | Buy / Sell | **Buy** / **Sell** |
  | Swap | **Swap** |
  | Bridge | **Bridge** |
  | Mint | **Mint** |
  | Listing | **List** |
  | Offer | **Make offer** |
  | Name registration | **Claim name** |
  | Join the waitlist | **Join the waitlist** |

- A phrase bank for empty states (`EMPTY_PHRASES`): "Nothing here yet.", "Quiet for now. Waiting for the first trade.", "Nothing launched yet.", "Still syncing. One moment." An error state says "Could not load" and "Check your connection and try again."
- Banned words: revolutionary, 100x, guaranteed, free money, moon (in promises), safe, risk-free.

---

## §10. Anti-patterns (instant fail)

- a template crypto landing page: a centered hero, 3 cards, a logo cloud;
- the default shadcn or SaaS look: grey cards on white, generic drop shadows, a purple accent;
- rainbow and neon gradients, colored text other than ink and the semantic set, emoji in the UI (except the emoji address, §6);
- leftovers of the retired look: stencil type, bracketed labels, crate corners, olive or bone colors, military vocabulary;
- glass on glass more than two layers deep;
- default Chart.js, Recharts and Lightweight Charts styles without the theme;
- fake prices, caps, holders, volumes, "live" fake trades (synthetic data is allowed only with `SIM` or `DEMO`);
- other brands' logos and brands;
- dead buttons, "Coming soon" without a date or a point;
- horizontal scrolling on mobile (except tables inside their own scroll container with a pinned first column).

---

## §11. Implementation and the pre-launch site

### §11.1 Where things live

| Piece | File |
|---|---|
| Tokens (glass, default) | `packages/ui/src/styles/tokens.css` |
| Ink variant | `packages/ui/src/styles/theme-ink.css` |
| TS mirror (OG, canvas, brand export) | `packages/ui/src/tokens.ts`: `COLORS`, `INK_COLORS`, `MAW_COLORS`, `themeColors()` |
| Fonts | `packages/ui/src/styles/fonts.css`, `packages/ui/fonts/` |
| Components | `packages/ui/src/components/*`, styles in `packages/ui/src/styles/components/*` |
| Brand (mark, ripple, wordmark, glass backdrop) | `packages/ui/src/brand/*` |
| Checks | `packages/ui/test/tokens.test.ts` (sync with this file, AA contrast in both themes) |

### §11.2 Components by name

Every component keeps its name and props from P07, so screens built earlier compile unchanged. A few carry historic names: `NotchedCard` is `GlassCard`, `StencilLabel` is the inline status label, `.dg-patch` is the app icon tile, `.dg-crosses` is the flat rib pattern. New code uses `GlassCard`, `Eyebrow`, `SectionHead`, `GlassBackdrop`, `MawRipple` and `AddressInput`.

### §11.3 Theme switches

Glass is the default; nothing needs to be set. `data-theme="ink"` on `<html>` switches to the ink variant; `AppShell` (`theme` prop) and the `degenUi()` Vite plugin (`theme` option) set it for the first paint. `useTheme()` reports the active theme to canvas code.

### §11.4 Copy on the pre-launch site

- The honesty lines stay word for word in the apps: the TESTNET strip, "Testnet. Not financial advice.", "Points have no promised value."
- **Exception: the pre-launch site (`apps/waitlist`).** Until the testnet is announced it is a landing about the chain: no TESTNET strip, no chain id, and the word "testnet" appears only in the roadmap (the /roadmap/ page and the roadmap teaser on the home page). Its honesty lines are the footer "Not financial advice." and "Nothing is for sale", "Your spot only sets the order of early access" and "There is nothing to buy". The waitlist has no points (owner decision 2026-12-20, block `waitlist queue`), so the points line is not used there. The apps keep the strip and the full footer.

### §11.5 The ink look of the pre-launch site

The pre-launch site (`apps/waitlist`) has two looks and a **Glass / Ink** switch in its top bar, to compare them live on the real pages. Glass is the default and is the MAW glass above, with its heroes printed in halftone. **Ink** is the ink promo reel inverted: ink printed on paper instead of light on black.

- **Glass print:** heroes and bands show the fluted glass as a halftone, the brand banner printed: white dots on the page cyan (`--mud-950`, `--maw-white`) through a square screen (10 px cells, 7.5 px on phones). A slow warped noise lights the glass in loose, scattered patches with clean cyan between them, so the white is placed at random and never fills one side. Ribs are four dot columns wide; inside a patch the first column is lit and the last shaded, and about half of the ribs carry a broken lit line (a column of fine dots in runs of varying length, even on the solid cyan), so straight vertical lines show here and there, as on the banner. Every dot takes the light at its own centre, so dots stay round and even and the columns stay crisp. Behind text the dots shrink to specks. The ring a second on the home page is a ring of slightly larger white dots. The share card is printed the same way, with the dots cleared behind the spot and a cyan halo around the name and handle.
- **Glass page print:** the page between heroes is not flat cyan: one faint halftone of large marbled smoke in fine white dots on the 45° screen, fixed to the screen and calmer behind the reading column, at 95% opacity: bright white clouds in 7 px cells. The ribs stay in the heroes only; under the sections a soft picture reads calmer than straight lines. Cards stay frosted glass over it; sections part on a row of white dots. Without WebGL a still CSS dot screen stands in for the heroes and the page stays plain cyan.
- **Sheet:** on the home page the manifesto under the hero sits on a sheet of one plain colour, `--maw-ice` on glass and `--maw-cyan` in ink, so the first screen ends in a clear change instead of running on. The edges are printed (`clamp(200px, 26vw, 380px)` tall): dots grow until they merge into the sheet, rib by rib on glass and along a slow cloud line in ink, and shrink back to the page after it. Without WebGL the edges are plain gradients. One sheet a page at most.
- **Drawings** (both looks): the block drawing is a belt of white block cards, each with four named kinds of transactions; loose transactions slide into the open (dashed) block, and past the commit line a block gets a straight ink footer «Final» inside the card. Kinds only: no heights, amounts or addresses (§10). The address drawing shows the text and the emoji form on two equal plates, each on one line across the whole plate and the emoji without tiles, that trade places, with one round swap button and «Same account» between them. Both stand still under reduced motion.
- **Bars** (both looks): the top bar and the phone tab bar are nearly solid ice (92% `--maw-ice`), not the 38% and 70% wash of the apps, because the print and the big hero type run right under them. Both the top bar and the footer stand on the page grid (1200 px with 24 px gutters).
- **Small type and the print** (both looks): rows of small type and icon captions sit on a card, not on the dots: the spec sheet, the app wall. Lists keep their markers. Sections start to appear 15% below the fold in 320 ms, with no stagger on phones, so a fast scroll never lands on an empty screen. The caption about rings shows only where the ring canvas runs (no WebGL).

- **Paper:** the page is pale sky (`--maw-sky`), so white cards stand off it, and cards are near-opaque white paper (`--mud-950`, `--mud-900`, `--mud-850` under `<html data-look="ink">`). Everything else stays the light theme (§2.2): ink type, the ink accent, the same components.
- **Picture:** a live halftone instead of the fluted glass: a 45° dot screen of `--maw-cyan` on sky paper whose dots grow with the light and merge into solid `--maw-ink` at the brightest, the reel's contrast turned over. The picture is procedural (rising cumulus on the home page, a whirlpool on the 404, marbled smoke), drifts slowly, and is printed again for each page with its own seed. Behind text the dots shrink instead of a scrim; edges fade by shrinking dots too.
- **Page print:** the sections between heroes sit on one faint halftone fixed to the screen, calmer behind the reading column, still unless the page scrolls. It prints the picture of the page's own hero (its scene and seed: cumulus that fills the screen on the home page, smoke, or the 404's whirlpool) at the hero's dot size on the 45° screen, so the top print runs on down the page, only softer: plain `--maw-cyan` dots with no ink, at 60% opacity. Heroes and bands fade their print into it, so the page is one sheet.
- **The mark** sits bare and ink-dark on open sky, where the glass look has the lens; the clouds keep clear of it as they do of text (`[data-keep]`), and the ring a second is a ring of larger dots.
- **Details:** sections part on a row of cyan dots; quiet cards (later and next phases) take an ink hairline, since a white glass edge disappears on paper; the big figures (`≈ 1 s`, `maw1`) are plain ink type, as on glass.
- **Share card:** the picture sits in the throat of a still whirlpool printed on sky paper, ink type, a deep-cyan hairline frame.
- The switch sets `data-look` on `<html>`, before the first paint from `?look=` or the saved choice. Glass and ink are never mixed on one page.

---

## Changelog

| Date | Change | Blocks affected |
|---|---|---|
| 2026-12-20 | MAW becomes the design of every app and replaces «Trench Ops». Glass tokens move to `:root`; the ink variant is added; Geist replaces Saira Stencil One, Barlow Semi Condensed and Chivo Mono; fill tokens `--up-fill`, `--down-fill`, `--wait-fill` are added; labels lose their brackets; the copy loses the trench vocabulary. Token names and component APIs are unchanged. | P07, P08–P18, waitlist |
| 2026-12-20 | The MAW theme for the pre-launch site (scoped to `data-theme="maw"`). | P07, waitlist |
| 2026-12-21 | Brand constant `--maw-black` (`#03080B`, `MAW_COLORS.black`): the halftone field. §11.5: the ink look of the pre-launch site (halftone on black) and its Glass / Ink switch. No token of §2.2–§2.4 changes. | waitlist, P07 |
| 2026-12-21 | §11.5: the page print of the ink look (one dim halftone under the sections; heroes fade into it). | waitlist |
| 2026-12-21 | §11.5: the ink look prints on paper (the reel inverted): ice page, white cards, cyan dots merging into ink, ink type and mark, the light theme for every component; the big figures are plain type. `--maw-black` stays the reel's field. | waitlist |
| 2026-12-21 | Brand constant `--maw-sky` (`#C4ECFA`, `MAW_COLORS.sky`): the paper of the site's ink look, pale enough for ink type and blue enough that white cards stand off it (§11.5). | waitlist |
| 2026-12-21 | §11.5: the glass look of the pre-launch site prints its heroes, bands and share card as halftone fluted glass (white dots on cyan, square screen, light rising left to right) in place of the smooth CSS glass. `GlassBackdrop` and the apps are unchanged; no token changes. | waitlist |
| 2026-12-21 | §11.5: the glass print's ribs read as straight lines (lit and shaded dot columns, dots sampled at their centres), and the glass look gets a page print of its own, so the page between heroes is no longer flat cyan. | waitlist |
| 2026-12-21 | §11.5: the glass page print is the ink look's smoke in white dots (70%), not the fluted glass; the ribs stay in the heroes. | waitlist |
| 2026-12-21 | §11.5: the glass print's light is nearly even (no white block at the right side); gentler clearing behind text, softer rings, the share card's halo text. | waitlist |
| 2026-12-21 | §11.5: the glass print lights the glass in scattered patches with broken rib lines (much less white); the ink page print is the page's own hero picture at the hero's dot size, softer (plain cyan, 45%). | waitlist |
| 2026-12-22 | §11.5: the ink home hero prints rising cumulus like the other pages instead of the whirlpool; the mark sits on open sky, cleared like text. The 404 and the ink share card keep the whirlpool. | waitlist |
| 2026-12-22 | §2.1, §11.5: the ink look a little brighter: `--maw-sky` deepened from `#C4ECFA` to `#B0E6FB` (`MAW_COLORS.sky`, the browser chrome colour and the share card follow), the page print at 60% opacity. | waitlist, ui |
| 2026-12-22 | §11.5: more white dots in the glass print (larger patches, about half of the ribs with a lit line) and a brighter glass page print (95% opacity, 7 px cells). | waitlist |
| 2026-12-22 | §11.5: the sheet, a plain-colour statement with printed edges, between the home hero and the sections. | waitlist |
| 2026-12-22 | §11.5: the drawings: blocks as cards with named transactions and a straight Final footer; the text and emoji address as two equal plates that swap. | waitlist |
| 2026-12-22 | §11.5: both address forms on one line, emoji without tiles; the site's top bar and tab bar are nearly solid. `@degen/ui`: the blur of bars, overlays, buttons and toasts was lost in Chrome builds (order of the `-webkit-` line) and is back. | waitlist, ui, every app |
| 2026-12-22 | §11.5: fixes from the design audit: the spec sheet and the app wall on cards, list markers back, bars on the page grid, faster reveal, a darker checksum. | waitlist |
