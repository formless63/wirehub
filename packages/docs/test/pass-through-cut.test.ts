/**
 * A run that passes through a breakout uncut is cut with its trunk: the BOM, the cut list and the
 * build sheet's cut table all give the trunk its own length plus the longest run, and never list
 * the run as a piece of its own. Synthetic: the pro-audio Y lead with its left leg turned into a
 * pass-through of the stem.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createCatalog, loadDesign, dataPath, fsCatalogSource, layeredCatalogSource } from '@wirehub/catalog';
import { passThroughRuns, continuousRuns, splitSegmentAtBreakout, removeBreakout, validateDesign, trace, reachedTerminal, type CableDesign } from '@wirehub/model';
import { describe, expect, it } from 'vitest';

import { baseExport, deriveBom, renderBuildSheet } from '../src/index.ts';

const PACK = fileURLToPath(new URL('../../../modules/pro-audio/pack/', import.meta.url));
const db = createCatalog(layeredCatalogSource([fsCatalogSource(dataPath(''), 'starter'), fsCatalogSource(PACK, 'pro-audio')])).loadDb();

function passThrough(): CableDesign {
  const y = JSON.parse(readFileSync(`${PACK}designs/trs-to-2rca-y.json`, 'utf8')) as CableDesign;
  const mold = y.instances.breakouts![0]!;
  mold.conductors = [
    ...mold.conductors.filter((c) => c.segment === 'w3' || (c.segment === 'w1' && c.path === 'right')),
    { segment: 'w1', path: 'left', fate: 'through', leg: 'w2' },
    { segment: 'w1', path: 'shield', fate: 'through', leg: 'w2' },
  ];
  y.instances.segments.find((s) => s.id === 'w2')!.scope = ['left', 'shield'];
  y.joints = y.joints.filter((j) => !(j.a.instance === 'w1' && j.a.end === 'b' && j.b.instance === 'w2'));
  return y;
}

describe('a pass-through run', () => {
  it('is cut with its trunk in the BOM, the cut list and the build sheet alike', () => {
    const design = passThrough();
    expect(passThroughRuns(design, db).map((r) => r.segment)).toEqual(['w2']);
    const trunk = deriveBom(design, db).lines.find((l) => l.category === 'wire' && l.provenance.includes('w1'))!;
    expect(trunk.totalMm ?? trunk.length?.mm).toBe(1800);
    const rows = (baseExport('cut-list.csv')!.render(design, db).body as string).trim().split(/\r?\n/).slice(1);
    expect(rows.map((r) => r.split(',').slice(-6))).toEqual([
      ['right leg', '300', '11.8', '1', '', 'w3'],
      ['trunk', '1800', '70.9', '1', '', 'w1 w2'],
    ]);
    const cut = /<table class="cs-cut">.*?<\/table>/s.exec(renderBuildSheet(design, db, { depictions: false }))?.[0] ?? '';
    expect(cut).toContain('incl. 300 mm run out of the breakout (w2)');
    expect(cut).toContain('1800 mm');
    expect(cut).not.toContain('left leg');
  });
});

function nested(): CableDesign {
  const cable = structuredClone(loadDesign('dc-pigtail-lead'));
  cable.instances.segments[0]!.lengthMm = 1000;
  return splitSegmentAtBreakout(splitSegmentAtBreakout(cable, db, 'w1', { atMm: 400 }), db, 'w2', { atMm: 300 });
}

it('preserves both conductors and the full cut through successive splits, even after merging the first one', () => {
  const cable = nested();
  expect(validateDesign(cable, db).filter(i => i.severity === 'error')).toEqual([]);
  for (const [pin, path] of [['1', 'red'], ['2', 'black']] as const) {
    expect(reachedTerminal(trace(cable, db, { instance: 'j1', terminal: pin }), `w3:${path}@b`)).toBeDefined();
  }
  const line = deriveBom(cable, db).lines.find(l => l.category === 'wire')!;
  expect(line.length?.mm).toBe(1000);
  expect(line.provenance).toEqual(['w1', 'w2', 'w3']);
  expect(baseExport('cut-list.csv')!.render(cable, db).body).toContain('1000,39.4,1,,w1 w2 w3');
  expect(renderBuildSheet(cable, db, { depictions: false })).toContain('incl. 600 mm run out of the breakout (w2, w3)');
  const merged = removeBreakout(cable, db, 'bk1');
  expect(validateDesign(merged, db).filter(i => i.severity === 'error')).toEqual([]);
  expect(deriveBom(merged, db).lines.find(l => l.category === 'wire')?.length?.mm).toBe(1000);
});

it('takes the longest parallel route, marks missing lengths unresolved and guards cycles', () => {
  const cable = nested();
  const first = cable.instances.breakouts![0]!;
  const [, second, third] = cable.instances.segments;
  second!.scope = ['red'];
  third!.scope = ['red'];
  cable.instances.breakouts![1]!.conductors = cable.instances.breakouts![1]!.conductors.filter(c => c.path === 'red');
  cable.instances.segments.push({ id: 'w4', def: second!.def, lengthMm: 550, scope: ['black'] });
  first.legs.push({ segment: 'w4', end: 'a' });
  first.conductors.find(c => c.path === 'black')!.leg = 'w4';
  expect(validateDesign(cable, db).filter(i => i.severity === 'error')).toEqual([]);
  expect(deriveBom(cable, db).lines.find(l => l.category === 'wire')?.length?.mm).toBe(1000);
  delete third!.lengthMm;
  expect(deriveBom(cable, db).lines.find(l => l.category === 'wire')?.length).toBeUndefined();
  expect(baseExport('cut-list.csv')!.render(cable, db).body).toContain(',,,1,,w1 w2 w3 w4');
  expect(renderBuildSheet(cable, db, { depictions: false })).toContain('length TBD');
  const cycle = nested();
  cycle.instances.breakouts!.push({ id: 'loop', trunk: { segment: 'w3', end: 'b' }, legs: [{ segment: 'w1', end: 'a' }],
    conductors: ['red', 'black'].map(path => ({ segment: 'w3', path, fate: 'through', leg: 'w1' })) });
  expect(continuousRuns(cycle, db).get('w1')?.unknown).toBe(true);
});
