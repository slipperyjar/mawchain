/**
 * Incidents of the status page (P16 §1): `apps/hub/status.json`, edited by hand through a pull
 * request. Validated at build time (a test parses the committed file) and rendered as plain text.
 */
export type IncidentStatus = 'investigating' | 'identified' | 'monitoring' | 'resolved';
export type IncidentImpact = 'minor' | 'major' | 'critical';
export const COMPONENTS = ['rpc', 'rest', 'api', 'faucet', 'bridge', 'apps'] as const;
export type Component = (typeof COMPONENTS)[number];

export interface IncidentUpdate {
  at: string;
  status: IncidentStatus;
  text: string;
}

export interface Incident {
  id: string;
  title: string;
  impact: IncidentImpact;
  components: Component[];
  startedAt: string;
  resolvedAt: string | null;
  updates: IncidentUpdate[];
}

const STATUSES: readonly IncidentStatus[] = [
  'investigating',
  'identified',
  'monitoring',
  'resolved',
];
const IMPACTS: readonly IncidentImpact[] = ['minor', 'major', 'critical'];
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/;

export class IncidentFileError extends Error {
  override name = 'IncidentFileError';
}

function text(v: unknown, where: string, max: number): string {
  if (typeof v !== 'string' || v.trim() === '')
    throw new IncidentFileError(`${where}: required text`);
  if (v.length > max) throw new IncidentFileError(`${where}: at most ${max} characters`);
  return v;
}

function time(v: unknown, where: string): string {
  if (typeof v !== 'string' || !ISO.test(v) || Number.isNaN(Date.parse(v)))
    throw new IncidentFileError(`${where}: ISO 8601 UTC time like 2026-12-09T10:00:00Z`);
  return v;
}

function oneOf<T extends string>(v: unknown, list: readonly T[], where: string): T {
  if (typeof v !== 'string' || !list.includes(v as T))
    throw new IncidentFileError(`${where}: one of ${list.join(', ')}`);
  return v as T;
}

/** Parses and validates the file; newest incident first. Throws IncidentFileError with a path. */
export function parseIncidents(raw: unknown): Incident[] {
  const list = (raw as { incidents?: unknown } | null)?.incidents;
  if (!Array.isArray(list)) throw new IncidentFileError('incidents: array required');
  const seen = new Set<string>();
  const out = list.map((v, i): Incident => {
    const w = `incidents[${i}]`;
    const o = (v ?? {}) as Record<string, unknown>;
    const id = text(o['id'], `${w}.id`, 64);
    if (!/^[a-z0-9-]+$/.test(id)) throw new IncidentFileError(`${w}.id: a-z, 0-9 and hyphens`);
    if (seen.has(id)) throw new IncidentFileError(`${w}.id: duplicate "${id}"`);
    seen.add(id);
    const components = Array.isArray(o['components']) ? o['components'] : [];
    if (components.length === 0) throw new IncidentFileError(`${w}.components: at least one`);
    const updates = Array.isArray(o['updates']) ? o['updates'] : [];
    if (updates.length === 0) throw new IncidentFileError(`${w}.updates: at least one`);
    const resolvedAt =
      o['resolvedAt'] === null || o['resolvedAt'] === undefined
        ? null
        : time(o['resolvedAt'], `${w}.resolvedAt`);
    const startedAt = time(o['startedAt'], `${w}.startedAt`);
    if (resolvedAt && Date.parse(resolvedAt) < Date.parse(startedAt))
      throw new IncidentFileError(`${w}.resolvedAt: before startedAt`);
    return {
      id,
      title: text(o['title'], `${w}.title`, 120),
      impact: oneOf(o['impact'], IMPACTS, `${w}.impact`),
      components: components.map((c, j) => oneOf(c, COMPONENTS, `${w}.components[${j}]`)),
      startedAt,
      resolvedAt,
      updates: updates
        .map((u, j) => {
          const uo = (u ?? {}) as Record<string, unknown>;
          return {
            at: time(uo['at'], `${w}.updates[${j}].at`),
            status: oneOf(uo['status'], STATUSES, `${w}.updates[${j}].status`),
            text: text(uo['text'], `${w}.updates[${j}].text`, 600),
          };
        })
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at)),
    };
  });
  return out.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
}

export function isOpen(i: Incident): boolean {
  return i.resolvedAt === null;
}
