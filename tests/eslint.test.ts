import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const eslint = new ESLint({ cwd: process.cwd() });

async function ruleIds(code: string, filePath: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? []).map((m) => m.ruleId ?? 'fatal');
}

describe('ESLint: no direct fetch in apps (00 §7)', () => {
  it.each([
    ['fetch call', "export const r = fetch('/v1/status');"],
    ['window.fetch', "export const r = window.fetch('/v1/status');"],
    ['globalThis.fetch', "export const r = globalThis.fetch('/v1/status');"],
    ['fetch reference', 'export const f = fetch;'],
  ])('flags %s in apps/**', async (_name, code) => {
    const ids = await ruleIds(code, 'apps/swap/src/api.ts');
    expect(
      ids.some((id) => id === 'no-restricted-globals' || id === 'no-restricted-properties'),
    ).toBe(true);
  });

  it('allows fetch in Netlify functions', async () => {
    expect(
      await ruleIds(
        "export const r = fetch('https://example.com');",
        'apps/quests/netlify/functions/check.ts',
      ),
    ).toEqual([]);
  });

  it('allows fetch outside apps (SDK, services, tooling)', async () => {
    expect(
      await ruleIds("export const r = fetch('https://example.com');", 'packages/sdk/src/http.ts'),
    ).toEqual([]);
    expect(
      await ruleIds("export const r = fetch('https://example.com');", 'services/api/src/x.ts'),
    ).toEqual([]);
  });

  it('allows a locally defined fetch helper in apps', async () => {
    const code = 'const fetch = (u: string) => u.length;\nexport const n = fetch("x");';
    expect(await ruleIds(code, 'apps/scan/src/x.ts')).toEqual([]);
  });
});

describe('ESLint: colours only from design tokens (03 §2, P07)', () => {
  it.each([
    ['hex in a style object', "export const s = { color: '#ff5260' };"],
    ['Tailwind arbitrary hex', "export const c = 'bg-[#0a0b08] text-bone';"],
    ['rgb() in a template', 'export const c = `rgb(1, 2, 3)`;'],
    ['hsl() string', "export const c = 'hsl(10 20% 30%)';"],
  ])('flags %s in apps/**', async (_name, code) => {
    expect(await ruleIds(code, 'apps/pump/src/x.ts')).toContain('degen/no-raw-color');
  });

  it('flags raw colours in @degen/ui components', async () => {
    expect(
      await ruleIds("export const c = '#4c8dff';", 'packages/ui/src/components/x.ts'),
    ).toContain('degen/no-raw-color');
  });

  it('allows token references, fragment links and the tokens mirror', async () => {
    expect(await ruleIds("export const c = 'var(--chem)';", 'apps/pump/src/x.ts')).toEqual([]);
    expect(
      await ruleIds('export const a = <a href="#add">Add</a>;', 'apps/pump/src/x.tsx'),
    ).toEqual([]);
    expect(
      await ruleIds("export const C = { chem: '#4C8DFF' };", 'packages/ui/src/tokens.ts'),
    ).toEqual([]);
  });

  it('flags raw colours in app and kit stylesheets, but not in tokens.css', async () => {
    expect(await ruleIds('.x { color: #ff5260; }', 'apps/pump/src/app.css')).toContain(
      'degen/css-no-raw-color',
    );
    expect(await ruleIds('.x { color: rgb(1 2 3); }', 'packages/ui/src/styles/x.css')).toContain(
      'degen/css-no-raw-color',
    );
    expect(await ruleIds(':root { --x: #123456; }', 'apps/pump/src/app.css')).toContain(
      'degen/css-no-raw-color',
    );
    expect(await ruleIds('.x { color: var(--chem); }', 'apps/pump/src/app.css')).toEqual([]);
    // tokens.css is outside the CSS rule set entirely (ESLint skips it during `eslint .`)
    expect(
      await ruleIds(':root { --chem: #4c8dff; }', 'packages/ui/src/styles/tokens.css'),
    ).not.toContain('degen/css-no-raw-color');
  });
});

describe('ESLint: no emoji in JSX (03 §10)', () => {
  it.each([
    ['JSX text', 'export const a = <p>Launch 🚀</p>;'],
    ['JSX attribute', 'export const a = <b title="Done ✅">x</b>;'],
    ['string in a JSX expression', "export const a = <i>{'Hot 🔥'}</i>;"],
    ['VS16 pictograph', 'export const a = <i>Warning ⚠️</i>;'],
  ])('flags %s', async (_name, code) => {
    expect(await ruleIds(code, 'apps/pump/src/x.tsx')).toContain('degen/no-emoji-in-jsx');
  });

  it('allows typographic symbols used by the kit', async () => {
    expect(
      await ruleIds('export const a = <p>A → B · ⌘K ✓ ▲ …</p>;', 'apps/pump/src/x.tsx'),
    ).toEqual([]);
  });
});

describe('ESLint: one chart engine (P07)', () => {
  it.each(['chart.js', 'chart.js/auto', 'react-chartjs-2', 'recharts', 'recharts/es6/index'])(
    'forbids importing %s',
    async (mod) => {
      expect(
        await ruleIds(`import x from '${mod}';\nexport default x;`, 'apps/screener/src/x.ts'),
      ).toContain('no-restricted-imports');
    },
  );
});
