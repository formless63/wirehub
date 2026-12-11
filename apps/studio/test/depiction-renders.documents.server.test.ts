/**
 * A connector's render in the documents a design prints (`specs/depictions.md` section 10): the
 * build sheet draws its landings over the wire-side picture once the pins are anchored, the
 * schematic is the one it was, and a saved revision keeps the picture it was saved with. Over a
 * copy of the catalog's artwork in a temporary directory; the picture is built here.
 */

import { Buffer } from 'node:buffer';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';

import { loadDb, loadDesign } from '@wirehub/catalog';
import type { CableDesign } from '@wirehub/model';
import { afterAll, describe, expect, it } from 'vitest';

import { routeWorkbenchRequest, type ApiResponse, type WorkbenchDeps } from '../server/api.ts';
import { fileDepictionStore, handleDepictionRequest, type DepictionApiResponse, type DepictionStore } from '../server/depictions.ts';
import { formatDesignJson, type DesignStore } from '../server/designs.ts';
import { memoryDrawingStore } from '../server/drawings.ts';
import { memoryVersionStore } from '../server/versions.ts';

const db = loadDb();
const ID = 'de9-crossover';
const CONNECTOR = 'de9-female';

const work = mkdtempSync(join(tmpdir(), 'wirehub-renders-'));
const art = join(work, 'depictions');
cpSync(fileURLToPath(new URL('../../../packages/catalog/depictions', import.meta.url)), art, { recursive: true });
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** A grey 8-bit RGB PNG of the given size, one shade a row. */
function png(width: number, height: number, shade: number): Buffer {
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
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, shade)]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))), chunk('IEND', Buffer.alloc(0))]);
}

function memoryDesigns(seed: CableDesign[]): DesignStore {
  const files = new Map(seed.map((d) => [d.id, formatDesignJson(d)]));
  return {
    list: () => [...files.keys()].sort().map((id) => ({ id, label: (JSON.parse(files.get(id) as string) as CableDesign).label })),
    has: (id) => files.has(id),
    read: (id) => (files.has(id) ? (JSON.parse(files.get(id) as string) as CableDesign) : undefined),
    write: (id, design) => {
      files.set(id, formatDesignJson(design));
      return { changed: true };
    },
    remove: (id) => void files.delete(id),
  };
}

const store: DepictionStore = fileDepictionStore(art);
const deps: WorkbenchDeps = {
  designs: memoryDesigns([loadDesign(ID)]),
  loadDb: () => db,
  drawings: memoryDrawingStore(),
  versions: memoryVersionStore(art),
  now: () => '2026-09-25T10:00:00.000Z',
  localUser: { name: 'Owner', source: 'local' },
  depictions: store,
};

const get = (path: string): Promise<ApiResponse> => routeWorkbenchRequest({ method: 'GET', path }, deps);
const text = (r: ApiResponse): string => new TextDecoder().decode(r.bytes);
const artwork = (method: string, path: string, json: unknown): Promise<DepictionApiResponse> =>
  handleDepictionRequest({ method, path, raw: new TextEncoder().encode(JSON.stringify(json)), contentType: 'application/json' }, { store, loadDb: () => db });
const upload = (bytes: Buffer): Promise<DepictionApiResponse> => artwork('POST', `/api/depictions/${CONNECTOR}/render-wire-side`, { fileName: 'housing.png', data: bytes.toString('base64') });

/** every pin of the connector on a grid inside a 400 x 200 picture */
const anchors = Object.fromEntries(db.connectors.find((c) => c.id === CONNECTOR)!.pins.map((pin, i) => [pin.id, { x: 40 + (i % 5) * 80, y: 60 + Math.floor(i / 5) * 80 }]));

describe('a connector render in a design\'s documents', () => {
  it('reaches the build sheet once its pins are anchored, changes no schematic, and stays with a saved revision', async () => {
    const sheetBefore = text(await get(`/api/designs/${ID}/documents/build-sheet`));
    const schematicBefore = text(await get(`/api/designs/${ID}/documents/schematic`));
    expect(sheetBefore).not.toContain('bf-picture');

    // the picture alone changes nothing: no pin is anchored on it yet
    const first = png(400, 200, 180);
    expect((await upload(first)).status).toBe(201);
    expect(text(await get(`/api/designs/${ID}/documents/build-sheet`))).toBe(sheetBefore);

    expect((await artwork('PUT', `/api/depictions/${CONNECTOR}/anchors`, { anchorFrame: 'render-wire-side', pinAnchors: anchors })).status).toBe(200);
    const sheet = text(await get(`/api/designs/${ID}/documents/build-sheet`));
    expect(sheet).toContain(`<image class="bf-picture" href="data:image/png;base64,${first.toString('base64')}"`);
    expect(sheet).toContain('>Wire side</text>');
    // the drawn face and its anchors are where they were
    expect(text(await get(`/api/designs/${ID}/documents/schematic`))).toBe(schematicBefore);

    const saved = await routeWorkbenchRequest({ method: 'POST', path: `/api/designs/${ID}/versions`, body: { note: 'with a render' }, headers: { 'if-match': '*' } }, deps);
    expect(saved.status).toBe(201);

    // a picture of another shape replaces it: its anchors are gone, so today's sheet draws the face again
    expect((await upload(png(300, 300, 90))).status).toBe(201);
    expect(text(await get(`/api/designs/${ID}/documents/build-sheet`))).not.toContain('bf-picture');
    // the revision still prints the picture and the anchors it was saved with
    const rev = text(await get(`/api/designs/${ID}/documents/build-sheet?rev=${(saved.body as { version: { rev: number } }).version.rev}`));
    expect(rev).toContain(`<image class="bf-picture" href="data:image/png;base64,${first.toString('base64')}"`);
  });
});
