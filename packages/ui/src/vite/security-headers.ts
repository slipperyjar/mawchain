/**
 * `securityHeaders(app)` — Vite build plugin that writes the Netlify `_headers` of an app (P19,
 * finding 001): the app's Content-Security-Policy from `@degen/config/headers` for the build's
 * network (`--mode`), anti-framing and the hardening headers. Inline scripts of the built HTML are
 * hashed into `script-src`; an inline event handler or a `javascript:` URL fails the build, because
 * the policy would block it in the browser.
 *
 * Usage: `plugins: [react(), tailwindcss(), degenUi(), securityHeaders('swap')]`.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin, ResolvedConfig } from 'vite';
import { envForMode, type AppName } from '@degen/config';
import {
  blockedInlineCode,
  inlineScriptHashes,
  renderNetlifyHeaders,
  securityHeaderRules,
} from '@degen/config/headers';

export interface SecurityHeadersOptions {
  /** Allow WebAssembly compilation (`'wasm-unsafe-eval'`). */
  wasm?: boolean;
}

/** `_headers` text for a set of built HTML documents. Exported for tests. */
export function headersFor(
  app: AppName,
  mode: string,
  html: ReadonlyArray<{ file: string; source: string }>,
  opts: SecurityHeadersOptions = {},
): string {
  const hashes: string[] = [];
  for (const { file, source } of html) {
    const blocked = blockedInlineCode(source);
    if (blocked.length) {
      throw new Error(
        `${file}: ${blocked.join(', ')} would be blocked by the Content-Security-Policy (P19)`,
      );
    }
    hashes.push(...inlineScriptHashes(source));
  }
  const rules = securityHeaderRules(app, envForMode(mode), {
    scriptHashes: [...new Set(hashes)].sort(),
    wasm: opts.wasm,
  });
  return renderNetlifyHeaders(rules, '@degen/ui/vite securityHeaders()');
}

export function securityHeaders(app: AppName, opts: SecurityHeadersOptions = {}): Plugin {
  let config: ResolvedConfig | null = null;
  return {
    name: 'degen-security-headers',
    apply: 'build',
    enforce: 'post',
    configResolved(c) {
      config = c;
    },
    writeBundle(_options, bundle) {
      // The SSR build of the hub has no HTML; only client builds get a `_headers`.
      if (!config || config.build.ssr) return;
      const html = Object.values(bundle)
        .filter((o) => o.type === 'asset' && o.fileName.endsWith('.html'))
        .map((o) => ({
          file: o.fileName,
          source:
            o.type === 'asset'
              ? typeof o.source === 'string'
                ? o.source
                : new TextDecoder().decode(o.source)
              : '',
        }));
      if (html.length === 0) return;
      const outDir = join(config.root, config.build.outDir);
      writeFileSync(join(outDir, '_headers'), headersFor(app, config.mode, html, opts));
    },
  };
}
