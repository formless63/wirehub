/**
 * A design's harness labels (`labels`) over the API: a save with a list that is not the documented
 * shape is refused, one naming a run the design does not have is saved with its finding, and every
 * document route that lists, prints or draws labels carries them.
 */

import { loadDb, loadDesign } from '@wirehub/catalog';
import { withHarnessLabels, type CableDesign } from '@wirehub/model';
import { beforeEach, describe, expect, it } from 'vitest';

import { routeWorkbenchRequest, type ApiResponse, type WorkbenchDeps } from '../server/api.ts';
import { formatDesignJson, type DesignStore } from '../server/designs.ts';
import { memoryDrawingStore } from '../server/drawings.ts';
import { memoryDocStore } from '../server/storage/doc-store.ts';
import { memoryVersionStore } from '../server/versions.ts';

const db = loadDb();
const ID = 'dc-y-splitter';
const labelled = (): CableDesign =>
  withHarnessLabels(loadDesign(ID), [
    { id: 'main', at: { segment: 'w1', end: 'a', offsetMm: 120 }, friendly: 'P1 end' },
    { id: 'split', at: { mechanical: 'm1' }, lines: ['SPLITTER'] },
  ]);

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

beforeEach(() => {
  deps = { designs: memoryDesigns([labelled()]), loadDb: () => db, drawings: memoryDrawingStore(), docs: memoryDocStore(), versions: memoryVersionStore(), localUser: { name: 'Owner', source: 'local' } };
});

const get = (path: string): Promise<ApiResponse> => routeWorkbenchRequest({ method: 'GET', path }, deps);
const text = (answer: ApiResponse): string => new TextDecoder().decode(answer.bytes as Uint8Array);

describe('harness labels over the API', () => {
  it('a save keeps them, refuses two with one id, and keeps a label on a missing run as a finding', async () => {
    const etag = async (): Promise<string> => ((await get(`/api/designs/${ID}`)) as { headers?: Record<string, string> }).headers?.['ETag'] ?? '';
    const one = withHarnessLabels(loadDesign(ID), [{ id: 'main', at: { segment: 'w1', end: 'b', offsetMm: 60 } }, { id: 'second', at: { mechanical: 'm1' } }]);
    const good = await routeWorkbenchRequest({ method: 'PUT', path: `/api/designs/${ID}`, body: one, headers: { 'if-match': await etag() } }, deps);
    expect(good.status).toBe(200);
    expect((deps.designs.read(ID) as CableDesign).labels).toEqual(one.labels);
    const twice = withHarnessLabels(loadDesign(ID), [{ id: 'main', at: { mechanical: 'm1' } }, { id: 'main', at: { mechanical: 'm1' } }]);
    const refused = await routeWorkbenchRequest({ method: 'PUT', path: `/api/designs/${ID}`, body: twice, headers: { 'if-match': await etag() } }, deps);
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(refused.body)).toContain('label-duplicate-id');
    expect((deps.designs.read(ID) as CableDesign).labels).toEqual(one.labels);
    // a run that is not there is a design finding: saved, and shown
    const astray = withHarnessLabels(loadDesign(ID), [{ id: 'main', at: { segment: 'w9', end: 'a', offsetMm: 10 } }]);
    const saved = await routeWorkbenchRequest({ method: 'PUT', path: `/api/designs/${ID}`, body: astray, headers: { 'if-match': await etag() } }, deps);
    expect(saved.status).toBe(200);
    expect((deps.designs.read(ID) as CableDesign).labels).toEqual(astray.labels);
    // its documents still render: the label is listed, and no sheet draws it
    expect(text(await get(`/api/designs/${ID}/documents/labels?format=csv`))).toContain('harness:main');
    expect((await get(`/api/designs/${ID}/documents/drawing?format=svg`)).status).toBe(200);
    expect((await get(`/api/designs/${ID}/documents/formboard?format=svg`)).status).toBe(200);
    expect((await get(`/api/designs/${ID}/documents/build-sheet?format=html`)).status).toBe(200);
  });

  it('the label documents print them after the wire labels', async () => {
    const csv = text(await get(`/api/designs/${ID}/documents/labels?format=csv`)).trim().split('\n');
    expect(csv).toHaveLength(1 + 6 + 2);
    expect(csv[7]).toContain('harness:main');
    expect(csv[8]).toContain('harness:split');
    expect(text(await get(`/api/designs/${ID}/documents/labels?format=svg`))).toContain('data-label="harness:main"');
    const tape = await get(`/api/designs/${ID}/documents/labels?format=svg&preset=tze-12-231&page=7`);
    expect(tape.status).toBe(200);
    expect(text(tape)).toContain('P1 end');
  });

  it('the build sheet, the formboard and the drawing show where each goes', async () => {
    const sheet = text(await get(`/api/designs/${ID}/documents/build-sheet?format=html`));
    expect(sheet).toContain('data-labels="harness-kit"');
    expect(sheet).toContain('120 mm from the source end of W1');
    expect(text(await get(`/api/designs/${ID}/documents/formboard?format=svg&scale=1&page=1`))).toContain('data-marker="harness:main"');
    expect(text(await get(`/api/designs/${ID}/documents/drawing?format=svg`))).toContain('ra-assembly-label');
  });
});
