# @degen/ui — UI kit «Trench Ops»

Design tokens, fonts, app chrome, every shared component, app insignia and the brand kit for all apps of the
network (block **P07**). The source of truth for the look is `docs/knowledge/03-design-system.md`; this package is its
only implementation. Apps never draw their own button, table or token chart.

Two themes ship in one stylesheet. «Trench Ops» (03 §1–§10) is the default. The **MAW** theme (03 §11: cyan fluted
glass, ink Geist type, the two-triangle mark in white ripples) turns on per page with `<html data-theme="maw">`: it
re-maps the same token names (`theme-maw.css`) and reshapes chrome and cards (`components/theme-maw.css`), so every
component works in both without new props. Today only the pre-launch site uses it.

## Use it in an app

```ts
// main.tsx — once per app
import '@degen/ui/styles.css';
import { AppShell, TokenHeader, TradePanel, CandleChart } from '@degen/ui';
```

```css
/* app.css — Tailwind v4 + the token preset (no default palette, no arbitrary hex) */
@import 'tailwindcss';
@import '@degen/ui/tailwind';
```

```ts
// vite.config.ts — preloads the two main faces and sets <html data-density> for the first paint
import { degenUi } from '@degen/ui/vite';
export default defineConfig({ plugins: [react(), tailwindcss(), degenUi({ density: 'dense' })] });
```

Data comes in through props. Components never call the SDK themselves: the app passes `onQuote`, `onSubmit`,
`search(q, signal)`, `candles`, `trades` and so on (P07 §3). Money values are base-unit strings or `bigint`; Dec values
are strings (02 §1.1).

## Exports

| Import                                   | What                                                                                                                                                                                           |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@degen/ui`                              | everything below + components                                                                                                                                                                  |
| `@degen/ui/styles.css`                   | tokens (CSS variables), density, `@font-face`, base (`@layer base`), component styles (`@layer components`)                                                                                    |
| `@degen/ui/tailwind`                     | Tailwind v4 preset: `bg-mud-900`, `text-bone-dim`, `border-line`, `text-up`, `font-mono`, `p-card`, `h-ctl`, `notch`, `tabular`, `mark`, `dense:` / `comfort:` variants                        |
| `@degen/ui/tokens`                       | `COLORS`, `TAG_COLORS`, `FONT_FAMILY`, `TYPE_SCALE`, `MOTION`, `DENSITY`; MAW: `MAW_COLORS`, `MAW_GLASS`, `MAW_FONT_FAMILY` for canvas / satori                                                |
| `@degen/ui/format`                       | `formatPrice` (subscript zeros `0.0₅4231`), `formatAmount`, `parseAmountInput`, `formatCompact`, `formatChange`, `formatTimeAgo`, `shortAddress`… — strings and BigInt, truncation toward zero |
| `@degen/ui/links`                        | canonical cross-app links of 02 §8 (`links().pump.token(ta)`, `links().scan.tx(hash)`…), hosts from `@degen/config`                                                                            |
| `@degen/ui/insignia`, `…/insignia/<app>` | `<Insignia app="pump"/>`, `PumpInsignia`, `INSIGNIA`, `insigniaSvg()`                                                                                                                          |
| `@degen/ui/brand`                        | `<Mark/>`, `<MawRipple/>`, `<Wordmark/>`, `<Lockup/>`, `<CoinIcon/>`, `<TopoBackground/>`, `markSvg()`, `mawMarkSvg()`, `rippleSvg()`, `coinSvg()`                                             |
| `@degen/ui/og`                           | `renderOg({ title, subtitle, insignia, stats, tag })` (Trench Ops) and `renderMawOg({ title, subtitle, eyebrow, stats })` (MAW) → PNG bytes (satori + resvg)                                   |
| `@degen/ui/vite`                         | `degenUi()` Vite plugin                                                                                                                                                                        |
| `@degen/ui/fonts/*`                      | the self-hosted font files                                                                                                                                                                     |

Components (all in Storybook): `AppShell`, `TopBar`, `AppSwitcher`, `CommandPalette`, `NetworkPill`, `TestnetBar`,
`Footer`, `MobileTabBar`, `Button`, `IconButton`, `Input`, `Textarea`, `Select`, `Switch`, `Checkbox`, `Tabs`,
`SegmentedControl`, `Tooltip`, `Popover`, `Modal`, `Sheet`, `Toaster` + `toast()`, `Skeleton`, `Badge`, `StencilLabel`, `Eyebrow`,
`LiveDot`, `NotchedCard`, `EmptyState`, `ErrorState`, `Amount`, `Price`, `Change`, `Compact`, `TimeAgo`, `MonoValue`,
`AddressLabel`, `TokenLabel`, `TokenAvatar`, `CopyButton`, `DataTable`, `Sparkline`, `CandleChart`, `ProgressBar`,
`DepthBar`, `HolderBars`, `TradeFeed`, `ConnectWalletModal`, `WalletButton`, `txToast`, `TxReview`, `TradePanel`,
`AmountInput`, `TokenHeader`, `OpenIn`, `RiskPanel`, `SoundToggle`, `BootSequence`.

## Commands

```bash
pnpm --filter @degen/ui dev            # Storybook on http://localhost:6006 (00 §6)
pnpm --filter @degen/ui demo           # demo token page on http://localhost:6007
pnpm --filter @degen/ui build          # dist/demo + dist/storybook
pnpm --filter @degen/ui test           # Vitest + Testing Library (jsdom), 80 tests
pnpm --filter @degen/ui typecheck
pnpm --filter @degen/ui test:a11y      # axe (WCAG 2.1 AA) over every story — needs `build` first
pnpm --filter @degen/ui test:visual    # screenshots of stories tagged `visual`, 390×844
pnpm --filter @degen/ui test:visual:update
pnpm --filter @degen/ui test:lcp       # demo page: LCP < 1.5 s, no external requests, axe
pnpm brand:build                       # rebuild wordmark + brand/ + brand/export/ (runs after `pnpm rename`)
pnpm --filter @degen/ui fonts:sync     # copy font files from @fontsource into fonts/
```

Playwright needs Chromium: `pnpm --filter @degen/ui exec playwright install chromium`, or point
`PW_CHROMIUM_PATH` at an existing binary (see `.env.example`). Details in `SETUP.md`.

## Env

None at runtime. `PW_CHROMIUM_PATH` (optional) is for the Playwright suites only.

## Layout

| Path                                     | What                                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------------------- |
| `src/styles/`                            | `tokens.css` (the only file with raw colours), density, fonts, base, Tailwind preset  |
| `src/styles/components`                  | plain CSS per component family, `dg-` class prefix                                    |
| `src/components/`                        | React components                                                                      |
| `src/lib/`                               | decimal math, formatters, sanitizer, links, identicon, topo, sound, clipboard         |
| `src/brand/`, `src/insignia/`, `src/og/` | brand marks, insignia paths, OG renderer                                              |
| `src/stories/`                           | Storybook stories: every component in Comfort and Dense, plus Loading / Empty / Error |
| `fixtures/demo.ts`                       | **DEMO** data for stories, the demo page and tests — never import it from an app      |
| `demo/`                                  | the fake token page (DEMO badge), built with the same Tailwind setup as apps          |
| `e2e/`                                   | Playwright: `a11y`, `visual` (baselines in `e2e/__screenshots__/`), `lcp`             |
| `scripts/`                               | `brand-build.tsx`, `fonts-sync.ts`, `serve-static.ts`                                 |
| `fonts/`                                 | Saira Stencil One, Barlow Semi Condensed 400–700, Chivo Mono 400/500 (latin, OFL)     |

## Rules the kit enforces

- Colours only from tokens: ESLint `degen/no-raw-color` (TS/JS) and `degen/css-no-raw-color` (CSS) in `apps/**` and
  `packages/ui/src/**`; `tokens.css` and its mirror `tokens.ts` are the only exceptions. `test/brand.test.ts` keeps
  `tokens.css` ↔ `tokens.ts` ↔ 03 §2 in sync.
- No emoji in JSX (`degen/no-emoji-in-jsx`), no Chart.js / Recharts imports.
- User text is untrusted: `TokenLabel`, `TokenHeader`, `AddressLabel`, `TradeFeed`, `renderOg` run it through
  `cleanText` (control, bidi and zero-width characters removed); links go through `safeHttpUrl` (http/https only).
- Numbers: money stays in base-unit strings or `bigint`; display rounding truncates toward zero; floats only at the
  chart / CSS boundary.
- Honesty: `TestnetBar` («Tokens have no value»), `Footer` («Testnet. Not financial advice.»), USD only with `SIM`.
