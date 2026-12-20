# 03 · Design system "Trench Ops"

> One world for the whole ecosystem; each app has its own "patch". The implementation lives in `@degen/ui` (P07). Apps take tokens and components from there and do not invent their own.
> The factory's shared rules still apply: the three-font set, palette via tokens, red/green/amber only with meaning, `prefers-reduced-motion`, sound off by default, the bans from §10.

---

## §1. North star

**"Trench HQ."** A signaller's field console in a trench at night: muddy olive darkness, bone stencil markings like on ammo crates, dense data like on a radio set. The only light is the **blue chemlight** (glow stick): it highlights everything live and everything clickable.

Feelings:
- **0–5 s:** "a serious tool, not a casino";
- **20 s:** "everything is instant, the data is live";
- **on leaving:** "I want to get back to the trench".

We do not repeat the palettes of the factory's previous sites. An olive-and-bone base with stencil typography and a blue chemlight has not appeared in the catalog yet.

---

## §2. Color (tokens on `:root`, a single dark theme)

```css
:root {
  /* mud: backgrounds and surfaces */
  --mud-950: #0A0B08;   /* page */
  --mud-900: #10120D;   /* surface */
  --mud-850: #161912;   /* raised / cards */
  --mud-800: #1D2018;   /* inputs / hover */
  --line:        #2A2E22;
  --line-strong: #3A3F2F;

  /* crate: secondary brand colors */
  --olive: #59603C;     /* crate, patches, inactive insignia */
  --khaki: #A39E7A;     /* secondary icons */

  /* bone: text */
  --bone:       #ECE6D2;
  --bone-dim:   #B4AE97;
  --bone-faint: #87826D;

  /* chemlight: the only accent */
  --chem:      #4C8DFF;
  --chem-ink:  #0A1A3A;               /* text on chem */
  --chem-glow: rgba(76,141,255,.35);  /* glow, focus, "live" */

  /* semantic: only with meaning */
  --up:   #3FD07F;   /* buy, rise, success */
  --down: #FF5260;   /* sell, fall, error */
  --wait: #E9B23C;   /* pending, warning */

  /* tracker palette: labels of tracked wallets (P13) */
  --tag-1: #C792EA; --tag-2: #F78C6C; --tag-3: #89DDFF; --tag-4: #FFCB6B;
  --tag-5: #A6ACCD; --tag-6: #F07178; --tag-7: #C3E88D; --tag-8: #82AAFF;
}
```
**Rules:**
- `--chem` is spent sparingly: the main CTA, focus, live indicators, the chart cursor, the active tab. No more than 1–2 chem-filled elements per screen.
- `--up` and `--down` are used only for price, trade direction and tx status. The Buy and Sell buttons are filled with up and down; that is their meaning.
- A gradient is allowed only as the chemlight glow: `radial-gradient(var(--chem-glow), transparent 60%)` behind live elements. As in the factory rules, a gradient is a scalpel.
- Text contrast AA: `--bone-dim` on `--mud-900` passes; `--bone-faint` (#87826D) gives 4.6–5.1:1 on `--mud-950…850` and suits secondary captions and markings. On `--mud-800` (fields, hover) use it only for placeholders. P07 raised it from #7A7663 (4.3:1) for AA, see DECISIONS.md.

---

## §3. Typography

| Role | Font | Usage |
|---|---|---|
| Display | **Saira Stencil One** (Google Fonts) | uppercase only: the hub hero, section headings, app names in patches, big stat numbers on marketing pages. Not used in dense interfaces |
| UI | **Barlow Semi Condensed** 400/500/600/700 | the whole interface; narrow, DIN-like, holds density well |
| Mono | **Chivo Mono** 400/500 | prices, amounts, addresses, TAs, hashes, timers, labels; always `font-variant-numeric: tabular-nums` |

**Scale:**
- UI: 12 / 13 / 14 / 16 / 18 / 22 / 28 / 36;
- Display: `clamp(48px, 9vw, 152px)` in the hero, 28–44 in sections.

**"Marking" labels:** mono 10–11px, uppercase, `letter-spacing: .12em`, color `--bone-faint`, format `[ LIVE ]`, `[ ON CURVE ]`, `[ TESTNET ]`.

---

## §4. Shapes and UI language

- **Crate corners:** cards, modals and CTA buttons have a cut corner via `clip-path` (`--notch: 6px`, cut top-right and bottom-left). Inputs have 2px rounded corners; nothing is rounder.
- **Lines:** 1px `--line`. A block that "holds" attention gets `--line-strong`.
- **Shadows:** there are no soft shadows. Buttons have a hard "stamp" `0 2px 0 #000`; on press `translateY(1px)` and a `0 1px 0` shadow.
- **Stencil markings:** section numbers and IDs in the style of `UNIT-03`, `LOT 0042`. These are decorative mono labels; do not confuse them with data.
- **Background:**
  - in apps: flat `--mud-950`;
  - in empty states: a grid of `+` crosses with a 24px step at 4% opacity;
  - in the hub and the Pump hero: procedural topographic contour lines (SVG from noise) and 3% grain.
- **App patches (insignia).** Each app has its own monochrome SVG mark in the style of a sleeve patch (bone outline, a chem dot of "life"):
  | App | Mark |
  |---|---|
  | Hub | compass |
  | Wallet | ammo pouch |
  | Swap | two chevron arrows |
  | Bridge | pontoon |
  | Pump | signal flare |
  | Terminal | crosshair |
  | Screener | radar |
  | Market | crate |
  | Scan | binoculars |
  | Faucet | canteen |
  | Names | dog tag |
  | Quests | ribbon bar |
  | Docs | field manual |
  | Bot | radio set |
  | Waitlist (pre-launch site) | bugle |

  Patches are drawn by hand on a 24px grid with a 1.5px stroke. They also serve as icons in the app switcher.
- **Utility icons:** Lucide, adjusted to a 1.5px stroke and the `--bone-dim` color. Emoji are forbidden in the UI; the emoji address (§6) is the one exception.

---

## §5. Motion and sound

- **Durations:** micro 120 ms, panels 180 ms, sheets 240 ms. Easing `cubic-bezier(.22,1,.36,1)`. Springs without bounce: this is a tool, not a toy.
- **Live data:**
  - a new trade: the row flashes `--up`/`--down` at 10% opacity and fades over 600 ms;
  - a price change: the digits roll rather than flicker;
  - a new card in Pulse slides in from the top in 180 ms.
- **Live indicator:** a chem dot with a glow pulse every 2 s. If the WS drops, the dot turns `--wait` and a `[ RECONNECTING ]` label appears next to it.
- **Boot** only in the hub: the lines "Establishing comms… / Syncing block {height}…" for no more than 3 s, skippable, shown once per session.
- **Sound** is synthesized with WebAudio (a "radio click" when a trade executes, a quiet tick on copy), off by default, with a toggle in settings.
- With `prefers-reduced-motion` flashes, rolls and glow pulses are turned off; values change instantly.

---

## §6. Data and numbers

- **Compact numbers:** `1.24K`, `3.4M`, `1.02B`. The full value is shown in a tooltip.
- **Small prices with subscript zeros:** `0.0₅4231` (5 zeros after the point). Implementation: `formatPrice()` in the SDK, rendering in `<Price/>`.
- **Percentages:** with a sign and color, `+12.4%` / `−3.1%` (a typographic minus).
- **Addresses:** `maw1` + 4 characters + `…` + the last 4 (`maw1qx8k…k9p4`). One-click copy: a "Copied" toast and a chem pulse around the icon. If there is a name, `anon.degen` is shown and the address moves to the tooltip.
- **TA** is displayed the same way, plus a `TA` marker badge on hover to tell a token from a wallet.
- **Emoji address** (02 §8.1, owner decision 2026-12-20): the only emoji allowed in the UI. `<EmojiAddress>` from `@degen/ui` shows all 22 emoji in the system emoji font (`--font-emoji`), wrapping between emoji, with its own copy button ("Copy emoji address"); `display="short"` shows the first and last four. It sits next to the `maw1…` address, never instead of it, and where an emoji address is typed the resolved `maw1…` is shown next to it. Screen readers hear "Emoji address" (`role="img"`), not 22 emoji names. QR codes and links keep `maw1…`. Glyphs differ by platform (iOS, Android, Windows): the code points are what count.
- **Time:** relative (`12s`, `4m`, `3h`, `2d`) in tables, absolute in the tooltip.
- **Currency:** the main unit is DEGEN (its own mono coin icon, not an emoji). USD appears only when `simUsdRate != null` and only with a `SIM` badge.

**Charts (Lightweight Charts):**
- transparent background, `--line` grid at 50%, axis text `--bone-faint` (Chivo Mono 11);
- candles `--up`/`--down`, volume in the same colors at 35%;
- a dashed `--chem` crosshair, a `--chem` last-price line;
- markers of your own trades are up/down triangles labeled with the amount;
- no watermarks.

**Sparklines** are drawn in our own SVG: 1.5px, colored by the sign of the change.

---

## §7. Density

| Mode | Where | Table row | Base text |
|---|---|---|---|
| **dense** | Terminal, Screener, Scan, pools in Swap | 32 px | 13 px |
| **comfort** | Pump, Market, Wallet, Names, Bridge, Faucet, Quests, Hub | 44–56 px | 14–16 px |

Switched with the `data-density` attribute on `<html>`; spacing tokens come from `@degen/ui`.

---

## §8. The shared "chrome" in all apps

1. **The TESTNET strip**, 24px high at the top: `[ TESTNET ] Tokens have no value · {chainId} · block {height}`. It cannot be hidden in any app. The one exception is the pre-launch site (§11.4).
2. **Top bar:** the app patch and name → **app switcher** (a grid of patches leading to other apps) → global search ⌘K → network status (a chem dot and the block height) → the wallet button.
3. **Wallet button:** `Connect` → after connecting, the name or address, the DEGEN balance, a menu (Copy, Scan, Portfolio, Disconnect).
4. **On mobile:** a bottom tab bar (4–5 items per app, 56px high plus the safe area). Trade panels open as bottom sheets.
5. **Footer:** `Testnet. Not financial advice. Tokens have no monetary value.` and links to Docs, Status, X, Telegram.
6. **Tx toasts:** `Pending…` (`--wait`) → `Confirmed in block N` (`--up`, a link to Scan) or `Failed: {humanized}` (`--down`).

---

## §9. Copy

- The language is English: short and imperative, like field radio traffic. Headings up to 6 words, explanatory text up to 20.
- Trench slang only as accents: empty states, loaders, the hub. Actions are named plainly:

  | Action | Button text |
  |---|---|
  | Create a token | **Deploy coin** |
  | Buy / Sell | **Buy** / **Sell** |
  | Swap | **Swap** |
  | Bridge | **Bridge** |
  | Mint | **Mint** |
  | Listing | **List** |
  | Offer | **Make offer** |
  | Name registration | **Claim name** |

- A phrase bank for empty states: "No movement in the trench.", "Radio silent. Waiting for the first trade.", "Nothing deployed yet.", "Hold the line — syncing…".
- Banned words: revolutionary, 100x, guaranteed, free money, moon (in promises), safe, risk-free.

---

## §10. Anti-patterns (instant fail)

- a template crypto landing page: a centered hero, 3 cards, a logo cloud;
- the default shadcn or SaaS look, soft shadows, radii of 12px and more, pastel glassmorphism;
- rainbow and neon gradients, emoji in the UI (except the emoji address, §6);
- default Chart.js, Recharts and Lightweight Charts styles without a theme;
- fake prices, caps, holders, volumes, "live" fake trades (synthetic data is allowed only with `SIM` or `DEMO`);
- other brands' logos and brands;
- dead buttons, "Coming soon" without a date or a point;
- horizontal scrolling on mobile (except tables inside their own scroll container with a pinned first column).

---

## §11. MAW theme (the public brand, pre-launch site first)

> Owner decision 2026-12-20: the public name is **MAW Chain** and the public look is cyan fluted glass with ink type and the ripple mark. A page opts in with `<html data-theme="maw">`; today that is the pre-launch site (`apps/waitlist`). Every other app keeps «Trench Ops» until it is moved over (backlog in 04 §3). On a MAW page this section overrides §1–§4, §9 and the radius and glass bans of §10.

**North star.** Calm, expensive, technical: light falling through ribbed glass onto a cyan field, black ink type, one black mark in white ripples. No stencil, no military vocabulary, no crate corners.

**Implementation.** Tokens: `packages/ui/src/styles/theme-maw.css` (scoped to `:root[data-theme='maw']`, remaps the shared token names so every `@degen/ui` component re-colours without new code). Shapes: `packages/ui/src/styles/components/theme-maw.css`. Mirror for TS, OG and the brand kit: `MAW_COLORS`, `MAW_GLASS`, `MAW_FONT_FAMILY` in `src/tokens.ts`. `test/theme-maw.test.ts` keeps the CSS and TS in sync, checks AA contrast and checks the scoping.

### §11.1 Colour

| Role | Token | Value |
|---|---|---|
| Page (cyan field) | `--mud-950` | `#14B8E9` |
| Cyan / highlight / deep | `--maw-cyan`, `--maw-cyan-hi`, `--maw-cyan-deep` | `#0AAFE0`, `#3ED4FB`, `#0493C7` |
| Glass fills (frosted ice over the page) | `--mud-900`, `--mud-850`, `--mud-800` | ice at 55 %, ice at 72 %, white at 88 % |
| Ink text: primary, dim, faint | `--bone`, `--bone-dim`, `--bone-faint` | `#04161F`, `#06384D`, `#08405A` |
| Accent (buttons, focus, links) | `--chem` | ink `#04161F`; the light is white |
| Ice and white | `--maw-ice`, `--maw-white` | `#F2FDFF`, `#FFFFFF` |
| Semantic up / down / wait (text-safe on cyan) | `--up`, `--down`, `--wait` | `#013F22`, `#7A0B1F`, `#4F3000` |

Every text colour passes WCAG AA (4.5:1) on the page and on every glass fill; ice and cyan-highlight pass AA on ink (the testnet strip and the footer).

### §11.2 Type

- Geist (400, 500, 600) for display and UI, Geist Mono (400, 500) for numbers, labels and addresses. Self-hosted from `packages/ui/fonts/` (OFL).
- Display titles: weight 600, tight tracking (−0.04 to −0.055 em), sentence case. On the home hero the second word of the name drops to 400 and ink-dim.
- Eyebrows (`<Eyebrow index="01">`): Geist Mono caps, 0.08 em tracking, an optional index and a short rule. They replace the bracketed stencil label on MAW pages.

### §11.3 Shape and material

- No notch: radius 12 px on inputs, 20 px on cards, 24 px on the waitlist panel, pill buttons.
- Cards are frosted glass: an ice fill, a white 1 px edge, an inner top highlight and a soft deep-cyan shadow, `backdrop-filter: blur(18px)`.
- Fluted glass (`GlassBackdrop`): vertical ribs, 28 px period (a lit edge and a shaded edge), over a slow drifting white light. CSS gradients only.
- The ripple (`<MawRipple>`): the ink mark inside white rings that follow its outline and fade outwards. It is the emblem of every page hero and the brand avatar.
- The mark: two triangles, one up and one down, overlapping in the middle (`MAW_MARK_PATH`). On cyan it is ink; on ink it is cyan-highlight.

### §11.4 Copy

- Plain, calm English. Headings up to 6 words, sentence case. No trench slang: "Join the waitlist", "Your spot", "Invite friends", "Launch a coin".
- The honesty lines stay word for word: the TESTNET strip, "Testnet. Not financial advice.", "Waitlist points have no promised value."
- **Exception: the pre-launch site (`apps/waitlist`).** Until the testnet is announced it is a landing about the chain: no TESTNET strip, no chain id, and the word "testnet" appears only in the roadmap (the /roadmap/ page and the roadmap teaser on the home page). Its honesty lines are the footer "Not financial advice." and "Nothing is for sale", "Your spot only sets the order of early access" and "There is nothing to buy". The waitlist has no points (owner decision 2026-12-20, block `waitlist queue`), so the points line is not used there. The apps keep the strip and the full footer.

### §11.5 Anti-patterns on MAW pages

- stencil type, bracketed labels, crate notches, olive or bone colours;
- rainbow gradients, neon glows, coloured text other than ink and the semantic trio;
- glass on glass more than two layers deep.
