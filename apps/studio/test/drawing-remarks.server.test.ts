/**
 * The hub's default drawing remarks (Settings › Documents): the drawing the server draws carries
 * them after the derived remarks and before the design's own; they are read with the rest of the
 * branding, so a saved revision prints the ones in force now and is rendered again when they change.
 */

import { loadDb, loadDesign } from '@wirehub/catalog';
import type { CableDesign } from '@wirehub/model';
import { beforeEach, describe, expect, it } from 'vitest';

import { routeWorkbenchRequest, type ApiResponse, type WorkbenchDeps } from '../server/api.ts';
import { memoryDocumentCache } from '../server/document-cache.ts';
import { formatDesignJson, type DesignStore } from '../server/designs.ts';
import { memoryDrawingStore } from '../server/drawings.ts';
import { BRANDING_PATH } from '../server/settings.ts';
import { memoryDocStore } from '../server/storage/doc-store.ts';
import { memoryVersionStore } from '../server/versions.ts';

const db = loadDb();
const ID = 'de9-crossover';
const DRAWING = `/api/designs/${ID}/documents/drawing?format=svg`;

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
  const drawings = memoryDrawingStore();
  drawings.writeMeta(ID, { revision: '1', title: 'DE-9 crossover lead', remarks: ['Design remark.'] });
  docs = memoryDocStore();
  deps = { designs: memoryDesigns([loadDesign(ID)]), loadDb: () => db, drawings, docs, versions: memoryVersionStore(), documentCache: memoryDocumentCache(), localUser: { name: 'Owner', source: 'local' } };
});

const get = (path: string): Promise<ApiResponse> => routeWorkbenchRequest({ method: 'GET', path }, deps);
const text = (answer: ApiResponse): string => new TextDecoder().decode(answer.bytes as Uint8Array);
const inOrder = (svg: string, parts: string[]): boolean => {
  const at = parts.map((part) => svg.indexOf(part));
  return at.every((i, n) => i >= 0 && (n === 0 || i > at[n - 1]!));
};

describe('the hub default drawing remarks on a served drawing', () => {
  it('prints them between the derived remarks and the design’s own, and nothing when none are set', async () => {
    const plain = await get(DRAWING);
    expect(plain.status).toBe(200);
    expect(inOrder(text(plain), ['All units 100% QC tested.', 'Design remark.'])).toBe(true);

    await docs.write(BRANDING_PATH, { remarks: ['Hub remark one.', 'Hub remark two.'] });
    const sheet = text(await get(DRAWING));
    expect(inOrder(sheet, ['All units 100% QC tested.', 'Hub remark one.', 'Hub remark two.', 'Design remark.'])).toBe(true);

    // a branding record without remarks draws what a hub with no settings draws
    await docs.write(BRANDING_PATH, {});
    expect(text(await get(DRAWING))).toBe(text(plain));
  });

  it('a saved revision prints the remarks in force now, and is rendered again when they change', async () => {
    await docs.write(BRANDING_PATH, { remarks: ['Hub remark one.'] });
    expect((await routeWorkbenchRequest({ method: 'POST', path: `/api/designs/${ID}/versions`, body: { note: 'first' }, headers: { 'if-match': '*' } }, deps)).status).toBe(201);
    const saved = await get(`${DRAWING}&rev=1`);
    expect(text(saved)).toContain('Hub remark one.');
    const key = saved.headers?.['X-WireHub-Render-Key'];
    expect(key).toMatch(/^[0-9a-f]{64}$/);

    await docs.write(BRANDING_PATH, { remarks: ['Hub remark, reworded.'] });
    const later = await get(`${DRAWING}&rev=1`);
    expect(later.headers?.['X-WireHub-Render-Key']).not.toBe(key);
    expect(text(later)).toContain('Hub remark, reworded.');
    expect(text(later)).not.toContain('Hub remark one.');
  });
});
