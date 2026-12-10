/**
 * A trunk into a breakout where one pair carries on uncut, on starter-catalog parts: 500 mm of
 * screened two-pair `w1` from the terminal block `j1` into the heat-shrink breakout `bk1`. Pair 1
 * passes through onto `w2` (250 mm of the same stock, scoped to that pair) and ends in the plug
 * `j2`; pair 2 is spliced in the breakout onto the two-core `w3` (120 mm) to the plug `j3`; the
 * screen ends in the breakout. Synthetic: no real product.
 */

import type { CableDesign } from '../../src/index.ts';

export function throughBreakoutDesign(): CableDesign {
  const plug = (id: string, role: string): CableDesign['instances']['connectors'][number] => ({
    id,
    def: 'jst-xh-2-dc',
    role,
    cavities: [
      { pin: '1', contact: 'xh-contact-socket' },
      { pin: '2', contact: 'xh-contact-socket' },
    ],
  });
  return {
    schemaVersion: 4,
    id: 'pair-through-breakout',
    label: 'Terminal block to two plugs, one pair uncut through the breakout',
    instances: {
      connectors: [{ id: 'j1', def: 'terminal-block-4', role: 'terminal block' }, plug('j2', 'far plug'), plug('j3', 'branch plug')],
      segments: [
        { id: 'w1', def: 'shielded-2pair-24awg', lengthMm: 500, role: 'trunk' },
        { id: 'w2', def: 'shielded-2pair-24awg', lengthMm: 250, role: 'pair 1, on from the breakout', scope: ['pair-1'] },
        { id: 'w3', def: 'dc-2core-24awg', lengthMm: 120, role: 'branch' },
      ],
      components: [],
      pcbas: [],
      mechanical: [{ id: 'm1', def: 'heatshrink-6mm', qty: 1, note: 'over the breakout' }],
      breakouts: [
        {
          id: 'bk1',
          mould: 'm1',
          role: 'branch point',
          trunk: { segment: 'w1', end: 'b' },
          legs: [
            { segment: 'w2', end: 'a' },
            { segment: 'w3', end: 'a' },
          ],
          conductors: [
            { segment: 'w1', path: 'pair-1', fate: 'through', leg: 'w2' },
            { segment: 'w1', path: 'pair-2.a', fate: 'terminated' },
            { segment: 'w1', path: 'pair-2.b', fate: 'terminated' },
            { segment: 'w1', path: 'foil', fate: 'nc', reason: 'the screen ends at the breakout' },
            { segment: 'w1', path: 'drain', fate: 'nc', reason: 'cut back with the foil' },
            { segment: 'w3', path: 'red', fate: 'terminated' },
            { segment: 'w3', path: 'black', fate: 'terminated' },
          ],
        },
      ],
    },
    joints: [
      { a: { instance: 'j1', terminal: '1' }, b: { instance: 'w1', terminal: 'pair-1.a', end: 'a' } },
      { a: { instance: 'j1', terminal: '2' }, b: { instance: 'w1', terminal: 'pair-1.b', end: 'a' } },
      { a: { instance: 'j1', terminal: '3' }, b: { instance: 'w1', terminal: 'pair-2.a', end: 'a' } },
      { a: { instance: 'j1', terminal: '4' }, b: { instance: 'w1', terminal: 'pair-2.b', end: 'a' } },
      { a: { instance: 'w1', terminal: 'pair-2.a', end: 'b' }, b: { instance: 'w3', terminal: 'red', end: 'a' }, note: 'pair 2 spliced onto the branch in the breakout' },
      { a: { instance: 'w1', terminal: 'pair-2.b', end: 'b' }, b: { instance: 'w3', terminal: 'black', end: 'a' } },
      { a: { instance: 'w2', terminal: 'pair-1.a', end: 'b' }, b: { instance: 'j2', terminal: '1' } },
      { a: { instance: 'w2', terminal: 'pair-1.b', end: 'b' }, b: { instance: 'j2', terminal: '2' } },
      { a: { instance: 'w3', terminal: 'red', end: 'b' }, b: { instance: 'j3', terminal: '1' } },
      { a: { instance: 'w3', terminal: 'black', end: 'b' }, b: { instance: 'j3', terminal: '2' } },
    ],
    notes: ['w1:foil@a and w1:drain@a are cut back at the terminal block.'],
    src: 'synthetic example: a screened two-pair trunk into a heat-shrink breakout, one pair uncut onto a leg and one spliced onto a branch, on starter-catalog parts',
  };
}
