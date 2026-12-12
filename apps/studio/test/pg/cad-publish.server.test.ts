import { dataPath } from '@wirehub/catalog';
import { readCatalogTree } from '@wirehub/catalog/src/codec/tree.ts';
import { createRegistry } from '@wirehub/modules';
import fixture from '../fixtures/cad/publish.json' with { type: 'json' };
import type { CadItemResult } from '../../server/cad-publish.ts';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { handleWorkbenchRequest, type WorkbenchDeps } from '../../server/api.ts';
import { openPg, type PgHandle } from '../../server/pg/db.ts';
import { pgWorkbenchDeps } from '../../server/pg/deps.ts';
import { importCatalog } from '../../server/pg/import.ts';
import { SnapshotCache } from '../../server/pg/snapshot.ts';
import { describePg, freshDatabase, type TestDatabase, testBlobs } from './harness.ts';

const USER = { name: 'Tester', email: 'tester@example.invalid', source: 'session' as const };

describePg('guarded CAD on Postgres', () => {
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

  it('commits a receipt in the item transaction, reads through a new snapshot and replays without a commit', async () => {
    const blobs = testBlobs();
    const { orgId } = await importCatalog(pgh.db, { org: { slug: 'cad', create: true }, files: readCatalogTree(dataPath('..')), blobs });
    const fresh = (): WorkbenchDeps => ({
      ...pgWorkbenchDeps({ cache: new SnapshotCache(pgh.db, orgId, { reuseMs: 0 }), db: pgh.db, blobs }),
      modules: createRegistry([]),
    });
    const post = async (item: unknown, dry = false) => {
      const response = await handleWorkbenchRequest({ method: 'POST', path: '/api/imports/cad' + (dry ? '?dryRun=1' : ''), body: { ...fixture, items: [item] }, user: USER }, fresh());
      expect(response.status).toBe(200);
      return (response.body as { items: CadItemResult[] }).items[0]!;
    };
    const cache = new SnapshotCache(pgh.db, orgId, { reuseMs: 0 });
    const before = BigInt(await cache.version());
    const plan = await post(fixture.items[0], true);
    expect(plan.action, JSON.stringify(plan)).toBe('created');
    expect(BigInt(await cache.version())).toBe(before);
    const item = { ...fixture.items[0], expected: plan.expected };
    const saved = await post(item);
    expect(saved.action, JSON.stringify(saved)).toBe('created');
    const read = await handleWorkbenchRequest({ method: 'GET', path: saved.receipt!.url, user: USER }, fresh());
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({ source: { ...fixture.source, variant: 'round', item: 'outer', receipt: saved.receipt!.id } });
    expect(await post(item)).toMatchObject({ action: 'unchanged', receipt: saved.receipt });
    expect(BigInt(await cache.version())).toBe(before + 1n);
  }, 120_000);
});
