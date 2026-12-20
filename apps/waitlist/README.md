# @degen/waitlist — pre-launch site

The site people land on before launch: the network name, a waitlist that is a plain line (sign in with X,
get your spot, post your card) and animated pages about the chain and its products. It is one Cloudflare Worker: Workers Static
Assets serve the prerendered pages, the Worker answers `/api/*` (02 §3.3) and keeps the waitlist in D1.

The look is the MAW theme (03-design-system.md §11): every page sets `<html data-theme="maw">`, so the
`@degen/ui` tokens turn into cyan fluted glass, ink Geist type and the ripple mark. Site blocks live in
`src/styles/site.css` on those tokens only; the shared pieces (`GlassBackdrop`, `Title`, `Emblem`,
`PageHero`, `SectionHead`, `JoinBand`) are in `src/sections/common.tsx`, the home sections in
`src/sections/home.tsx`.

Port: `APP_PORTS.waitlist` (3013) from `@degen/config`. Public URL: `APP_URLS[env].waitlist`
(`https://waitlist.{DOMAIN}`), or any origin set in `SITE_URL` (Worker) and `WAITLIST_SITE_URL` (build),
for example the apex domain before the hub takes it over.

The name on every page is `brand.name` from `packages/config/chain.json` (now `MAW Chain`). To rename:
`pnpm rename --name "<Name>" --short <SHORT>` (it edits `chain.json`, runs `pnpm codegen` and the brand kit
build), regenerate the ADR-036 vectors with `pnpm --filter @degen/sdk vectors:adr036`, then rebuild and
redeploy.

## Routes

| Path                                                  | What                                                                                                                                                                                                                              |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                                                   | The ripple hero (a ring leaves the mark every second, the pointer and taps add more), the manifesto that lights up word by word on scroll, the two pillars (block conveyor, address anatomy), the app marquee, the roadmap teaser |
| `/waitlist/`                                          | The waitlist panel (Continue with X, your spot in line, the share card with your X picture and number: Post on X, Copy image, Save image, Share; launch-day email), how it works, FAQ. The X callback lands here                  |
| `/chain/`                                             | Block conveyor, address anatomy, a live Token Address grinder (the real SDK, in the browser), modules, the life of a coin on a scroll-drawn bonding curve, the stack, the spec sheet                                              |
| `/ecosystem/`                                         | App wall, one coin through the apps, every product by group with its host and milestone (hosts are text, not links, until the apps are live)                                                                                      |
| `/roadmap/`                                           | Twelve phases in four stages (Build, Network, Testnet, Mainnet) with their exit tests and the apps that go live in each; node runners and a validator testnet come before the public testnet                                      |
| `/privacy/`                                           | What is stored and why, cookies, self-service deletion (`#delete`)                                                                                                                                                                |
| `404.html`                                            | Served by the asset server for unknown paths                                                                                                                                                                                      |
| `/api/*`                                              | The Worker: `state`, `health`, `auth/x/start`, `auth/x/callback`, `auth/logout`, `me/avatar`, `me/email`, `me/delete` (02 §3.3)                                                                                                   |
| `/og.png`, `/robots.txt`, `/sitemap.xml`, `/_headers` | Written by `scripts/prerender.ts` (`_headers` carries the CSP and asset caching)                                                                                                                                                  |

## Run

```bash
pnpm --filter @degen/waitlist dev          # Vite on :3013 with /api served by the real Worker router on a local D1
pnpm --filter @degen/waitlist build        # testnet build + prerender into dist/
pnpm --filter @degen/waitlist build:local  # production bundle with local URLs
pnpm --filter @degen/waitlist preview      # the built site in workerd (wrangler dev), assets + Worker + local D1
pnpm --filter @degen/waitlist db:migrate   # apply migrations/ to the local D1 (dev applies them on first request too)
pnpm --filter @degen/waitlist deploy       # build + wrangler deploy (SETUP.md first)
```

Local secrets go in `.dev.vars` (copy `.dev.vars.example`). With `SESSION_SECRET` and `X_CLIENT_ID` set the
line is open; X sign-in itself needs a real X app whose callback is `http://localhost:3013/api/auth/x/callback`
(SETUP.md §3). Without them the panel shows "New sign-ups are paused" and `/api/health` lists what is missing.

## Env

Worker vars (`wrangler.jsonc` → `vars`) and secrets (`wrangler secret put`, `.dev.vars` locally):

| Name                 | Kind   | What                                                                                                  |
| -------------------- | ------ | ----------------------------------------------------------------------------------------------------- |
| `DEGEN_ENV`          | var    | `testnet` (default), `devnet` or `local`: picks `APP_URLS` for the default site origin                |
| `SITE_URL`           | var    | Public origin when it is not `APP_URLS[env].waitlist` (e.g. the apex). CSRF and the X callback use it |
| `WAITLIST_OPEN`      | var    | `0` pauses new sign-ups; people already in line keep working                                          |
| `X_CLIENT_ID`        | var    | OAuth 2.0 client id of the X app                                                                      |
| `TURNSTILE_SITE_KEY` | var    | Turnstile site key; set together with `TURNSTILE_SECRET` or sign-up stays closed                      |
| `SESSION_SECRET`     | secret | ≥ 32 random characters; signs the session and OAuth cookies and salts IP hashes                       |
| `X_CLIENT_SECRET`    | secret | X app client secret (confidential client); leave empty for a public PKCE client                       |
| `TURNSTILE_SECRET`   | secret | Turnstile secret key                                                                                  |

Build env: `WAITLIST_SITE_URL` sets the origin in canonical/OG tags, `robots.txt` and `sitemap.xml`
(`.env.example`). Nothing secret is ever bundled into the pages.

## How it works

- **The line.** One spot per X account, in sign-up order: spot = the number of entrants in good standing who
  signed up before you, plus one. There are no tasks, points, invites or leaderboard. Accounts held for review
  have no spot and do not count; deleting an account moves everyone behind it up by one.
- **The card.** The browser draws it on a 1200 × 675 canvas (`src/lib/card.ts`): the fluted glass, ripple rings
  around the X picture, the spot number, the handle and the site address. The picture comes from
  `GET /api/me/avatar`, a same-origin proxy of the caller's own X picture (only `pbs.twimg.com/profile_images/…`,
  images up to 1 MB), so the canvas is never tainted and the CSP stays `img-src 'self' data:`. X does not attach
  a picture from a link, so the panel offers Copy image, Save image and the system share sheet next to Post on X.
- **X sign-in** is OAuth 2.0 with PKCE. The access token reads `users/me` (with `profile_image_url`) once, is
  revoked at once and is never stored. Sessions are HMAC-signed HttpOnly cookies.
- **Abuse.** Origin + JSON content-type checks on every write (CSRF), per-IP (hashed) and per-entrant rate
  limits in D1, optional Turnstile before X sign-in, manual review and bans (SETUP.md §6).

## Tests

```bash
pnpm --filter @degen/waitlist test             # Worker API on a real D1 (workerd) + UI (jsdom)
pnpm --filter @degen/waitlist typecheck
pnpm --filter @degen/waitlist build:local && pnpm --filter @degen/waitlist test:lighthouse
```

- `test/worker/`: the API end to end through `getPlatformProxy` (real D1) with a fake X and Turnstile: PKCE
  and no stored token, forged/expired/denied callbacks, the removed task and leaderboard routes, line order,
  review/ban, deletion moving the line up, the X picture proxy (allowed hosts, type and size limits, headers),
  CSRF, rate limits, Turnstile (incl. half-configured and tokens solved on another hostname), sessions
  (sign-out ends every copy, a token names one X account, old-format tokens refused), email.
  `migration.test.ts` runs 0001 → 0002 → 0003 on a filled database and checks that everyone keeps their
  id and order.
- `test/ui/`: the waitlist panel against the SDK client with a fake fetch (sign-in, the preview card, old
  `?ref` links stripped, pause, spot and card, Post on X intent, review, email, escaping, retry), every prerendered page (footer disclaimer, no TESTNET strip and
  no testnet mention outside the roadmap, no points, tasks or leaderboard, no third-party brands or banned
  words, no dead links), meta, CSP, robots and sitemap, the roadmap order and the card text helpers.

## What to check by hand

1. On a phone in the X in-app browser: the title rise, the ring canvas on the home hero (a ring every second,
   a tap adds one, no jank while scrolling, it stops when scrolled away), the manifesto lighting up, the app
   marquee, the waitlist panel on `/waitlist/` at 390 px.
2. Glass readability on a real phone in sunlight and in dark mode of the OS (the site stays light on purpose).
3. A real X sign-in with your X app (callback URL, consent screen, the `?x=linked` toast), then the card shows
   your real X picture (UNVERIFIED against live X).
4. The card buttons on an iPhone and an Android phone: Share opens the share sheet with the picture, Copy image
   pastes into an X post, Save image downloads a PNG, Post on X opens the composer with the text.
5. Turnstile on the production domain (site key bound to the hostname).
6. `db:migrate:remote` (applies `0002_queue.sql` and `0003_session_epoch.sql`), then `wrangler deploy` with the D1 id and secrets from SETUP.md, then `GET /api/health` → `{ ok: true }`.
7. The custom domain and `SITE_URL` when the site runs on the apex.
