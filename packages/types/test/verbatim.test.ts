import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const pkg = join(here, '..');
const spec = readFileSync(join(pkg, '../../docs/knowledge/02-interfaces.md'), 'utf8');

function section(n: number): string {
  const start = spec.indexOf(`## §${n}.`);
  expect(start, `02 §${n} exists`).toBeGreaterThan(-1);
  const end = spec.indexOf('\n## ', start + 1);
  return spec.slice(start, end === -1 ? undefined : end);
}

/** A `### §n.m` subsection, up to the next subsection or section. */
function subsection(id: string): string {
  const start = spec.indexOf(`### §${id} `);
  expect(start, `02 §${id} exists`).toBeGreaterThan(-1);
  const next = [spec.indexOf('\n### ', start + 1), spec.indexOf('\n## ', start + 1)].filter(
    (i) => i !== -1,
  );
  return spec.slice(start, next.length ? Math.min(...next) : undefined);
}

const part = (sec: number | string) => (typeof sec === 'number' ? section(sec) : subsection(sec));

function tsBlocks(text: string): string[] {
  return [...text.matchAll(/```ts\n([\s\S]*?)```/g)].map((m) => m[1] ?? '');
}

const normalize = (s: string) => s.replace(/\r\n/g, '\n').trim();

describe('@degen/types is a verbatim copy of 02-interfaces.md', () => {
  const cases: Array<[file: string, sec: number | string]> = [
    ['src/api.ts', 2],
    ['src/ws.ts', 4],
    ['src/provider.ts', 5],
    ['src/faucet.ts', '3.1'], // Faucet API (P09)
    ['src/quests.ts', '3.2'], // Quests API (P17)
    ['src/waitlist.ts', '3.3'], // Waitlist API (pre-launch site)
  ];

  it.each(cases)('%s contains every TS block of 02 §%s', (file, sec) => {
    const source = normalize(readFileSync(join(pkg, file), 'utf8'));
    const blocks = tsBlocks(part(sec));
    expect(blocks.length, `02 §${sec} has a TS block`).toBeGreaterThan(0);
    for (const block of blocks) expect(source).toContain(normalize(block));
  });

  it('files carry nothing beyond the 02 block except the header and imports', () => {
    for (const [file, sec] of cases) {
      const source = readFileSync(join(pkg, file), 'utf8');
      let rest = normalize(source);
      for (const block of tsBlocks(part(sec))) rest = rest.replace(normalize(block), '');
      const leftover = rest
        .split('\n')
        .map((l) => l.trim())
        .filter(
          (l) =>
            l !== '' && !l.startsWith('//') && !/^import type \{[^}]+\} from '\.\/api';$/.test(l),
        );
      expect(leftover, `${file} has extra code that is not in 02 §${sec}`).toEqual([]);
    }
  });
});
