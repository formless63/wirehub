import { dataPath, loadDb, loadDesign } from '@wirehub/catalog';
import { readCatalogTree } from '@wirehub/catalog/src/codec/tree.ts';
import { expect, it } from 'vitest';

import { openPg } from '../../server/pg/db.ts';
import { importCatalog } from '../../server/pg/import.ts';
import { pgInventoryStore } from '../../server/pg/inventory.ts';
import { reserve, completeUnits } from '../../server/inventory/engine.ts';
import { deriveRequirement } from '../../server/inventory/requirements.ts';
import { resolveVariant, variantDesign } from '../../server/inventory/variant.ts';
import { describePg, freshDatabase, testBlobs } from './harness.ts';

describePg('Lineup builds on Postgres', () => {
  it('retains the selected SKU and length through reservation, completion and readback', async () => {
    const database = await freshDatabase();
    const handle = openPg(database.appUrl, { max: 2 });
    try {
      const { orgId } = await importCatalog(handle.db, { org: { slug: 'units', create: true }, files: readCatalogTree(dataPath('..')), blobs: testBlobs() });
      const store = pgInventoryStore(handle.db, orgId);
      const design = loadDesign('dc-led-lead');
      const db = loadDb();
      db.products = [{ id: 'leads', label: 'Leads', src: '', variants: [{ id: 'long', design: design.id, partNumber: 'TEST-L', lengthMm: 900 }] }];
      const buildVariant = resolveVariant(db, design, { product: 'leads', variant: 'long' });
      const need = deriveRequirement(variantDesign(design, buildVariant), db, 1, { pct: 0, perCutMm: 0 });
      const hold = await store.transact('tester', tx => reserve(tx, need, { partial: true, buildVariant }));
      const { batch } = await store.transact('tester', tx => completeUnits(tx, hold.id, { units: 1, materialException: 'External parts' }, undefined));
      await store.read(async tx => {
        expect((await tx.reservation(hold.id))?.buildVariant).toEqual(buildVariant);
        expect((await tx.batch(batch.id))?.buildVariant).toEqual(buildVariant);
      });
    } finally {
      await handle.close();
      await database.drop();
    }
  }, 120_000);
});
