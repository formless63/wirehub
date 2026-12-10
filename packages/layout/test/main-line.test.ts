/** A trunk that continues through a breakout, on the schematic (`continues` on a breakout leg). */

import { describe, expect, it } from 'vitest';

import { loadDb } from '@wirehub/catalog';
import type { CableDesign } from '@wirehub/model';

import { mainLineDesign, mainLineUnmarked } from '../../model/test/fixtures/main-line.ts';
import { analyzeTopology, layoutSchematic } from '../src/index.ts';

const db = loadDb();

/** the fixture with its branch listed ahead of the continuing leg, in the segments and in the breakout */
function branchFirst(design: CableDesign): CableDesign {
  const order = ['w3', 'w2', 'w1'];
  design.instances.segments.sort((x, y) => order.indexOf(x.id) - order.indexOf(y.id));
  design.instances.breakouts![0]!.legs.reverse();
  return design;
}

describe('a main line through a breakout, on the schematic', () => {
  it('the continuing leg sits level with the trunk band, the branch under it', () => {
    const diagram = layoutSchematic(mainLineDesign(), db, { depictions: false });
    const band = (id: string) => diagram.bands.find((b) => b.segment === id)!;
    const [trunk, onward, branch] = [band('w2'), band('w1'), band('w3')];
    // read left to right: the trunk, its breakout, the leg the trunk continues on
    expect(onward.rect.x).toBeGreaterThan(trunk.rect.x + trunk.rect.w);
    expect(onward.rect.y).toBe(trunk.rect.y);
    expect(onward.leftEnd).toBe('a');
    expect(branch.rect.y).toBeGreaterThan(onward.rect.y + onward.rect.h);
    expect(diagram.breakouts?.[0]?.id).toBe('bk1');
  });

  it('the order the legs are listed in does not move the main line', () => {
    const diagram = layoutSchematic(branchFirst(mainLineDesign()), db, { depictions: false });
    const band = (id: string) => diagram.bands.find((b) => b.segment === id)!;
    expect(band('w1').rect.y).toBe(band('w2').rect.y);
    expect(band('w3').rect.y).toBeGreaterThan(band('w1').rect.y + band('w1').rect.h);
    // unmarked, the legs stack in the order they come: the branch first, level with the trunk
    const plain = layoutSchematic(branchFirst(mainLineUnmarked()), db, { depictions: false });
    const old = (id: string) => plain.bands.find((b) => b.segment === id)!;
    expect(old('w3').rect.y).toBe(old('w2').rect.y);
    expect(old('w1').rect.y).toBeGreaterThan(old('w3').rect.y);
  });

  it('a branch with more joints than the trunk does not become the trunk', () => {
    // the trunk lands one conductor on the terminal block (three joints in all); the branch keeps its four
    const lean = (design: CableDesign): CableDesign => {
      design.joints = design.joints.filter((j) => j.a.instance !== 'j1' || j.a.terminal === '4');
      return design;
    };
    expect(analyzeTopology(lean(mainLineUnmarked()), db).trunkId).toBe('w3');
    expect(analyzeTopology(lean(mainLineDesign()), db).trunkId).toBe('w2');
  });

  it('where the continuing leg is already listed first, the mark moves nothing', () => {
    expect(layoutSchematic(mainLineDesign(), db, { depictions: false })).toEqual(layoutSchematic(mainLineUnmarked(), db, { depictions: false }));
  });
});
