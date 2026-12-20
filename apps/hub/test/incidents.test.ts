import { describe, expect, it } from 'vitest';
import committed from '../status.json';
import { IncidentFileError, isOpen, parseIncidents } from '../src/status/incidents.ts';

const incident = (over: Record<string, unknown> = {}) => ({
  id: 'rpc-stall',
  title: 'Public RPC stalled',
  impact: 'major',
  components: ['rpc'],
  startedAt: '2026-12-01T10:00:00Z',
  resolvedAt: '2026-12-01T11:00:00Z',
  updates: [
    { at: '2026-12-01T10:05:00Z', status: 'investigating', text: 'Looking into it.' },
    { at: '2026-12-01T11:00:00Z', status: 'resolved', text: 'Back to normal.' },
  ],
  ...over,
});

describe('status.json', () => {
  it('the committed file is valid', () => {
    expect(() => parseIncidents(committed)).not.toThrow();
  });

  it('sorts incidents and updates newest first', () => {
    const list = parseIncidents({
      incidents: [
        incident(),
        incident({ id: 'faucet-dry', startedAt: '2026-12-05T09:00:00Z', resolvedAt: null }),
      ],
    });
    expect(list.map((i) => i.id)).toEqual(['faucet-dry', 'rpc-stall']);
    expect(list[1]!.updates[0]!.status).toBe('resolved');
    expect(isOpen(list[0]!)).toBe(true);
    expect(isOpen(list[1]!)).toBe(false);
  });

  it.each([
    [{ id: 'Bad ID' }, /id: a-z/],
    [{ impact: 'catastrophic' }, /impact: one of/],
    [{ components: ['database'] }, /components\[0\]: one of/],
    [{ components: [] }, /at least one/],
    [{ startedAt: '2026-12-01 10:00' }, /ISO 8601/],
    [{ resolvedAt: '2026-11-30T00:00:00Z' }, /before startedAt/],
    [{ title: 'x'.repeat(121) }, /at most 120/],
    [{ updates: [] }, /updates: at least one/],
  ])('rejects %j', (over, msg) => {
    expect(() => parseIncidents({ incidents: [incident(over)] })).toThrow(msg);
  });

  it('rejects duplicate ids and a missing list', () => {
    expect(() => parseIncidents({ incidents: [incident(), incident()] })).toThrow(/duplicate/);
    expect(() => parseIncidents({})).toThrow(IncidentFileError);
  });
});
