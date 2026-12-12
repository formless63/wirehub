import { loadDb, loadDesign } from '@wirehub/catalog';
import { createVersion, splitSegmentAtBreakout } from '@wirehub/model';
import { expect, it } from 'vitest';

import { memoryDrawingStore } from '../server/drawings.ts';
import { handleInventoryRequest } from '../server/inventory/api.ts';
import { memoryInventoryStore } from '../server/inventory/store.ts';
import type { Batch, BuildVariant, Reservation } from '../server/inventory/types.ts';
import type { StudioUser } from '../server/me.ts';
import { handleUnitsRequest, type UnitDeps } from '../server/units/api.ts';
import { coverageFor } from '../server/units/coverage.ts';
import { memoryUnitTestStore } from '../server/units/store.ts';

const user = { name: 'tester' } as StudioUser;

function fixture(twoEnds = true) {
  const db = loadDb();
  const cable = structuredClone(loadDesign('dc-pigtail-lead'));
  cable.instances.segments[0]!.lengthMm = 1000;
  const design = splitSegmentAtBreakout(cable, db, 'w1', { atMm: 700 });
  if (twoEnds) {
    design.instances.segments.push({ ...design.instances.segments[1]!, id: 'w3' });
    const split = structuredClone(design.instances.breakouts![0]!);
    split.id = 'second';
    split.trunk.end = 'a';
    split.legs = [{ segment: 'w3', end: 'b' }];
    for (const c of split.conductors) c.leg = 'w3';
    design.instances.breakouts!.push(split);
    for (const joint of design.joints) {
      for (const ref of [joint.a, joint.b]) if (ref.instance === 'w1' && ref.end === 'a') ref.instance = 'w3';
    }
  }
  const row = { id: 'long', design: design.id, lengthMm: 1800, partNumber: 'SYN-L' };
  db.products = [{ id: 'leads', label: 'Leads', src: '', variants: [row, { ...row, id: 'short', partNumber: 'SYN-S', lengthMm: 900 }] }];
  const version = createVersion({ design, db, rev: 1, by: 'tester', at: '2020-01-01T00:00:00Z', note: '' });
  const extra = twoEnds ? 600 : 300;
  const lengths: { suffix: string; mm: number; overallMm?: number }[] = [{ suffix: '-L', mm: 1800 - extra, overallMm: 1800 }, { suffix: '-S', mm: 900 - extra, overallMm: 900 }];
  version.drawing = { meta: { lengths } };
  const deps = {
    inventory: memoryInventoryStore(), unitTests: memoryUnitTestStore(), drawings: memoryDrawingStore(), loadDb: () => db,
    designs: { read: () => design, list: () => [design] },
    versions: { revisions: () => [1], read: () => version },
  } as unknown as UnitDeps;
  const request = (path: string, body?: object) => handleInventoryRequest({ method: body ? 'POST' : 'GET', path: '/api/inventory/' + path, body }, deps, user);
  const preview = (query = 'rev=1&product=leads&variant=long') => request('builds/' + design.id + '?qty=10&' + query);
  const reserve = (body: object) => request('reservations', { design: design.id, qty: 10, rev: 1, product: 'leads', variant: 'long', ...body });
  return { request, preview, reserve, deps, design, row, version, lengths };
}

it.each([true, false])('counts continuous ends exactly once for two lengths (two ends %s)', async twoEnds => {
  const { preview, version, design, deps } = fixture(twoEnds);
  const before = structuredClone(version.design);
  await deps.drawings!.writeMeta(design.id, { lengths: [{ suffix: '-L', mm: 333 }] });
  for (const [variant, total] of [['long', 1800], ['short', 900]] as const) {
    const result = await preview('rev=1&product=leads&variant=' + variant);
    expect(result.body).toMatchObject({ buildVariant: { lengthMm: total, trunkMm: total - (twoEnds ? 600 : 300) },
      lines: expect.arrayContaining([expect.objectContaining({ dim: 'length', needed: total * 10 })]) });
  }
  expect(version.design).toEqual(before);
  expect(design.instances.segments[0]!.lengthMm).toBe(700);
  expect((await preview('product=leads&variant=long')).status).toBe(409);
});

it('blocks incomplete, mismatched and ambiguous selections without mixing saved and live drawings', async () => {
  const { preview, row, lengths, deps, design } = fixture();
  expect((await preview('rev=1&product=leads')).status).toBe(400);
  expect((await preview('rev=1&product=leads&variant=long&lengthMm=7')).status).toBe(400);
  row.design = 'other';
  expect((await preview()).status).toBe(409);
  row.design = design.id;
  await deps.drawings!.writeMeta(design.id, { lengths: structuredClone(lengths) });
  lengths.push(lengths[0]!);
  expect((await preview()).status).toBe(409);
  lengths.length = 0;
  expect((await preview()).status).toBe(409);
  row.lengthMm = 300;
  lengths.push({ suffix: '-L', mm: 300, overallMm: undefined });
  expect((await preview()).body).toMatchObject({ error: expect.stringContaining('Continuous cut: 900') });
});

it('binds allocation, repeat, purchasing and QA to the selected snapshot even if the SKU changes', async () => {
  const { preview, request, reserve, row, deps, design } = fixture();
  const { previewHash, buildVariant } = (await preview()).body as { previewHash: string; buildVariant: BuildVariant };
  expect((await reserve({})).status).toBe(409);
  expect((await reserve({ previewHash, variant: 'short' })).status).toBe(409);
  const result = await reserve({ previewHash });
  expect(result.body).toMatchObject({ reservation: { buildVariant } });
  const { reservation } = result.body as { reservation: Reservation };
  const demand = await request('purchasing');
  expect(demand.body).toMatchObject({ lines: expect.arrayContaining([expect.objectContaining({ origins: [expect.objectContaining({ buildVariant })] })]) });
  const finish = (body: object) => request('reservations/' + reservation.id + '/complete', { units: 1, materialException: 'Provided separately', ...body });
  expect((await finish({ into: 'loc-0000000001' })).status).toBe(422);
  const made = await finish({});
  expect(made.body).toMatchObject({ batch: { buildVariant } });
  const { batch } = made.body as { batch: Batch };
  expect((await reserve({ repeatBatch: batch.id, previewHash })).status).toBe(201);
  const units = (suffix: string, body?: object) => handleUnitsRequest({ method: body ? 'POST' : 'GET', path: '/api/units' + suffix, body }, deps, user);
  expect((await units('?plan=bench&product=leads&variant=long')).body).toMatchObject({ total: 1, groups: [{ buildVariant }] });
  expect((await units('?product=leads&variant=short')).body).toMatchObject({ total: 0 });
  expect((await units('?product=leads&variant=short&scan=' + batch.id + '.1')).status).toBe(409);
  const test = await units('/' + batch.id + '.1/tests', { kind: 'bench', result: 'pass' });
  expect(test.body).toMatchObject({ test: { applies: 'current', coverage: { buildVariant } } });
  const base = await coverageFor(deps, design.id, 1, 'bench');
  expect((test.body as { test: { coverage: { sha: string } } }).test.coverage.sha).not.toEqual(base?.sha);
  row.partNumber = 'NEW-L';
  expect((await reserve({ previewHash })).status).toBe(409);
  expect((await reserve({ repeatBatch: batch.id, previewHash: ((await preview()).body as { previewHash: string }).previewHash })).status).toBe(409);
  expect((await units('?plan=bench&queue=stale')).body).toMatchObject({ total: 1, units: [{ buildVariant }] });
  expect((await deps.inventory!.read(tx => tx.batch(batch.id)))?.buildVariant?.sku).toBe('SYN-L');
});
