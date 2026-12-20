# Degen Screener — setup

Manual steps to put the screener on Netlify. The app has no secrets: every value below is public configuration.

## 1. Create the site

1. Netlify → Add new site → Import an existing project → pick `slipperyjar/mawchain`.
2. Build settings (also in `apps/screener/netlify.toml`, which wins over the UI):
   - Base directory: `apps/screener`
   - Build command: `pnpm --filter @degen/screener... build` (builds the workspace packages it depends on first)
   - Publish directory: `apps/screener/dist`
   - Functions directory: `apps/screener/netlify/functions` (edge functions: `apps/screener/netlify/edge-functions`)
3. Node 22 is pinned by `NODE_VERSION` in `netlify.toml`; pnpm comes from `packageManager` in the root
   `package.json` (Netlify reads it through Corepack).

## 2. Environment variables

| Variable       | Where                       | Value                                                             |
| -------------- | --------------------------- | ----------------------------------------------------------------- |
| `DEGEN_ENV`    | Functions and edge function | `testnet` (set in `netlify.toml`); `devnet` for a devnet site     |
| `OG_FONTS_DIR` | Functions, optional         | only if the OG function cannot find `packages/ui/fonts/` (see §4) |

The SPA itself takes the network from the Vite build mode: `vite build` is testnet. For a devnet site change the
build command to `pnpm --filter @degen/screener... exec vite build --mode devnet` and set `DEGEN_ENV=devnet`.

## 3. Domain

Point `screener.{DOMAIN}` (the value of `brand.domain` in `packages/config/chain.json`) at the site: Netlify →
Domain management → Add a domain, then a `CNAME` to the Netlify subdomain at your DNS provider. Netlify issues the
TLS certificate. The API already allows `https://*.{DOMAIN}` origins (02 §1.8), so sign-in and WS work once the
domain is live; a preview URL (`*.netlify.app`) needs that origin added to the API's `ALLOWED_ORIGINS`.

## 4. Check after the first deploy

1. `https://screener.{DOMAIN}/` shows the table, the TESTNET strip and the LIVE dot.
2. `curl -sI https://screener.{DOMAIN}/embed/<ta> | grep -i content-security` shows `frame-ancestors *`, and
   `curl -sI https://screener.{DOMAIN}/t/<ta>` shows `frame-ancestors 'none'`.
3. `curl -sI https://screener.{DOMAIN}/og/<ta>.png` answers `200` with `content-type: image/png`. A `302` to
   `/og-default.png` means the function failed: open Functions → `og` → logs. If the log says a font file is missing,
   set `OG_FONTS_DIR` to the directory that holds `chivo-mono-latin-400-normal.woff` inside the function bundle; if
   it says `@resvg/resvg-js` cannot load its binding, check that `external_node_modules` in `netlify.toml` still
   lists it.
4. `curl -s https://screener.{DOMAIN}/t/<ta> | grep 'og:image'` shows the token's tags (edge function
   `token-meta`). Paste a token link into a post composer on X to see the card.

Record the results in `docs/knowledge/04-roadmap.md` (P12 row) and drop the matching `UNVERIFIED` items in the
README.
