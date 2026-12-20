import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { configValues } from '../src/lib/cfg';

const root = fileURLToPath(new URL('../src/content/docs/', import.meta.url));
const GENERATED = new Set(['validators/run-a-validator.md']);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.mdx?$/.test(p)) out.push(p);
  }
  return out;
}
const pages = walk(root)
  .map((p) => ({ rel: relative(root, p), text: readFileSync(p, 'utf8') }))
  .filter((p) => !GENERATED.has(p.rel));

// Repository text is English only (written as an escape so this file stays ASCII).
const CYRILLIC = new RegExp('[\\u0400-\\u04FF]');
// 03 §9 banned words, 00 honesty rules, other brands kept out of public text
const BANNED = /\b(revolutionary|100x|guaranteed|free money|risk-free|safe|lorem|TODO)\b/i;
const BRANDS = /\b(phantom|pump\.fun|axiom|dexscreener|magic eden|jupiter)\b/i;

describe('docs content', () => {
  it('has every section of P16 §2', () => {
    const dirs = new Set(pages.map((p) => p.rel.split('/')[0]));
    for (const d of ['start', 'products', 'developers', 'validators', 'testnet'])
      expect(dirs).toContain(d);
    expect(pages.length).toBeGreaterThanOrEqual(25);
  });

  it.each(pages.map((p) => [p.rel, p.text]))('%s uses known placeholders only', (_, text) => {
    const known = configValues('testnet');
    for (const m of text.matchAll(/\{\{\s*([a-zA-Z][\w.]*)\s*\}\}/g))
      expect(known).toHaveProperty([m[1] as string]);
  });

  it.each(pages.map((p) => [p.rel, p.text]))(
    '%s is English and keeps the copy rules',
    (_, text) => {
      expect(text).not.toMatch(CYRILLIC);
      expect(text).not.toMatch(BANNED);
      expect(text).not.toMatch(BRANDS);
    },
  );

  it('keeps raw placeholders out of MDX prose (MDX reads braces as code)', () => {
    for (const p of pages.filter((x) => x.rel.endsWith('.mdx'))) {
      const prose = p.text.replace(/```[\s\S]*?```/g, '').replace(/`[^`]*`/g, '');
      expect(prose, p.rel).not.toMatch(/\{\{/);
    }
  });

  it('never hardcodes network values in prose', () => {
    const v = configValues('testnet');
    const hard = [v['chainId'], v['rest'], v['rpc'], v['api'], v['domain']] as string[];
    for (const p of pages)
      for (const value of hard) expect(p.text, `${p.rel}: ${value}`).not.toContain(value);
  });
});
