/**
 * `degenUi()` — Vite plugin for apps using @degen/ui:
 * - preloads the two main faces (Barlow Semi Condensed 400, Chivo Mono 400) — P07 §1;
 * - sets `<html data-density>` for the first paint (03 §7) so there is no density flash.
 *
 * Usage: `plugins: [react(), tailwindcss(), degenUi({ density: 'dense' })]`.
 */
import type { Plugin } from 'vite';

export const PRELOAD_FONTS = [
  'barlow-semi-condensed-latin-400-normal',
  'chivo-mono-latin-400-normal',
] as const;

export interface DegenUiOptions {
  density?: 'dense' | 'comfort';
}

export function degenUi(opts: DegenUiOptions = {}): Plugin {
  const density = opts.density ?? 'comfort';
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
        return { html: withDensity, tags };
      },
    },
  };
}

function fontPath(stem: string): string {
  return new URL(`../../fonts/${stem}.woff2`, import.meta.url).pathname;
}

export { headersFor, securityHeaders } from './security-headers.ts';
export type { SecurityHeadersOptions } from './security-headers.ts';
