/**
 * Connector renders on Postgres (`specs/depictions.md` section 10): an uploaded picture and its
 * anchors are stored in the database's depiction store, the build sheet draws on it, a saved
 * revision keeps it, and a replacement of another kind removes the file it replaces.
 */

import { Buffer } from 'node:buffer';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

import { dataPath, loadDb } from '@wirehub/catalog';
import { readCatalogTree } from '@wirehub/catalog/src/codec/tree.ts';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { handleWorkbenchRequest, transactingDepictionDeps } from '../../server/api.ts';
import { fsBlobStore } from '../../server/blobs.ts';
import { handleDepictionRequest, type DepictionApiResponse } from '../../server/depictions.ts';
import { openPg, type PgHandle } from '../../server/pg/db.ts';
import { pgWorkbenchDeps } from '../../server/pg/deps.ts';
import { importCatalog } from '../../server/pg/import.ts';
import { SnapshotCache } from '../../server/pg/snapshot.ts';
import { describePg, freshDatabase, type TestDatabase } from './harness.ts';

const ID = 'de9-crossover';
const CONNECTOR = 'de9-female';

/** A grey 8-bit RGB PNG, built here. */
function png(width: number, height: number): Buffer {
  const chunk = (type: string, body: Buffer): Buffer => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(body.length);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'latin1'), body])));
    return Buffer.concat([head, Buffer.from(type, 'latin1'), body, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 170)]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))), chunk('IEND', Buffer.alloc(0))]);
}

describePg('connector renders on Postgres', () => {
  let database: TestDatabase;
  let pgh: PgHandle;
  let work: string;
  let orgId: string;
  let blobs: ReturnType<typeof fsBlobStore>;

  beforeAll(async () => {
    database = await freshDatabase();
    pgh = openPg(database.appUrl, { max: 4 });
    work = mkdtempSync(join(tmpdir(), 'wirehub-pg-renders-'));
    blobs = fsBlobStore(join(work, 'blobs'));
    orgId = (await importCatalog(pgh.db, { org: { slug: 'starter', create: true }, files: readCatalogTree(dataPath('..')), blobs })).orgId;
  }, 60_000);
  afterAll(async () => {
    await pgh?.close();
    await database?.drop();
    rmSync(work, { recursive: true, force: true });
  }, 60_000);

  it('stores a render and its anchors, draws the build sheet on it, and keeps it in a revision', async () => {
    const db = loadDb();
    const deps = pgWorkbenchDeps({ cache: new SnapshotCache(pgh.db, orgId, { reuseMs: 0 }), db: pgh.db, blobs });
    const artwork = (method: string, path: string, json: unknown): Promise<DepictionApiResponse> =>
      handleDepictionRequest(
        { method, path, raw: new TextEncoder().encode(JSON.stringify(json)), contentType: 'application/json' },
        transactingDepictionDeps({ store: deps.depictions!, loadDb: () => db }, deps),
      );
    const sheet = async (query = ''): Promise<string> => {
      const r = await handleWorkbenchRequest({ method: 'GET', path: `/api/designs/${ID}/documents/build-sheet${query}` }, deps);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return new TextDecoder().decode(r.bytes);
    };
    const said = (r: DepictionApiResponse): string => JSON.stringify('body' in r ? r.body : '');

    const before = await sheet();
    expect(before).not.toContain('bf-picture');

    const picture = png(400, 200);
    const uploaded = await artwork('POST', `/api/depictions/${CONNECTOR}/render-wire-side`, { fileName: 'housing.png', data: picture.toString('base64') });
    expect(uploaded.status, said(uploaded)).toBe(201);
    // the drawn face the catalog came with is still the depiction's anchor frame
    const meta = (await deps.depictions!.readMeta(CONNECTOR)) as { anchorFrame: string; views: Record<string, unknown> };
    expect(meta.anchorFrame).toBe('mating-face');
    expect(Object.keys(meta.views)).toContain('render-wire-side');

    const pins = db.connectors.find((c) => c.id === CONNECTOR)!.pins;
    const pinAnchors = Object.fromEntries(pins.map((pin, i) => [pin.id, { x: 40 + (i % 5) * 80, y: 60 + Math.floor(i / 5) * 80 }]));
    const anchored = await artwork('PUT', `/api/depictions/${CONNECTOR}/anchors`, { anchorFrame: 'render-wire-side', pinAnchors });
    expect(anchored.status, said(anchored)).toBe(200);

    const drawn = await sheet();
    expect(drawn).toContain(`<image class="bf-picture" href="data:image/png;base64,${picture.toString('base64')}"`);

    const saved = await handleWorkbenchRequest({ method: 'POST', path: `/api/designs/${ID}/versions`, body: { note: 'with a render' }, headers: { 'if-match': '*' } }, deps);
    expect(saved.status, JSON.stringify(saved.body)).toBe(201);
    const rev = (saved.body as { version: { rev: number } }).version.rev;

    // an SVG of the same proportions replaces the PNG: the anchors follow it to scale and the PNG is gone
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect x="10" y="10" width="180" height="80" fill="#c8ccd2"/></svg>';
    const replaced = await artwork('POST', `/api/depictions/${CONNECTOR}/render-wire-side`, { fileName: 'housing.svg', data: Buffer.from(svg).toString('base64') });
    expect(replaced.status, said(replaced)).toBe(201);
    expect(await deps.depictions!.readAsset(CONNECTOR, 'render-wire-side.png')).toBeUndefined();
    expect(await deps.depictions!.readAsset(CONNECTOR, 'render-wire-side.svg')).toBeDefined();
    expect(await sheet()).toContain('<image class="bf-picture" href="data:image/svg+xml;charset=utf-8,');
    // the revision prints the picture it was saved with
    expect(await sheet(`?rev=${rev}`)).toContain(`<image class="bf-picture" href="data:image/png;base64,${picture.toString('base64')}"`);
  }, 120_000);
});
