/**
 * CAD publish (`docs/cad-publish.md`) on the file backend: a dry run plans and
 * writes nothing; a publish creates the records with their provenance and
 * model; the same revision again is unchanged (no bytes needed); a new
 * revision updates the board through its importer; a hash mismatch is
 * refused; and the `imports:write` scope reaches this route only.
 */

import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { kicadPcb } from '@wirehub/module-board-import/test/synthetic.ts';
import { afterAll, describe, expect, it } from 'vitest';

import { scopeFor } from '../server/auth/tokens.ts';
import { IMPORTS_WRITE_SCOPE, tokenHasScope } from '../server/auth/imports-grant.ts';

const work = mkdtempSync(join(tmpdir(), 'wirehub-cad-publish-'));
const catalogPackage = fileURLToPath(new URL('../../../packages/catalog', import.meta.url));
cpSync(join(catalogPackage, 'data'), join(work, 'catalog', 'data'), { recursive: true });
cpSync(join(catalogPackage, 'depictions'), join(work, 'catalog', 'depictions'), { recursive: true });
process.env.WIREHUB_CATALOG_DIR = join(work, 'catalog', 'data');
process.env.MODEL_CACHE_DIR = join(work, 'model-cache');
afterAll(() => {
  delete process.env.WIREHUB_CATALOG_DIR;
  delete process.env.MODEL_CACHE_DIR;
  rmSync(work, { recursive: true, force: true });
});

const USER = { name: 'Cad Person', email: 'cad@example.com', source: 'session' as const };
const STL = 'solid shell\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 10 0\nendloop\nendfacet\nendsolid shell\n';
const file = (role: string, name: string, content: string, withData = true): Record<string, unknown> => {
  const bytes = Buffer.from(content);
  return { role, name, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.byteLength, ...(withData ? { data: bytes.toString('base64') } : {}) };
};
const manifest = (revision: string, board: string, withData = true): Record<string, unknown> => ({
  schema: 'wirehub.cad-publish/1',
  source: { system: 'example-cad', project: 'adapter', revision, revisionLabel: `Rev ${revision}`, url: 'https://cad.example.com/p/adapter' },
  items: [
    { key: 'main-board', kind: 'pcba', label: 'Synthetic adapter', revision: '2', files: [file('kicad_pcb', 'adapter.kicad_pcb', board, withData)] },
    { key: 'case', kind: 'shell', label: 'Adapter case', files: [file('stl', 'case.stl', STL, withData)] },
  ],
});

type Result = { items: { key: string; action: string; reason?: string; record?: { kind: string; id: string; url: string }; impact?: { designs: string[] }; needs?: string[] }[]; dryRun: boolean };

describe('CAD publish', () => {
  it('plans, creates, keeps, updates and refuses', async () => {
    const { defaultWorkbenchDeps } = await import('../server/default-deps.ts');
    const { boardImportRegistry } = await import('./board-import-scenario.ts');
    const { handleWorkbenchRequest } = await import('../server/api.ts');
    const deps = defaultWorkbenchDeps({ modules: boardImportRegistry });
    const post = async (body: unknown, dry = false): Promise<{ status: number; body: Result }> => {
      const answer = await handleWorkbenchRequest({ method: 'POST', path: `/api/imports/cad${dry ? '?dryRun=1' : ''}`, body, user: USER }, deps);
      return { status: answer.status, body: answer.body as Result };
    };
    const board = kicadPcb();

    // a dry run: the plan, nothing written
    const plan = await post(manifest('r1', board), true);
    expect(plan.status).toBe(200);
    expect(plan.body.dryRun).toBe(true);
    expect(plan.body.items.map((i) => `${i.key}:${i.action}`)).toEqual(['main-board:created', 'case:created']);
    const boardId = plan.body.items[0]!.record!.id;
    expect((await deps.loadDb()).pcbas.some((p) => p.id === boardId)).toBe(false);

    // the publish: records with their provenance, drafts, and the board's model linked
    const done = await post(manifest('r1', board));
    expect(done.body.items.map((i) => `${i.key}:${i.action}`), JSON.stringify(done.body)).toEqual(['main-board:created', 'case:created']);
    const db = await deps.loadDb();
    const pcba = db.pcbas.find((p) => p.id === boardId)!;
    expect(pcba.lifecycle).toBe('draft');
    expect(pcba.cadSource).toMatchObject({ system: 'example-cad', project: 'adapter', item: 'main-board', revision: 'r1', revisionLabel: 'Rev r1' });
    const shell = db.mechanicals!.find((m) => m.id === done.body.items[1]!.record!.id)!;
    expect(shell.lifecycle).toBe('draft');
    expect(shell.kind).toBe('shell');
    expect((await deps.modelLinks!.get(`pcbas/${boardId}`))?.sourceKind).toBe('kicad-board');
    expect((await deps.modelLinks!.get(`mechanicals/${shell.id}`))?.asset).toMatch(/^[0-9a-f]{64}$/);

    // the same revision again, without the bytes: unchanged
    const again = await post(manifest('r1', board, false));
    expect(again.body.items.map((i) => `${i.key}:${i.action}`)).toEqual(['main-board:unchanged', 'case:unchanged']);

    // a new revision with a changed board file: updated through the board importer, same record
    const changed = board.replace('(kicad_pcb', '(kicad_pcb\n\t(generator "example-cad")');
    const next = await post(manifest('r2', changed));
    expect(next.body.items.map((i) => `${i.key}:${i.action}`), JSON.stringify(next.body)).toEqual(['main-board:updated', 'case:updated']);
    expect(next.body.items[0]!.record!.id).toBe(boardId);
    expect(next.body.items[0]!.impact).toMatchObject({ designs: [] });
    expect((await deps.loadDb()).pcbas.find((p) => p.id === boardId)!.cadSource?.revision).toBe('r2');

    // bytes that do not hash to the sha256 given: refused, nothing written
    const bad = manifest('r3', changed) as { items: { files: { data?: string }[] }[] };
    bad.items[0]!.files[0]!.data = Buffer.from(`${changed}\n`).toString('base64');
    const refused = await post(bad);
    expect(refused.body.items[0]).toMatchObject({ action: 'refused', reason: expect.stringContaining('hash mismatch') });
    expect((await deps.loadDb()).pcbas.find((p) => p.id === boardId)!.cadSource?.revision).toBe('r2');
  }, 120_000);

  it("serves a published drawing from the record's vendor documents", async () => {
    const { defaultWorkbenchDeps } = await import('../server/default-deps.ts');
    const { boardImportRegistry } = await import('./board-import-scenario.ts');
    const { handleWorkbenchRequest } = await import('../server/api.ts');
    const deps = defaultWorkbenchDeps({ modules: boardImportRegistry });
    const call = (method: string, path: string, body?: unknown) => handleWorkbenchRequest({ method, path, user: USER, ...(body === undefined ? {} : { body }) }, deps);
    const PDF = '%PDF-1.4\n% synthetic drawing\n%%EOF\n';
    const drawing = file('drawing', 'bracket.pdf', PDF);
    const done = await call('POST', '/api/imports/cad', {
      schema: 'wirehub.cad-publish/1',
      source: { system: 'example-cad', project: 'bracket', revision: 'r1', revisionLabel: 'Rev A' },
      items: [
        { key: 'board', kind: 'pcba', label: 'Synthetic bracket board', files: [file('kicad_pcb', 'bracket.kicad_pcb', kicadPcb()), drawing] },
        { key: 'bracket', kind: 'shell', label: 'Synthetic bracket', files: [file('stl', 'bracket.stl', STL), drawing] },
      ],
    });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    const items = (done.body as Result).items;
    expect(items.map((i) => i.action), JSON.stringify(items)).toEqual(['created', 'created']);
    const db = await deps.loadDb();
    const pcba = db.pcbas.find((p) => p.id === items[0]!.record!.id)!;
    const shell = db.mechanicals!.find((m) => m.id === items[1]!.record!.id)!;
    for (const record of [pcba, shell]) {
      expect(record.vendorDocs).toEqual([{ asset: drawing['sha256'], label: 'Drawing Rev A (bracket.pdf)', src: expect.stringContaining('example-cad') }]);
    }
    // the PDF opens from the asset store by its content address, as a PDF
    const got = await call('GET', `/api/assets/${drawing['sha256'] as string}`);
    expect(got.status).toBe(200);
    expect(got.contentType).toBe('application/pdf');
    expect(Buffer.from(got.bytes!).toString()).toBe(PDF);
    expect((await call('GET', `/api/assets/${'0'.repeat(64)}`)).status).toBe(404);
    expect((await call('GET', '/api/assets/not-an-id')).status).toBe(400);
    // read-guarded like every other asset: a read scope, behind the sign-in gate
    expect(scopeFor('GET', `/api/assets/${drawing['sha256'] as string}`)).toBe('read');
  }, 120_000);

  it('only creates drafts, even when an importer claims release, and preserves existing lifecycle and revision history', async () => {
    const { defaultWorkbenchDeps } = await import('../server/default-deps.ts');
    const { boardImportRegistry } = await import('./board-import-scenario.ts');
    const { handleWorkbenchRequest } = await import('../server/api.ts');
    const { newItemRevision } = await import('@wirehub/model');
    const { readItemRevisions, writeItemRevisions } = await import('../server/item-revisions.ts');
    const modules: typeof boardImportRegistry = {
      ...boardImportRegistry,
      importers: () => boardImportRegistry.importers().map((importer) => ({
        ...importer,
        async import(input, db) {
          const proposal = await importer.import(input, db);
          for (const board of proposal.definitions?.pcbas ?? proposal.updates?.pcbas ?? []) {
            board.lifecycle = 'released';
            board.status = 'active';
          }
          return proposal;
        },
      })),
    };
    const deps = defaultWorkbenchDeps({ modules });
    const structure = (await deps.loadDb()).wires[0]!.structure;
    const items = [
      { key: 'board', kind: 'pcba', files: [file('kicad_pcb', 'sample.kicad_pcb', kicadPcb())] },
      { key: 'wire', kind: 'wire', stock: { structure }, files: [] },
      ...['mechanical', 'shell', 'mold', 'mould'].map((kind) => ({ key: kind, kind, files: [file('stl', kind + '.stl', STL)] })),
    ].map((item) => ({ ...item, id: 'state-' + item.key, label: 'State ' + item.key, lifecycle: 'released', status: 'active' }));
    const post = async (revision: string) => {
      const body = { schema: 'wirehub.cad-publish/1', source: { system: 'fixture', project: 'state', revision }, items };
      const answer = await handleWorkbenchRequest({ method: 'POST', path: '/api/imports/cad', body, user: USER }, deps);
      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
      return (answer.body as Result).items;
    };
    const created = await post('initial');
    expect(created.map((i) => i.action), JSON.stringify(created)).toEqual(items.map(() => 'created'));
    const db = await deps.loadDb();
    const records = [...db.pcbas, ...db.wires, ...(db.mechanicals ?? [])];
    for (const { id } of items) {
      const record = records.find((r) => r.id === id);
      expect(record?.lifecycle, id).toBe('draft');
      expect(record).not.toHaveProperty('status');
    }

    // Seed historical states directly in the disposable fixture, without a release action.
    const store = deps.definitions!;
    const board = db.pcbas.find((b) => b.id === 'state-board')!;
    const { lifecycle: _old, ...legacy } = board;
    await store.write('pcbas', (await store.list('pcbas')).map((b) => b.id === board.id ? { ...legacy, status: 'legacy' as const } : b));
    const shell = db.mechanicals!.find((m) => m.id === 'state-shell')!;
    const released = { ...shell, lifecycle: 'released' as const };
    await store.write('mechanicals', (await store.list('mechanicals')).map((m) => m.id === shell.id ? released : m));
    const stamp = { at: '2026-01-01T00:00:00Z', by: 'fixture' };
    const snapshot = { ...newItemRevision([], 'mechanical', shell.id, released, { ...stamp, note: 'fixture' }), release: { ...stamp, label: 'A' } };
    await writeItemRevisions(deps.docs!, 'mechanicals', [snapshot]);
    const updated = await post('next');
    expect(updated.map((i) => i.action), JSON.stringify(updated)).toEqual(items.map(() => 'updated'));
    const next = await deps.loadDb();
    const nextBoard = next.pcbas.find((b) => b.id === board.id)!;
    expect(nextBoard.lifecycle).toBeUndefined();
    expect(nextBoard.status).toBe('legacy');
    expect(next.mechanicals!.find((m) => m.id === shell.id)).toMatchObject({ lifecycle: 'released', cadSource: { revision: 'next' } });
    expect(next.wires.find((w) => w.id === 'state-wire')?.lifecycle).toBe('draft');
    expect((await readItemRevisions(deps.docs, 'mechanicals', shell.id)).revisions).toEqual([snapshot]);
  }, 120_000);

  it('gives imports:write this route only', () => {
    expect(scopeFor('POST', '/api/imports/cad')).toBe(IMPORTS_WRITE_SCOPE);
    expect(scopeFor('POST', '/api/imports/cad?dryRun=1')).toBe(IMPORTS_WRITE_SCOPE);
    const grant = ['read', IMPORTS_WRITE_SCOPE];
    expect(tokenHasScope(grant, scopeFor('POST', '/api/imports/cad')!)).toBe(true);
    for (const [m, p] of [['POST', '/api/definitions/pcbas'], ['PUT', '/api/definitions/mechanicals/x'], ['POST', '/api/models/pcbas/x/upload'], ['POST', '/api/batch'], ['PUT', '/api/docs/a/b.json'], ['DELETE', '/api/definitions/pcbas/x']] as const) {
      expect(tokenHasScope(grant, scopeFor(m, p)!), `${m} ${p}`).toBe(false);
    }
    expect(tokenHasScope(grant, scopeFor('GET', '/api/definitions/pcbas')!)).toBe(true);
    // a catalog:write token may publish too
    expect(tokenHasScope(['read', 'catalog:write'], IMPORTS_WRITE_SCOPE)).toBe(true);
  });
});

describe('guarded CAD handoff', () => {
  it('previews, accepts and reads a saved variant, retries safely and refuses stale or incomplete selections per item', async () => {
    const { defaultWorkbenchDeps } = await import('../server/default-deps.ts');
    const { handleWorkbenchRequest } = await import('../server/api.ts');
    const { default: manifest } = await import('./fixtures/cad/publish.json');
    const { readOwnArt } = await import('../server/drawing-art-store.ts');
    const deps = defaultWorkbenchDeps({});
    const call = async (method: string, path: string, body?: unknown) => handleWorkbenchRequest({ method, path, user: USER, body }, deps);
    const post = async (body: unknown, dry = false) => {
      const r = await call('POST', '/api/imports/cad' + (dry ? '?dryRun=1' : ''), body);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body as { status: string; items: import('../server/cad-publish.ts').CadItemResult[] };
    };
    const preview = await post(manifest, true);
    expect(preview.status, JSON.stringify(preview)).toBe('planned');
    expect(preview.items.map(i => i.action)).toEqual(['created', 'created']);
    expect(preview.items[0]).toMatchObject({ source: { ...manifest.source, item: 'outer', variant: 'round', files: [{ sha256: manifest.items[0]!.files[0]!.sha256 }] } });
    expect(JSON.stringify(preview)).not.toContain(manifest.items[0]!.files[0]!.data);
    expect((await deps.loadDb()).mechanicals!.find(p => p.id === 'synthetic-outer')).toBeUndefined();
    expect((await post(manifest)).status).toBe('refused');
    const selected = manifest.items.map((item, i) => ({ ...item, expected: preview.items[i]!.expected }));
    const first = await post({ ...manifest, items: [
      ...selected,
      { ...selected[0], key: 'bad', files: [{ ...selected[0]!.files[0], sha256: 'a'.repeat(64) }] },
      { ...selected[0], key: 'missing', variant: undefined },
      { ...selected[0], key: 'unknown', kind: 'unavailable' },
    ] });
    expect(first.status, JSON.stringify(first)).toBe('partial');
    expect(first.items.map(i => i.action)).toEqual(['created', 'created', 'refused', 'refused', 'refused']);
    expect(first.items[2]!.reason).toMatch(/hash mismatch/);
    expect(first.items[3]!.reason).toMatch(/variant/);
    expect(first.items[4]!.reason).toMatch(/kind/);
    const receipt = first.items[0]!.receipt!;
    expect(scopeFor('GET', receipt.url)).toBe('read');
    const original = await call('GET', receipt.url);
    expect(original.status).toBe(200);
    expect(original.body).toMatchObject({ source: { ...manifest.source, variant: 'round', receipt: receipt.id }, record: { url: '/library/hardware/synthetic-outer' } });
    expect((await readOwnArt(deps.docs!)).view?.profiles?.['synthetic-case']).toMatchObject(manifest.items[1]!.profile!);
    const retry = { ...manifest, items: selected.map(item => ({ ...item, files: item.files.map(({ data: _data, ...file }) => file) })) };
    const replay = await post(retry);
    expect(replay.status, JSON.stringify(replay)).toBe('unchanged');
    expect(replay.items[0]!.receipt).toEqual(receipt);
    expect(replay.items.map(i => i.workingChanged)).toEqual([false, false]);
    const item = retry.items[0]!;
    const changed = { ...manifest, source: { ...manifest.source, revision: 'snapshot-a', sequence: 8 }, items: [{ ...item, expected: undefined, kind: 'mold', mould: undefined, mold: { body: 'outer', material: 'synthetic' } }] };
    expect((await post({ ...changed, items: [{ ...item, files: [{ ...item.files[0], bytes: 2 }] }] }, true)).items[0]!.reason).toMatch(/bytes held/);
    expect((await post({ ...changed, items: [{ ...item, variant: 'other' }] }, true)).items[0]!.reason).toMatch(/variant/);
    const update = await post(changed, true);
    expect(update.items[0]).toMatchObject({ action: 'updated', previous: { revision: 'snapshot-z' }, changes: expect.arrayContaining(['mold']) });
    const apply = { ...changed, items: [{ ...changed.items[0], expected: update.items[0]!.expected }] };
    const stale = await post({ ...apply, items: [{ ...apply.items[0], mold: { body: 'inner' } }] });
    expect(stale.items[0]!.reason).toMatch(/Stale preview/);
    expect((await post(apply)).items[0]!.action).toBe('updated');
    expect((await post(retry)).items[0]!.reason).toMatch(/Older/);
    expect((await post({ ...changed, source: { ...changed.source, sequence: undefined, revision: 'snapshot-next' } }, true)).items[0]!.reason).toMatch(/sequence/);
    expect((await call('GET', receipt.url)).body).toEqual(original.body);
    expect((await call('GET', '/api/imports/cad/receipts/' + '0'.repeat(64))).status).toBe(404);
    expect((await handleWorkbenchRequest({ method: 'POST', path: '/api/designs/dc-y-splitter/versions', user: USER, headers: { 'if-match': '*' }, body: { note: 'sample' } }, deps)).status).toBe(201);
    const staleContext = await post({ ...changed, source: { ...changed.source, revision: 'snapshot-b', sequence: 9 }, items: [{ ...changed.items[0], fitContext: { design: 'dc-y-splitter', target: 'breakout:bk1', sha256: 'f'.repeat(64) } }] }, true);
    expect(staleContext.items[0]).toMatchObject({ action: 'refused', reason: expect.stringMatching(/Stale fit context/) });
  }, 120_000);
});

it('preserves manual edits, recognizes superseded opaque revisions and retries only the refused mold of a pair', async () => {
  const { defaultWorkbenchDeps } = await import('../server/default-deps.ts');
  const { handleWorkbenchRequest } = await import('../server/api.ts');
  const { default: fixture } = await import('./fixtures/cad/publish.json');
  const deps = defaultWorkbenchDeps({});
  const send = async (revision: string, items: unknown[], dry = false) => {
    const body = { ...fixture, source: { ...fixture.source, project: 'pair', revision, sequence: undefined }, items };
    const response = await handleWorkbenchRequest({ method: 'POST', path: '/api/imports/cad' + (dry ? '?dryRun=1' : ''), user: USER, body }, deps);
    expect(response.status).toBe(200);
    return (response.body as { items: import('../server/cad-publish.ts').CadItemResult[] }).items;
  };
  const outer = { ...fixture.items[0]!, label: 'Paired outer', mould: { body: 'outer', pairWith: 'inner' } };
  const inner = { ...outer, key: 'inner', label: 'Paired inner', mould: { body: 'inner', pairWith: 'outer' } };
  const mixed = await send('z', [{ ...outer, mold: { body: 'inner' } }, inner], true);
  expect(mixed[0]!.reason).toMatch(/once/);
  const duplicate = await send('z', [outer, { ...outer, variant: 'other' }], true);
  expect(duplicate.every(i => i.action === 'refused')).toBe(true);
  const pair = [outer, inner];
  const preview = await send('z', pair, true);
  const accepted = pair.map((item, i) => ({ ...item, expected: preview[i]!.expected }));
  const partial = await send('z', [accepted[0], { ...accepted[1], files: [{ ...inner.files[0], data: 'AA==' }] }]);
  expect(partial.map(i => i.action)).toEqual(['created', 'refused']);
  expect(partial[0]!.notes?.join(' ')).toMatch(/pair/);
  const retried = await send('z', accepted);
  expect(retried.map(i => i.action)).toEqual(['unchanged', 'created']);
  const path = '/api/definitions/mechanicals/paired-outer';
  const read = await handleWorkbenchRequest({ method: 'GET', path, user: USER }, deps);
  expect(read.body).toMatchObject({ mould: { pairWith: retried[1]!.record!.id } });
  const update = await send('a', pair, true);
  const edit = await handleWorkbenchRequest({ method: 'PUT', path, user: USER, headers: { 'if-match': read.headers!['ETag']! }, body: { ...(read.body as object), label: 'Edited shell label' } }, deps);
  expect(edit.status, JSON.stringify(edit.body)).toBe(200);
  expect((await send('z', accepted))[0]).toMatchObject({ action: 'unchanged', workingChanged: true });
  const stale = await send('a', pair.map((item, i) => ({ ...item, expected: update[i]!.expected })));
  expect(stale[0]!.reason).toMatch(/Stale preview/);
  const fresh = await send('a', pair, true);
  expect((await send('a', pair.map((item, i) => ({ ...item, expected: fresh[i]!.expected }))))[0]!.action).toBe('updated');
  expect((await send('z', accepted))[0]!.reason).toMatch(/superseded/);
}, 120_000);

it('round-trips a CAD fit fingerprint and refuses a preview after the next save changes the fit', async () => {
  const { defaultWorkbenchDeps } = await import('../server/default-deps.ts');
  const { handleWorkbenchRequest } = await import('../server/api.ts');
  const { default: fixture } = await import('./fixtures/cad/publish.json');
  const deps = defaultWorkbenchDeps({});
  const design = 'cad-round-trip';
  const target = 'breakout:bk1';
  const root = `/api/designs/${design}`;
  const call = (method: string, path: string, body?: unknown, etag?: string) =>
    handleWorkbenchRequest({ method, path, user: USER, body, ...(etag === undefined ? {} : { headers: { 'if-match': etag } }) }, deps);
  const save = async (note: string) => {
    const result = await call('POST', `${root}/versions`, { note }, '*');
    expect(result.status, JSON.stringify(result.body)).toBe(201);
    const context = await call('GET', `${root}/fit-context?target=${target}&profile=cad`);
    expect(context.status).toBe(200);
    return context.body as import('@wirehub/model').CadFitDocument;
  };
  const template = await deps.designs.read('dc-y-splitter');
  const created = await call('POST', '/api/designs', { ...template, id: design, label: 'Synthetic breakout' });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const initial = await save('Synthetic breakout');
  const fitContext = { design, target, profile: 'cad', revision: initial.design.revision, sha256: initial.handoff.fitSha256 };
  const publish = async (sequence: number, expected?: string) => {
    const body = {
      ...fixture,
      source: { ...fixture.source, project: 'fit-round-trip', revision: `snapshot-${sequence}`, sequence },
      items: [{ ...fixture.items[0], label: 'Round trip outer', fitContext, expected }],
    };
    const response = await call('POST', expected === undefined ? '/api/imports/cad?dryRun=1' : '/api/imports/cad', body);
    expect(response.status).toBe(200);
    return (response.body as { items: import('../server/cad-publish.ts').CadItemResult[] }).items[0]!;
  };
  const plan = await publish(1);
  expect(plan).toMatchObject({ action: 'created', expected: expect.any(String), binding: { state: 'current' } });
  const accepted = await publish(1, plan.expected);
  expect(accepted).toMatchObject({ action: 'created', binding: { design, target, state: 'current', revision: fitContext.revision } });
  const receipt = await call('GET', accepted.receipt!.url);
  expect(receipt.status).toBe(200);
  expect(receipt.body).toMatchObject({ requestedFit: fitContext, source: { revision: 'snapshot-1', fitContext } });
  const next = await publish(2);
  expect(next).toMatchObject({ action: 'updated', expected: expect.any(String) });

  const working = await call('GET', root);
  const cable = (working.body as { design?: import('@wirehub/model').CableDesign }).design ?? working.body as import('@wirehub/model').CableDesign;
  const leg = cable.instances.segments.find(s => s.id === 'w2')!;
  leg.lengthMm = (leg.lengthMm ?? 0) + 100;
  const edited = await call('PUT', root, cable, working.headers!.ETag);
  expect(edited.status, JSON.stringify(edited.body)).toBe(200);
  const latest = await save('Changed leg length');
  expect(latest.handoff.fitSha256).not.toBe(fitContext.sha256);
  expect((await call('GET', `${root}/fit-bindings`)).body).toMatchObject({
    bindings: expect.arrayContaining([expect.objectContaining({ target, state: 'stale', sha256: fitContext.sha256 })]),
  });
  const refused = await publish(2, next.expected);
  expect(refused).toMatchObject({ action: 'refused', binding: { state: 'stale' }, reason: expect.stringMatching(/Stale fit context/) });
  expect(refused.receipt).toBeUndefined();
  expect((await deps.loadDb()).mechanicals!.find(p => p.id === accepted.record!.id)?.cadSource?.receipt).toBe(accepted.receipt!.id);
  expect((await call('GET', accepted.receipt!.url)).body).toEqual(receipt.body);
}, 120_000);
