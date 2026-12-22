# @degen/waitlist — pre-launch site

The site people land on before launch: the network name, a waitlist that is a plain line (sign in with X,
get your spot, post your card) and animated pages about the chain and its products. It is one Cloudflare Worker: Workers Static
Assets serve the prerendered pages, the Worker answers `/api/*` (02 §3.3) and keeps the waitlist in D1.

The look is the MAW theme (03-design-system.md §11): every page sets `<html data-theme="maw">`, so the
`@degen/ui` tokens turn into the cyan page, frosted cards, ink Geist type and the ripple mark. Heroes and
bands are printed: the fluted glass as white halftone dots on cyan, scattered patches of light and broken
rib lines with clean cyan between them. Site blocks live in
`src/styles/site.css` on those tokens only; the shared pieces (`Backdrop`, `Title`, `Emblem`,
`PageHero`, `SectionHead`, `JoinBand`) are in `src/sections/common.tsx`, the home sections in
`src/sections/home.tsx`.

The site has a second look, **Ink** (03 §11.5): the ink promo reel inverted, a cyan halftone printed on pale
sky paper with ink where the dots merge, ink type, the mark on open sky among clouds. A **Glass / Ink**
switch in the top bar of every page flips the whole site live, so the two can be compared on the real pages;
the choice is remembered on the device, and `?look=ink` or `?look=glass` in any link opens that look (and
remembers it). Glass stays the default. The halftone is drawn live with WebGL (`src/lib/halftone.ts`, `src/sections/halftone.tsx`); the share
card follows the look.

Port: `APP_PORTS.waitlist` (3013) from `@degen/config`. Public URL: the Worker's `SITE_URL` in
`wrangler.jsonc`, now the apex `https://mawchain.com` (until the hub takes it over at launch); without it,
`APP_URLS[env].waitlist` (`https://waitlist.{DOMAIN}`). The site has exactly one public host: the session and
OAuth cookies, the CSRF check and the X callback belong to `SITE_URL`, the custom domain in `routes` is the
same host, `workers_dev` is off, and the build reads `SITE_URL` for canonical and OG URLs, `robots.txt` and
`sitemap.xml` (`scripts/site-url.ts`; `WAITLIST_SITE_URL` overrides it for a one-off build).

The name on every page is `brand.name` from `packages/config/chain.json` (now `MAW Chain`). To rename:
`pnpm rename --name "<Name>" --short <SHORT>` (it edits `chain.json`, runs `pnpm codegen` and the brand kit
build), regenerate the ADR-036 vectors with `pnpm --filter @degen/sdk vectors:adr036`, then rebuild and
redeploy.

## Routes

| Path                                                  | What                                                                                                                                                                                                                                                                           |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/`                                                   | The ripple hero (a ring leaves the mark every second, the pointer and taps add more), the manifesto that lights up word by word on scroll, the rules every launched coin follows, the two pillars (block conveyor, address anatomy), the app marquee, the roadmap teaser       |
| `/waitlist/`                                          | The waitlist panel (signed out: one line and Continue with X straight to X; signed in: your X picture, name and spot, the share card with your X picture and number: Post on X, Copy image, Save image, Share; launch-day email), how it works, FAQ. The X callback lands here |
| `/chain/`                                             | Block conveyor, address anatomy, a live Token Address grinder (the real SDK, in the browser), modules, the life of a coin on a scroll-drawn bonding curve, the stack, the spec sheet                                                                                           |
| `/ecosystem/`                                         | App wall, one coin through the apps, every product by group with its host and milestone (hosts are text, not links, until the apps are live)                                                                                                                                   |
| `/roadmap/`                                           | Twelve phases in four stages (Build, Network, Testnet, Mainnet) with their exit tests and the apps that go live in each; node runners and a validator testnet come before the public testnet                                                                                   |
| `/privacy/`                                           | What is stored and why, cookies, self-service deletion (`#delete`)                                                                                                                                                                                                             |
| `404.html`                                            | Served by the asset server for unknown paths                                                                                                                                                                                                                                   |
| `?look=ink`, `?look=glass` (any page)                 | Opens the page in that look and remembers it on the device (`public/look.js`)                                                                                                                                                                                                  |
| `/api/*`                                              | The Worker: `state`, `health`, `auth/x/start` (`GET` direct, `POST` with Turnstile), `auth/x/callback`, `auth/logout`, `me/avatar`, `me/email`, `me/delete` (02 §3.3)                                                                                                          |
| `/og.png`, `/robots.txt`, `/sitemap.xml`, `/_headers` | Written by `scripts/prerender.ts` (`_headers` carries the CSP and asset caching)                                                                                                                                                                                               |

## Run

```bash
pnpm --filter @degen/waitlist dev          # Vite on :3013 with /api served by the real Worker router on a local D1
pnpm --filter @degen/waitlist build        # testnet build + prerender into dist/
pnpm --filter @degen/waitlist build:local  # production bundle with local URLs
pnpm --filter @degen/waitlist preview      # the built site in workerd (wrangler dev) on :3013, assets + Worker + local D1
pnpm --filter @degen/waitlist db:migrate   # apply migrations/ to the local D1 (dev applies them on first request too)
pnpm --filter @degen/waitlist run deploy   # build + wrangler deploy (SETUP.md first; `run` is needed, `pnpm deploy` is built in)
```

Local secrets go in `.dev.vars` (copy `.dev.vars.example`). With `SESSION_SECRET` and `X_CLIENT_ID` set the
line is open; X sign-in itself needs a real X app whose callback is `http://localhost:3013/api/auth/x/callback`
(SETUP.md §3). Without them the panel shows "New sign-ups are paused" and `/api/health` lists what is missing.

## Env

Worker vars (`wrangler.jsonc` → `vars`) and secrets (`wrangler secret put`, `.dev.vars` locally):

| Name                 | Kind   | What                                                                                     |
| -------------------- | ------ | ---------------------------------------------------------------------------------------- |
| `DEGEN_ENV`          | var    | `testnet` (default), `devnet` or `local`: picks `APP_URLS` for the default site origin   |
| `SITE_URL`           | var    | The one public origin (now the apex); cookies, CSRF, the X callback and the build use it |
| `WAITLIST_OPEN`      | var    | `0` pauses new sign-ups; people already in line keep working                             |
| `X_CLIENT_ID`        | var    | OAuth 2.0 client id of the X app                                                         |
| `TURNSTILE_SITE_KEY` | var    | Turnstile site key; set together with `TURNSTILE_SECRET` or sign-up stays closed         |
| `SESSION_SECRET`     | secret | ≥ 32 random characters; signs the session and OAuth cookies and salts IP hashes          |
| `X_CLIENT_SECRET`    | secret | X app client secret (confidential client); leave empty for a public PKCE client          |
| `TURNSTILE_SECRET`   | secret | Turnstile secret key                                                                     |

Build env: `WAITLIST_SITE_URL` overrides the origin in canonical/OG tags, `robots.txt` and `sitemap.xml`
(`.env.example`); without it a testnet build takes `SITE_URL` from `wrangler.jsonc`. Nothing secret is ever
bundled into the pages.

## How it works

- **The line.** One spot per X account, in sign-up order: spot = the number of entrants in good standing who
  signed up before you, plus one. There are no tasks, points, invites or leaderboard. Accounts held for review
  have no spot and do not count; deleting an account moves everyone behind it up by one.
- **The card.** The browser draws it on a 1200 × 675 canvas (`src/lib/card.ts`): the glass print, ripple rings
  around the X picture, the spot number, the handle and the site address. The picture comes from
  `GET /api/me/avatar`, a same-origin proxy of the caller's own X picture (only `pbs.twimg.com/profile_images/…`,
  images up to 1 MB), so the canvas is never tainted and the CSP stays `img-src 'self' data:`. X does not attach
  a picture from a link, so the panel offers Copy image, Save image and the system share sheet next to Post on X.
- **X sign-in** is OAuth 2.0 with PKCE, straight between the site and X, no auth service in between. "Continue
  with X" navigates the page to `GET /api/auth/x/start`, which sets the signed state cookie and answers with X's
  consent screen in one hop; X sends the visitor back to `/api/auth/x/callback` on the same host. Only a tap on
  the site itself starts it (Fetch Metadata); a link from elsewhere or another host lands on the panel. With
  Turnstile on, the panel solves the captcha and uses `POST /api/auth/x/start` instead. The access token reads
  `users/me` (with `profile_image_url`) once, is revoked at once and is never stored. Sessions are HMAC-signed
  HttpOnly cookies.
- **The looks.** `<html data-look>` is `glass` or `ink`. Both keep the light `@degen/ui` tokens
  (`data-theme="maw"`): the ink look only swaps the page fill to pale sky paper (`--maw-sky`) and the cards to white paper
  (unlayered tokens at the end of `site.css`), and the `theme-color` meta takes its `data-glass` / `data-ink`
  colour. `public/look.js` is a classic same-origin script at the top of `<head>` (the CSP has no inline
  scripts): it reads `?look=` or `localStorage["maw.look"]` and sets the look before the first paint, so a
  prerendered page never flashes the other one. `src/lib/look.ts` switches it later (`setLook`, `useLook`).
  Every hero and band has one halftone canvas (`Backdrop`) that prints the active look; a switch reprints
  it on the same canvas and opens the new look as a circle from the switch where the browser has view
  transitions.
- **The halftone.** Two WebGL 1 passes per frame: a grayscale picture drawn at a quarter of the CSS size, then
  a dot screen at up to 2× device pixels within a 2.6-megapixel budget, where dots grow with the light.
  - Glass prints `flutes`: fluted glass that catches the light in loose, scattered patches (a slow warped
    noise) with clean cyan between them, ribs four dot columns wide (inside a patch the first lit and the last shaded),
    and about half of the ribs carry a broken lit line, so straight lines show here and there. A square screen
    of 10 px cells (7.5 px on phones) where every dot takes the light at its own centre; dots stay under about
    half a cell. White dots on the page cyan (`--mud-950`, `--maw-white`).
  - Ink prints the reel's picture (rising cumulus on the home page, a whirlpool on the 404, marbled smoke; each
    page has its own seed) on a 45° screen, and the brightest light merges the dots into solid ink: sky paper,
    cyan dots, ink (`--maw-sky`, `--maw-cyan`, `--maw-ink`).

  Behind text the dots shrink (the box of the visible words, measured with a Range; on glass the clearing
  is gentler and leaves the lit rib lines running behind the words, and a ring of light is half as strong), edges fade out, and on the home page a ring of light
  leaves the mark every second, a tap adds one and the mouse carries a light. 30 fps at most, only on screen and
  in a visible tab; one still frame under reduced motion; a CSS dot screen stands in until the first frame and
  without WebGL (and on the home page the line rings of `RippleField` then carry the ring a second). Colours come
  from the `--ht-*` properties of the canvas.

- **The sheet.** Under the home hero the manifesto sits on one plain colour (`Sheet` in
  `src/sections/halftone.tsx`; ice on glass, cyan in ink). Its two edges are halftone fields of the `edge`
  scene, where dots grow until they merge into the sheet: in ribs on glass (`edgeRibs`), along a cloud line in
  ink. A gradient stands in until the first frame and without WebGL.
- **The block drawing.** `BlockConveyor` (`src/sections/chain.tsx`): loose transactions slide into the open
  block one by one, and every second the belt moves one block past the commit line, where it closes and gets
  its Final footer. It names kinds of transactions only, never heights or amounts, so it does not pass for a
  live feed. The timer runs only on screen and in a visible tab; reduced motion gets a still picture.
- **The two spellings.** `AddressAnatomy` shows one account as text and as emoji on two equal plates that trade
  places, once on their own and then with the button between them. No copy buttons: the example account has no
  owner. `legend` adds the parts of the text form (`/chain/`).
- **The page print.** Between the heroes neither look is a flat fill: one faint halftone fixed to the screen
  (`PageField` in `src/sections/halftone.tsx`) sits behind every page, calmer behind the reading column, and
  heroes and bands fade their print into it, so a page reads as one sheet. Glass prints smoke at twice the
  scale in fine white dots at 95% opacity (the ribs stay in the heroes). Ink prints the picture of the page's
  own hero (scene and seed read from its canvas, `data-scene` / `data-seed`) at the hero's dot size, so the top
  print runs on down the page, only softer: plain cyan dots, no ink, at 60% opacity. It never moves on its own: the picture follows the scroll position and is
  redrawn only on scroll, resize, a look switch or a return to the tab.
- **Abuse.** Origin + JSON content-type checks on every write (CSRF), per-IP (hashed) and per-entrant rate
  limits in D1, optional Turnstile before X sign-in, manual review and bans (SETUP.md §6).

## Tests

```bash
pnpm --filter @degen/waitlist test             # Worker API on a real D1 (workerd) + UI (jsdom)
pnpm --filter @degen/waitlist typecheck
pnpm --filter @degen/waitlist build:local && pnpm --filter @degen/waitlist test:lighthouse
```

- `test/worker/`: the API end to end through `getPlatformProxy` (real D1) with a fake X and Turnstile: PKCE
  and no stored token, the direct start (one hop to X; other sites, embeds, other hosts and Turnstile go back
  to the panel; closed and limited), forged/expired/denied/flooded callbacks, the removed task and leaderboard routes, line order,
  review/ban, deletion moving the line up, the X picture proxy (allowed hosts, type and size limits, headers,
  redirects not followed; the fake upstream refuses `redirect: 'error'` as workerd does),
  CSRF, rate limits, Turnstile (incl. half-configured and tokens solved on another hostname), sessions
  (sign-out ends every copy, a token names one X account, old-format tokens refused), email.
  `migration.test.ts` runs 0001 → 0002 → 0003 on a filled database and checks that everyone keeps their
  id and order. `deploy.test.ts` keeps `wrangler.jsonc` on one host: the custom domain is `SITE_URL`, under
  `brand.domain`, workers.dev off, and a testnet build prints the same origin.
- `test/ui/`: the waitlist panel against the SDK client with a fake fetch (direct sign-in, the Turnstile path,
  the "too many tries" toast, a signed-out panel with no card, the picture shared by the spot row and the card, old
  `?ref` links stripped, pause, spot and card, Post on X intent, review, email, escaping, retry), every prerendered page (footer disclaimer, no TESTNET strip and
  no testnet mention outside the roadmap, no points, tasks or leaderboard, no third-party brands or banned
  words, no dead links), meta, CSP, robots and sitemap, the roadmap order and the card text helpers.
  `look.test.tsx`: `public/look.js` (nothing saved, a saved look, `?look=` wins, junk ignored) and its place
  in every page's `<head>`, the look store and the switch (ink and back, storage, chrome colour), one
  halftone canvas in every prerendered hero and band, the print of each look, the halftone pixel budget and the
  text box behind which the dots shrink.

## What to check by hand

1. On a phone in the X in-app browser: the title rise, the ring canvas on the home hero (a ring every second,
   a tap adds one, no jank while scrolling, it stops when scrolled away), the manifesto lighting up, the app
   marquee, the waitlist panel on `/waitlist/` at 390 px.
2. Glass readability on a real phone in sunlight and in dark mode of the OS (the site stays light on purpose).
3. The Ink look (top bar → Ink, or `https://mawchain.com/?look=ink`): the clouds drift smoothly and the
   phone stays cool in the X in-app browser on an iPhone and a mid-range Android, the text over the halftone
   reads, the page print under the sections stays calm while reading and scrolls without jank, the switch
   opens the new look as a circle (Chrome, Safari 18+) and snaps elsewhere, the look holds across pages and
   after a reload, the ink look stays easy on the eyes in sunlight, and the share card comes out on paper
   (UNVERIFIED on real devices).
4. A real X sign-in on `https://mawchain.com/waitlist/` with your X app (callback
   `https://mawchain.com/api/auth/x/callback`, X's consent screen right after the tap, the `?x=linked` toast),
   then the card shows your real X picture (UNVERIFIED against live X). Once in Safari or Chrome, once in the X
   in-app browser.
5. The card buttons on an iPhone and an Android phone: Share opens the share sheet with the picture, Copy image
   pastes into an X post, Save image downloads a PNG, Post on X opens the composer with the text.
6. Turnstile on the production domain (site key bound to the hostname).
7. `db:migrate:remote` (applies `0002_queue.sql` and `0003_session_epoch.sql`), then `wrangler deploy` with the D1 id and secrets from SETUP.md, then `GET /api/health` → `{ ok: true }`.
8. `https://mawchain.com/api/health` → `{"ok":true,"missingEnv":[]}`; the old workers.dev address no longer
   answers; `https://www.mawchain.com/waitlist/` redirects to `https://mawchain.com/waitlist/` (SETUP.md §5).
