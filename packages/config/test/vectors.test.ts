import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from '../scripts/lib/config.ts';
import {
  ROADMAP_REL,
  VECTORS_DIR_REL,
  checkVectors,
  parseRoadmapStatuses,
  parseVectorReadme,
} from '../scripts/lib/vectors.ts';
import { makeTempRoot } from './helpers.ts';

const STATUS_RE = /⬜ todo|🟨 in progress|🟦 done \(mocks\)|✅ done/;

const setStatus = (root: string, id: string, status: '⬜ todo' | '✅ done') => {
  const path = join(root, ROADMAP_REL);
  const lines = readFileSync(path, 'utf8')
    .split('\n')
    .map((l) => (l.startsWith(`| ${id} |`) ? l.replace(STATUS_RE, status) : l));
  writeFileSync(path, lines.join('\n'));
};

describe('vectors:check', () => {
  it('README lists every vector of 02 §9 with its generator block', () => {
    const specs = parseVectorReadme(
      readFileSync(join(REPO_ROOT, VECTORS_DIR_REL, 'README.md'), 'utf8'),
    );
    expect(specs).toEqual([
      { file: 'ta.json', generator: 'P01' },
      { file: 'amm.json', generator: 'P02' },
      { file: 'launchpad.json', generator: 'P02' },
      { file: 'merkle.json', generator: 'P03' },
      { file: 'adr036.json', generator: 'P05' },
      { file: 'bridge.json', generator: 'P14' },
      { file: 'emoji-address.json', generator: 'P05' },
    ]);
  });

  it('reads all block statuses from the roadmap', () => {
    const statuses = parseRoadmapStatuses(readFileSync(join(REPO_ROOT, ROADMAP_REL), 'utf8'));
    expect(statuses.size).toBe(20);
    expect(statuses.get('P19')).toBeDefined();
  });

  it('passes on the repository', () => {
    expect(checkVectors(REPO_ROOT).errors).toEqual([]);
  });

  it('fails when a generator is ✅ but its file is missing', () => {
    const root = makeTempRoot();
    // Every generator is ✅ on the repository by now: reopen P14 to see the file become optional.
    setStatus(root, 'P14', '⬜ todo');
    rmSync(join(root, VECTORS_DIR_REL, 'bridge.json'));
    expect(checkVectors(root).errors).toEqual([]);
    setStatus(root, 'P14', '✅ done');
    expect(checkVectors(root).errors).toEqual([
      'bridge.json is missing but P14 is marked ✅ in the roadmap',
    ]);
    writeFileSync(
      join(root, VECTORS_DIR_REL, 'bridge.json'),
      JSON.stringify({ evm: [{ payload: 'p', digestHex: '00' }], solana: [{ payload: 'p' }] }),
    );
    expect(checkVectors(root).errors).toEqual([]);
  });

  it('passes with the committed merkle.json now that P03 is ✅', () => {
    const statuses = parseRoadmapStatuses(readFileSync(join(REPO_ROOT, ROADMAP_REL), 'utf8'));
    expect(statuses.get('P03')).toBe('done');
    const vectors = JSON.parse(
      readFileSync(join(REPO_ROOT, VECTORS_DIR_REL, 'merkle.json'), 'utf8'),
    ) as Array<{ addresses: string[]; rootHex: string; proofs: Record<string, string[]> }>;
    expect(vectors.map((v) => v.addresses.length)).toEqual([1, 7, 1000]);
    for (const v of vectors) expect(v.rootHex).toMatch(/^[0-9a-f]{64}$/);
  });

  it('fails on undocumented, empty or broken vector files', () => {
    const root = makeTempRoot();
    const dir = join(root, VECTORS_DIR_REL);
    writeFileSync(join(dir, 'extra.json'), '[]');
    expect(checkVectors(root).errors).toContain(
      'extra.json is in vectors/ but not described in vectors/README.md',
    );
    rmSync(join(dir, 'extra.json'));
    writeFileSync(join(dir, 'amm.json'), JSON.stringify({ exactIn: [], exactOut: [] }));
    expect(checkVectors(root).errors[0]).toMatch(/amm.json has no test cases/);
    writeFileSync(join(dir, 'amm.json'), '{ not json');
    expect(checkVectors(root).errors[0]).toMatch(/amm.json is not valid JSON/);
  });
});
