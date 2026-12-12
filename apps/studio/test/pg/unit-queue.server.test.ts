import { dataPath } from '@wirehub/catalog';
import { readCatalogTree } from '@wirehub/catalog/src/codec/tree.ts';
import { expect, it } from 'vitest';

import { openPg } from '../../server/pg/db.ts';
import { importCatalog } from '../../server/pg/import.ts';
import { pgUnitTestStore } from '../../server/pg/unit-tests.ts';
import { describePg, freshDatabase, testBlobs } from './harness.ts';

describePg('unit queue on Postgres', () => {
  it('stores the last unit in a 100000-unit build and restricts history by the exact unit ID set', async () => {
    const database = await freshDatabase();
    const handle = openPg(database.appUrl, { max: 2 });
    try {
      const { orgId } = await importCatalog(handle.db, { org: { slug: 'units', create: true }, files: readCatalogTree(dataPath('..')), blobs: testBlobs() });
      const store = pgUnitTestStore(handle.db, orgId);
      const ids = ['bat-0000000001.1', 'bat-0000000001.5001', 'bat-0000000001.100000'];
      for (const [index, unit] of ids.entries()) {
        await store.add({ id: `ut-000000000${index}`, unit, design: 'dc-led-lead', kind: 'bench', result: 'fail', at: '2026-01-01T00:00:00Z', by: 'tester' });
      }
      expect((await store.list({ units: new Set(ids.slice(1)) })).map(t => t.unit)).toEqual(ids.slice(1).reverse());
      expect(await store.list({ units: new Set() })).toEqual([]);
    } finally {
      await handle.close();
      await database.drop();
    }
  }, 120_000);
});
