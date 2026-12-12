import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadDb, loadDesign } from '@wirehub/catalog';
import { createVersion } from '@wirehub/model';
import { describe, expect, it, vi } from 'vitest';

import { handleWorkbenchRequest, type WorkbenchDeps } from '../server/api.ts';
import { changeTag } from '../server/changes/api.ts';
import { fileChangeStore, memoryChangeStore } from '../server/changes/store.ts';
import { memoryDocumentCache } from '../server/document-cache.ts';
import { ENGINEERING_PATH } from '../server/settings.ts';
import { memoryDocStore } from '../server/storage/doc-store.ts';
import { fileVersionStore, memoryVersionStore } from '../server/versions.ts';

const fault = vi.hoisted(() => ({ target: '' }));
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  return { ...fs, renameSync(from: string, to: string) {
    if (fault.target === to) throw new Error('Interrupted rename');
    fs.renameSync(from, to);
  } };
});

const id = 'de9-crossover';
const design = loadDesign(id);
const db = loadDb();
const at = '2026-10-09T00:00:00.000Z';
const user = { name: 'Tester', source: 'local' as const };
const number = 'CO-00001';
const version = (rev: number) => createVersion({ design, db, rev, at, by: user.name, note: 'fixture' });

async function setup(root?: string) {
  const changes = root === undefined ? memoryChangeStore() : fileChangeStore(join(root, '.changes'));
  const versions = root === undefined ? memoryVersionStore() : fileVersionStore((key) => join(root, 'versions', key));
  await versions.write(version(1));
  const docs = memoryDocStore();
  await docs.write(ENGINEERING_PATH, { approvals: { enabled: true } });
  const deps: WorkbenchDeps = {
    designs: { has: () => true, read: () => design, list: () => [], write: () => ({ changed: false }), remove: () => undefined },
    versions, docs, changes, loadDb: () => db, now: () => at, localUser: user, documentCache: memoryDocumentCache(),
  };
  const order = await changes.save({
    id: 'chg-0123456789', number, title: 'Fixture', reason: '', kind: 'order', status: 'approved', version: 1,
    createdAt: at, updatedAt: at, createdBy: user, reviewers: [], items: [{ record: 'design:' + id, toRev: 1 }],
  }, undefined, [{ action: 'approved', at, by: user }]);
  const act = (action: string) => handleWorkbenchRequest({ method: 'POST', path: '/api/changes/' + number + '/' + action, body: { acknowledge: true }, headers: { 'if-match': changeTag(order) } }, deps);
  const render = async (path: string) => {
    const answer = await handleWorkbenchRequest({ method: 'GET', path: '/api/designs/' + id + '/documents/' + path }, deps);
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    return new TextDecoder().decode(answer.bytes);
  };
  return { act, changes, versions, render, deps };
}

describe('release authorization and drawing evidence', () => {
  it.each(['withdraw', 'release'])('one ETag admits one transition when %s starts first', async (first) => {
    const { act, changes, versions, render } = await setup();
    const released = first === 'release';
    const [winner, loser] = await Promise.all([act(first), act(released ? 'withdraw' : 'release')]);
    expect(winner.status, JSON.stringify(winner.body)).toBe(200);
    expect(loser.status).toBe(409);
    expect(loser.events).toBeUndefined();
    const order = await changes.get(number);
    expect(order?.status).toBe(released ? 'released' : 'draft');
    expect(order?.events.map((e) => e.action)).toEqual(['approved', released ? 'released' : 'withdrawn']);
    expect((await versions.read(id, 1))?.release?.changeOrder).toBe(released ? number : undefined);
    if (!released) return;
    expect(winner.events?.map((e) => e.type)).toEqual(['change.released', 'version.released']);
    const bom = await render('bom?format=html&rev=released');
    expect(bom).toContain('RELEASED · CO-00001');
    expect(bom).not.toContain('UNAPPROVED');
    const drawing = await render('drawing?format=svg&rev=released');
    expect(drawing).toContain('SHL-00001');
    expect(drawing).toContain('HW-00001');
  });

  it('preserves prior drawing rows and honors an existing direct release after enabling approvals', async () => {
    const { render, versions } = await setup();
    await versions.write({ ...version(1), release: { at, by: user.name, label: 'Rev 1', layout: 'bands-8', assembly: 'sheet', spelling: 'mold', revCell: 'drawing' } });
    const drawing = await render('drawing?format=svg&rev=released');
    expect(drawing).not.toContain('SHL-00001');
    expect(drawing).not.toContain('HW-00001');
    const bom = await render('bom?format=html&rev=released');
    expect(bom).toContain('RELEASED · Tester');
    expect(bom).not.toContain('UNAPPROVED');
  });

  it('reads each historical version once even for old layouts, with a fresh view on every request', async () => {
    const { versions, render } = await setup();
    for (let rev = 1; rev <= 50; rev++) await versions.write({ ...version(rev), release: { at, by: user.name, label: 'Rev ' + rev } });
    const read = vi.spyOn(versions, 'read');
    const url = 'drawing?format=svg&rev=released';
    const cold = await render(url);
    expect(read).toHaveBeenCalledTimes(50);
    expect(await render(url)).toBe(cold);
    expect(read).toHaveBeenCalledTimes(100);
  });

  it.each(['startup', 'next request'])('finishes an interrupted release exactly once on %s', async (recovery) => {
    const root = mkdtempSync(join(tmpdir(), 'order-release-'));
    const dir = join(root, '.changes');
    try {
      const { act, versions, deps } = await setup(root);
      fault.target = join(dir, 'state.json');
      await expect(act('release')).rejects.toThrow('Interrupted rename');
      fault.target = '';
      expect(existsSync(join(dir, 'release.pending'))).toBe(true);
      expect((await versions.read(id, 1))?.release?.changeOrder).toBe(number);
      if (recovery === 'next request') {
        const answer = await handleWorkbenchRequest({ method: 'GET', path: '/api/designs/' + id + '/versions' }, deps);
        expect(answer.status).toBe(200);
        expect(existsSync(join(dir, 'release.pending'))).toBe(false);
        expect((await act('withdraw')).status).toBe(409);
      }
      const recovered = await fileChangeStore(dir).get(number);
      expect(recovered?.status).toBe('released');
      expect(recovered?.events.map((e) => e.action)).toEqual(['approved', 'released']);
      expect(await fileChangeStore(dir).get(number)).toEqual(recovered);
      expect(existsSync(join(dir, 'release.pending'))).toBe(false);
    } finally {
      fault.target = '';
      rmSync(root, { recursive: true, force: true });
    }
  });
});
