/**
 * A main line that runs through a breakout, on starter-catalog parts: a 575 mm run `w2` from the
 * supply terminal block `j1` into a heat-shrink breakout `bk1`, 300 mm on along `w1` (the same
 * stock, carrying pair 1 uncut) to the plug `j2`, and a 145 mm branch `w3` spliced onto pair 2 in
 * the breakout, to the plug `j3`. The leg `w1` is marked `continues`.
 *
 * The lists are out of reading order on purpose (the continuing leg before its trunk, the branch
 * plug before the main one), so nothing here can lean on array order. Synthetic: no real product.
 */

import type { CableDesign } from '../../src/index.ts';

export const MAIN_LINE = { trunk: 'w2', continuing: 'w1', branch: 'w3', breakout: 'bk1', source: 'j1', far: 'j2', branchPlug: 'j3' } as const;

export function mainLineDesign(): CableDesign {
  const plug = (id: string, role: string): CableDesign['instances']['connectors'][number] => ({
    id,
    def: 'jst-xh-2-dc',
    role,
    cavities: [
      { pin: '1', contact: 'xh-contact-socket' },
      { pin: '2', contact: 'xh-contact-socket' },
    ],
  });
  const design: CableDesign = {
    schemaVersion: 4,
    id: 'main-line-through-breakout',
    label: 'Terminal block, main run through a breakout to a plug, branch to a second plug',
    instances: {
      connectors: [{ id: 'j1', def: 'terminal-block-4', role: 'supply terminal block' }, plug('j3', 'branch plug'), plug('j2', 'main plug')],
      segments: [
        { id: 'w1', def: 'shielded-2pair-24awg', lengthMm: 300, role: 'main run, on from the breakout', scope: ['pair-1'] },
        { id: 'w2', def: 'shielded-2pair-24awg', lengthMm: 575, role: 'main run' },
        { id: 'w3', def: 'dc-2core-24awg', lengthMm: 145, role: 'branch' },
      ],
      components: [],
      pcbas: [],
      mechanical: [{ id: 'm3', def: 'heatshrink-6mm', qty: 1, note: 'over the breakout' }],
      breakouts: [
        {
          id: 'bk1',
          mould: 'm3',
          role: 'branch point',
          trunk: { segment: 'w2', end: 'b' },
          legs: [
            { segment: 'w1', end: 'a', continues: true },
            { segment: 'w3', end: 'a' },
          ],
          conductors: [
            { segment: 'w2', path: 'pair-1', fate: 'through', leg: 'w1' },
            { segment: 'w2', path: 'pair-2.a', fate: 'terminated' },
            { segment: 'w2', path: 'pair-2.b', fate: 'terminated' },
            { segment: 'w2', path: 'foil', fate: 'nc', reason: 'the screen ends at the breakout' },
            { segment: 'w2', path: 'drain', fate: 'nc', reason: 'cut back with the foil' },
            { segment: 'w3', path: 'red', fate: 'terminated' },
            { segment: 'w3', path: 'black', fate: 'terminated' },
          ],
        },
      ],
    },
    joints: [
      { a: { instance: 'j1', terminal: '1' }, b: { instance: 'w2', terminal: 'pair-1.a', end: 'a' } },
      { a: { instance: 'j1', terminal: '2' }, b: { instance: 'w2', terminal: 'pair-1.b', end: 'a' } },
      { a: { instance: 'j1', terminal: '3' }, b: { instance: 'w2', terminal: 'pair-2.a', end: 'a' } },
      { a: { instance: 'j1', terminal: '4' }, b: { instance: 'w2', terminal: 'pair-2.b', end: 'a' } },
      { a: { instance: 'w2', terminal: 'pair-2.a', end: 'b' }, b: { instance: 'w3', terminal: 'red', end: 'a' }, note: 'pair 2 spliced onto the branch in the breakout' },
      { a: { instance: 'w2', terminal: 'pair-2.b', end: 'b' }, b: { instance: 'w3', terminal: 'black', end: 'a' } },
      { a: { instance: 'w1', terminal: 'pair-1.a', end: 'b' }, b: { instance: 'j2', terminal: '1' } },
      { a: { instance: 'w1', terminal: 'pair-1.b', end: 'b' }, b: { instance: 'j2', terminal: '2' } },
      { a: { instance: 'w3', terminal: 'red', end: 'b' }, b: { instance: 'j3', terminal: '1' } },
      { a: { instance: 'w3', terminal: 'black', end: 'b' }, b: { instance: 'j3', terminal: '2' } },
    ],
    notes: ['w2:foil@a and w2:drain@a are cut back at the terminal block.'],
    src: 'synthetic example: a main run through a heat-shrink breakout with one branch, on starter-catalog parts',
  };
  return design;
}

/** The same cable with no leg marked: every leg a branch, as before the field existed. */
export function mainLineUnmarked(): CableDesign {
  const design = mainLineDesign();
  for (const breakout of design.instances.breakouts ?? []) for (const leg of breakout.legs) delete leg.continues;
  return design;
}
