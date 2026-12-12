import { describe, expect, it } from 'vitest';
import { loadDb, loadDesign } from '@wirehub/catalog';
import { createVersion, versionSummary } from '@wirehub/model';
import { ENGINEERING_PATH } from '../server/settings.ts';
import { memoryDocStore } from '../server/storage/doc-store.ts';
import { handleVersionRequest, memoryVersionStore, versionTag } from '../server/versions.ts';
import { manufacturingChanges } from '../src/versions/manufacturing.ts';
import { frozenDrawings } from '../src/versions/frozen-drawing.ts';
import { releaseReview } from '../src/versions/readiness.ts';
import type { VersionInputs, VersionListing } from '../src/versions.browser.ts';

const saved = {
  ...createVersion({ design: loadDesign('de9-crossover'), db: loadDb(), rev: 1, at: '2026-01-01T00:00:00Z', by: 'test', note: '' }),
  versionTag: 'first',
  drawing: { meta: { revision: 'A', partNumber: 'sample', test: { isolationVolts: 50 } } },
};
const listing: VersionListing = {
  working: { nextRev: 2, unreleased: false },
  revisions: [{ ...versionSummary(saved), released: false }],
  drafts: [],
};
const inputs: VersionInputs = {
  rev: 1, capturedAt: saved.savedAt, source: 'version-save', inputs: [], findings: [], stale: 0,
  review: { versionTag: saved.versionTag, changeOrder: true, issues: [] },
};

describe('Release checks', () => {
  it('previews the actual release gate against a disposable version without modifying it', async () => {
    const versions = memoryVersionStore();
    const db = structuredClone(loadDb());
    const id = saved.design.id;
    db.connectors.find(c => c.id === saved.design.instances.connectors[0]!.def)!.lifecycle = 'draft';
    await versions.write(saved);
    const before = (await versions.read(id, 1))!;
    const response = await handleVersionRequest('GET', ['api', 'designs', id, 'versions', '1', 'inputs'], undefined, {
      versions, loadDb: () => db, docs: memoryDocStore({ [ENGINEERING_PATH]: { changeControl: { required: true } } }),
      designs: { has: () => true, read: () => saved.design, list: () => [], write: () => { throw Error('write'); }, remove: () => { throw Error('remove'); } },
    }, { name: 'test', source: 'local' });
    expect(response?.body).toMatchObject({ review: {
      changeOrder: true, versionTag: versionTag(before), issues: expect.arrayContaining([expect.objectContaining({ code: 'uses-draft-part' })]),
    } });
    expect(await versions.read(id, 1)).toEqual(before);
  });
  it('shows missing lengths and disputed copper independently of acknowledgement rules', async () => {
    const versions = memoryVersionStore();
    const board = {
      id: 'split-board', label: 'Split board', partNumber: 'TEST-1', revision: 'A', src: 'fixture',
      terminals: [{ id: 'IN' }, { id: 'OUT' }], internalLinks: [{ from: 'IN', to: 'OUT' }],
      netlist: { src: 'fixture', terminals: { IN: 'LEFT', OUT: 'RIGHT' }, parts: [] },
    };
    const db = { ...loadDb(), pcbas: [board] };
    const design = structuredClone(saved.design);
    delete design.instances.segments[0]!.lengthMm;
    design.instances.connectors = [{ id: 'j1', def: 'de9-male' }];
    design.instances.mechanical = [];
    design.instances.pcbas = [{ id: 'u1', def: board.id }];
    design.joints = ['IN', 'OUT'].map((terminal, i) => ({ a: { instance: 'j1', terminal: String(i + 1) }, b: { instance: 'u1', terminal } }));
    const file = createVersion({ design, db, rev: 1, at: saved.savedAt, by: 'test', note: '' });
    await versions.write(file);
    const result = await handleVersionRequest('GET', ['api', 'designs', design.id, 'versions', '1', 'inputs'], undefined, {
      versions, loadDb: () => db, docs: memoryDocStore(),
      designs: { has: () => true, read: () => design, list: () => [], write: () => { throw Error('write'); }, remove: () => { throw Error('remove'); } },
    }, { name: 'test', source: 'local' });
    const report = result?.body as VersionInputs;
    const checks = report.review!.manufacturing!;
    expect(checks.cuts.join(' ')).toContain(design.instances.segments[0]!.id);
    expect(checks.meter.join(' ')).toContain('LEFT, RIGHT');
    const current = { ...file, versionTag: report.review!.versionTag };
    expect(releaseReview(current, listing, report).lines.join(' ')).toContain('Check cut lengths');
    expect(releaseReview(saved, listing, report).lines.join(' ')).not.toContain('Check cut lengths');
  });
  it('does not infer readiness from missing or outdated checks', () => {
    expect(releaseReview(saved, listing, undefined).label).toMatch(/unavailable/);
    expect(releaseReview({ ...saved, versionTag: 'edited' }, listing, inputs).label).toMatch(/unavailable/);
    expect(releaseReview(saved, undefined, inputs).label).toMatch(/unavailable/);
    expect(releaseReview(saved, listing, inputs).label).toBe('Change order required');
    const plain = { ...inputs, review: { ...inputs.review!, changeOrder: false } };
    expect(releaseReview(saved, listing, plain).label).toBe('No release flags');
    expect(releaseReview(saved, listing, { ...plain, source: 'derived' }).label).toBe('Reconstructed inputs');
  });
  it('shows the actual acknowledgement and respects release state', () => {
    const review = releaseReview(saved, listing, { ...inputs, review: { ...inputs.review!, issues: [
      { severity: 'warning', code: 'uses-draft-part', message: 'Connector is still Draft', where: 'j1' },
    ] } });
    expect(review.label).toBe('1 to acknowledge');
    expect(review.lines).toContain('Connector is still Draft');
    expect(releaseReview(saved, { ...listing, revisions: [{ ...listing.revisions[0]!, released: true }] }, inputs).order).toBe(false);
  });
});

describe('Manufacturing changes', () => {
  it('compares exploded cuts only when every child has a released pin and frozen definitions', () => {
    const parent = (rev: number) => ({
      ...saved, design: { ...saved.design, id: 'parent', joints: [], instances: {
        connectors: [], segments: [], components: [], pcbas: [], subassemblies: [{ id: 'child', def: saved.design.id, rev }],
      } },
    });
    const child = { designId: saved.design.id, rev: 1, released: true, design: saved.design, definitions: saved.definitions };
    const next = { ...structuredClone(child), rev: 2 };
    next.design.instances.segments[0]!.lengthMm = 950;
    next.design.joints[0]!.a.terminal = '9';
    const compare = () => manufacturingChanges(parent(1), parent(2), { working: [saved.design], versions: [child, next] });
    expect(compare().groups.find(g => g.name === 'Parts & cuts')?.lines.join(' ')).toContain('950 mm');
    expect(compare().groups.find(g => g.name === 'Tests')?.lines.join(' ')).toContain('pin 9');
    next.released = false;
    expect(compare().caveats.join(' ')).toContain('Top-level parts only');
    expect(compare().groups.some(g => g.name === 'Tests')).toBe(false);
  });
  it('compares content even with identical labels and drawing revision', () => {
    const next = structuredClone(saved);
    next.design.instances.segments[0]!.lengthMm = 900;
    next.design.instances.mechanical![0]!.qty = 4;
    next.design.joints[0]!.a.terminal = '9';
    next.drawing.meta.test.isolationVolts = 100;
    next.drawing.meta.partNumber = 'sample-2';
    const { groups } = manufacturingChanges(saved, next);
    const lines = (name: string) => groups.find(g => g.name === name)?.lines.join(' ');
    expect(lines('Parts & cuts')).toContain('900 mm');
    expect(lines('Parts & cuts')).toContain('5 ×');
    expect(lines('Connections')).toContain('j1:9');
    expect(lines('Tests')).toContain('100 V DC');
    expect(lines('Tests')).toContain('pin 9');
    expect(lines('Drawing')).toContain('sample → sample-2');
    expect(manufacturingChanges(saved, saved).groups).toEqual([]);
  });
  it('tracks photo presence, artwork and effective test limits even without local drawing edits', () => {
    const before = { ...saved, definitions: { ...saved.definitions, drawingArt: {} }, testCriteria: { continuityOhmsMax: 3 } };
    const after = { ...saved, definitions: { ...saved.definitions, drawingArt: { profiles: { cover: {} } } }, drawing: { ...saved.drawing, photoAsset: 'a' }, testCriteria: { continuityOhmsMax: 6 } };
    const lines = manufacturingChanges(before, after).groups.flatMap(g => g.lines);
    expect(lines).toContain('+ Product photo');
    expect(lines).toContain('+ profiles · cover');
    expect(lines.join(' ')).toContain('3 Ω → 6 Ω');
    expect(manufacturingChanges(after, before).groups.flatMap(g => g.lines)).toContain('− Product photo');
  });
  it('compares effective limits with missing drawing storage without inventing legacy defaults', () => {
    const before = { ...saved, drawing: undefined, testCriteria: { isolationVolts: 125 } };
    const after = { ...before, testCriteria: { isolationVolts: 250 } };
    for (const drawing of [undefined, saved.drawing]) {
      const { groups, caveats } = manufacturingChanges(before, { ...after, drawing });
      expect(groups.find(g => g.name === 'Tests')?.lines.join(' ')).toContain('125 V DC → 250 V DC');
      expect(caveats).toContain('Drawing details unavailable');
    }
    const legacy = manufacturingChanges(before, { ...after, testCriteria: undefined });
    expect(legacy.groups).toEqual([]);
    expect(legacy.caveats).toContain('Drawing and test settings unavailable');
  });
  it('states the drawing coverage gap for older versions', () => {
    expect(manufacturingChanges({ ...saved, drawing: undefined }, saved).caveats).toContain('Drawing and test settings unavailable');
  });
});

describe('Saved document preview', () => {
  const live = {
    load: async () => ({ ok: true as const, value: { meta: { title: 'Working' }, testDefaults: { isolationVolts: 500 } } }),
    save: async () => ({ ok: false as const, message: 'unexpected save' }),
    savePhoto: async () => ({ ok: false as const, message: 'unexpected photo' }),
  };
  it('uses captured limits without fetching current defaults, including when no drawing was stored', async () => {
    const isolated = { ...live, load: async () => { throw Error('unexpected live read'); } };
    for (const drawing of [undefined, saved.drawing]) {
      const copy = await frozenDrawings(isolated, drawing, 1, { continuityOhmsMax: 3 }).load(saved.design.id);
      expect(copy).toEqual({ ok: true, value: { meta: drawing?.meta ?? {}, testDefaults: { continuityOhmsMax: 3 } } });
    }
  });
  it('retains legacy defaults while respecting the saved drawing', async () => {
    const copy = await frozenDrawings(live, saved.drawing, 1).load(saved.design.id);
    expect(copy).toEqual({ ok: true, value: { meta: saved.drawing.meta, testDefaults: { isolationVolts: 500 } } });
    expect(frozenDrawings(live, undefined, 1)).toBe(live);
  });
});
