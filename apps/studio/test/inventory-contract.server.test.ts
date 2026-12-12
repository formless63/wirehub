/**
 * A finished batch made elsewhere (a contract maker) is recorded against a saved revision, and its
 * units carry that revision; a dry run on an inventory write answers what would happen and writes
 * nothing (`server/inventory/api.ts`).
 */

import { describe, expect, it } from 'vitest';

import { handleInventoryRequest, type InventoryDeps } from '../server/inventory/api.ts';
import { memoryInventoryStore } from '../server/inventory/store.ts';
import { batchRefusal } from '../server/batch.ts';
import { followDesignRenames } from '../server/inventory/design-ids.ts';
import { resolveUnitRef, unitsOfBatches } from '../server/units/resolve.ts';
import { memoryUnitTestStore } from '../server/units/store.ts';
import { memoryOfferStore } from '../server/sourcing/offers.ts';
import type { StudioUser } from '../server/me.ts';

const user = { name: 'tester', email: 'tester@example.invalid', role: 'owner' } as unknown as StudioUser;

function deps(revisions: number[]): InventoryDeps {
  const design = { id: 'synthetic-lead', label: 'Synthetic lead' };
  return {
    inventory: memoryInventoryStore(),
    loadDb: () => ({}),
    designs: { read: async (id: string) => (id === design.id ? design : undefined) },
    versions: { revisions: async () => revisions },
  } as unknown as InventoryDeps;
}

const receive = (d: InventoryDeps, body: unknown, query = '') =>
  handleInventoryRequest({ method: 'POST', path: `/api/inventory/builds/synthetic-lead/receive${query}`, body }, d, user);

describe('contract-made batches', () => {
  it('pins the latest saved revision (or the one named) on the batch and its units, and refuses an unsaved design', async () => {
    const d = deps([1, 2]);
    const latest = await receive(d, { units: 2, batchCode: 'CM-1', serials: ['S1', 'S2'] });
    expect(latest.status).toBe(201);
    const older = await receive(d, { units: 1, rev: 1 });
    expect(older.status).toBe(201);
    expect((await receive(d, { units: 1, rev: 3 })).status).toBe(404);
    const batches = await d.inventory!.read((tx) => tx.batches({ item: { kind: 'designs', id: 'synthetic-lead' } }));
    expect(batches.map((b) => b.rev).sort()).toEqual([1, 2]);
    // nothing was consumed
    expect(await d.inventory!.read((tx) => tx.movements({}))).toEqual([]);
    const units = unitsOfBatches(batches, new Map());
    expect(units.find((u) => u.serial === 'S1')).toMatchObject({ rev: 2, batchCode: 'CM-1' });

    expect((await receive(deps([]), { units: 1 })).status).toBe(409);
  });

  it('a dry run answers what would be recorded and writes nothing', async () => {
    const d = deps([1]);
    const dry = await receive(d, { units: 3 }, '?dryRun=1');
    expect(dry.status).toBe(200);
    expect(dry.body).toMatchObject({ dryRun: true, status: 201, body: { batch: { rev: 1, units: 3 } } });
    expect(dry.events).toBeUndefined();
    const location = await handleInventoryRequest({ method: 'POST', path: '/api/inventory/locations?dryRun=1', body: { name: 'Shelf' } }, d, user);
    expect(location.body).toMatchObject({ dryRun: true, status: 201 });
    await d.inventory!.read(async (tx) => {
      expect(await tx.batches({})).toEqual([]);
      expect(await tx.locations()).toEqual([]);
    });
  });

  it('a design rename carries its stock, ledger, batches, results and offers; serials resolve by key; batches refuse inventory writes', async () => {
    const d = deps([1]);
    const location = await handleInventoryRequest({ method: 'POST', path: '/api/inventory/locations', body: { name: 'Shelf' } }, d, user);
    const into = (location.body as { location: { id: string } }).location.id;
    const done = await receive(d, { units: 2, serials: ['S1', 'S2'], into });
    const batch = (done.body as { batch: { id: string } }).batch.id;
    expect((await receive(d, { units: 1, serials: ['S2'] })).status).toBe(409);
    expect(await resolveUnitRef(d, 'nope', 'S2')).toBe(`${batch}.2`);

    const unitTests = memoryUnitTestStore();
    await unitTests.add({ id: 'ut-0000000001', unit: `${batch}.1`, design: 'synthetic-lead', kind: 'continuity', result: 'pass', at: '2026-11-14T00:00:00.000Z', by: 'tester' });
    const offers = memoryOfferStore();
    await offers.add({ id: 'off-0000000001', item: { kind: 'designs', id: 'synthetic-lead' }, supplier: 'Synthetic maker', offeredOn: '2026-11-14', unit: 'ea', createdAt: '2026-11-14T00:00:00.000Z', createdBy: 'tester' });
    await followDesignRenames({ inventory: d.inventory!, unitTests, offers }, [{ type: 'design.saved', subject: { kind: 'design', id: 'synthetic-lead-2' }, summary: { action: 'renamed', previousId: 'synthetic-lead' } }], 'tester');
    const renamed = { kind: 'designs' as const, id: 'synthetic-lead-2' };
    await d.inventory!.read(async (tx) => {
      expect((await tx.lots({ item: renamed })).map((l) => l.onHand)).toEqual([2]);
      expect((await tx.movements({ item: renamed })).length).toBe(1);
      expect((await tx.batches({ item: renamed })).length).toBe(1);
      expect(await tx.movements({ item: { kind: 'designs', id: 'synthetic-lead' } })).toEqual([]);
    });
    expect((await unitTests.list({ design: 'synthetic-lead-2' })).length).toBe(1);
    expect((await offers.list([renamed])).length).toBe(1);

    expect(batchRefusal({ method: 'POST', path: '/api/inventory/locations' })).toMatch(/does not ride in a batch/);
    expect(batchRefusal({ method: 'POST', path: '/api/units/bat-0000000001.1/tests' })).toMatch(/does not ride in a batch/);
  });
});

it('reserves an exact prior revision or explicit draft and refuses changed or mismatched repeats', async () => {
  const { loadDb, loadDesign } = await import('@wirehub/catalog');
  const { createVersion } = await import('@wirehub/model');
  const design = { ...loadDesign('de9-crossover'), id: 'synthetic-lead' };
  const db = loadDb();
  const file = (rev: number) => createVersion({ design, db, rev, at: '2020-01-01T00:00:00Z', by: 'tester', note: '' });
  const saves = [file(1), file(2)];
  const d = deps([1, 2]);
  d.loadDb = () => db;
  d.designs.read = async () => design;
  d.versions!.read = async (_id, rev) => saves[rev - 1];
  const batch = ((await receive(d, { units: 1, rev: 1 })).body as { batch: { id: string } }).batch;
  const get = async () => (await handleInventoryRequest({ method: 'GET', path: '/api/inventory/builds/synthetic-lead?rev=1' }, d, user)).body as { previewHash: string };
  const reserve = (body: object) => handleInventoryRequest({ method: 'POST', path: '/api/inventory/reservations', body: { design: design.id, ...body } }, d, user);
  const repeat = { rev: 1, repeatBatch: batch.id, previewHash: (await get()).previewHash };
  expect((await reserve(repeat)).body).toMatchObject({ reservation: { rev: 1 } });
  expect((await reserve({ ...repeat, rev: 2 })).status).toBe(409);
  saves[0]!.design.label = 'Edited in place';
  expect((await reserve(repeat)).status).toBe(409);
  saves[0]!.history.push({ action: 'edit', at: '2099-01-01T00:00:00Z', by: 'tester' });
  expect((await reserve({ ...repeat, previewHash: (await get()).previewHash })).status).toBe(409);
  expect((await reserve({ draft: true })).status).toBe(201);
  expect((await d.inventory!.read(tx => tx.reservations({}))).map(r => r.rev).sort()).toEqual([1, undefined]);
  const demand = await handleInventoryRequest({ method: 'GET', path: '/api/inventory/purchasing' }, d, user);
  expect(demand.status).toBe(200);
  expect((demand.body as { lines: unknown[] }).lines.length).toBeGreaterThan(0);
});
