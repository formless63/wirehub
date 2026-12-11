/**
 * Harness labels (`CableDesign.labels`): the checks, where a label placed on a part sits on the
 * cable, writing the list back, and the tag namespace a label's `{platform}` reads.
 */

import { loadDb, loadDesign, listDesignIds } from '@wirehub/catalog';
import { describe, expect, it } from 'vitest';

import {
  MAX_HARNESS_LABELS,
  harnessLabelLines,
  harnessLabelPlace,
  harnessLabelsOf,
  integrityIssues,
  nextHarnessLabelId,
  removeInstance,
  tagValue,
  validateDesign,
  withHarnessLabels,
  type CableDesign,
  type HarnessLabel,
} from '../src/index.ts';

const db = loadDb();
const base = (): CableDesign => loadDesign('dc-y-splitter');
const withLabels = (labels: unknown): CableDesign => ({ ...base(), labels } as unknown as CableDesign);
const codes = (design: CableDesign): string[] => validateDesign(design, db).filter((i) => i.where?.startsWith('labels')).map((i) => `${i.severity}:${i.code}`);

describe('harness labels on a design', () => {
  it('no bundled design has any, and a design without them raises nothing', () => {
    for (const id of listDesignIds()) expect(harnessLabelsOf(loadDesign(id))).toEqual([]);
    expect(codes(base())).toEqual([]);
  });

  it('a reader is never handed an entry with no id or no position', () => {
    const good = { id: 'main', at: { mechanical: 'm1' } };
    expect(harnessLabelsOf(withLabels(['main', null, { id: 'x' }, { id: 7, at: {} }, { id: 'y', at: { segment: 'w1' } }, good]))).toEqual([good]);
    expect(harnessLabelsOf(withLabels('one'))).toEqual([]);
  });

  it('accepts a label on a run and one on a part', () => {
    const labels: HarnessLabel[] = [
      { id: 'main', at: { segment: 'w1', end: 'a', offsetMm: 120 }, friendly: 'P1 end' },
      { id: 'split', at: { mechanical: 'm1' }, lines: ['SPLITTER'], template: 'harness-id' },
    ];
    expect(codes(withLabels(labels))).toEqual([]);
  });

  it('refuses a list or an entry that is not the documented shape', () => {
    expect(codes(withLabels('one'))).toEqual(['error:invalid-labels']);
    expect(codes(withLabels(['main']))).toEqual(['error:invalid-labels']);
    expect(codes(withLabels([{ id: 'Main', at: { mechanical: 'm1' } }]))).toEqual(['error:invalid-labels']);
    expect(codes(withLabels([{ id: 'main' }]))).toEqual(['error:invalid-labels']);
    expect(codes(withLabels([{ id: 'main', at: { segment: 'w1', end: 'c', offsetMm: 10 } }]))).toEqual(['error:invalid-labels']);
    expect(codes(withLabels([{ id: 'main', at: { segment: 'w1', end: 'a', offsetMm: -1 } }]))).toEqual(['error:invalid-labels']);
    expect(codes(withLabels([{ id: 'main', at: { mechanical: 'm1' }, friendly: 7 }]))).toEqual(['error:invalid-labels']);
    expect(codes(withLabels([{ id: 'main', at: { mechanical: 'm1' }, template: 'Not An Id' }]))).toEqual(['error:invalid-labels']);
    expect(codes(withLabels([{ id: 'main', at: { mechanical: 'm1' }, qr: 'yes' }]))).toEqual(['error:invalid-labels']);
    expect(codes(withLabels([{ id: 'main', at: { mechanical: 'm1' }, qr: false }]))).toEqual([]);
    const many = Array.from({ length: MAX_HARNESS_LABELS + 1 }, (_, i) => ({ id: `l-${i}`, at: { mechanical: 'm1' } }));
    expect(codes(withLabels(many))).toEqual(['error:invalid-labels']);
  });

  it('a list of the wrong shape and a shared id refuse a save; a run or part that is not there is a finding', () => {
    const refused = (labels: unknown): string[] => integrityIssues(validateDesign(withLabels(labels), db)).map((i) => i.code);
    expect(refused('one')).toEqual(['invalid-labels']);
    expect(refused([{ id: 'main', at: { mechanical: 'm1' } }, { id: 'main', at: { mechanical: 'm1' } }])).toEqual(['label-duplicate-id']);
    expect(refused([{ id: 'main', at: { segment: 'w9', end: 'a', offsetMm: 10 } }, { id: 'other', at: { mechanical: 'm9' } }])).toEqual([]);
  });

  it('names a duplicate id, an unknown run and an unknown part as errors', () => {
    expect(codes(withLabels([{ id: 'main', at: { mechanical: 'm1' } }, { id: 'main', at: { mechanical: 'm1' } }]))).toEqual(['error:label-duplicate-id']);
    expect(codes(withLabels([{ id: 'main', at: { segment: 'w9', end: 'a', offsetMm: 10 } }]))).toEqual(['error:label-unknown-segment']);
    expect(codes(withLabels([{ id: 'main', at: { mechanical: 'm9' } }]))).toEqual(['error:label-unknown-mechanical']);
  });

  it('warns about a distance beyond the run, text over the limits and a part with no place', () => {
    expect(codes(withLabels([{ id: 'main', at: { segment: 'w2', end: 'b', offsetMm: 301 } }]))).toEqual(['warning:label-off-run']);
    expect(codes(withLabels([{ id: 'main', at: { segment: 'w2', end: 'b', offsetMm: 300 } }]))).toEqual([]);
    expect(codes(withLabels([{ id: 'main', at: { mechanical: 'm1' }, lines: ['a', 'b', 'c', 'd'] }]))).toEqual(['warning:label-too-long']);
    expect(codes(withLabels([{ id: 'main', at: { mechanical: 'm1' }, lines: ['x'.repeat(41)] }]))).toEqual(['warning:label-too-long']);
    const loose = base();
    loose.instances.mechanical = [...(loose.instances.mechanical ?? []), { id: 'm2', def: 'heatshrink-6mm', qty: 1 }];
    expect(codes({ ...loose, labels: [{ id: 'main', at: { mechanical: 'm2' } }] })).toEqual(['warning:label-no-place']);
  });
});

describe('where a harness label sits', () => {
  it('a label on a run sits where it says', () => {
    expect(harnessLabelPlace(base(), { id: 'main', at: { segment: 'w1', end: 'b', offsetMm: 75 } })).toEqual({ segment: 'w1', end: 'b', offsetMm: 75 });
    expect(harnessLabelPlace(base(), { id: 'main', at: { segment: 'w9', end: 'b', offsetMm: 75 } })).toBeUndefined();
  });

  it('a breakout mold sits at the breakout, a part on a run at its middle, a part on a connector at the run end landed there', () => {
    const design = base();
    expect(harnessLabelPlace(design, { id: 'split', at: { mechanical: 'm1' } })).toEqual({ segment: 'w1', end: 'b', offsetMm: 0 });
    design.instances.mechanical = [
      ...(design.instances.mechanical ?? []),
      { id: 'm2', def: 'heatshrink-6mm', qty: 1, attachedTo: 'w2' },
      { id: 'm3', def: 'heatshrink-6mm', qty: 1, attachedTo: 'j1' },
      { id: 'm4', def: 'heatshrink-6mm', qty: 1 },
    ];
    expect(harnessLabelPlace(design, { id: 'x', at: { mechanical: 'm2' } })).toEqual({ segment: 'w2', end: 'a', offsetMm: 150 });
    expect(harnessLabelPlace(design, { id: 'x', at: { mechanical: 'm3' } })).toEqual({ segment: 'w1', end: 'a', offsetMm: 0 });
    expect(harnessLabelPlace(design, { id: 'x', at: { mechanical: 'm4' } })).toBeUndefined();
    expect(harnessLabelPlace(design, { id: 'x', at: { mechanical: 'm9' } })).toBeUndefined();
  });
});

describe('writing harness labels', () => {
  it('puts the list before src, removes the field when it is empty, and numbers a new id', () => {
    const one: HarnessLabel = { id: 'label-1', at: { segment: 'w1', end: 'a', offsetMm: 40 } };
    const design = withHarnessLabels(base(), [one]);
    const keys = Object.keys(design);
    expect(keys.indexOf('labels')).toBe(keys.indexOf('src') - 1);
    expect(nextHarnessLabelId(base())).toBe('label-1');
    expect(nextHarnessLabelId(design)).toBe('label-2');
    expect(withHarnessLabels(design, [])).toEqual(base());
  });

  it('removing a run or a part takes the labels placed on it, and leaves a design without labels as it was', () => {
    const labels: HarnessLabel[] = [
      { id: 'main', at: { segment: 'w1', end: 'a', offsetMm: 40 } },
      { id: 'leg', at: { segment: 'w2', end: 'b', offsetMm: 20 } },
      { id: 'split', at: { mechanical: 'm1' } },
    ];
    const design = withHarnessLabels(base(), labels);
    expect(removeInstance(design, 'w2').labels).toEqual([labels[0], labels[2]]);
    expect(removeInstance(design, 'm1').labels).toEqual([labels[0], labels[1]]);
    expect(removeInstance(design, 'j1').labels).toEqual(labels);
    expect('labels' in removeInstance(withHarnessLabels(base(), [labels[1]!]), 'w2')).toBe(false);
    expect('labels' in removeInstance(base(), 'w2')).toBe(false);
  });

  it('prints a label\'s own lines trimmed, blank ones dropped, within the limits', () => {
    expect(harnessLabelLines({ id: 'a', at: { mechanical: 'm1' }, lines: [' ONE ', '', 'two', 'three', 'four'] })).toEqual(['ONE', 'two', 'three']);
    expect(harnessLabelLines({ id: 'a', at: { mechanical: 'm1' } })).toEqual([]);
  });
});

describe('a tag in a namespace', () => {
  it('reads the value after the slash, whatever the namespace\'s case, the first one winning', () => {
    expect(tagValue(['export', 'platform/utp', 'platform/stp'], 'platform')).toBe('utp');
    expect(tagValue(['Platform/Mk 2'], 'platform')).toBe('Mk 2');
    expect(tagValue(['platform', 'platform/', 'platforms/x'], 'platform')).toBeUndefined();
    expect(tagValue(undefined, 'platform')).toBeUndefined();
  });
});
