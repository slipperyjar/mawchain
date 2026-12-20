# brand/ — Degen brand kit (P07)

Everything here is **generated** by `pnpm brand:build` (`packages/ui/scripts/brand-build.tsx`) from code in
`@degen/ui` and `packages/config/chain.json`. Do not edit the files by hand: change the source and rebuild.
`pnpm rename` runs the build automatically, so a rebrand updates the wordmark, icons and cards in one go.

| File                                                                                                             | What                                                                             | Source                     |
| ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | -------------------------- |
| `mark.svg`, `mark-tile.svg`                                                                                      | trench chevron with the chem dot; tile = on `--mud-950` with padding             | `src/brand/mark.ts`        |
| `wordmark.svg`                                                                                                   | stencil outlines of `brand.short` (Saira Stencil One, uppercase, tracking .04em) | `chain.json → brand.short` |
| `lockup.svg`                                                                                                     | mark + wordmark                                                                  |                            |
| `coin.svg`                                                                                                       | DEGEN coin glyph (mono)                                                          | `src/brand/coin.ts`        |
| `insignia/<app>.svg`                                                                                             | 14 app insignia: 24px grid, 1.5px stroke, chem dot (03 §4)                       | `src/insignia/paths.ts`    |
| `export/favicon.svg`, `favicon.ico` (16/32/48), `favicon-16.png`, `favicon-32.png`                               | favicon set                                                                      | mark                       |
| `export/apple-touch-icon.png` (180), `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `site.webmanifest` | PWA / home-screen icons                                                          | mark tile                  |
| `export/og-default.png`                                                                                          | default OG card 1200×630 (same template as `renderOg`)                           | `src/og/template.tsx`      |
| `export/x-avatar.png`                                                                                            | X avatar 400×400                                                                 | mark                       |
| `export/x-header.png`                                                                                            | X header 1500×500 @2x (3000×1000)                                                | wordmark + topo            |
| `export/topo.svg`                                                                                                | procedural topographic background (seeded simplex noise)                         | `src/lib/topo.ts`          |

Colours come from `@degen/ui/tokens` (03 §2). The name and short name come from `chain.json`; the working name
`degen` is a placeholder until the freeze list of `docs/knowledge/04-roadmap.md §4` is done.

Apps serve `export/` as static files (favicon, manifest, OG fallback). Storybook serves it under `/brand`.
