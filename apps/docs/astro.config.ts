// Docs (P16 §2): Astro Starlight in the MAW look (03): the glass field in Starlight's light theme,
// the ink variant in its dark theme. Network values come from @degen/config for DEGEN_ENV (default
// testnet) and are substituted into every page.
import { satteri } from '@astrojs/markdown-satteri';
import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';
import starlightLinksValidator from 'starlight-links-validator';
import starlightOpenAPI, { createOpenAPISidebarGroup } from 'starlight-openapi';
import { APP_PORTS, APP_URLS, BRAND } from '@degen/config';
import { COLORS } from '@degen/ui/tokens';
import { configValues, docsEnv } from './src/lib/cfg.ts';
import { cfgPlugin } from './src/lib/cfg-plugin.ts';

const env = docsEnv();
const values = configValues(env);
const restReference = createOpenAPISidebarGroup();

export default defineConfig({
  site: APP_URLS[env].docs,
  trailingSlash: 'always',
  server: { port: APP_PORTS.docs },
  markdown: {
    processor: satteri({ mdastPlugins: [cfgPlugin(values)] }),
  },
  vite: {
    define: { __DOCS_ENV__: JSON.stringify(env) },
    server: { strictPort: true },
  },
  integrations: [
    starlight({
      title: `${BRAND.short} Docs`,
      description: `Docs of ${BRAND.name}: wallets, apps, SDK, API and validators. Testnet: tokens have no value.`,
      favicon: '/favicon.svg',
      head: [
        { tag: 'link', attrs: { rel: 'icon', href: '/favicon.ico', sizes: '32x32' } },
        { tag: 'link', attrs: { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' } },
        { tag: 'meta', attrs: { name: 'theme-color', content: COLORS['mud-950'] } },
        {
          tag: 'meta',
          attrs: { property: 'og:image', content: `${APP_URLS[env].hub}/og-default.png` },
        },
        { tag: 'meta', attrs: { name: 'twitter:card', content: 'summary_large_image' } },
      ],
      customCss: [
        '@degen/ui/fonts.css',
        '@degen/ui/tokens.css',
        '@degen/ui/theme-ink.css',
        './src/styles/theme.css',
      ],
      components: {
        Header: './src/components/Header.astro',
        SiteTitle: './src/components/SiteTitle.astro',
        Footer: './src/components/Footer.astro',
      },
      expressiveCode: {
        themes: ['github-dark-default'],
        // One dark theme: code is an ink panel on glass and on ink alike (03 §4).
        styleOverrides: {
          borderRadius: '12px',
          borderColor: 'var(--line)',
          codeBackground: 'var(--dg-code-bg)',
          codeFontFamily: 'var(--font-mono)',
          uiFontFamily: 'var(--font-ui)',
          frames: { shadowColor: 'transparent' },
        },
      },
      lastUpdated: false,
      credits: false,
      plugins: [
        starlightOpenAPI([
          {
            base: 'developers/api/reference',
            schema: './src/generated/openapi.json',
            sidebar: {
              label: 'REST reference',
              group: restReference,
              operations: { badges: true },
            },
          },
        ]),
        starlightLinksValidator({
          errorOnRelativeLinks: false,
          errorOnLocalLinks: env !== 'local',
          // Typedoc HTML is a static folder in public/; the REST reference pages are injected by
          // starlight-openapi. Neither is a content page the validator knows; check-dist covers them.
          exclude: [
            '/reference/sdk/',
            '/reference/sdk/**',
            '/developers/api/reference/',
            '/developers/api/reference/**',
          ],
        }),
      ],
      sidebar: [
        {
          label: 'Start',
          items: [
            { label: 'What this network is', slug: 'start' },
            'start/addresses',
            'start/wallet',
            'start/faucet',
            'start/first-steps',
          ],
        },
        {
          label: 'Products',
          items: [
            'products/pump',
            'products/swap',
            'products/terminal',
            'products/screener',
            'products/market',
            'products/bridge',
            'products/names',
          ],
        },
        {
          label: 'Developers',
          items: [
            'developers/endpoints',
            'developers/sdk',
            {
              label: 'SDK reference (Typedoc)',
              link: '/reference/sdk/',
              attrs: { 'data-external': 'typedoc' },
            },
            'developers/api',
            restReference,
            'developers/websocket',
            'developers/events',
            'developers/memo',
            'developers/transactions',
            'developers/provider',
            'developers/add-network',
          ],
        },
        {
          label: 'Validators',
          items: [
            'validators/run-a-validator',
            'validators/state-sync',
            { label: 'Keep it running', link: '/validators/run-a-validator/#4-keep-it-running' },
            {
              label: 'Double signing',
              link: '/validators/run-a-validator/#5-double-signing-never-run-one-key-twice',
            },
            'validators/upgrades',
          ],
        },
        {
          label: 'Testnet',
          items: ['testnet/campaign', 'testnet/limits', 'testnet/faq'],
        },
      ],
    }),
  ],
});
