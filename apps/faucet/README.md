# @degen/faucet — Degen Faucet (UI)

Test DEGEN for the testnet (block **P09**), on one screen: wallet or pasted address → ADR-036 sign-in
→ link X → captcha and claim, with the claim followed `queued → sent → confirmed` and a link to Scan.
Test DEGEN has no value. The service behind it is `services/faucet` (limits, queue, payouts).

Local port: `APP_PORTS.faucet` = **3009** (`docs/knowledge/00-overview.md` §6).

## Run

```bash
pnpm i
pnpm dev:stack                              # localnet: degend + postgres + redis + indexer + api
# faucet service with simulated X (services/faucet/SETUP.md §7)
pnpm --filter @degen/faucet dev             # http://localhost:3009 (open localhost, not 127.0.0.1)
pnpm --filter @degen/faucet build           # production mode = testnet; DEGEN_ENV=devnet for devnet
```

In dev, Vite proxies `/api` to the faucet service (`FAUCET_DEV_URL`, default `http://127.0.0.1:8090`)
and `/v1` to the indexer API, so the session cookie from sign-in is first-party for both.

## Screen

| Step       | What                                                                                                                                                                                                      |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Wallet  | Connect a wallet (Degen Wallet, Keplr, Leap) or paste an address; `?address=` (from `links().faucet(addr)`) pre-fills it. A pasted address still needs its own session                                    |
| 2. Sign in | ADR-036 through `useSession` (the API cookie covers every subdomain). Says so when the session belongs to another address                                                                                 |
| 3. Link X  | `GET /v1/auth/x/start?return=<this page>`; the `?x=` result comes back in plain words and is removed from the URL. Shows the handle, "simulated on localnet" with `FAUCET_MOCK_X`, or "X account too new" |
| 4. Claim   | Payout from `GET /api/me` (server-decided, bonus badge), Turnstile when the service has a site key, then the progress and the Scan link; after success: Deploy a coin, Swap, Explore                      |

Above the steps: faucet balance, payout, bonus, queue (`GET /api/status`, every 15 s) and a banner when
the faucet is dry, paused or not configured. Every refusal (02 §3.1 `FaucetDenyReason`) has its own
sentence; a cooldown or an hourly limit shows a live timer.

## How it works

- The app only sends the intent `{address, turnstileToken}`; the amount, bonus and limits are the
  service's decision.
- The faucet client (`DegenFaucet` of the SDK) always calls `/api` on the app's own origin: the Vite
  proxy in dev, the Netlify proxy in production (`tools/redirects.ts` writes `dist/_redirects` from
  `FAUCET_SERVICE_URL`; the build fails on Netlify without it and refuses anything but a bare https
  origin).
- Turnstile tokens are single-use: the widget resets after every attempt.
- The app sends no transactions and keeps no keys; the wallet signs only the sign-in message.

## Deploy

Netlify, base directory `apps/faucet`, env `DEGEN_ENV` and `FAUCET_SERVICE_URL`. Steps, the cookie
check and the error table: [services/faucet/SETUP.md](../../services/faucet/SETUP.md) §6.

## Tests

```bash
pnpm --filter @degen/faucet test       # vitest
pnpm --filter @degen/faucet typecheck
```

- `page`: the real providers over an in-memory API, chain REST and faucet service: first visit,
  sign-in, X step, a full claim with the captcha token to `confirmed` and the next links, cooldown
  timer, dry faucet, X too new, pasted address, refused claim with retry time and captcha reset,
  `?x=` result.
- `words`, `launch`, `redirects`: refusal texts, URL parameters, the X return URL, the Netlify proxy
  file and its validation.

## What to check by hand

1. Localnet with `FAUCET_MOCK_X=1`: connect, sign in, claim; the progress reaches `confirmed`, the
   Scan link opens the MultiSend, the wallet balance grows by the payout.
2. Claim again: the cooldown timer shows and the button stays off.
3. Paste another address without its wallet: step 2 asks for that wallet.
4. With Cloudflare's test site key the widget shows and the claim passes; with the "always fails"
   test key the claim says the captcha failed and the widget resets.
5. Stop the service's balance top-up until it is dry: the banner says "Faucet is dry — try later."
6. On a phone (in-app browser of X): the four steps fit without horizontal scroll, the wallet
   picker opens, Link X comes back to the page.
7. After deploy: `curl -s https://faucet.<DOMAIN>/api/status` returns JSON, and after sign-in
   step 4 shows the payout (the cookie made it through the proxy).
