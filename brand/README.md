# brand/ — MAW brand kit (P07)

Everything here is **generated** by `pnpm brand:build` (`packages/ui/scripts/brand-build.tsx`) from code in
`@degen/ui` and `packages/config/chain.json`. Do not edit the files by hand: change the source and rebuild.
`pnpm rename` runs the build automatically, so a rebrand updates the wordmark, icons and cards in one go.

| File                                                                                                             | What                                                                       | Source                     |
| ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | -------------------------- |
| `mark.svg`, `mark-tile.svg`                                                                                      | the MAW mark: two overlapping triangles in ink; tile = on the page cyan    | `src/brand/maw-mark.ts`    |
| `mark-ripple.svg`                                                                                                | the mark inside white rings that follow its outline, on cyan               | `src/brand/maw-mark.ts`    |
| `wordmark.svg`                                                                                                   | outlines of `brand.short` set in Geist 600                                 | `chain.json → brand.short` |
| `lockup.svg`                                                                                                     | mark + wordmark                                                            |                            |
| `coin.svg`                                                                                                       | native coin glyph: a rim with the mark inside (mono)                       | `src/brand/coin.ts`        |
| `insignia/<app>.svg`                                                                                             | 15 app icons: line glyphs on a 24 px grid, 1.5 px round stroke, accent dot | `src/insignia/paths.ts`    |
| `export/favicon.svg`, `favicon.ico` (16/32/48), `favicon-16.png`, `favicon-32.png`                               | favicon set                                                                | mark                       |
| `export/apple-touch-icon.png` (180), `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `site.webmanifest` | PWA / home-screen icons                                                    | mark tile                  |
| `export/og-default.png`                                                                                          | default OG card 1200×630: fluted glass, the rippled mark, ink type         | `src/og/maw.tsx`           |
| `export/x-avatar.png`                                                                                            | X avatar 400×400: the mark in its ripple on cyan                           | `src/og/maw.tsx`           |
| `export/x-header.png`                                                                                            | X header 1500×500 @2x (3000×1000): fluted cyan glass, light on the right   | `src/og/maw.tsx`           |
| `export/topo.svg`                                                                                                | procedural contour background (seeded simplex noise), white strokes        | `src/lib/topo.ts`          |

Colours come from `@degen/ui/tokens` (03 §2). The name and short name come from `chain.json`.

Apps serve `export/` as static files (favicon, manifest, OG fallback). Storybook serves it under `/brand`.
