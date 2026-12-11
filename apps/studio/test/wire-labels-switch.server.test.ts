/**
 * The generated wire labels switched off for the hub (Settings › Documents, `wireLabels: off`)
 * and back on by a design's own `wireLabels`: every document route that lists or draws them
 * follows, on the server as in the browser.
 */

import { loadDb, loadDesign } from '@wirehub/catalog';
import { withWireLabels, type CableDesign } from '@wirehub/model';
import { beforeEach, describe, expect, it } from 'vitest';

import { routeWorkbenchRequest, type ApiResponse, type WorkbenchDeps } from '../server/api.ts';
import { formatDesignJson, type DesignStore } from '../server/designs.ts';
import { memoryDrawingStore } from '../server/drawings.ts';
import { BRANDING_PATH } from '../server/settings.ts';
import { memoryDocStore } from '../server/storage/doc-store.ts';
import { memoryVersionStore } from '../server/versions.ts';

const db = loadDb();
const ID = 'de9-crossover';
const OWN = 'dc-y-splitter';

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
let docs: ReturnType<typeof memoryDocStore>;

beforeEach(() => {
  docs = memoryDocStore();
  // one design leaves the labels to the hub, the other asks for them
  deps = { designs: memoryDesigns([loadDesign(ID), withWireLabels(loadDesign(OWN), 'on')]), loadDb: () => db, drawings: memoryDrawingStore(), docs, versions: memoryVersionStore(), localUser: { name: 'Owner', source: 'local' } };
});

const get = (path: string): Promise<ApiResponse> => routeWorkbenchRequest({ method: 'GET', path }, deps);
const text = (answer: ApiResponse): string => new TextDecoder().decode(answer.bytes as Uint8Array);

describe('the hub turns the generated wire labels off', () => {
  it('prints them while the setting is unset', async () => {
    expect(text(await get(`/api/designs/${ID}/documents/labels?format=svg`))).toContain('data-label=');
    expect(text(await get(`/api/designs/${ID}/documents/labels?format=csv`))).toContain('W1-A');
    expect(text(await get(`/api/designs/${ID}/documents/build-sheet?format=html`))).toContain('data-labels="wire"');
  });

  it('leaves them out of the label sheet, the CSV, the build sheet and the formboard', async () => {
    const board = text(await get(`/api/designs/${ID}/documents/formboard?format=svg&scale=1&page=1`));
    expect(board).toContain('W1-A');
    await docs.write(BRANDING_PATH, { wireLabels: 'off', src: 'test' });
    const sheet = await get(`/api/designs/${ID}/documents/labels?format=svg`);
    expect(sheet.status).toBe(200);
    expect(text(sheet)).not.toContain('data-label=');
    expect(text(await get(`/api/designs/${ID}/documents/labels?format=csv`))).not.toContain('W1-A');
    expect(text(await get(`/api/designs/${ID}/exports/labels.csv`))).not.toContain('W1-A');
    expect(text(await get(`/api/designs/${ID}/documents/build-sheet?format=html`))).not.toContain('data-labels="wire"');
    const off = text(await get(`/api/designs/${ID}/documents/formboard?format=svg&scale=1&page=1`));
    expect(off).not.toContain('W1-A');
    // the run is still called W1 on the overview's runs table
    expect(text(await get(`/api/designs/${ID}/documents/formboard?format=svg`))).toContain('W1 ');
  });

  it('a design that sets its own keeps them', async () => {
    await docs.write(BRANDING_PATH, { wireLabels: 'off', src: 'test' });
    expect(text(await get(`/api/designs/${OWN}/documents/labels?format=csv`))).toContain('W1-A');
    expect(text(await get(`/api/designs/${OWN}/documents/build-sheet?format=html`))).toContain('data-labels="wire"');
  });
});
