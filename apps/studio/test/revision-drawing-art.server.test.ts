/**
 * A saved revision keeps the drawing art its parts drew with: its drawing sheet shows the traced
 * faces and side-view profiles the working copy showed when it was saved, whatever happens to the
 * library's art afterwards. A revision saved before versions kept art draws today's.
 */

import { loadDb, loadDesign } from '@wirehub/catalog';
import type { CableDesign, Db, DesignVersionFile, DrawingArtData } from '@wirehub/model';
import { beforeEach, describe, expect, it } from 'vitest';

import { routeWorkbenchRequest, type ApiResponse, type WorkbenchDeps } from '../server/api.ts';
import { renderContextOf, renderKeyOf } from '../server/documents.ts';
import { formatDesignJson, type DesignStore } from '../server/designs.ts';
import { memoryDrawingStore } from '../server/drawings.ts';
import { memoryDocStore } from '../server/storage/doc-store.ts';
import { memoryVersionStore } from '../server/versions.ts';
import { withLoadedVersion } from './loaded-version.ts';

// the starter crossover lead on a connector nobody has drawn: without art its face is the numbered pin grid
const SOCKET = 'example-socket-9';
const catalog = loadDb();
const db: Db = {
  ...catalog,
  connectors: [...catalog.connectors, (({ body: _body, partNumber: _pn, ...rest }) => ({ ...rest, id: SOCKET, label: 'Example socket, 9-way', family: 'example', src: 'synthetic example' }))(catalog.connectors.find((c) => c.id === 'de9-female')!)],
};
const ID = 'de9-crossover';
const DESIGN: CableDesign = (() => {
  const design = loadDesign(ID);
  return { ...design, instances: { ...design.instances, connectors: design.instances.connectors.map((c) => ({ ...c, def: SOCKET })) } };
})();

// a traced face and a hood profile with shapes nothing else on the sheet has
const FACE_MARK = 'M3 3H37V17H3Z';
const HOOD_MARK = 'M11 -3L19 -3L19 3L11 3Z';
const face = (mark: string): unknown => ({
  material: 'Synthetic face',
  width: 40,
  height: 20,
  art: [{ d: 'M0 0H40V20H0Z', stroke: '#000000', width: 1 }, { d: mark, stroke: '#000000', width: 1 }],
  pins: ['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((id, i) => ({ id, x: 4 + i * 4, y: 10, w: 3, h: 3, shape: 'circle' })),
  labels: [],
  src: 'synthetic example',
});
const hood = {
  label: 'Synthetic hood',
  units: 'mm',
  view: 'side',
  views: { side: { box: [0, -8, 30, 8], fills: [{ d: 'M0 -8L30 -8L30 8L0 8Z' }], edges: `M0 -8L30 -8L30 8L0 8Z${HOOD_MARK}`, exit: [0, 0], mating: [30, 0] } },
  src: 'synthetic example',
};
const ART: DrawingArtData = { src: 'synthetic example', faces: { [SOCKET]: face(FACE_MARK) }, profiles: { 'de9-backshell': hood } };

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

let deps: WorkbenchDeps;
let live: Db;

beforeEach(() => {
  live = { ...db, drawingArt: ART };
  const drawings = memoryDrawingStore();
  drawings.writeMeta(ID, { revision: '1', title: 'DE-9 crossover lead' });
  deps = {
    designs: memoryDesigns([DESIGN]),
    loadDb: () => live,
    drawings,
    docs: memoryDocStore(),
    versions: memoryVersionStore(),
    now: () => '2026-09-25T10:00:00.000Z',
    localUser: { name: 'Owner', source: 'local' },
  };
});

const call = async (method: string, path: string, body?: unknown): Promise<ApiResponse> => routeWorkbenchRequest(await withLoadedVersion({ method, path, ...(body === undefined ? {} : { body }) }, deps), deps);
const sheet = async (rev?: number): Promise<string> => {
  const answer = await call('GET', `/api/designs/${ID}/documents/drawing?format=svg${rev === undefined ? '' : `&rev=${rev}`}`);
  expect(answer.status).toBe(200);
  return new TextDecoder().decode(answer.bytes);
};
const caveats = async (rev?: number): Promise<string[]> => {
  const answer = await call('GET', `/api/designs/${ID}/documents/drawing/caveats${rev === undefined ? '' : `?rev=${rev}`}`);
  expect(answer.status).toBe(200);
  return (answer.body as { caveats: string[] }).caveats;
};
/** how often each mark is drawn, and whether the sheet says a face or an outline is missing */
const drawn = (svg: string): { faces: number; hoods: number; generic: boolean } => ({
  faces: svg.split(FACE_MARK).length - 1,
  hoods: svg.split(HOOD_MARK.slice(0, 6)).length - 1,
  generic: svg.includes('Generic outline'),
});
const save = async (note: string): Promise<DesignVersionFile> => {
  const saved = await call('POST', `/api/designs/${ID}/versions`, { note });
  expect(saved.status).toBe(201);
  const file = await deps.versions!.read(ID, 1);
  if (file === undefined) throw new Error('fixture: the version was not stored');
  return file;
};

describe('a saved revision and the hub\'s drawing art', () => {
  it('draws the traced faces and profiles the working copy draws', async () => {
    const working = drawn(await sheet());
    expect(working.faces).toBeGreaterThan(0);
    expect(working.hoods).toBeGreaterThan(0);
    expect(working.generic).toBe(false);
    const file = await save('with art');
    expect(file.definitions.drawingArt?.faces).toEqual({ [SOCKET]: face(FACE_MARK) });
    expect(file.definitions.drawingArt?.profiles?.['de9-backshell']).toEqual(hood);
    expect(drawn(await sheet(1))).toEqual(working);
    expect(await caveats(1)).toEqual(await caveats());
    expect((await caveats(1)).join('\n')).not.toContain('no traced face yet');
  });

  it('keeps drawing the art it was saved with after the library\'s art is retraced or removed', async () => {
    await save('with art');
    const saved = await sheet(1);
    live = { ...db, drawingArt: { ...ART, faces: { [SOCKET]: face('M5 5H35V15H5Z') } } };
    expect(await sheet(1)).toBe(saved);
    expect(drawn(await sheet()).faces).toBe(0);
    live = db;
    expect(await sheet(1)).toBe(saved);
    expect((await caveats()).join('\n')).toContain('no traced face yet');
    expect(await caveats(1)).not.toEqual(await caveats());
  });

  it('a part with no art when it was saved gains none later', async () => {
    live = db;
    const file = await save('no art yet');
    expect(file.definitions.drawingArt?.faces).toEqual({ [SOCKET]: null });
    const saved = await sheet(1);
    live = { ...db, drawingArt: ART };
    expect(await sheet(1)).toBe(saved);
    expect(drawn(saved).faces).toBe(0);
    expect((await caveats(1)).join('\n')).toContain('no traced face yet');
    expect(drawn(await sheet()).faces).toBeGreaterThan(0);
  });

  it('a revision saved before versions kept art draws today\'s', async () => {
    const file = await save('an older file');
    const { drawingArt: _art, ...definitions } = file.definitions;
    await deps.versions!.write({ ...file, definitions });
    expect(drawn(await sheet(1))).toEqual(drawn(await sheet()));
    expect((await caveats(1)).join('\n')).not.toContain('no traced face yet');
    live = db;
    expect(drawn(await sheet(1)).faces).toBe(0);
    expect((await caveats(1)).join('\n')).toContain('no traced face yet');
  });

  it('an older revision that is not released gets a render key of its own, so a render stored without the art is redone', async () => {
    const file = await save('an older file');
    expect((await renderContextOf(deps, ID, file)).art).toBeUndefined();
    const { drawingArt: _art, ...definitions } = file.definitions;
    const older = { ...file, definitions };
    await deps.versions!.write(older);
    const context = await renderContextOf(deps, ID, older);
    expect(context.art).toBe('library');
    const { art: _key, ...before } = context;
    expect(renderKeyOf(context, 'documents/drawing.svg')).not.toBe(renderKeyOf(before, 'documents/drawing.svg'));
    // released, its stored render stays as released: the key it had
    expect((await call('POST', `/api/designs/${ID}/versions/1/release`, {})).status).toBe(200);
    const released = await deps.versions!.read(ID, 1);
    expect(released?.definitions.drawingArt).toBeUndefined();
    expect((await renderContextOf(deps, ID, released!)).art).toBeUndefined();
  });
});
