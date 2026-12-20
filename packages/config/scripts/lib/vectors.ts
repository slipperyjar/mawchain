import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const VECTORS_DIR_REL = 'packages/config/vectors';
export const ROADMAP_REL = 'docs/knowledge/04-roadmap.md';

export interface VectorSpec {
  file: string;
  generator: string;
}

/** Parses the vector table of vectors/README.md: | `file.json` | Pxx — … | … | */
export function parseVectorReadme(markdown: string): VectorSpec[] {
  const specs: VectorSpec[] = [];
  for (const line of markdown.split('\n')) {
    const m = /^\|\s*`([a-z0-9_-]+\.json)`\s*\|\s*(P\d{2})\b/.exec(line);
    if (m?.[1] && m[2]) specs.push({ file: m[1], generator: m[2] });
  }
  return specs;
}

export type BlockStatus = 'todo' | 'in_progress' | 'done_mocks' | 'done' | 'blocked' | 'unknown';

/** Reads block statuses from the §3 table of 04-roadmap.md. */
export function parseRoadmapStatuses(markdown: string): Map<string, BlockStatus> {
  const statuses = new Map<string, BlockStatus>();
  const start = markdown.indexOf('## §3.');
  if (start === -1) return statuses;
  const end = markdown.indexOf('\n## ', start + 1);
  const section = markdown.slice(start, end === -1 ? undefined : end);
  for (const line of section.split('\n')) {
    const cells = line.split('|').map((c) => c.trim());
    // ['', 'P01', 'Block', 'Depends', 'Status', ...]
    const id = cells[1];
    const status = cells[4];
    if (!id || !/^P\d{2}$/.test(id) || status === undefined) continue;
    statuses.set(id, toStatus(status));
  }
  return statuses;
}

function toStatus(cell: string): BlockStatus {
  if (cell.includes('✅')) return 'done';
  if (cell.includes('🟦')) return 'done_mocks';
  if (cell.includes('🟨')) return 'in_progress';
  if (cell.includes('🟥')) return 'blocked';
  if (cell.includes('⬜')) return 'todo';
  return 'unknown';
}

function hasCases(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  if (value !== null && typeof value === 'object') {
    const arrays = Object.values(value).filter(Array.isArray);
    return arrays.length > 0 && arrays.some((a) => a.length > 0);
  }
  return false;
}

export interface VectorReport {
  errors: string[];
  notes: string[];
}

export function checkVectors(root: string): VectorReport {
  const errors: string[] = [];
  const notes: string[] = [];
  const dir = join(root, VECTORS_DIR_REL);
  const readmePath = join(dir, 'README.md');
  if (!existsSync(readmePath))
    return { errors: [`${VECTORS_DIR_REL}/README.md is missing`], notes };

  const specs = parseVectorReadme(readFileSync(readmePath, 'utf8'));
  if (specs.length === 0) errors.push('vectors/README.md lists no vector files');
  const roadmapPath = join(root, ROADMAP_REL);
  if (!existsSync(roadmapPath)) errors.push(`${ROADMAP_REL} is missing`);
  const statuses = existsSync(roadmapPath)
    ? parseRoadmapStatuses(readFileSync(roadmapPath, 'utf8'))
    : new Map<string, BlockStatus>();

  const listed = new Set(specs.map((s) => s.file));
  for (const name of readdirSync(dir)) {
    if (name === 'README.md') continue;
    if (!listed.has(name))
      errors.push(`${name} is in vectors/ but not described in vectors/README.md`);
  }

  for (const spec of specs) {
    const path = join(dir, spec.file);
    const status = statuses.get(spec.generator) ?? 'unknown';
    if (status === 'unknown')
      errors.push(`${spec.file}: generator ${spec.generator} has no status in ${ROADMAP_REL} §3`);
    if (!existsSync(path)) {
      if (status === 'done')
        errors.push(`${spec.file} is missing but ${spec.generator} is marked ✅ in the roadmap`);
      else notes.push(`${spec.file}: pending (${spec.generator} is ${status})`);
      continue;
    }
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as unknown;
      if (!hasCases(parsed))
        errors.push(
          `${spec.file} has no test cases (expected a non-empty array or object of arrays)`,
        );
      else notes.push(`${spec.file}: present`);
    } catch (err) {
      errors.push(`${spec.file} is not valid JSON: ${(err as Error).message}`);
    }
  }
  return { errors, notes };
}
