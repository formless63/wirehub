/**
 * A pair twisted by hand in a loose bundle: the two conductors of a `twisted-pair` group of the
 * bundle's record. `looseCuts` names the group on both wires when they run together.
 */

import { describe, expect, it } from 'vitest';

import { loadDb } from '@wirehub/catalog';

import { looseCuts, loosePairGroups, validateDb, validateDesign, type WireDefinition } from '../src/index.ts';
import { LOOSE, LOOSE_PAIR, LOOSE_PAIR_WIRES, looseHarness, loosePairHarness, withLoosePair } from './fixtures/loose-bundle.ts';

const db = withLoosePair(loadDb());
const wires = (design = loosePairHarness()) => looseCuts(design, db).filter((cut) => cut.kind === 'wire');

describe('a twisted pair in a loose bundle', () => {
  it('is a valid record in a valid design', () => {
    expect(validateDb(db).filter((i) => LOOSE_PAIR_WIRES.some((w) => i.where === `wires/${w.id}`))).toEqual([]);
    expect(validateDesign(loosePairHarness(), db).filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('is the twisted-pair group of two conductors', () => {
    const bundle = db.wires.find((w) => w.id === LOOSE_PAIR.bundle) as WireDefinition;
    expect([...loosePairGroups(bundle)]).toEqual([
      ['data.a', 'data'],
      ['data.b', 'data'],
    ]);
    expect(loosePairGroups(db.wires.find((w) => w.id === LOOSE.bundle) as WireDefinition).size).toBe(0);
  });

  it('names the pair on both wires, next to each other, each cut whole through the breakout', () => {
    expect(wires().map((cut) => [cut.element, cut.stock, cut.segments, cut.lengthMm, cut.pair])).toEqual([
      ['red', 'hookup-24awg-red', ['w1', 'w2'], 650, undefined],
      ['black', 'hookup-24awg-black', ['w1', 'w2'], 650, undefined],
      ['data.a', 'hookup-24awg-white', ['w1', 'w3'], 520, 'data'],
      ['data.b', 'hookup-24awg-green', ['w1', 'w3'], 520, 'data'],
    ]);
    expect(wires().every((cut) => cut.pair !== undefined || !('pair' in cut))).toBe(true);
  });

  it('names no pair when the two wires part at the breakout', () => {
    const design = loosePairHarness();
    // the green wire stops in the breakout; the white one runs on alone
    const entry = design.instances.breakouts?.[0]?.conductors.find((c) => c.path === 'data.b');
    if (entry !== undefined) {
      entry.fate = 'terminated';
      delete entry.leg;
    }
    const run = design.instances.segments.find((s) => s.id === 'w3');
    if (run !== undefined) run.scope = ['data.a'];
    design.joints = design.joints.filter((joint) => !(joint.a.instance === 'w3' && joint.a.terminal === 'data.b'));
    expect(wires(design).map((cut) => [cut.element, cut.segments, cut.pair])).toEqual([
      ['red', ['w1', 'w2'], undefined],
      ['black', ['w1', 'w2'], undefined],
      ['data.a', ['w1', 'w3'], undefined],
      ['data.b', ['w1'], undefined],
    ]);
  });

  it('names none in a bundle without a twisted-pair group', () => {
    expect(looseCuts(looseHarness(), db).every((cut) => cut.pair === undefined)).toBe(true);
  });
});
