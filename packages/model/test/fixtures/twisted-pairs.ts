/**
 * A cable of twisted pairs on starter-catalog parts: 600 mm of the 2-pair screened data cable
 * between two 4-way terminal blocks, pair 1 (white, blue) on pins 1 and 2 and pair 2 (white,
 * orange) on pins 3 and 4, the foil and drain cut back at both ends. Synthetic: no real product.
 */

import type { CableDesign } from '../../src/index.ts';

export const TWISTED = { stock: 'shielded-2pair-24awg', trunk: 'w1', source: 'j1', far: 'j2', pairs: ['pair-1', 'pair-2'] } as const;

export function twistedPairDesign(): CableDesign {
  const lands = (path: string, pin: string): CableDesign['joints'] => [
    { a: { instance: 'j1', terminal: pin }, b: { instance: 'w1', terminal: path, end: 'a' } },
    { a: { instance: 'w1', terminal: path, end: 'b' }, b: { instance: 'j2', terminal: pin } },
  ];
  return {
    schemaVersion: 4,
    id: 'twisted-pair-cable',
    label: 'Terminal block to terminal block on two twisted pairs',
    instances: {
      connectors: [
        { id: 'j1', def: 'terminal-block-4', role: 'source terminal block' },
        { id: 'j2', def: 'terminal-block-4', role: 'far terminal block' },
      ],
      segments: [{ id: 'w1', def: 'shielded-2pair-24awg', lengthMm: 600, role: 'data cable' }],
      components: [],
      pcbas: [],
    },
    joints: [...lands('pair-1.a', '1'), ...lands('pair-1.b', '2'), ...lands('pair-2.a', '3'), ...lands('pair-2.b', '4')],
    notes: ['w1:foil and w1:drain are cut back at both ends.'],
    src: 'synthetic example: two twisted pairs between two terminal blocks, on starter-catalog parts',
  };
}

/** The same cable with one conductor of pair 2 left unused: only pair 1 is a pair on the sheet. */
export function twistedPairHalfUsed(): CableDesign {
  const design = twistedPairDesign();
  design.joints = design.joints.filter((joint) => ![joint.a, joint.b].some((ref) => ref.instance === 'w1' && ref.terminal === 'pair-2.b'));
  return design;
}
