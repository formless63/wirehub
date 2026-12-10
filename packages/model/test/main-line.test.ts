/** A trunk that carries on through a breakout: the `continues` leg, its rules and the main line. */

import { describe, expect, it } from 'vitest';
import { loadDb, loadDesign } from '@wirehub/catalog';

import {
  breakoutIssues,
  breakoutViews,
  continuingLeg,
  mainLineOf,
  mainLineRoot,
  parseDesignJson,
  physicalSignature,
  setBreakoutContinuation,
  validateDesign,
  type CableDesign,
} from '../src/index.ts';
import { mainLineDesign, mainLineUnmarked } from './fixtures/main-line.ts';

const db = loadDb();

describe('a leg the trunk continues on', () => {
  it('is a valid design, and the breakout names it', () => {
    const design = mainLineDesign();
    expect(validateDesign(design, db).filter((i) => i.severity === 'error')).toEqual([]);
    expect(breakoutIssues(design, db)).toEqual([]);
    expect(continuingLeg(design.instances.breakouts![0]!)).toEqual({ segment: 'w1', end: 'a', continues: true });
    expect(breakoutViews(design, db)[0]!.legs.map((l) => [l.segment, l.continues])).toEqual([
      ['w1', true],
      ['w3', undefined],
    ]);
  });

  it('may be one leg only', () => {
    const design = mainLineDesign();
    design.instances.breakouts![0]!.legs[1]!.continues = true;
    const issues = breakoutIssues(design, db).filter((i) => i.code === 'breakout-continues-twice');
    expect(issues.map((i) => [i.severity, i.where])).toEqual([['error', 'bk1']]);
    expect(issues[0]!.message).toContain("'w1' and 'w3'");
  });

  it('warns when none of the trunk passes through onto it', () => {
    const design = setBreakoutContinuation(mainLineDesign(), 'bk1', 'w3');
    const issues = breakoutIssues(design, db);
    expect(issues.map((i) => [i.code, i.severity])).toEqual([['breakout-continues-no-through', 'warning']]);
    expect(issues[0]!.message).toContain("'w3'");
  });

  it('survives a save and a load, and is part of what is built', () => {
    const design = mainLineDesign();
    const parsed = parseDesignJson(JSON.stringify(design));
    expect(parsed.ok && parsed.design.instances.breakouts![0]!.legs).toEqual([
      { segment: 'w1', end: 'a', continues: true },
      { segment: 'w3', end: 'a' },
    ]);
    expect(physicalSignature(design)).not.toBe(physicalSignature(mainLineUnmarked()));
  });
});

describe('the main line', () => {
  it('is the trunk and the legs it continues on, read from end a', () => {
    const design = mainLineDesign();
    const line = [
      { segment: 'w2', from: 'a', through: 'bk1' },
      { segment: 'w1', from: 'a' },
    ];
    expect(mainLineOf(design, 'w2')).toEqual(line);
    // asked from the leg, the same line: it is counted from the trunk
    expect(mainLineOf(design, 'w1')).toEqual(line);
    expect(mainLineRoot(design, 'w1')).toBe('w2');
    // a branch is a line of its own
    expect(mainLineOf(design, 'w3')).toEqual([{ segment: 'w3', from: 'a' }]);
  });

  it('is one segment where no leg continues', () => {
    expect(mainLineOf(mainLineUnmarked(), 'w2')).toEqual([{ segment: 'w2', from: 'a' }]);
    const y = loadDesign('dc-y-splitter');
    for (const segment of y.instances.segments) {
      expect(mainLineRoot(y, segment.id)).toBe(segment.id);
      expect(mainLineOf(y, segment.id)).toEqual([{ segment: segment.id, from: 'a' }]);
    }
  });

  it('runs through one breakout after another, and out of either end of its root', () => {
    // w4 -- bkA -- w5 -- bkB -- w6: w5 is bkB's trunk at its end b and bkA's at its end a
    const design = {
      instances: {
        connectors: [],
        segments: [{ id: 'w4', def: 'x' }, { id: 'w5', def: 'x' }, { id: 'w6', def: 'x' }, { id: 'w7', def: 'x' }],
        components: [],
        pcbas: [],
        breakouts: [
          { id: 'bk-a', trunk: { segment: 'w5', end: 'a' }, legs: [{ segment: 'w4', end: 'b', continues: true }], conductors: [] },
          { id: 'bk-b', trunk: { segment: 'w5', end: 'b' }, legs: [{ segment: 'w7', end: 'a' }, { segment: 'w6', end: 'b', continues: true }], conductors: [] },
        ],
      },
    } as unknown as CableDesign;
    expect(mainLineOf(design, 'w6')).toEqual([
      { segment: 'w4', from: 'a', through: 'bk-a' },
      { segment: 'w5', from: 'a', through: 'bk-b' },
      { segment: 'w6', from: 'b' },
    ]);
    expect(mainLineRoot(design, 'w4')).toBe('w5');
  });

  it('does not loop on a ring of continuing legs', () => {
    const design = {
      instances: {
        connectors: [],
        segments: [{ id: 'w1', def: 'x' }, { id: 'w2', def: 'x' }],
        components: [],
        pcbas: [],
        breakouts: [
          { id: 'bk1', trunk: { segment: 'w1', end: 'b' }, legs: [{ segment: 'w2', end: 'a', continues: true }], conductors: [] },
          { id: 'bk2', trunk: { segment: 'w2', end: 'b' }, legs: [{ segment: 'w1', end: 'a', continues: true }], conductors: [] },
        ],
      },
    } as unknown as CableDesign;
    expect(mainLineOf(design, 'w1').map((s) => s.segment).sort()).toEqual(['w1', 'w2']);
  });
});

describe('setBreakoutContinuation', () => {
  it('moves the mark to one leg, or takes it off', () => {
    const design = mainLineDesign();
    const moved = setBreakoutContinuation(design, 'bk1', 'w3');
    expect(moved.instances.breakouts![0]!.legs).toEqual([
      { segment: 'w1', end: 'a' },
      { segment: 'w3', end: 'a', continues: true },
    ]);
    expect(setBreakoutContinuation(design, 'bk1', undefined)).toEqual(mainLineUnmarked());
    // the design given is not changed
    expect(design).toEqual(mainLineDesign());
    expect(() => setBreakoutContinuation(design, 'bk1', 'w2')).toThrow(/not a leg/);
    expect(() => setBreakoutContinuation(design, 'nope', 'w1')).toThrow(/no breakout/);
  });
});
