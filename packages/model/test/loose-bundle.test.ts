import { describe, expect, it } from 'vitest';

import { loadDb } from '@wirehub/catalog';

import { designStructure, foldParts, isLooseStock, looseCuts, looseStockIssues, looseTotals, validateDb, validateDesign, type Db, type WireDefinition } from '../src/index.ts';
import { LOOSE, LOOSE_WIRES, looseHarness, looseHarnessWithLead, withLooseWires } from './fixtures/loose-bundle.ts';

const db = withLooseWires(loadDb());
const bundle = (given: Db = db): WireDefinition => given.wires.find((w) => w.id === LOOSE.bundle) as WireDefinition;

describe('a loose bundle (build: loose)', () => {
  it('is a valid record, and the harness built from it a valid design', () => {
    expect(isLooseStock(bundle())).toBe(true);
    expect(validateDb(db).filter((i) => LOOSE_WIRES.some((w) => i.where === `wires/${w.id}`))).toEqual([]);
    expect(validateDesign(looseHarness(), db).filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('cuts each wire from end to end through the breakout it passes', () => {
    const cuts = looseCuts(looseHarness(), db).filter((c) => c.kind === 'wire');
    expect(cuts.map((c) => [c.element, c.stock, c.segments, c.lengthMm])).toEqual([
      ['red', 'hookup-24awg-red', ['w1', 'w2'], 875],
      ['black', 'hookup-24awg-black', ['w1', 'w2'], 875],
      ['white', 'hookup-24awg-white', ['w1', 'w3'], 720],
      ['green', undefined, ['w1', 'w3'], 720],
    ]);
    expect(cuts[0]?.from).toEqual({ instance: 'w1', terminal: 'red', end: 'a' });
    expect(cuts[0]?.to).toEqual({ instance: 'w2', terminal: 'red', end: 'b' });
  });

  it('starts a wire at its first end wherever the design lists its segments', () => {
    const design = looseHarness();
    design.instances.segments.reverse();
    const red = looseCuts(design, db).find((c) => c.kind === 'wire' && c.element === 'red');
    expect(red?.segments).toEqual(['w1', 'w2']);
    expect(red?.lengthMm).toBe(875);
  });

  it('cuts the covering to each run', () => {
    const cuts = looseCuts(looseHarness(), db).filter((c) => c.kind === 'covering');
    expect(cuts.map((c) => [c.element, c.stock, c.segments, c.lengthMm])).toEqual([
      ['loom', LOOSE.sleeve, ['w1'], 575],
      ['loom', LOOSE.sleeve, ['w2'], 300],
      ['loom', LOOSE.sleeve, ['w3'], 145],
    ]);
  });

  it('cuts a wire that ends in the breakout to its own run', () => {
    const design = looseHarness();
    const breakout = design.instances.breakouts?.[0];
    // white and green stop in the breakout, spliced onto a made two-core branch
    for (const entry of breakout?.conductors ?? []) {
      if (entry.path === 'white' || entry.path === 'green') {
        entry.fate = 'terminated';
        delete entry.leg;
      }
    }
    const branch = design.instances.segments.find((s) => s.id === 'w3');
    if (branch !== undefined) {
      branch.def = 'dc-2core-24awg';
      delete branch.scope;
    }
    breakout?.conductors.push({ segment: 'w3', path: 'red', fate: 'terminated' }, { segment: 'w3', path: 'black', fate: 'terminated' });
    const cuts = looseCuts(design, db);
    expect(cuts.filter((c) => c.kind === 'wire').map((c) => [c.element, c.segments, c.lengthMm])).toEqual([
      ['red', ['w1', 'w2'], 875],
      ['black', ['w1', 'w2'], 875],
      ['white', ['w1'], 575],
      ['green', ['w1'], 575],
    ]);
    // the made branch is no loose run: it has no covering piece here
    expect(cuts.filter((c) => c.kind === 'covering').map((c) => c.segments[0])).toEqual(['w1', 'w2']);
  });

  it('leaves a cut without a length when a run on its way has none', () => {
    const design = looseHarness();
    delete design.instances.segments.find((s) => s.id === 'w2')?.lengthMm;
    const cuts = looseCuts(design, db);
    expect(cuts.find((c) => c.element === 'red')?.lengthMm).toBeUndefined();
    expect(cuts.find((c) => c.element === 'white')?.lengthMm).toBe(720);
    expect(looseTotals(design, db).find((t) => t.stock === 'hookup-24awg-red')?.lengthMm).toBeUndefined();
  });

  it('sums the pieces per stock', () => {
    const totals = looseTotals(looseHarnessWithLead(), db);
    expect(totals.map((t) => [t.key, t.kind, t.cuts.length, t.lengthMm, t.segments])).toEqual([
      ['hookup-24awg-red', 'wire', 2, 1065, ['w1', 'w2', 'w4']],
      ['hookup-24awg-black', 'wire', 2, 1065, ['w1', 'w2', 'w4']],
      ['hookup-24awg-white', 'wire', 1, 720, ['w1', 'w3']],
      [`${LOOSE.bundle}/green`, 'wire', 1, 720, ['w1', 'w3']],
      [LOOSE.sleeve, 'covering', 4, 1210, ['w1', 'w2', 'w3', 'w4']],
    ]);
  });

  it('folds to a line per wire and one for the covering, never one for the bundle', () => {
    const { folds } = foldParts(looseHarness(), db);
    const wires = folds.filter((f) => f.category === 'wire');
    expect(wires.map((f) => [f.def, f.pieces, f.cutMm, f.loose?.kind, f.loose?.named])).toEqual([
      ['hookup-24awg-red', 1, 875, 'wire', true],
      ['hookup-24awg-black', 1, 875, 'wire', true],
      ['hookup-24awg-white', 1, 720, 'wire', true],
      // green names no stock: the line is the bundle's element, flagged
      [LOOSE.bundle, 1, 720, 'wire', false],
      [LOOSE.sleeve, 1, 1020, 'covering', true],
    ]);
    expect(wires.every((f) => f.loose !== undefined)).toBe(true);
  });

  it('gives the structure each wire by length', () => {
    const lines = designStructure(looseHarness(), db).filter((l) => l.child.type === 'wire');
    expect(lines.map((l) => [l.child.id, l.qty, l.uom])).toEqual([
      ['hookup-24awg-red', 0.875, 'm'],
      ['hookup-24awg-black', 0.875, 'm'],
      ['hookup-24awg-white', 0.72, 'm'],
      [LOOSE.bundle, 0.72, 'm'],
      [LOOSE.sleeve, 1.02, 'm'],
    ]);
  });

  it('leaves a design of made cable as it was', () => {
    const plain = loadDb();
    expect(looseCuts({ instances: { connectors: [], segments: [{ id: 'w1', def: 'dc-2core-24awg', lengthMm: 100 }], components: [], pcbas: [] } }, plain)).toEqual([]);
  });
});

describe('the checks on build and cutFrom', () => {
  const withBundle = (change: (wire: WireDefinition) => void): { db: Db; wire: WireDefinition } => {
    const changed = withLooseWires(loadDb());
    const wire = bundle(changed);
    change(wire);
    return { db: changed, wire };
  };
  const codes = (given: { db: Db; wire: WireDefinition }): string[] => looseStockIssues(given.wire, given.db).map((i) => `${i.severity} ${i.code}`);

  it('refuses a build it does not know', () => {
    expect(codes(withBundle((w) => ((w as { build?: string }).build = 'kit')))).toContain('error wire-build-unknown');
  });

  it('refuses stock that is not in the library, a path that is no conductor or covering, and a bundle as stock', () => {
    expect(codes(withBundle((w) => (w.cutFrom = { red: 'nowhere' })))).toEqual(['error wire-cut-from-missing']);
    expect(codes(withBundle((w) => (w.cutFrom = { purple: 'hookup-24awg-red' })))).toEqual(['error wire-cut-from-path']);
    expect(codes(withBundle((w) => (w.cutFrom = { red: LOOSE.bundle })))).toEqual(['error wire-cut-from-loose']);
  });

  it('warns when a made cable names stock, and when a wire is cut from a multi-core record', () => {
    expect(codes(withBundle((w) => delete w.build))).toEqual(['warning wire-cut-from-not-loose']);
    expect(codes(withBundle((w) => (w.cutFrom = { red: 'dc-2core-24awg' })))).toEqual(['warning wire-cut-from-not-single']);
  });

  it('reports them through the library check', () => {
    const { db: changed } = withBundle((w) => (w.cutFrom = { red: 'nowhere' }));
    expect(validateDb(changed).some((i) => i.code === 'wire-cut-from-missing' && i.where === `wires/${LOOSE.bundle}`)).toBe(true);
  });
});
