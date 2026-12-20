# SETUP — Degen Wallet web (P08)

Manual steps to publish `wallet.{DOMAIN}`. Nothing here needs secrets.

## 1. Netlify site

1. New site from Git → this repository. Netlify reads `apps/wallet-web/netlify.toml`:
   - base `/`, build command `pnpm --filter @degen/wallet-web build`, publish `apps/wallet-web/dist`;
   - Node from `.nvmrc`; pnpm from `packageManager` in the root `package.json`.
2. Do not add environment variables: the app has none. For a devnet site change the build command to
   `pnpm --filter @degen/wallet-web build:devnet`.
3. Domain: `wallet.{DOMAIN}` (the `wallet` app of `@degen/config`). The SDK's `connectWallet('degen-web')` opens
   `appUrl('wallet')`, so the domain must match `chain.json`.

## 2. Check after deploy

```bash
curl -sI https://wallet.{DOMAIN}/ | grep -iE 'content-security-policy|x-frame-options|permissions-policy|cross-origin-opener'
curl -s  https://wallet.{DOMAIN}/connect?origin=https://example.org | grep -c '<div id="root">'
```

- The CSP has `script-src 'self'` and `frame-ancestors 'none'`; `X-Frame-Options: DENY`.
- `/connect` and `/send` serve the SPA (the redirect rule), not a 404.
- Open the site on a phone (mobile Safari, Chrome, the X in-app browser): onboarding shows the browser wallet warning,
  QR scanning asks for the camera.

## 3. After `pnpm rename` (freeze list, 04 §4)

The domain, prefix and denom are compiled in. Rebuild and redeploy after any `chain.json` change, and keep the old
domain redirecting until dApps move to the new one.
