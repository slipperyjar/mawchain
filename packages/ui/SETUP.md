# SETUP — @degen/ui (P07)

Storybook, the demo page and unit tests need no setup: `pnpm i` at the root and everything works.
Manual steps are only needed for browser checks (Playwright) and for OG images in Netlify Functions.

## 1. Browser for Playwright (axe, visual snapshots, LCP)

Once:

```bash
pnpm --filter @degen/ui exec playwright install chromium     # on Linux CI: install --with-deps chromium
```

If Chromium is already installed (for example in a container), you can skip the download and set its path in `PW_CHROMIUM_PATH`
(see `.env.example`): `export PW_CHROMIUM_PATH=/opt/pw-browsers/chromium`.

Run (each command builds Storybook and the demo first):

```bash
pnpm --filter @degen/ui test:a11y          # axe over all stories, WCAG 2.1 A/AA, including contrast
pnpm --filter @degen/ui test:lcp           # demo page: LCP < 1.5 s, no external requests, axe
pnpm --filter @degen/ui test:visual        # snapshots of stories tagged `visual`, 390×844
```

## 2. Visual baselines

- Baselines live in `e2e/__screenshots__/` and were taken in a Linux container on Chromium 1243 (Playwright 1.63).
  On macOS/Windows and on another Chromium build fonts are antialiased differently, so the comparison goes red.
  That is why visual snapshots **do not run** in CI (UNVERIFIED on CI), while axe and LCP do.
- Changed a component's look on purpose → `pnpm --filter @degen/ui test:visual:update`, review the PNG diff in the PR.
- Live stories (ticking prices, the trade feed) are tagged `!visual` and are left out of snapshots.
- The clock in tests is pinned to `NOW` from `fixtures/demo.ts`, so "3h ago" does not drift.

## 3. OG images in Netlify Functions

`renderOg()` reads fonts from `node_modules/@degen/ui/fonts/*.woff` at runtime. Add this to the app's `netlify.toml`:

```toml
[functions]
  included_files = ["node_modules/@degen/ui/fonts/*.woff"]
```

`@resvg/resvg-js` is a native module; Netlify installs the Linux binary by itself. Both points are **UNVERIFIED** until the first
deploy of an app with an OG function (P11/P12).

## 4. Rebranding

`pnpm rename --short <Name>` after editing `chain.json` runs `pnpm brand:build` by itself: the wordmark, `brand/*.svg`,
favicons, the default OG image and the X kit are rebuilt. Manual run: `pnpm brand:build`. To turn it off:
`pnpm rename … --no-brand`. Commit the generated files together with `chain.json`.

## Common problems

| Symptom                                    | What to do                                                                   |
| ------------------------------------------ | ---------------------------------------------------------------------------- |
| `Executable doesn't exist at …/chromium-…` | the browser is not downloaded: step 1 or `PW_CHROMIUM_PATH`                  |
| `ENOENT dist/storybook/index.json`         | run `pnpm --filter @degen/ui build` (the `test:*` scripts do it themselves)  |
| A visual test is red only for you          | a different OS or Chromium build, see step 2. Update baselines only on Linux |
| `Port 6006/6007/6106 is already in use`    | close the old Storybook, demo or Playwright run                              |
