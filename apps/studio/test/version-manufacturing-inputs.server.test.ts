/** Saved manufacturing inputs, rendered and packaged from memory without a release. */
import { createHash } from 'node:crypto';
import { loadDb, loadDesign } from '@wirehub/catalog';
import { drawingArtProblems } from '@wirehub/docs';
import { createVersion, editVersion, formatVersionJson, versionDb } from '@wirehub/model';
import { describe, expect, it } from 'vitest';
import { routeWorkbenchRequest, type WorkbenchDeps } from '../server/api.ts';
import { renderContextOf } from '../server/documents.ts';
import { memoryDrawingStore } from '../server/drawings.ts';
import { handleReproRequest } from '../server/repro/api.ts';
import { zipEntries } from '../server/repro/inside.ts';
import { memoryDocStore } from '../server/storage/doc-store.ts';
import { memoryVersionStore, workingStatus } from '../server/versions.ts';

const id = 'de9-crossover';
const at = '2026-11-01T00:00:00.000Z';
const path = 'M1 2H39V19H1Z';
const face = {
  material: 'Synthetic socket', width: 40, height: 20,
  art: [{ d: path, stroke: '#000000', width: 1 }],
  pins: [{ id: '1', x: 10, y: 10, w: 6, h: 6, shape: 'circle' }], labels: [], src: 'synthetic example',
};

describe('saved manufacturing inputs', () => {
  it('keeps a frozen face and effective limits through render, input changes and portable export', async () => {
    const design = loadDesign(id);
    const db = structuredClone(loadDb());
    db.drawingArt = { faces: { 'de9-female': structuredClone(face), unrelated: face } };
    expect(drawingArtProblems(db.drawingArt)).toEqual([]);
    const drawings = memoryDrawingStore();
    await drawings.writeMeta(id, { revision: '1', test: { isolationVolts: 250 } });
    const versions = memoryVersionStore();
    const deps: WorkbenchDeps = {
      designs: { has: () => true, read: () => design, list: () => [], write: () => ({ changed: false }), remove: () => undefined },
      versions, drawings, docs: memoryDocStore(), loadDb: () => db, now: () => at,
      testDefaults: { continuityOhmsMax: 3, isolationVolts: 125 }, localUser: { name: 'test', source: 'local' },
    };
    const render = async (url: string) => {
      const response = await routeWorkbenchRequest({ method: 'GET', path: `/api/designs/${id}/${url}` }, deps);
      expect(response.status).toBe(200);
      return new TextDecoder().decode(response.bytes);
    };
    expect(await render('documents/drawing?format=svg')).toContain(path);
    const save = await routeWorkbenchRequest({ method: 'POST', path: `/api/designs/${id}/versions`, body: { note: 'capture' }, headers: { 'if-match': '*' } }, deps);
    expect(save.status).toBe(201);
    const version = (await versions.read(id, 1))!;
    expect(version.definitions.drawingArt).toEqual({ faces: { 'de9-female': face } });
    expect(version.testCriteria).toMatchObject({ continuityOhmsMax: 3, isolationVolts: 250 });
    const before = await renderContextOf(deps, id, version);
    const continuity = await render('exports/continuity.json?rev=1');
    expect(JSON.parse(continuity).parameters).toEqual(version.testCriteria);
    db.drawingArt.faces = {};
    deps.testDefaults = { continuityOhmsMax: 2 };
    expect((await workingStatus(deps, id, design)).inputsChanged).toEqual(['drawing art', 'test criteria']);
    expect((await renderContextOf(deps, id, version)).inputs).toEqual(before.inputs);
    expect(await render('documents/drawing?format=svg&rev=1')).toContain(path);
    expect(await render('documents/drawing?format=svg')).not.toContain(path);
    expect(await render('exports/continuity.json?rev=1')).toBe(continuity);
    expect(JSON.parse(await render('exports/continuity.json')).parameters.continuityOhmsMax).toBe(2);

    const bytes = new TextEncoder().encode('<svg/>');
    const hash = createHash('sha256').update(bytes).digest('hex');
    await versions.write({ ...version, depictions: { 'de9-female': { 'face.svg': `sha256:${hash}`, 'lost.svg': `sha256:${'a'.repeat(64)}` } } });
    versions.readArtworkBlob = (_, key) => key === `${hash}.svg` ? bytes : undefined;
    const answer = await handleReproRequest({ method: 'GET', path: `/api/repro/designs/${id}/1/package` }, deps);
    expect(answer.status).toBe(200);
    const zip = zipEntries(new Uint8Array(answer.bytes!))!;
    const read = (name: string) => new TextDecoder().decode(zip.get(`${id}-rev1/${name}`));
    expect(JSON.parse(read('inputs/test-criteria.json'))).toEqual(version.testCriteria);
    expect(JSON.parse(read('inputs/drawing-art.json'))).toEqual(version.definitions.drawingArt);
    expect(read(`inputs/depictions/${hash}.svg`)).toBe('<svg/>');
    expect(JSON.parse(read('manifest.json')).missing).toContainEqual(expect.objectContaining({ why: 'Saved artwork unavailable' }));
    expect(read('documents/drawing.svg')).toContain(path);
    expect(read('documents/continuity.json')).toBe(continuity);
  });

  it('distinguishes no art at save from a legacy file and only imports new parts on edit', () => {
    const db = structuredClone(loadDb());
    const design = structuredClone(loadDesign(id));
    delete db.drawingArt;
    const file = createVersion({ design, db, rev: 1, at, by: 'test', note: 'capture' });
    expect(file.definitions.drawingArt).toEqual({});
    db.drawingArt = { faces: { 'de9-female': face, 'jst-xh-2-dc': face }, profiles: { 'de9-backshell.de9-female': {} } };
    expect(versionDb(file.definitions, db).drawingArt).toEqual({});
    design.instances.connectors.push({ id: 'j3', def: 'jst-xh-2-dc' });
    expect(editVersion(file, design, db, at, 'test').definitions.drawingArt).toEqual({ faces: { 'jst-xh-2-dc': face } });
    delete file.definitions.drawingArt;
    expect(versionDb(file.definitions, db).drawingArt).toBeUndefined();
    expect(formatVersionJson(file)).not.toMatch(/drawingArt|testCriteria/);
  });
});
