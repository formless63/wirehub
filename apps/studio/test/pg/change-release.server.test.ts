import { dataPath } from '@wirehub/catalog';
import { readCatalogTree } from '@wirehub/catalog/src/codec/tree.ts';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { handleWorkbenchRequest, type WorkbenchDeps } from '../../server/api.ts';
import { changeTag } from '../../server/changes/api.ts';
import { openPg, type PgHandle } from '../../server/pg/db.ts';
import { pgWorkbenchDeps } from '../../server/pg/deps.ts';
import { runBlobGcJob } from '../../server/pg/gc.ts';
import { importCatalog } from '../../server/pg/import.ts';
import { SnapshotCache } from '../../server/pg/snapshot.ts';
import { describePg, freshDatabase, type TestDatabase, testBlobs } from './harness.ts';

describePg('change release transaction', () => {
  let database: TestDatabase;
  let pgh: PgHandle;
  beforeAll(async () => {
    database = await freshDatabase();
    pgh = openPg(database.appUrl, { max: 2 });
  }, 60_000);
  afterAll(async () => {
    await pgh?.close();
    await database?.drop();
  }, 60_000);

  it('rolls back the thread on stale catalog data, checks the order in SQL and commits both on retry', async () => {
    const blobs = testBlobs();
    const { orgId } = await importCatalog(pgh.db, { org: { slug: 'release', create: true }, files: readCatalogTree(dataPath('..')), blobs });
    const user = { name: 'Tester', source: 'local' as const };
    const fresh = (): WorkbenchDeps => ({ ...pgWorkbenchDeps({ cache: new SnapshotCache(pgh.db, orgId, { reuseMs: 0 }), db: pgh.db, blobs }), localUser: user });
    const id = 'de9-crossover';
    const at = '2026-10-09T00:00:00.000Z';
    const deps = fresh();
    const save = await handleWorkbenchRequest({ method: 'POST', path: '/api/designs/' + id + '/versions', body: { note: 'fixture' }, headers: { 'if-match': '*' } }, deps);
    expect(save.status, JSON.stringify(save.body)).toBe(201);
    const rev = (save.body as { version: { rev: number } }).version.rev;
    expect(rev).toBeGreaterThanOrEqual(0);
    expect(await fresh().versions!.read(id, rev)).toBeDefined();
    const order = await deps.changes!.save({
      id: 'chg-0123456789', number: 'CO-00001', title: 'Fixture', reason: '', kind: 'order', status: 'approved', version: 1,
      createdAt: at, updatedAt: at, createdBy: user, reviewers: [], items: [{ record: 'design:' + id, toRev: rev }],
    }, undefined, [{ action: 'approved', at, by: user }]);
    const request = { method: 'POST', path: '/api/changes/' + order.number + '/release', body: { acknowledge: true }, headers: { 'if-match': changeTag(order) } };
    const commit = deps.commit!;
    let entered = 0;
    const staleCatalog = await handleWorkbenchRequest(request, { ...deps, commit(set, derive) {
      set.changes.find((c) => c.kind === 'design-version')!.expect = 'stale';
      entered++;
      return commit(set, derive);
    } });
    expect(staleCatalog.status, JSON.stringify(staleCatalog.body)).toBe(409);
    expect(entered, JSON.stringify(staleCatalog.body)).toBe(1);
    expect(await fresh().changes!.get(order.number)).toEqual(order);
    const staleOrder = await handleWorkbenchRequest(request, { ...deps, async commit(set, derive) {
      await fresh().changes!.save({ ...order, status: 'draft' }, order.version, [{ action: 'withdrawn', at, by: user }]);
      entered++;
      return commit(set, derive);
    } });
    expect(entered, JSON.stringify(staleOrder.body)).toBe(2);
    expect(staleOrder.status).toBe(409);
    expect(await fresh().changes!.get(order.number)).toMatchObject({ status: 'draft', version: 2 });
    expect((await fresh().versions!.read(id, rev))?.release).toBeUndefined();
    const approved = await deps.changes!.save(order, 2, [{ action: 'approved', at, by: user }]);
    const success = await handleWorkbenchRequest({ ...request, headers: { 'if-match': changeTag(approved) } }, fresh());
    expect(success.status, JSON.stringify(success.body)).toBe(200);
    const done = await fresh().changes!.get(order.number);
    expect(done?.status).toBe('released');
    expect(done?.events.map((e) => e.action)).toEqual(['approved', 'withdrawn', 'approved', 'released']);
    const release = (await fresh().versions!.read(id, rev))?.release;
    expect(release?.changeOrder).toBe(order.number);
    expect(release?.archive?.sha256).toMatch(/^[0-9a-f]{64}$/);
    await runBlobGcJob({ job: { id: '', kind: 'blob-gc', status: 'running', request: {}, steps: [], createdAt: '' }, step: async () => {} },
      { db: pgh.db, orgId, blobs, graceHours: 0, orphanDays: 0, rowlessHours: 0 });
    const zip = await handleWorkbenchRequest({ method: 'GET', path: '/api/repro/designs/' + id + '/' + rev + '/package' }, fresh());
    expect(zip.status, JSON.stringify(zip.body)).toBe(200);
    expect(zip.headers?.['x-wirehub-sha256']).toBe(release!.archive!.sha256);
    expect(zip.bytes?.byteLength).toBe(release!.archive!.size);
    expect(await fresh().blob!(release!.archive!.sha256)).toBeUndefined();
  }, 120_000);
});
