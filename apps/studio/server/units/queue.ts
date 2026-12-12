/** Count untested runs by range, without expanding every position of a large batch. */
import { queueState, type PlanGroup, type QueueFilter, type QueueState, type UnitTest, type UnitTestKind } from '../../src/units.ts';
import type { Batch } from '../inventory/types.ts';
import { coverageFor, withApplicability, type CoverageDeps } from './coverage.ts';
import { unitAt, type UnitRow } from './resolve.ts';

export async function testQueue(deps: CoverageDeps, batches: Batch[], tests: UnitTest[], labels: Map<string, string>,
  kind: UnitTestKind, filter: QueueFilter, offset: number, limit: number) {
  const groups = new Map<string, PlanGroup>();
  const rows: UnitRow[] = [];
  let total = 0;
  const byBatch = new Map(batches.map(b => [b.id, b]));
  const newest = new Map<string, UnitTest>();
  for (const test of tests) {
    if (test.kind === kind && byBatch.has(test.unit.split('.')[0]!) && !newest.has(test.unit)) newest.set(test.unit, test);
  }
  const byDesign = new Map<string, UnitTest[]>();
  for (const t of newest.values()) {
    const list = byDesign.get(t.design) ?? [];
    list.push(t);
    byDesign.set(t.design, list);
  }
  const results = new Map<string, { n: number; state: QueueState }[]>();
  for (const [design, history] of byDesign) {
    for (const t of await withApplicability(deps, design, history)) {
      const [batch, n] = t.unit.split('.');
      const list = results.get(batch!) ?? [];
      list.push({ n: Number(n), state: queueState(t) });
      results.set(batch!, list);
    }
  }

  for (const batch of batches) {
    if (batch.item.kind !== 'designs' || batch.units < 1) continue;
    const design = batch.item.id;
    const key = `${design}@${batch.rev ?? 'draft'}:${batch.buildVariant?.hash ?? 'base'}`;
    const group = groups.get(key) ?? {
      design, label: labels.get(design) ?? design, rev: batch.rev,
      buildVariant: batch.buildVariant,
      coverage: await coverageFor(deps, design, batch.rev, kind, batch.buildVariant),
      counts: { pending: 0, failed: 0, stale: 0, unknown: 0, passed: 0 },
    };
    groups.set(key, group);
    const append = (state: QueueState, start: number, count: number): void => {
      if (count <= 0) return;
      group.counts[state] += count;
      if (filter !== 'all' && filter !== state && !(filter === 'review' && ['failed', 'stale', 'unknown'].includes(state))) return;
      const skip = Math.max(0, offset - total);
      total += count;
      const take = Math.min(count - skip, limit - rows.length);
      for (let i = 0; i < take; i++) rows.push(unitAt(batch, start + skip + i, labels));
    };
    let start = 1;
    for (const test of (results.get(batch.id) ?? []).sort((a, b) => a.n - b.n)) {
      if (test.n < start || test.n > batch.units) continue;
      append('pending', start, test.n - start);
      append(test.state, test.n, 1);
      start = test.n + 1;
    }
    append('pending', start, batch.units - start + 1);
  }
  return { rows, total, groups: [...groups.values()] };
}
