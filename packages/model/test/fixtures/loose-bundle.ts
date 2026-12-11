/**
 * A hand-built harness of loose hook-up wires, on starter-catalog connectors: a four-wire bundle
 * `w1` (575 mm) from the terminal block `j1` into a heat-shrink breakout `bk1`, where red and
 * black run on along `w2` (300 mm) to the plug `j2` and white and green along `w3` (145 mm) to
 * the plug `j3`. Every wire passes through the breakout uncut, so each is one piece from the
 * terminal block to its plug: red and black 875 mm, white and green 720 mm. The loom is cut to
 * each run.
 *
 * The stock is five records: the bundle (`build: 'loose'`, no part number, nothing to buy), the
 * hook-up wire in red, black and white it names in `cutFrom`, and the braided sleeve. Green
 * names no stock on purpose: the documents must list it by its own description.
 *
 * Synthetic: no real product, and the part numbers are examples.
 */

import type { CableDesign, Db, WireDefinition } from '../../src/index.ts';

const SRC = 'synthetic example: generic PVC hook-up wire and braided sleeving, values typical of the kind, not a product';

const hookup = (colour: string, partNumber: string): WireDefinition => ({
  id: `hookup-24awg-${colour}`,
  label: `Hook-up wire, 24 AWG, PVC, ${colour}`,
  partNumber,
  massPerLength: { gPerM: 3.1, src: SRC },
  odMm: 1.4,
  structure: {
    kind: 'group',
    id: `hookup-24awg-${colour}`,
    role: 'cable',
    children: [{ kind: 'conductor', id: 'wire', color: colour, material: 'tinned-copper', areaMm2: 0.205, insulatedOdMm: 1.4 }],
  },
  src: SRC,
});

export const LOOSE = { bundle: 'loose-4-wire', sleeve: 'braided-sleeve-6mm', trunk: 'w1', main: 'w2', branch: 'w3', lead: 'w4', breakout: 'bk1' } as const;

export const LOOSE_WIRES: WireDefinition[] = [
  hookup('red', 'WIR-00901'),
  hookup('black', 'WIR-00902'),
  hookup('white', 'WIR-00903'),
  {
    id: LOOSE.sleeve,
    label: 'Braided sleeve, PET, 6 mm',
    partNumber: 'WIR-00910',
    massPerLength: { gPerM: 4, src: SRC },
    odMm: 6,
    structure: { kind: 'group', id: LOOSE.sleeve, role: 'cable', children: [{ kind: 'insulation', id: 'sleeve', label: 'Sleeve', material: 'pet-braid', odMm: 6, color: 'black' }] },
    src: SRC,
  },
  {
    id: LOOSE.bundle,
    label: 'Four hook-up wires in braided loom',
    build: 'loose',
    cutFrom: { red: 'hookup-24awg-red', black: 'hookup-24awg-black', white: 'hookup-24awg-white', loom: LOOSE.sleeve },
    odMm: 6,
    structure: {
      kind: 'group',
      id: LOOSE.bundle,
      role: 'cable',
      children: [
        { kind: 'conductor', id: 'red', color: 'red', material: 'tinned-copper', areaMm2: 0.205, insulatedOdMm: 1.4, label: '+V' },
        { kind: 'conductor', id: 'black', color: 'black', material: 'tinned-copper', areaMm2: 0.205, insulatedOdMm: 1.4, label: '0 V' },
        { kind: 'conductor', id: 'white', color: 'white', material: 'tinned-copper', areaMm2: 0.205, insulatedOdMm: 1.4 },
        { kind: 'conductor', id: 'green', color: 'green', material: 'tinned-copper', areaMm2: 0.205, insulatedOdMm: 1.4 },
        { kind: 'insulation', id: 'loom', label: 'Loom', material: 'pet-braid', odMm: 6, color: 'black' },
      ],
    },
    src: 'synthetic example: a bundle of separate hook-up wires pulled into braided loom at assembly',
  },
];

/** The library with the loose bundle and the stock it is cut from added. */
export function withLooseWires(db: Db): Db {
  return { ...db, wires: [...db.wires, ...LOOSE_WIRES.map((wire) => structuredClone(wire))] };
}

export function looseHarness(): CableDesign {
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
    id: 'loose-harness',
    label: 'Terminal block to two plugs, hand-built from hook-up wire',
    instances: {
      connectors: [{ id: 'j1', def: 'terminal-block-4', role: 'supply terminal block' }, plug('j2', 'main plug'), plug('j3', 'branch plug')],
      segments: [
        { id: 'w1', def: LOOSE.bundle, lengthMm: 575, role: 'trunk' },
        { id: 'w2', def: LOOSE.bundle, lengthMm: 300, role: 'main run', scope: ['red', 'black'] },
        { id: 'w3', def: LOOSE.bundle, lengthMm: 145, role: 'branch', scope: ['white', 'green'] },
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
            { segment: 'w1', path: 'red', fate: 'through', leg: 'w2' },
            { segment: 'w1', path: 'black', fate: 'through', leg: 'w2' },
            { segment: 'w1', path: 'white', fate: 'through', leg: 'w3' },
            { segment: 'w1', path: 'green', fate: 'through', leg: 'w3' },
          ],
        },
      ],
    },
    joints: [
      { a: { instance: 'j1', terminal: '1' }, b: { instance: 'w1', terminal: 'red', end: 'a' } },
      { a: { instance: 'j1', terminal: '2' }, b: { instance: 'w1', terminal: 'black', end: 'a' } },
      { a: { instance: 'j1', terminal: '3' }, b: { instance: 'w1', terminal: 'white', end: 'a' } },
      { a: { instance: 'j1', terminal: '4' }, b: { instance: 'w1', terminal: 'green', end: 'a' } },
      { a: { instance: 'w2', terminal: 'red', end: 'b' }, b: { instance: 'j2', terminal: '1' } },
      { a: { instance: 'w2', terminal: 'black', end: 'b' }, b: { instance: 'j2', terminal: '2' } },
      { a: { instance: 'w3', terminal: 'white', end: 'b' }, b: { instance: 'j3', terminal: '1' } },
      { a: { instance: 'w3', terminal: 'green', end: 'b' }, b: { instance: 'j3', terminal: '2' } },
    ],
    notes: [],
    src: 'synthetic example: a hand-built harness of loose hook-up wires with one breakout, on starter-catalog connectors',
  };
}

/** The same harness with a 190 mm two-wire lead `w4` spliced onto red and black at the terminal block, to a third plug `j4`. */
export function looseHarnessWithLead(): CableDesign {
  const design = looseHarness();
  design.id = 'loose-harness-lead';
  design.instances.connectors.push({
    id: 'j4',
    def: 'jst-xh-2-dc',
    role: 'lead plug',
    cavities: [
      { pin: '1', contact: 'xh-contact-socket' },
      { pin: '2', contact: 'xh-contact-socket' },
    ],
  });
  design.instances.segments.push({ id: 'w4', def: LOOSE.bundle, lengthMm: 190, role: 'supply lead', scope: ['red', 'black'] });
  design.joints.push(
    { a: { instance: 'w4', terminal: 'red', end: 'a' }, b: { instance: 'w1', terminal: 'red', end: 'a' }, note: 'spliced under the label sleeve' },
    { a: { instance: 'w4', terminal: 'black', end: 'a' }, b: { instance: 'w1', terminal: 'black', end: 'a' } },
    { a: { instance: 'w4', terminal: 'red', end: 'b' }, b: { instance: 'j4', terminal: '1' } },
    { a: { instance: 'w4', terminal: 'black', end: 'b' }, b: { instance: 'j4', terminal: '2' } },
  );
  return design;
}

export const LOOSE_PAIR = { bundle: 'loose-power-and-pair', group: 'data', trunk: 'w1', power: 'w2', data: 'w3' } as const;

/**
 * A second bundle with a pair twisted by hand: a supply wire and its return, and a `twisted-pair`
 * group `data` of a white and a green wire, in the same loom. Green has stock of its own here.
 */
export const LOOSE_PAIR_WIRES: WireDefinition[] = [
  hookup('green', 'WIR-00904'),
  {
    id: LOOSE_PAIR.bundle,
    label: 'Supply wires and a twisted data pair in braided loom',
    build: 'loose',
    cutFrom: { red: 'hookup-24awg-red', black: 'hookup-24awg-black', 'data.a': 'hookup-24awg-white', 'data.b': 'hookup-24awg-green', loom: LOOSE.sleeve },
    odMm: 6,
    structure: {
      kind: 'group',
      id: LOOSE_PAIR.bundle,
      role: 'cable',
      children: [
        { kind: 'conductor', id: 'red', color: 'red', material: 'tinned-copper', areaMm2: 0.205, insulatedOdMm: 1.4, label: '+V' },
        { kind: 'conductor', id: 'black', color: 'black', material: 'tinned-copper', areaMm2: 0.205, insulatedOdMm: 1.4, label: '0 V' },
        {
          kind: 'group',
          id: 'data',
          label: 'Data pair',
          role: 'twisted-pair',
          children: [
            { kind: 'conductor', id: 'a', color: 'white', material: 'tinned-copper', areaMm2: 0.205, insulatedOdMm: 1.4 },
            { kind: 'conductor', id: 'b', color: 'green', material: 'tinned-copper', areaMm2: 0.205, insulatedOdMm: 1.4 },
          ],
        },
        { kind: 'insulation', id: 'loom', label: 'Loom', material: 'pet-braid', odMm: 6, color: 'black' },
      ],
    },
    src: 'synthetic example: separate hook-up wires, two of them twisted together by hand, pulled into braided loom at assembly',
  },
];

/** The library with both loose bundles and the stock they are cut from. */
export function withLoosePair(db: Db): Db {
  return { ...db, wires: [...db.wires, ...[...LOOSE_WIRES, ...LOOSE_PAIR_WIRES].map((wire) => structuredClone(wire))] };
}

/**
 * The pair harness: 400 mm of the bundle `w1` from the terminal block `j1` into a breakout, where
 * the supply wires run on 250 mm along `w2` to the plug `j2` and the data pair 120 mm along `w3`
 * to a second terminal block `j3`. Every wire passes the breakout uncut: the supply wires are 650 mm, and the
 * pair's two wires 520 mm each, twisted together from end to end.
 */
export function loosePairHarness(): CableDesign {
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
    id: 'loose-pair-harness',
    label: 'Terminal block to a supply plug and a data terminal block, hand-built with one twisted pair',
    instances: {
      connectors: [{ id: 'j1', def: 'terminal-block-4', role: 'terminal block' }, plug('j2', 'supply plug'), { id: 'j3', def: 'terminal-block-4', role: 'data terminal block' }],
      segments: [
        { id: 'w1', def: LOOSE_PAIR.bundle, lengthMm: 400, role: 'trunk' },
        { id: 'w2', def: LOOSE_PAIR.bundle, lengthMm: 250, role: 'supply run', scope: ['red', 'black'] },
        { id: 'w3', def: LOOSE_PAIR.bundle, lengthMm: 120, role: 'data run', scope: ['data'] },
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
            { segment: 'w1', path: 'red', fate: 'through', leg: 'w2' },
            { segment: 'w1', path: 'black', fate: 'through', leg: 'w2' },
            { segment: 'w1', path: 'data.a', fate: 'through', leg: 'w3' },
            { segment: 'w1', path: 'data.b', fate: 'through', leg: 'w3' },
          ],
        },
      ],
    },
    joints: [
      { a: { instance: 'j1', terminal: '1' }, b: { instance: 'w1', terminal: 'red', end: 'a' } },
      { a: { instance: 'j1', terminal: '2' }, b: { instance: 'w1', terminal: 'black', end: 'a' } },
      { a: { instance: 'j1', terminal: '3' }, b: { instance: 'w1', terminal: 'data.a', end: 'a' } },
      { a: { instance: 'j1', terminal: '4' }, b: { instance: 'w1', terminal: 'data.b', end: 'a' } },
      { a: { instance: 'w2', terminal: 'red', end: 'b' }, b: { instance: 'j2', terminal: '1' } },
      { a: { instance: 'w2', terminal: 'black', end: 'b' }, b: { instance: 'j2', terminal: '2' } },
      { a: { instance: 'w3', terminal: 'data.a', end: 'b' }, b: { instance: 'j3', terminal: '1' } },
      { a: { instance: 'w3', terminal: 'data.b', end: 'b' }, b: { instance: 'j3', terminal: '2' } },
    ],
    notes: [],
    src: 'synthetic example: a hand-built harness of loose hook-up wires with one hand-twisted pair, on starter-catalog connectors',
  };
}
