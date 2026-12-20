/**
 * Sätteri mdast plugin (Astro 7's Markdown processor): replaces `{{key}}` placeholders from
 * `configValues()` in text, inline code, code blocks and link targets of `.md` and `.mdx` pages.
 * MDX prose cannot hold `{{…}}` (it is a JS expression there); MDX pages use `<Cfg k="…" />`.
 */
import { fileURLToPath } from 'node:url';
import type { MdastPluginDefinition } from 'satteri';
import { substitute } from './cfg.ts';

export function cfgPlugin(values: Record<string, string>): MdastPluginDefinition {
  const where = (url: URL | undefined) => (url ? fileURLToPath(url) : '');
  return {
    name: 'degen-config-values',
    text(node, ctx) {
      const v = substitute(node.value, values, where(ctx.fileURL));
      if (v !== node.value) ctx.setField(node, 'value', v);
    },
    inlineCode(node, ctx) {
      const v = substitute(node.value, values, where(ctx.fileURL));
      if (v !== node.value) ctx.setField(node, 'value', v);
    },
    code(node, ctx) {
      const v = substitute(node.value, values, where(ctx.fileURL));
      if (v !== node.value) ctx.setField(node, 'value', v);
    },
    link(node, ctx) {
      const v = substitute(decodeURI(node.url), values, where(ctx.fileURL));
      if (v !== decodeURI(node.url)) ctx.setField(node, 'url', v);
    },
  };
}
