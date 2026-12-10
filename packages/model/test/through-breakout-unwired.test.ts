/**
 * A conductor that passes through a breakout uncut has no end at the mould: `unwiredTerminals`
 * lists neither its trunk end nor its leg end there, and still lists what a breakout leaves
 * unconnected.
 */

import { loadDb } from '@wirehub/catalog';
import { describe, expect, it } from 'vitest';

import { unwiredTerminals, validateDesign, type CableDesign } from '../src/index.ts';
import { throughBreakoutDesign } from './fixtures/through-breakout.ts';

const db = loadDb();
const unwired = (design: CableDesign): string[] => unwiredTerminals(design, db).map((t) => t.key);

describe('unwiredTerminals at a breakout', () => {
  it('reads the fixture as a valid design', () => {
    expect(validateDesign(throughBreakoutDesign(), db).filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('lists no end of a pair that passes through, and both ends of the drain the breakout leaves unconnected', () => {
    expect(unwired(throughBreakoutDesign())).toEqual(['w1:drain@a', 'w1:drain@b']);
  });

  it('gives the same answer for a through entry per conductor as for one entry for the pair', () => {
    const design = throughBreakoutDesign();
    const breakout = design.instances.breakouts![0]!;
    breakout.conductors = breakout.conductors.flatMap((c) =>
      c.path === 'pair-1' ? [{ ...c, path: 'pair-1.a' }, { ...c, path: 'pair-1.b' }] : [c],
    );
    expect(unwired(design)).toEqual(['w1:drain@a', 'w1:drain@b']);
  });

  it('still lists a through entry that names no leg: nothing carries that conductor on', () => {
    const design = throughBreakoutDesign();
    const breakout = design.instances.breakouts![0]!;
    breakout.conductors = breakout.conductors.map((c) => (c.path === 'pair-1' ? { segment: c.segment, path: c.path, fate: c.fate } : c));
    expect(unwired(design)).toEqual(['w1:drain@a', 'w1:pair-1.a@b', 'w1:pair-1.b@b', 'w1:drain@b', 'w2:pair-1.a@a', 'w2:pair-1.b@a']);
  });

  it('lists the far end of the run when nothing is joined there, and never the mould', () => {
    const design = throughBreakoutDesign();
    design.joints = design.joints.filter((j) => j.b.instance !== 'j2');
    expect(unwired(design)).toEqual(['j2:1', 'j2:2', 'w1:drain@a', 'w1:drain@b', 'w2:pair-1.a@b', 'w2:pair-1.b@b']);
  });
});
