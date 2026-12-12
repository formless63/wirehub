import { loadDb, loadDesign } from '@wirehub/catalog';
import { DESIGN_VERSION_FORMAT, freezeDefinitions, type DesignVersionFile } from '@wirehub/model';
import { expect, it } from 'vitest';

import { memoryDrawingStore } from '../server/drawings.ts';
import { handleInventoryRequest } from '../server/inventory/api.ts';
import { memoryInventoryStore } from '../server/inventory/store.ts';
import type { StudioUser } from '../server/me.ts';
import { handleUnitsRequest, type UnitDeps } from '../server/units/api.ts';
import { coverageFor, withApplicability } from '../server/units/coverage.ts';
import type { UnitTest } from '../src/units.ts';

function fixture() {
  const db = loadDb();
  const design = structuredClone(loadDesign('dc-led-lead'));
  const version: DesignVersionFile = {
    format: DESIGN_VERSION_FORMAT, designId: design.id, rev: 1, design: structuredClone(design),
    savedBy: 'test', savedAt: '2026-01-01T00:00:00Z', note: '', definitions: freezeDefinitions(design, db), depictions: {}, history: [],
  };
  const deps = {
    inventory: memoryInventoryStore(), drawings: memoryDrawingStore(), loadDb: () => db,
    designs: { read: () => design, list: () => [design] },
    versions: { revisions: () => [1], read: () => version },
  } as unknown as UnitDeps;
  return { deps, design, version };
}

it('uses effective working and saved limits, and never reuses a stale revision after replacement', async () => {
  const { deps, design, version } = fixture();
  const saved = () => coverageFor(deps, design.id, 1, 'continuity');
  const working = () => coverageFor(deps, design.id, undefined, 'continuity');
  const initial = await saved();
  expect(initial?.criteria?.continuityOhmsMax).toBe(5);
  deps.testDefaults = { continuityOhmsMax: 2 };
  expect((await saved())?.sha).not.toBe(initial?.sha);
  version.testCriteria = { continuityOhmsMax: 5 };
  await deps.drawings!.writeMeta(design.id, { test: { continuityOhmsMax: 1 } });
  expect((await working())?.criteria?.continuityOhmsMax).toBe(1);
  expect(await saved()).toEqual(initial);
  version.definitions.components[0]!.value = '220 Ω';
  expect((await saved())?.sha).not.toBe(initial?.sha);
  const at220 = await saved();
  version.design.joints.splice(1, 1);
  expect((await saved())?.sha).not.toBe(at220?.sha);
  const result: UnitTest = { id: 'ut-0000000001', design: design.id, unit: 'bat-0000000001.1', kind: 'continuity', result: 'pass', at: version.savedAt, by: 'fixture', coverage: initial! };
  const old = { ...result, coverage: { sha: 'before-criteria', rev: 1 } };
  const views = await withApplicability(deps, design.id, [result, old]);
  expect(views.map((v) => v.applies)).toEqual(['stale', 'stale']);
  expect(views[1]?.change).toContain('Retest');
});

it('looks up the first, 5001st and first invalid unit and pages past the former cutoff', async () => {
  const { deps, design } = fixture();
  const user = { name: 'test', role: 'owner' } as StudioUser;
  const received = await handleInventoryRequest({ method: 'POST', path: `/api/inventory/builds/${design.id}/receive`, body: { units: 5001 } }, deps, user);
  expect(received.status).toBe(201);
  const batch = (received.body as { batch: { id: string } }).batch.id;
  const get = (suffix: string) => handleUnitsRequest({ method: 'GET', path: `/api/units${suffix}` }, deps, user);
  for (const n of [1, 5000, 5001]) expect((await get(`/${batch}.${n}`)).body).toMatchObject({ unit: { n } });
  expect((await get(`/${batch}.5002`)).status).toBe(404);
  expect((await get('?limit=2')).body).toMatchObject({ total: 5001, nextOffset: 2 });
  expect((await get('?offset=5000')).body).toMatchObject({ total: 5001, units: [{ id: `${batch}.5001` }] });
  expect((await get('?limit=-1')).status).toBe(400);
});

it('queues latest tests across a large batch, separating failures and uncertainty, and scans outside a loaded page', async () => {
  const { memoryUnitTestStore } = await import('../server/units/store.ts');
  const { deps, design } = fixture();
  deps.unitTests = memoryUnitTestStore();
  const user = { name: 'test', role: 'owner' } as StudioUser;
  const received = await handleInventoryRequest({ method: 'POST', path: `/api/inventory/builds/${design.id}/receive`, body: { units: 100000, serials: ['scan:A-1'] } }, deps, user);
  expect(received.status).toBe(201);
  const batch = (received.body as { batch: { id: string } }).batch.id;
  const get = (query: string) => handleUnitsRequest({ method: 'GET', path: `/api/units?${query}` }, deps, user);
  const coverage = await coverageFor(deps, design.id, 1, 'continuity');
  expect(coverage?.sha).toBeTruthy();
  for (const [i, n] of [1, 2, 3, 100000, 1].entries()) {
    await deps.unitTests.add({
      unit: `${batch}.${n}`, design: design.id, id: `ut-000000000${i}`, at: `2026-03-01T00:00:0${i}Z`, by: 'tester',
      kind: 'continuity', result: i === 0 || n === 2 ? 'fail' : 'pass',
      coverage: n === 3 ? undefined : n === 100000 ? { sha: 'old' } : coverage,
    });
  }
  const plan = `design=${design.id}&rev=1&plan=continuity`;
  expect((await get(`${plan}&queue=review&limit=2`)).body).toMatchObject({
    total: 3, units: [{ n: 2 }, { n: 3 }], nextOffset: 2,
    groups: [{ coverage, counts: { pending: 99996, stale: 1, failed: 1, unknown: 1, passed: 1 } }],
  });
  expect((await get(`${plan}&queue=review&offset=2`)).body).toMatchObject({ units: [{ n: 100000 }] });
  expect((await get(`${plan}&queue=pending&offset=99995`)).body).toMatchObject({ units: [{ n: 99999 }] });
  expect((await get('plan=bench&limit=1')).body).toMatchObject({ total: 100000, units: [{ n: 1 }] });
  expect((await get('rev=2')).body).toMatchObject({ total: 0 });
  expect((await get('scan=scan%3AA-1')).body).toEqual({ id: `${batch}.1` });
  expect((await get(`scan=${batch}.100000`)).body).toEqual({ id: `${batch}.100000` });
  expect((await get(`scan=${batch}.100001`)).status).toBe(404);
  expect((await get('rev=2&scan=scan%3AA-1')).status).toBe(409);
});

it('only clears an old unit from review after an explicit check against an unchanged latest plan', async () => {
  const { memoryUnitTestStore } = await import('../server/units/store.ts');
  const { deps, design, version } = fixture();
  deps.unitTests = memoryUnitTestStore();
  const latest = { ...structuredClone(version), rev: 2, testCriteria: { continuityOhmsMax: 2 } };
  const revisions = [1, 2];
  deps.versions!.revisions = async () => revisions;
  deps.versions!.read = async (_id, rev) => rev === 1 ? version : latest;
  const user = { name: 'test', role: 'owner' } as StudioUser;
  const received = await handleInventoryRequest({ method: 'POST', path: `/api/inventory/builds/${design.id}/receive`, body: { units: 1, rev: 1 } }, deps, user);
  const unit = (received.body as { batch: { id: string } }).batch.id + '.1';
  const get = (suffix: string) => handleUnitsRequest({ method: 'GET', path: '/api/units' + suffix }, deps, user);
  const post = (target?: unknown) => handleUnitsRequest({ method: 'POST', path: `/api/units/${unit}/tests`, body: { kind: 'continuity', result: 'pass', target } }, deps, user);
  expect((await post()).body).toMatchObject({ test: { coverage: { rev: 1 }, applies: 'stale' } });
  expect((await get('?plan=continuity&queue=review')).body).toMatchObject({ total: 1 });
  const { target } = (await get(`/${unit}?plan=continuity`)).body as { target: { rev: number; sha: string } };
  expect(target.rev).toBe(2);
  expect((await post({ rev: 2 })).status).toBe(400);
  revisions.push(3);
  expect((await post(target)).status).toBe(409);
  revisions.pop();
  latest.testCriteria.continuityOhmsMax = 3;
  expect((await post(target)).status).toBe(409);
  latest.testCriteria.continuityOhmsMax = 2;
  expect((await post(target)).body).toMatchObject({ test: { coverage: { rev: 2 }, applies: 'current' } });
  expect((await get('?plan=continuity&queue=review')).body).toMatchObject({ total: 0 });
  expect((await get('/' + unit)).body).toMatchObject({ unit: { rev: 1 }, tests: [{ coverage: { rev: 2 } }, { coverage: { rev: 1 } }] });
});
