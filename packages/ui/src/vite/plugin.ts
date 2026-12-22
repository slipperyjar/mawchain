/**
 * `degenUi()` — Vite plugin for apps using @degen/ui:
 * - preloads the two main faces (Geist 400, Geist Mono 400) — 03 §3;
 * - sets `<html data-density>` (03 §7) and, for the ink variant, `<html data-theme="ink">` (03 §2.3)
 *   for the first paint, so there is no density or theme flash.
 *
 * Usage: `plugins: [react(), tailwindcss(), degenUi({ density: 'dense', theme: 'ink' })]`.
 */
import type { Plugin } from 'vite';

export const PRELOAD_FONTS = [
  'geist-sans-latin-400-normal',
  'geist-mono-latin-400-normal',
] as const;

export interface DegenUiOptions {
  density?: 'dense' | 'comfort';
  /** `glass` (default, the cyan field) or `ink` (the dark variant) */
  theme?: 'glass' | 'ink';
}

export function degenUi(opts: DegenUiOptions = {}): Plugin {
  const density = opts.density ?? 'comfort';
  const theme = opts.theme ?? 'glass';
  let devBase = '/';
  return {
    name: 'degen-ui',
    configResolved(cfg) {
      devBase = cfg.base;
    },
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const tags: Array<{
          tag: string;
          attrs: Record<string, string | boolean>;
          injectTo: 'head';
        }> = [];
        for (const stem of PRELOAD_FONTS) {
          let href: string | null = null;
          if (ctx.bundle) {
            const asset = Object.values(ctx.bundle).find(
              (o) =>
                o.type === 'asset' && o.fileName.includes(stem) && o.fileName.endsWith('.woff2'),
            );
            href = asset ? `${devBase}${asset.fileName}` : null;
          } else if (ctx.server) {
            href = `${devBase}@fs${fontPath(stem)}`;
          }
          if (href) {
            tags.push({
              tag: 'link',
              attrs: { rel: 'preload', as: 'font', type: 'font/woff2', href, crossorigin: true },
              injectTo: 'head',
            });
          }
        }
        const withDensity = /<html[^>]*data-density=/.test(html)
          ? html
          : html.replace(/<html(\s|>)/, `<html data-density="${density}"$1`);
        const withTheme =
          theme === 'ink' && !/<html[^>]*data-theme=/.test(withDensity)
            ? withDensity.replace(/<html(\s|>)/, '<html data-theme="ink"$1')
            : withDensity;
        return { html: withTheme, tags };
      },
    },
  };
}

function fontPath(stem: string): string {
  return new URL(`../../fonts/${stem}.woff2`, import.meta.url).pathname;
}

export { headersFor, securityHeaders } from './security-headers.ts';
export type { SecurityHeadersOptions } from './security-headers.ts';
