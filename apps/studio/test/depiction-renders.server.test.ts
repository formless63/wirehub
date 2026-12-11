/**
 * Renders through the artwork API (`specs/depictions.md` section 10): a supplied picture of a
 * connector is taken for what its bytes are (a PNG or an SVG), bounded, stored without metadata or anything that
 * runs, and anchored in its own picture without touching the depiction's drawn views. The store
 * is a pair of `Map`s and every picture is built here.
 */

import { Buffer } from 'node:buffer';
import { crc32 } from 'node:zlib';

import { MAX_RENDER_BYTES, MAX_RENDER_SIDE, loadDb } from '@wirehub/catalog';
import type { Db } from '@wirehub/model';
import { beforeEach, describe, expect, it } from 'vitest';

import { depictionFileHeaders, formatMetaJson, handleDepictionRequest, type DepictionApiResponse, type DepictionDeps, type DepictionStore } from '../server/depictions.ts';
import { makeJpeg, makePng } from './png-fixture.ts';

const db: Db = loadDb();
const CONNECTOR = 'de9-female';
const BOARD = 'pair-terminal-board';

const FACE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="32mm" height="13.5mm" viewBox="0 0 32 13.5"><rect x="1" y="1" width="30" height="11.5"/></svg>';
const HOSTILE_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40">',
  '<script>alert(1)</script>',
  '<rect x="4" y="4" width="32" height="32" fill="#c8ccd2" onload="boom()"/>',
  '<image href="https://example.invalid/x.png" width="4" height="4"/>',
  '</svg>',
].join('');

/** A PNG whose header claims `width` x `height`, every chunk checksum sound, with next to no pixel data. */
function claimedPng(width: number, height: number): Buffer {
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
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', Buffer.from([0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01])), chunk('IEND', Buffer.alloc(0))]);
}

function memoryStore(): DepictionStore & { metas: Map<string, string>; assets: Map<string, Uint8Array> } {
  const metas = new Map<string, string>();
  const assets = new Map<string, Uint8Array>();
  return {
    metas,
    assets,
    listDefIds: () => [...metas.keys()].sort(),
    readMeta: (defId) => (metas.has(defId) ? (JSON.parse(metas.get(defId)!) as Record<string, unknown>) : undefined),
    writeMeta: (defId, meta) => void metas.set(defId, formatMetaJson(meta)),
    readAsset: (defId, file) => assets.get(`${defId}/${file}`),
    writeAsset: (defId, file, content) => void assets.set(`${defId}/${file}`, typeof content === 'string' ? new TextEncoder().encode(content) : content),
    removeAsset: (defId, file) => void assets.delete(`${defId}/${file}`),
    dirFor: () => undefined,
  };
}

let store: ReturnType<typeof memoryStore>;
let deps: DepictionDeps;

beforeEach(() => {
  store = memoryStore();
  deps = { store, loadDb: () => db };
});

async function call(method: string, path: string, json?: unknown): Promise<DepictionApiResponse> {
  return await handleDepictionRequest(
    { method, path, ...(json === undefined ? {} : { raw: new TextEncoder().encode(JSON.stringify(json)), contentType: 'application/json' }) },
    deps,
  );
}

const upload = (defId: string, view: string, fileName: string, bytes: Uint8Array | string, extra: Record<string, unknown> = {}): Promise<DepictionApiResponse> =>
  call('POST', `/api/depictions/${defId}/${view}`, { fileName, data: Buffer.from(typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes).toString('base64'), ...extra });

const anchor = (defId: string, anchorFrame: string, pinAnchors: Record<string, unknown>): Promise<DepictionApiResponse> => call('PUT', `/api/depictions/${defId}/anchors`, { anchorFrame, pinAnchors });

function body(response: DepictionApiResponse): any {
  if ('bytes' in response) throw new Error('expected a JSON response, got bytes');
  return response.body;
}

const manifest = (defId: string): any => JSON.parse(store.metas.get(defId)!);

describe('uploading a render', () => {
  it('stores a PNG without its metadata, as the wire-side picture of the connector', async () => {
    const png = makePng(16, [{ type: 'tEXt', body: 'Comment\0taken at the bench' }]);
    const response = await upload(CONNECTOR, 'render-wire-side', 'housing.png', png);
    expect(response.status).toBe(201);
    expect(body(response)).toMatchObject({ view: 'render-wire-side', file: 'render-wire-side.png', kind: 'raster', frame: { widthUnits: 16, heightUnits: 16 }, unanchored: [] });
    const stored = Buffer.from(store.assets.get(`${CONNECTOR}/render-wire-side.png`)!);
    expect(stored.includes('taken at the bench')).toBe(false);
    expect(stored.length).toBeLessThan(png.length);
    expect(manifest(CONNECTOR).anchorFrame).toBe('render-wire-side');
    const served = await call('GET', `/api/depictions/${CONNECTOR}/render-wire-side`);
    expect(served).toMatchObject({ status: 200, contentType: 'image/png' });
  });

  it('offers render views on a connector and not on a board', async () => {
    expect(body(await call('GET', `/api/depictions/${CONNECTOR}`)).uploadableViews).toEqual(['schematic-symbol', 'mating-face', 'board-top', 'illustration', 'render-wire-side', 'render-mating', 'render-iso']);
    expect(body(await call('GET', `/api/depictions/${BOARD}`)).uploadableViews).toEqual(['schematic-symbol', 'mating-face', 'board-top', 'illustration']);
    const onBoard = await upload(BOARD, 'render-wire-side', 'board.png', makePng(16));
    expect(onBoard.status).toBe(422);
    expect(body(onBoard).error).toContain('not a connector or a connector body');
    expect(store.assets.size).toBe(0);
  });

  it('judges the file by its bytes, and writes nothing it refuses', async () => {
    const text = await upload(CONNECTOR, 'render-iso', 'picture.png', 'not a picture at all');
    expect(text.status).toBe(415);
    const heavy = await upload(CONNECTOR, 'render-iso', 'heavy.png', new Uint8Array(MAX_RENDER_BYTES + 1));
    expect(heavy.status).toBe(413);
    const wide = await upload(CONNECTOR, 'render-iso', 'wide.png', claimedPng(MAX_RENDER_SIDE + 1, 8));
    expect(wide.status).toBe(413);
    expect(body(wide).error).toContain(`${MAX_RENDER_SIDE} px a side`);
    const jpeg = await upload(CONNECTOR, 'render-iso', 'photo.png', makeJpeg(8, 4));
    expect(jpeg.status).toBe(415);
    expect(body(jpeg).error).toContain('a render is a PNG or an SVG');
    expect(store.metas.size).toBe(0);
    expect(store.assets.size).toBe(0);
  });

  it('keeps an SVG as drawn, with nothing that runs or reaches out, and serves it locked down', async () => {
    const response = await upload(CONNECTOR, 'render-mating', 'face.png', HOSTILE_SVG);
    expect(response.status).toBe(201);
    expect(body(response)).toMatchObject({ file: 'render-mating.svg', kind: 'vector', frame: { widthUnits: 40, heightUnits: 40 } });
    const stored = new TextDecoder().decode(store.assets.get(`${CONNECTOR}/render-mating.svg`)!);
    for (const gone of ['<script', 'onload', 'example.invalid', '<image']) expect(stored).not.toContain(gone);
    expect(stored).toContain('fill="#c8ccd2"');
    const served = await call('GET', `/api/depictions/${CONNECTOR}/render-mating`);
    expect(served).toMatchObject({ status: 200, contentType: 'image/svg+xml; charset=utf-8' });
    expect(depictionFileHeaders('image/svg+xml; charset=utf-8')).toMatchObject({ 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" });
  });
});

describe('anchoring a render', () => {
  beforeEach(async () => {
    expect((await upload(CONNECTOR, 'render-wire-side', 'housing.png', claimedPng(800, 600))).status).toBe(201);
  });

  it('writes the anchors on the render view and leaves the depiction\'s own set alone', async () => {
    const response = await anchor(CONNECTOR, 'render-wire-side', { '2': { x: 300, y: 200, note: 'dropped' }, '1': { x: 100, y: 200 } });
    expect(response.status).toBe(200);
    const meta = manifest(CONNECTOR);
    expect(meta.views['render-wire-side'].anchors).toEqual({ '1': { x: 100, y: 200 }, '2': { x: 300, y: 200 } });
    expect(meta.pinAnchors).toEqual({});
    expect(meta.anchorFrame).toBe('render-wire-side');
    const detail = body(response);
    expect(detail.views.find((view: { view: string }) => view.view === 'render-wire-side').anchors).toEqual({ '1': { x: 100, y: 200 }, '2': { x: 300, y: 200 } });
    expect(detail.unanchored).toEqual([]);
    // an empty set clears them
    expect((await anchor(CONNECTOR, 'render-wire-side', {})).status).toBe(200);
    expect(manifest(CONNECTOR).views['render-wire-side'].anchors).toBeUndefined();
  });

  it('refuses an anchor on something that is not a pin, or outside the picture', async () => {
    const before = store.metas.get(CONNECTOR);
    expect((await anchor(CONNECTOR, 'render-wire-side', { '99': { x: 1, y: 1 } })).status).toBe(422);
    const outside = await anchor(CONNECTOR, 'render-wire-side', { '1': { x: 801, y: 1 } });
    expect(outside.status).toBe(422);
    expect(body(outside).issues.map((issue: { code: string }) => issue.code)).toContain('render-anchor-outside-frame');
    expect(store.metas.get(CONNECTOR)).toBe(before);
  });

  it('lives beside a drawn face: each keeps its own anchors', async () => {
    await anchor(CONNECTOR, 'render-wire-side', { '1': { x: 100, y: 200 } });
    expect((await upload(CONNECTOR, 'mating-face', 'face.svg', FACE_SVG)).status).toBe(201);
    expect(manifest(CONNECTOR).anchorFrame).toBe('mating-face');
    expect((await anchor(CONNECTOR, 'mating-face', { '1': { x: 5, y: 5 }, '2': { x: 8, y: 5 } })).status).toBe(200);
    let meta = manifest(CONNECTOR);
    expect(meta.pinAnchors).toEqual({ '1': { x: 5, y: 5 }, '2': { x: 8, y: 5 } });
    expect(meta.views['render-wire-side'].anchors).toEqual({ '1': { x: 100, y: 200 } });
    expect((await anchor(CONNECTOR, 'render-wire-side', { '3': { x: 400, y: 300 } })).status).toBe(200);
    meta = manifest(CONNECTOR);
    expect(meta.pinAnchors).toEqual({ '1': { x: 5, y: 5 }, '2': { x: 8, y: 5 } });
    expect(meta.anchorFrame).toBe('mating-face');
    expect(meta.views['render-wire-side'].anchors).toEqual({ '3': { x: 400, y: 300 } });
  });

  it('keeps the anchors, to scale, when the picture is replaced by one of the same shape, and drops the old file', async () => {
    await anchor(CONNECTOR, 'render-wire-side', { '1': { x: 100, y: 200 } });
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><rect x="10" y="10" width="380" height="280" fill="#c8ccd2"/></svg>';
    const response = await upload(CONNECTOR, 'render-wire-side', 'housing.svg', svg);
    expect(response.status).toBe(201);
    expect(manifest(CONNECTOR).views['render-wire-side']).toMatchObject({ file: 'render-wire-side.svg', kind: 'vector', anchors: { '1': { x: 50, y: 100 } } });
    expect(store.assets.has(`${CONNECTOR}/render-wire-side.png`)).toBe(false);
    expect(store.assets.has(`${CONNECTOR}/render-wire-side.svg`)).toBe(true);
  });
});
