/** A read-only CAD client and an offline copy of the same contract. No HTTP listener or writes. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { loadDb, loadDesign } from '@wirehub/catalog';
import { createVersion, recordMetaIssues, stableJson, type CadFitDocument } from '@wirehub/model';
import { describe, expect, it } from 'vitest';
import { routeWorkbenchRequest, type WorkbenchDeps } from '../server/api.ts';
import { cadIntent } from '../server/cad-receipt.ts';
import { bindFitContext, fitBindings } from '../server/fit-context.ts';
import { staticRuntimeSettings } from '../server/runtime-settings.ts';
import { memoryVersionStore } from '../server/versions.ts';

const target = 'end:w1@a';
const src = 'synthetic example';
const sha = (v: unknown) => createHash('sha256').update(stableJson(v)).digest('hex');

async function setup() {
  const design = structuredClone(loadDesign('dc-pigtail-lead'));
  const db = structuredClone(loadDb());
  const connector = db.connectors.find((c) => c.id === 'jst-xh-2-dc')!;
  connector.envelope = { bodyMm: [12, 6, 9], backshellZoneMm: 14, src };
  connector.mating = { face: '-z', clearanceMm: 0.5, src };
  db.wires.find((w) => w.id === 'dc-2core-24awg')!.bendRadius = { basis: 'default', staticMm: 21, dynamicMm: 52.5, src };
  db.processes = [{ id: 'overmold', label: 'Overmolding', description: 'Keep the mating face clear.', src }];
  design.processes = [{ id: 'overmold', note: 'Use a split mold.' }];
  const versions = memoryVersionStore();
  const save = (rev: number) => versions.write(createVersion({ design, db, rev, at: '2026-10-01T00:00:00.000Z', by: 'test', note: src }));
  await save(1);
  const refuse = (): never => { throw new Error('unexpected design write'); };
  const deps: WorkbenchDeps = {
    designs: { list: () => [], has: (id) => id === design.id, read: () => design, write: refuse, remove: refuse },
    loadDb: () => db, versions, runtimeSettings: staticRuntimeSettings({}),
  };
  const base = `/api/designs/${design.id}/fit-context?target=${target}`;
  const get = (query = '&profile=cad') => routeWorkbenchRequest({ method: 'GET', path: base + query }, deps);
  const read = async () => (await get()).body as CadFitDocument;
  return { deps, design, db, save, connector, get, read, base };
}

describe('CAD handoff', () => {
  it('matches the standalone fixture, keeps the default profile and verifies both canonical hashes', async () => {
    const { get, deps, base } = await setup();
    const answer = await get();
    const fixture = JSON.parse(readFileSync(new URL('./fixtures/cad/fit-context.json', import.meta.url), 'utf8')) as CadFitDocument;
    expect(answer.status).toBe(200);
    expect(answer.body).toEqual(fixture);
    const { sha256, ...document } = fixture;
    expect(sha(document)).toBe(sha256);
    expect(answer.headers?.ETag).toBe(`"${sha256}"`);
    const { handoff, ...original } = document;
    const { fitSha256, provenance, ...fit } = handoff;
    expect(sha(fit)).toBe(fitSha256);
    expect(provenance.revision).toBe(1);
    expect((await get('')).body).toEqual({ ...original, sha256: fit.legacyFitSha256 });
    expect(fit.interfaces.map((i) => i.id)).toEqual(['dc-pigtail-lead/end:w1@a/connector:j1', 'dc-pigtail-lead/end:w1@a/end:w1@a']);
    for (const i of fit.interfaces) expect(sha(i.geometry)).toBe(i.geometrySha256);
    expect((await get('&profile=unknown')).status).toBe(400);
    expect((await get('&profile=cad&against=bad')).status).toBe(400);
    expect((await routeWorkbenchRequest({ method: 'POST', path: base + '&profile=cad', body: {} }, deps)).status).toBe(405);
  });

  it('normalizes document digests, detects a requirements-only change, and tracks removal', async () => {
    const { deps, db, design, save, read, get } = await setup();
    const first = await read();
    const wanted = { design: design.id, target, revision: 1, sha256: first.sha256 };
    const checked = () => get(`&profile=cad&against=${first.handoff.fitSha256}`);
    const bound = await bindFitContext(deps, wanted);
    if (!bound.ok) throw new Error(bound.reason);
    expect(bound.binding).toMatchObject({ profile: 'cad', sha256: first.handoff.fitSha256 });
    expect(await bindFitContext(deps, { ...wanted, sha256: first.handoff.fitSha256 })).toEqual(bound);
    expect(await bindFitContext(deps, { ...wanted, profile: 'cad', sha256: first.handoff.legacyFitSha256 })).toMatchObject({ state: 'stale' });
    db.mechanicals!.push({
      id: 'shell-test', kind: 'shell', label: 'Shell', src,
      cadSource: { system: 'cad', project: 'test', item: 'shell', revision: '1', publishedAt: first.design.savedAt, files: [], fitContext: bound.binding },
    });
    design.notes = ['Notes only'];
    await save(2);
    expect((await read()).sha256).not.toBe(first.sha256);
    expect((await checked()).status).toBe(200);
    expect(await bindFitContext(deps, wanted)).toMatchObject({ state: 'current' });
    db.processes![0]!.description = 'Leave an extra millimetre clear.';
    await save(3);
    const next = await read();
    expect(next.handoff.legacyFitSha256).toBe(first.handoff.legacyFitSha256);
    expect(await checked()).toMatchObject({ status: 409, body: { slot: { state: 'changed' }, current: next.handoff.fitSha256 } });
    expect(await bindFitContext(deps, wanted)).toMatchObject({ state: 'stale' });
    expect((await fitBindings(deps, design.id)).bindings[0]).toMatchObject({ state: 'stale', changed: ['requirements'] });
    design.instances.segments = [];
    design.joints = [];
    await save(4);
    expect(await checked()).toMatchObject({ status: 404, body: { slot: { id: first.handoff.slot.id, state: 'missing' }, current: null } });
    expect(await bindFitContext(deps, wanted)).toMatchObject({ ok: false });
    expect((await fitBindings(deps, design.id)).bindings[0]?.state).toBe('missing');
  });

  it('uses the explicitly selected GLB for both source and viewing, preserving legacy STEP priority', async () => {
    const { deps, db, read, save } = await setup();
    const wire = db.wires.find((w) => w.id === 'dc-2core-24awg')!;
    const step = { role: 'step', name: 'stock.step', sha256: 'a'.repeat(64), bytes: 32 };
    const glb = { role: 'glb', name: 'stock.glb', sha256: 'b'.repeat(64), bytes: 64 };
    const manifest = { schema: 'wirehub.cad-publish/1', source: { system: 'cad', project: 'test', revision: '1' }, items: [] };
    const item = { key: 'stock', label: 'Test stock', kind: 'wire' as const, files: [step, glb] };
    const intent = cadIntent(manifest, { ...item, modelRole: 'glb' });
    expect(intent.id).not.toBe(cadIntent(manifest, { ...item, modelRole: 'step' }).id);
    const publishedAt = '2026-10-01T00:00:00.000Z';
    wire.cadSource = { ...intent.source, publishedAt };
    expect(recordMetaIssues(wire, wire.id)).toEqual([]);
    expect(recordMetaIssues({ cadSource: { ...wire.cadSource, modelRole: 'stl' } }, wire.id)).toMatchObject([{ code: 'record-cad-source' }]);
    deps.modelLinks = {
      list: () => [{ record: `wires/${wire.id}`, asset: glb.sha256, src, sourceKind: 'vendor' }],
      get: () => undefined, put: () => undefined, remove: () => false,
    };
    await save(2);
    const selected = await read();
    expect(selected.stocks[0]!.model).toMatchObject({ sha256: glb.sha256, source: { format: 'glb', sha256: glb.sha256, url: `/api/blobs/${glb.sha256}` } });
    expect(selected.handoff.interfaces[1]!.geometry.sourceSha256).toBe(glb.sha256);
    wire.cadSource = { ...cadIntent(manifest, item).source, publishedAt };
    await save(3);
    expect((await read()).stocks[0]!.model?.source).toMatchObject({ format: 'step', sha256: step.sha256 });
  });

  it('keeps interface IDs across geometry edits, distinguishes model bytes and preserves frozen dimensions', async () => {
    const { deps, read, connector, save } = await setup();
    const first = await read();
    connector.envelope!.bodyMm[0] += 1;
    expect(await read()).toEqual(first);
    await save(2);
    const later = await read();
    expect(later.handoff.interfaces.map((i) => i.id)).toEqual(first.handoff.interfaces.map((i) => i.id));
    expect(later.handoff.interfaces[0]!.geometrySha256).not.toBe(first.handoff.interfaces[0]!.geometrySha256);
    const asset = 'b'.repeat(64);
    deps.modelLinks = {
      list: () => [{ record: 'connectors/jst-xh-2-dc', asset, src, sourceKind: 'uploaded' }],
      get: () => undefined, put: () => undefined, remove: () => false,
    };
    const linked = await read();
    expect(linked.handoff.interfaces[0]!.geometry.modelSha256).toBe(asset);
    expect(linked.handoff.fitSha256).not.toBe(later.handoff.fitSha256);
    expect(linked.handoff.interfaces[1]).toEqual(first.handoff.interfaces[1]);
  });
});
