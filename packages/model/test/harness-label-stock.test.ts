/**
 * What a harness label's heat-shrink tube has to fit (`harnessLabelOd`), and the checks on the two
 * fields that say what it is printed on: `stock` and `cover`.
 */

import { loadDb, loadDesign } from '@wirehub/catalog';
import { describe, expect, it } from 'vitest';

import { harnessLabelOd, validateDesign, type CableDesign, type Db, type HarnessLabel } from '../src/index.ts';

const db = loadDb();
const base = (): CableDesign => loadDesign('dc-y-splitter');
const withLabels = (labels: unknown): CableDesign => ({ ...base(), labels } as unknown as CableDesign);
const codes = (design: CableDesign): string[] => validateDesign(design, db).filter((i) => i.where?.startsWith('labels')).map((i) => `${i.severity}:${i.code}`);
const on = (segment: string): HarnessLabel => ({ id: 'main', at: { segment, end: 'a', offsetMm: 20 } });

describe('the outside diameter under a harness label', () => {
  it("is the stock's own, over everything it has", () => {
    expect(harnessLabelOd(base(), db, on('w1'))).toEqual({ odMm: 5, segment: 'w1' });
    expect(harnessLabelOd(base(), db, on('w2'))).toEqual({ odMm: 3.5, segment: 'w2' });
  });

  it("is the largest of the stock's outer layers when the record states none", () => {
    const bare: Db = { ...db, wires: db.wires.map((wire) => (wire.id === 'shielded-2pair-24awg' ? (({ odMm: _od, ...rest }) => rest)(wire) : wire)) };
    // the jacket (5 mm) over the foil (4.4 mm)
    expect(harnessLabelOd(base(), bare, on('w1'))).toEqual({ odMm: 5, segment: 'w1' });
  });

  it('for a label on a part is that of the run the part sits at', () => {
    expect(harnessLabelOd(base(), db, { id: 'split', at: { mechanical: 'm1' } })).toEqual({ odMm: 5, segment: 'w1' });
  });

  it('says why when the design gives none', () => {
    const nowhere = { ...base(), instances: { ...base().instances, mechanical: [...(base().instances.mechanical ?? []), { id: 'm9', def: 'heatshrink-6mm', qty: 1 }] } };
    expect(harnessLabelOd(nowhere, db, { id: 'x', at: { mechanical: 'm9' } })).toEqual({ why: 'it has no place on the cable' });
    expect(harnessLabelOd(base(), db, on('w9'))).toEqual({ why: 'it has no place on the cable' });
    expect(harnessLabelOd(base(), { ...db, wires: [] }, on('w1'))).toEqual({ why: 'the stock of w1 is not in the library' });
    const scoped = (scope: string[]): CableDesign => ({ ...base(), instances: { ...base().instances, segments: base().instances.segments.map((s) => (s.id === 'w1' ? { ...s, scope } : s)) } });
    expect(harnessLabelOd(scoped(['pair-1']), db, on('w1'))).toEqual({ why: 'the stock of w1 has no outside diameter' });
    expect(harnessLabelOd(scoped(['pair-1', 'pair-2']), db, on('w1'))).toEqual({ why: 'w1 carries 2 parts of its stock, which have no outside diameter together' });
  });
});

describe('the stock and the cover of a harness label', () => {
  it('are accepted in the documented shape', () => {
    expect(codes(withLabels([{ ...on('w1'), stock: 'hse-17.7', cover: true }]))).toEqual([]);
    expect(codes(withLabels([{ ...on('w1'), stock: 'tze-12-231' }]))).toEqual([]);
  });

  it('refuse a save in any other', () => {
    expect(codes(withLabels([{ ...on('w1'), stock: 'HSe 17.7' }]))).toEqual(['error:invalid-labels']);
    expect(codes(withLabels([{ ...on('w1'), stock: 17.7 }]))).toEqual(['error:invalid-labels']);
    expect(codes(withLabels([{ ...on('w1'), cover: false }]))).toEqual(['error:invalid-labels']);
    expect(codes(withLabels([{ ...on('w1'), cover: 'yes' }]))).toEqual(['error:invalid-labels']);
  });
});
