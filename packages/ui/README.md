# @degen/ui — MAW UI kit

Design tokens, fonts, app chrome, every shared component, app icons and the brand kit for all apps of the network
(block **P07**). The source of truth for the look is `docs/knowledge/03-design-system.md`; this package is its only
implementation. Apps never draw their own button, table or token chart.

The look is **MAW**: cyan fluted glass, ink type set in Geist and Geist Mono, pill controls and the two-triangle mark.
The glass palette is the default at `:root`. Dense, data-heavy pages can switch to the **ink** variant (deep ink
surfaces with a cyan accent) with `<html data-theme="ink">`, `degenUi({ theme: 'ink' })` or `<AppShell theme="ink">`.
Both themes re-map the same token names (`mud-*` surfaces, `bone-*` text, `chem` accent), so every component works in
both without new props.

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
// vite.config.ts — preloads Geist and Geist Mono and sets <html data-density> (and data-theme) for the first paint
import { degenUi } from '@degen/ui/vite';
export default defineConfig({
  plugins: [react(), tailwindcss(), degenUi({ density: 'dense', theme: 'ink' })],
});
```

Data comes in through props. Components never call the SDK themselves: the app passes `onQuote`, `onSubmit`,
`search(q, signal)`, `candles`, `trades` and so on (P07 §3). Money values are base-unit strings or `bigint`; Dec values
are strings (02 §1.1).

## Exports

| Import                                   | What                                                                                                                                                                                              |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@degen/ui`                              | everything below + components                                                                                                                                                                     |
| `@degen/ui/styles.css`                   | tokens (CSS variables), density, `@font-face`, base (`@layer base`), component styles (`@layer components`)                                                                                       |
| `@degen/ui/tailwind`                     | Tailwind v4 preset: `bg-mud-900`, `text-bone-dim`, `border-line`, `text-up`, `font-mono`, `p-card`, `h-ctl`, `rounded-card`, `tabular`, `mark`, `dense:` / `comfort:` variants                    |
| `@degen/ui/tokens`                       | `COLORS` (glass), `INK_COLORS`, `themeColors(theme)`, `TAG_COLORS`, `FONT_FAMILY`, `RADIUS`, `TYPE_SCALE`, `MOTION`, `DENSITY`, `MAW_COLORS`, `MAW_GLASS`, `withAlpha` for canvas / satori        |
| `@degen/ui/format`                       | `formatPrice` (subscript zeros `0.0₅4231`), `formatAmount`, `parseAmountInput`, `formatCompact`, `formatChange`, `formatTimeAgo`, `shortAddress`… — strings and BigInt, truncation toward zero    |
| `@degen/ui/links`                        | canonical cross-app links of 02 §8 (`links().pump.token(ta)`, `links().scan.tx(hash)`…), hosts from `@degen/config`                                                                               |
| `@degen/ui/insignia`, `…/insignia/<app>` | `<Insignia app="pump"/>`, `PumpInsignia`, `INSIGNIA`, `insigniaSvg()`                                                                                                                             |
| `@degen/ui/brand`                        | `<Mark/>`, `<MawRipple/>`, `<GlassBackdrop variant="hero\|page\|band"/>`, `<Wordmark/>`, `<Lockup/>`, `<CoinIcon/>`, `<TopoBackground/>`, `markSvg()`, `mawMarkSvg()`, `rippleSvg()`, `coinSvg()` |
| `@degen/ui/og`                           | `renderOg({ title, subtitle, insignia, stats, tag })` (app card on glass) and `renderMawOg({ title, subtitle, eyebrow, stats })` (brand card) → PNG bytes (satori + resvg); `OG_FONT_PROBE`       |
| `@degen/ui/vite`                         | `degenUi()` Vite plugin                                                                                                                                                                           |
| `@degen/ui/fonts/*`                      | the self-hosted font files                                                                                                                                                                        |

Components (all in Storybook): `AppShell`, `TopBar`, `AppSwitcher`, `CommandPalette`, `NetworkPill`, `TestnetBar`,
`Footer`, `MobileTabBar`, `Button`, `IconButton`, `Input`, `Textarea`, `Select`, `Switch`, `Checkbox`, `Tabs`,
`SegmentedControl`, `Tooltip`, `Popover`, `Modal`, `Sheet`, `Toaster` + `toast()`, `Skeleton`, `Badge`, `StencilLabel`, `Eyebrow`,
`LiveDot`, `GlassCard` (alias `NotchedCard`), `SectionHead`, `EmptyState`, `ErrorState`, `Amount`, `Price`, `Change`, `Compact`, `TimeAgo`, `MonoValue`,
`AddressLabel`, `TokenLabel`, `TokenAvatar`, `CopyButton`, `DataTable`, `Sparkline`, `CandleChart`, `ProgressBar`,
`DepthBar`, `HolderBars`, `TradeFeed`, `ConnectWalletModal`, `WalletButton`, `txToast`, `TxReview`, `TradePanel`,
`AmountInput`, `AddressInput`, `TokenHeader`, `OpenIn`, `RiskPanel`, `SoundToggle`, `BootSequence`. Hooks: `useTheme()`
(`'glass' | 'ink'`, follows `data-theme`), `useDensity()`.

## Commands

```bash
pnpm --filter @degen/ui dev            # Storybook on http://localhost:6006 (00 §6)
pnpm --filter @degen/ui demo           # demo token page on http://localhost:6007 (?theme=ink for the ink variant)
pnpm --filter @degen/ui build          # dist/demo + dist/storybook
pnpm --filter @degen/ui test           # Vitest + Testing Library (jsdom)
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

| Path                                     | What                                                                                           |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `src/styles/`                            | `tokens.css` + `theme-ink.css` (the only files with raw colours), fonts, base, Tailwind preset |
| `src/styles/components`                  | plain CSS per component family, `dg-` class prefix                                             |
| `src/components/`                        | React components                                                                               |
| `src/lib/`                               | decimal math, formatters, sanitizer, links, identicon, topo, sound, clipboard                  |
| `src/brand/`, `src/insignia/`, `src/og/` | brand marks, glass backdrop, app icon paths, OG renderer                                       |
| `src/stories/`                           | Storybook stories: every component in Comfort and Dense, plus Loading / Empty / Error          |
| `fixtures/demo.ts`                       | **DEMO** data for stories, the demo page and tests — never import it from an app               |
| `demo/`                                  | the fake token page (DEMO badge), built with the same Tailwind setup as apps                   |
| `e2e/`                                   | Playwright: `a11y`, `visual` (baselines in `e2e/__screenshots__/`), `lcp`                      |
| `scripts/`                               | `brand-build.tsx`, `fonts-sync.ts`, `serve-static.ts`                                          |
| `fonts/`                                 | Geist 400/500/600, Geist Mono 400/500 (latin, OFL)                                             |

## Rules the kit enforces

- Colours only from tokens: ESLint `degen/no-raw-color` (TS/JS) and `degen/css-no-raw-color` (CSS) in `apps/**` and
  `packages/ui/src/**`; `tokens.css`, `theme-ink.css` and their mirror `tokens.ts` are the only exceptions.
  `test/tokens.test.ts` keeps 03 §2 ↔ CSS ↔ `tokens.ts` in sync and checks WCAG AA contrast in both themes.
- No emoji in JSX (`degen/no-emoji-in-jsx`), no Chart.js / Recharts imports.
- User text is untrusted: `TokenLabel`, `TokenHeader`, `AddressLabel`, `TradeFeed`, `renderOg` run it through
  `cleanText` (control, bidi and zero-width characters removed); links go through `safeHttpUrl` (http/https only).
- Numbers: money stays in base-unit strings or `bigint`; display rounding truncates toward zero; floats only at the
  chart / CSS boundary.
- Honesty: `TestnetBar` («Tokens have no value»), `Footer` («Testnet. Not financial advice.»), USD only with `SIM`.
