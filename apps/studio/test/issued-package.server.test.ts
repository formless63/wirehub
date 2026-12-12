import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadDb, loadDesign } from '@wirehub/catalog';
import { createVersion } from '@wirehub/model';
import { expect, it, vi } from 'vitest';

import { handleWorkbenchRequest, type WorkbenchDeps } from '../server/api.ts';
import { memoryDrawingStore } from '../server/drawings.ts';
import { zipEntries } from '../server/repro/inside.ts';
import { ENGINEERING_PATH } from '../server/settings.ts';
import { memoryDocStore } from '../server/storage/doc-store.ts';
import { fileVersionStore, memoryVersionStore, versionTag } from '../server/versions.ts';

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const id = 'de9-crossover';
const at = '2026-10-09T00:00:00.000Z';
const get = (deps: WorkbenchDeps, path: string) => handleWorkbenchRequest({ method: 'GET', path }, deps);
const download = (deps: WorkbenchDeps, key = id) => get(deps, '/api/repro/designs/' + key + '/1/package');

async function fixture(root?: string) {
  const design = loadDesign(id);
  const db = loadDb();
  const versions = root === undefined ? memoryVersionStore() : fileVersionStore((key) => join(root, key));
  const docs = memoryDocStore();
  const drawings = memoryDrawingStore();
  const deps: WorkbenchDeps = {
    versions, drawings, docs, now: () => at, localUser: { name: 'Tester', source: 'local' },
    designs: { has: () => true, list: () => [], read: () => design, write: () => ({ changed: false }), remove: () => undefined },
    loadDb: () => db, testDefaults: { continuityOhmsMax: 3 },
  };
  const file = createVersion({ design, db, at, rev: 1, by: 'Tester', note: 'fixture' });
  await versions.write({ ...file, depictions: { 'de9-female': { 'missing.svg': 'sha256:' + 'a'.repeat(64) } } });
  const step = async (action: string) => handleWorkbenchRequest({
    method: 'POST', path: '/api/designs/' + id + '/versions/1/' + action,
    body: { acknowledge: true, comment: 'checked' }, headers: { 'if-match': versionTag((await versions.read(id, 1))!) },
  }, deps);
  return { deps, versions, docs, drawings, step };
}

it.each(['approve', 'release'])('keeps the exact %s ZIP, including criteria and all available shop sheets, and refuses corrupt bytes', async (action) => {
  const { deps, versions, docs, drawings, step } = await fixture();
  expect((await download(deps)).headers?.['x-wirehub-package']).toBe('regenerated');
  if (action === 'approve') {
    await docs.write(ENGINEERING_PATH, { approvals: { enabled: true } });
    expect((await step('submit')).status).toBe(200);
  }
  const issued = await step(action);
  expect(issued.status, JSON.stringify(issued.body)).toBe(200);
  const archive = (await versions.read(id, 1))!.release!.archive!;
  expect(archive.testCriteria?.['continuityOhmsMax']).toBe(3);
  const first = await download(deps);
  expect(first.headers?.['x-wirehub-package']).toBe('issued');
  expect(sha(first.bytes!)).toBe(archive.sha256);
  const zip = zipEntries(first.bytes!)!;
  const path = (name: string) => id + '-rev1/' + name;
  const read = (name: string) => JSON.parse(new TextDecoder().decode(zip.get(path(name))));
  expect(read('inputs/test-criteria.json')).toEqual(read('documents/continuity.json').parameters);
  expect(read('record/design-version.json').release.archive).toBeUndefined();
  expect(read('manifest.json').subject.package).toBe('issued');
  expect(read('manifest.json').missing).toHaveLength(archive.missing);
  expect(read('manifest.json').missing).toContainEqual(expect.objectContaining({ why: 'Saved artwork unavailable' }));
  for (const row of read('manifest.json').files) expect(sha(zip.get(path(row.path))!)).toBe(row.sha256);
  for (const name of ['build-sheet.html', 'bom.html', 'bom.csv', 'cut-list.csv', 'test-spec.html', 'drawing.svg', 'labels.svg', 'labels.csv']) {
    expect(zip.has(path('documents/' + name)), name).toBe(true);
  }
  deps.testDefaults = { continuityOhmsMax: 1 };
  await drawings.writeMeta(id, { title: 'Later', test: { continuityOhmsMax: 2 } });
  const exported = await get(deps, '/api/designs/' + id + '/exports/continuity.json?rev=1');
  expect(JSON.parse(new TextDecoder().decode(exported.bytes)).parameters.continuityOhmsMax).toBe(3);
  deps.loadDb = () => { throw new Error('A download must not rerender'); };
  expect(sha((await download(deps)).bytes!)).toBe(archive.sha256);
  versions.readArtworkBlob = () => new Uint8Array(archive.size);
  expect((await download(deps)).status).toBe(503);
  versions.readArtworkBlob = () => undefined;
  expect((await download(deps)).status).toBe(503);
});

it('does not archive a preview or a release refused at commit', async () => {
  const { deps, versions, step } = await fixture();
  const write = vi.spyOn(versions, 'writeArtwork');
  const preview = await step('release?dryRun=1');
  expect(preview.body).toMatchObject({ dryRun: true });
  expect(write).not.toHaveBeenCalled();
  delete deps.versions!.readArtworkBlob;
  expect((await step('release')).status).toBe(503);
  expect(write).not.toHaveBeenCalled();
  expect((await versions.read(id, 1))?.release).toBeUndefined();
});

it('retains issued ZIPs on disk across a design rename and reload', async () => {
  const root = mkdtempSync(join(tmpdir(), 'issued-zip-'));
  try {
    const { deps, versions, step } = await fixture(root);
    expect((await step('release')).status).toBe(200);
    const first = await download(deps);
    await versions.move(id, 'renamed');
    deps.versions = fileVersionStore((key) => join(root, key));
    expect(sha((await download(deps, 'renamed')).bytes!)).toBe(sha(first.bytes!));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
