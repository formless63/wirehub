/**
 * The inventory invariants (`server/inventory/engine.ts`) on the in-memory store: a cut never spans
 * two reels, a balance is always the sum of its ledger, on hand never drops below what is held, and
 * releasing gives the held stock back; a build finished in parts counts its units and closes once.
 */

import { describe, expect, it } from 'vitest';

import { adjust, completeUnits, consume, createLocation, giveBack, receive, release, reserve } from '../server/inventory/engine.ts';
import { loadDb, loadDesign } from '@wirehub/catalog';
import { splitSegmentAtBreakout } from '@wirehub/model';
import { deriveRequirement, shortage, type BuildRequirement } from '../server/inventory/requirements.ts';
import { memoryInventoryStore } from '../server/inventory/store.ts';
import { InventoryError } from '../server/inventory/types.ts';

const wire = { kind: 'wires' as const, id: 'synthetic-2-core' };
const plug = { kind: 'connectors' as const, id: 'synthetic-plug' };

function requirement(buildQty: number): BuildRequirement {
  const perCutMm = 20;
  return {
    design: 'synthetic-lead',
    label: 'Synthetic lead',
    buildQty,
    allowance: { perCutMm, pct: 0 },
    gaps: [],
    lines: [
      { item: wire, dim: 'length', label: 'wire', category: 'wire', perUnit: 1000, pieces: [1000], needed: (1000 + perCutMm) * buildQty, route: { route: 'buy', assumed: true }, bomKeys: [] },
      { item: plug, dim: 'count', label: 'plug', category: 'connector', perUnit: 2, needed: 2 * buildQty, route: { route: 'buy', assumed: true }, bomKeys: [] },
    ],
  };
}

describe('inventory engine', () => {
  it('holds each cut on one reel, keeps balances equal to the ledger, and releases', async () => {
    const store = memoryInventoryStore();
    const shelf = await store.transact('tester', (tx) => createLocation(tx, { name: 'Shelf' }));
    const short = await store.transact('tester', (tx) => receive(tx, { item: wire, dim: 'length', qty: 2500, location: shelf.id }));
    const long = await store.transact('tester', (tx) => receive(tx, { item: wire, dim: 'length', qty: 4000, location: shelf.id }));
    await store.transact('tester', (tx) => receive(tx, { item: plug, dim: 'count', qty: 7, location: shelf.id }));

    // 5 cuts of 1020 mm: 6500 mm in total would cover 5100, but only 2 fit on the short reel and 3 on the long one
    const r = await store.transact('tester', (tx) => reserve(tx, requirement(5), { partial: true }));
    const wireLine = r.lines.find((l) => l.item.kind === 'wires')!;
    for (const a of wireLine.allocations) expect(a.qty % 1020).toBe(0);
    expect(Object.fromEntries(wireLine.allocations.map((a) => [a.lot, a.qty]))).toEqual({ [short.lot.id]: 2040, [long.lot.id]: 3060 });
    // the plugs are short by 3: held what there is
    expect(r.lines.find((l) => l.item.kind === 'connectors')!.allocations.reduce((s, a) => s + a.qty, 0)).toBe(7);

    // on hand never drops below what is held
    await expect(store.transact('tester', (tx) => adjust(tx, long.lot.id, { count: 1000, reason: 'count' }, undefined))).rejects.toBeInstanceOf(InventoryError);

    await store.transact('tester', (tx) => consume(tx, r.id, { units: 2 }, undefined));
    const released = await store.transact('tester', (tx) => release(tx, r.id, {}, undefined));
    expect(released.status).toBe('closed');

    await store.read(async (tx) => {
      for (const lot of await tx.lots({ empty: true })) {
        const sum = (await tx.movements({ lot: lot.id })).filter((m) => m.lot === lot.id).reduce((s, m) => s + m.qty, 0);
        expect(lot.onHand).toBeCloseTo(sum, 6);
        expect(lot.reserved).toBe(0);
      }
      // two finished units took two cuts and four plugs
      const used = (await tx.movements({ reservation: r.id })).reduce((s, m) => s + m.qty, 0);
      expect(used).toBe(-(2 * 1020 + 4));
    });
  });

  it('finishes a build in parts: each unit takes its share, serials stay unique, the last part closes it', async () => {
    const store = memoryInventoryStore();
    const shelf = await store.transact('tester', (tx) => createLocation(tx, { name: 'Shelf' }));
    await store.transact('tester', (tx) => receive(tx, { item: wire, dim: 'length', qty: 10_000, location: shelf.id }));
    await store.transact('tester', (tx) => receive(tx, { item: plug, dim: 'count', qty: 20, location: shelf.id }));
    const r = await store.transact('tester', (tx) => reserve(tx, requirement(5), { partial: true }));

    const first = await store.transact('tester', (tx) => completeUnits(tx, r.id, { units: 2, serials: ['S1', 'S2'], into: shelf.id }, undefined));
    expect(first.reservation).toMatchObject({ status: 'open', unitsDone: 2 });
    expect(first.lot).toMatchObject({ item: { kind: 'designs', id: 'synthetic-lead' }, onHand: 2 });
    await expect(store.transact('tester', (tx) => completeUnits(tx, r.id, { units: 1, serials: ['S2'] }, undefined))).rejects.toThrow(/already recorded/);
    await expect(store.transact('tester', (tx) => completeUnits(tx, r.id, { units: 4 }, undefined))).rejects.toThrow(/3 unit\(s\) left/);

    // the rest, one of them scrapped: the scrapped unit's parts come from free stock
    const last = await store.transact('tester', (tx) => completeUnits(tx, r.id, { units: 3, failed: 1 }, undefined));
    expect(last.reservation).toMatchObject({ status: 'closed', unitsDone: 5 });
    await store.read(async (tx) => {
      const consumed = (await tx.movements({})).filter((m) => m.kind === 'consume');
      expect(consumed.filter((m) => m.item.kind === 'connectors').reduce((s, m) => s + m.qty, 0)).toBe(-12);
      expect(consumed.every((m) => m.batch !== undefined)).toBe(true);
      expect((await tx.batches({ reservation: r.id })).map((b) => b.units).sort()).toEqual([2, 3]);
      for (const lot of await tx.lots({ empty: true })) expect(lot.reserved).toBe(0);
    });
  });
});

async function reelBuild(pieces: number[], reels: number[], buildQty = 2) {
  const store = memoryInventoryStore();
  const build = requirement(buildQty);
  build.allowance.perCutMm = 0;
  const perUnit = pieces.reduce((a,b) => a+b, 0);
  build.lines = [{ ...build.lines[0]!, pieces, perUnit, needed: buildQty * perUnit }];
  await store.transact('tester', async tx => {
    const location = (await createLocation(tx, { name: 'Cutting' })).id;
    for (const qty of reels) await receive(tx, { item: wire, dim: 'length', qty, location });
  });
  const preview = async () => store.read(async tx => shortage(build, new Map([['wires:synthetic-2-core', await tx.lots({})]]), await tx.reservations({}))[0]!);
  const hold = (partial = false) => store.transact('tester', tx => reserve(tx, build, { partial }));
  const finish = (id: string, materialException?: string) => store.transact('tester', tx => completeUnits(tx, id, { units: 1, materialException }, undefined));
  return { store, build, preview, hold, finish };
}

it('reports unfilled whole cuts and retains the reason instead of spending a short remnant', async () => {
  const { store, preview, hold, finish } = await reelBuild([600], [1000, 200]);
  const plan = await preview();
  expect(plan).toMatchObject({ free: 1200, short: 600, noFit: 600, feasible: 1 });
  await expect(hold()).rejects.toThrow('600 short');
  const r = await hold(true);
  expect(r.lines[0]!.cuts).toEqual(plan.cutPlan!.cuts);
  expect(await preview()).toMatchObject({ free: 600, reservedHere: 600, feasible: 0, short: 1200 });
  expect((await finish(r.id)).movements.map(m => m.qty)).toEqual([-600]);
  await expect(finish(r.id)).rejects.toThrow('Material not covered');
  const result = await finish(r.id, 'Customer supplied the other piece');
  expect(result.movements).toEqual([]);
  expect(result.batch.note).toContain('600 mm');
  expect(result.reservation.lines[0]!.exceptions).toMatchObject([{ batch: result.batch.id, missing: 600 }]);
  expect((await store.read(tx => tx.lots({}))).map(l => l.onHand).sort()).toEqual([200,400]);
});

it('preserves each cut and its reel through separate completions and prioritizes a full kit when partial', async () => {
  const { hold, finish } = await reelBuild([600, 400], [1200, 1200]);
  const r = await hold();
  for (const unit of [1, 2]) {
    const result = await finish(r.id);
    expect(result.movements.map(m => -m.qty).sort()).toEqual([400, 600]);
    const cuts = result.reservation.lines[0]!.cuts!.filter(c => c.unit === unit);
    expect(cuts.map(c => c.id)).toEqual([`${unit}.1`, `${unit}.2`]);
    for (const cut of cuts) expect(cut).toMatchObject({ batch: result.batch.id, issued: cut.qty, lot: result.movements.find(m => -m.qty === cut.qty)!.lot });
  }
  const single = await reelBuild([600, 400], [1200]);
  expect(await single.preview()).toMatchObject({ feasible: 1, short: 1000 });
  expect((await single.finish((await single.hold(true)).id)).movements.map(m => m.qty)).toEqual([-1000]);
});

it('credits full and named partial issues exactly once, including counted parts and old reservations', async () => {
  for (const legacy of [false, true]) {
    const { store, hold, finish, build } = await reelBuild([600], [2400], 1);
    build.lines.push(requirement(1).lines[1]!);
    await store.transact('tester', async tx => receive(tx, { item: plug, dim: 'count', qty: 10, location: (await tx.locations())[0]!.id }));
    const r = await hold();
    if (legacy) {
      delete r.lines[0]!.cuts;
      await store.transact('tester', tx => tx.putReservation(r));
    }
    await store.transact('tester', tx => consume(tx, r.id, { units: 1 }, undefined));
    expect((await finish(r.id)).movements).toEqual([]);
    const lots = await store.read(tx => tx.lots({}));
    expect(lots.find(l => l.dim === 'length')?.onHand).toBe(1800);
    expect(lots.find(l => l.dim === 'count')?.onHand).toBe(8);
  }
  const named = await reelBuild([600], [2400], 1);
  const r = await named.hold();
  const lot = r.lines[0]!.allocations[0]!.lot;
  await named.store.transact('tester', tx => consume(tx, r.id, { items: [{ lot, qty: 250 }] }, undefined));
  expect((await named.finish(r.id)).movements.map(m => m.qty)).toEqual([-350]);
});

it('carries a nested cut from the BOM into the plan and refuses an unknown continuation as a complete hold', async () => {
  const db = loadDb();
  const cable = structuredClone(loadDesign('dc-pigtail-lead'));
  cable.instances.segments[0]!.lengthMm = 1000;
  const design = splitSegmentAtBreakout(splitSegmentAtBreakout(cable, db, 'w1', { atMm: 400 }), db, 'w2', { atMm: 300 });
  const line = () => deriveRequirement(design, db, 1, { perCutMm: 10, pct: 10 }).lines.find(l => l.dim === 'length')!;
  expect(line()).toMatchObject({ pieces: [1000], needed: 1111 });
  delete design.instances.segments[2]!.lengthMm;
  expect(line().needed).toBeUndefined();
  const example = await reelBuild([600], [1200], 1);
  example.build.lines = [line()];
  await expect(example.hold()).rejects.toThrow(/no length/);
  const r = await example.hold(true);
  await expect(example.finish(r.id)).rejects.toThrow(/unknown length/);
});

it('never credits a returned issue twice or reopens completed cuts after returning leftovers', async () => {
  const { store, build, hold, finish } = await reelBuild([600], [2400], 2);
  build.lines.push(requirement(2).lines[1]!);
  await store.transact('tester', async tx => receive(tx, { item: plug, dim: 'count', qty: 10, location: (await tx.locations())[0]!.id }));
  const r = await hold();
  const wireLot = r.lines[0]!.allocations[0]!.lot;
  const plugLot = r.lines[1]!.allocations[0]!.lot;
  await store.transact('tester', tx => consume(tx, r.id, { units: 2 }, undefined));
  const back = (lot: string, qty: number) => store.transact('tester', tx => giveBack(tx, r.id, { lot, qty }));
  await back(wireLot, 100);
  await back(plugLot, 1);
  await expect(finish(r.id)).rejects.toThrow(/100 mm/);
  const first = await finish(r.id, 'Untracked offcut');
  expect(first.reservation.lines[0]!.cuts![0]).toMatchObject({ issued: 600, returned: 100 });
  await expect(finish(r.id)).rejects.toThrow(/1 ea/);
  const last = await finish(r.id, 'Customer supplied plug');
  expect(last.movements).toEqual([]);
  const leftover = await back(wireLot, 10);
  expect(leftover.reservation.status).toBe('closed');
  expect(leftover.reservation.lines[0]!.cuts).toEqual(last.reservation.lines[0]!.cuts);
  expect((await store.read(tx => tx.lot(wireLot)))?.onHand).toBe(1310);
});

it('nets unheld demand once across builds and separates pack mismatches, missing suppliers and exceptions', async () => {
  const { purchasing } = await import('../server/sourcing/purchasing.ts');
  const { store, build, hold, finish } = await reelBuild([600], [100], 1);
  build.lines.push(requirement(1).lines[1]!);
  const prior = await hold(true);
  await finish(prior.id, 'External materials');
  const first = await hold(true);
  const second = await hold(true);
  await store.transact('tester', async tx => receive(tx, { item: plug, dim: 'count', qty: 1, location: (await tx.locations())[0]!.id }));
  const offer = { id: 'example', item: wire, supplier: 'Synthetic', unit: 'mm', pack: 500, offeredOn: '2026-01-01', createdAt: '', createdBy: 'tester' };
  const projection = (pack: number) => store.read(async tx => purchasing(await tx.reservations({}), await tx.lots({}), [{ ...offer, pack }], loadDb(), '2026-02-01'));
  const lines = await projection(500);
  const reel = lines.find(l => l.bucket === 'reel');
  expect(reel).toMatchObject({ qty: 1200, supplier: 'Synthetic', longest: 600, reasons: ['Cut exceeds supplier pack'] });
  expect(reel?.packs).toBeUndefined();
  expect(reel?.origins.map(o => o.reservation).sort()).toEqual([first.id, second.id].sort());
  expect(lines.find(l => l.bucket === 'stock')).toMatchObject({ qty: 1 });
  expect(lines.find(l => l.bucket === 'missing')).toMatchObject({ qty: 3 });
  expect(lines.filter(l => l.bucket === 'exception').map(l => l.qty).sort()).toEqual([2, 600]);
  expect((await projection(1000)).find(l => l.bucket === 'reel')).toMatchObject({ packs: 2 });
  expect((await store.read(tx => tx.lots({}))).every(l => l.reserved === 0)).toBe(true);
});

it('previews a ten-unit purchase by real pack size without holding stock and keeps copied supplier text in one cell', async () => {
  const { buildSourcing } = await import('../server/sourcing/api.ts');
  const { memoryOfferStore } = await import('../server/sourcing/offers.ts');
  const { purchaseSheet } = await import('../src/inventory/purchase-copy.ts');
  const { store, build, preview } = await reelBuild([600], [1200], 10);
  const offers = memoryOfferStore();
  const offer = { id: 'example', item: wire, supplier: 'Synthetic', supplierRef: '=test\tpart\nname', unit: 'm', pack: 1, offeredOn: '2025-01-01', createdAt: '', createdBy: 'tester' };
  await offers.add(offer);
  await offers.add({ ...offer, id: 'future', offeredOn: '2099-01-01', supplier: 'Later' });
  const lots = await store.read(tx => tx.lots({}));
  const result = await buildSourcing([await preview()], build, new Map([['wires:synthetic-2-core', lots]]), offers, loadDb(), '2026-01-01');
  expect(result.sources).toMatchObject([{ bucket: 'buy', supplier: 'Synthetic', qty: 4800, pack: 1000, packs: 8, longest: 600 }]);
  const line = result.sources[0]!;
  const sheet = purchaseSheet([line, { ...line, bucket: 'exception' }, { ...line, bucket: 'stock' }], 'Preview × 10');
  expect(sheet.split('\n')).toHaveLength(2);
  const cells = sheet.split('\n')[1]!.split('\t');
  expect(cells).toHaveLength(14);
  expect(cells[1]).toBe("'=test part name");
  expect(cells.slice(6, 11)).toEqual(['4800', 'mm', '1000', '8', '600']);
  expect(await store.read(tx => tx.reservations({}))).toEqual([]);
  expect(await store.read(tx => tx.lots({}))).toEqual(lots);
});
