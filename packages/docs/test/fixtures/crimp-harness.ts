/**
 * A synthetic hand-built crimped harness, the plainest shape a bench sees:
 *
 * - `w1`, four loose wires in a bundle, from a 2 x 3 crimp housing `j1` to a 2 x 2 housing `j2`;
 * - `w2`, a bare twisted pair, from `j1` to a 1 x 2 housing `j3`;
 * - `w3`, a 2-wire lead spliced onto the bundle's supply wires (red, black) at the `j1` end,
 *   out to a 1 x 2 housing `j4`.
 *
 * Every landing is a crimp contact; no stock has a jacket, a screen or a shell. The housings and
 * the stocks are made up for the test (`src: 'synthetic example'`). Nothing here is a real product.
 */

import { loadDb } from '@wirehub/catalog';
import type { CableDesign, ConnectorDefinition, Db, WireDefinition } from '@wirehub/model';

function housing(id: string, label: string, cavities: number): ConnectorDefinition {
  return {
    id,
    label,
    family: 'synthetic-crimp',
    gender: 'female',
    construction: 'crimp',
    pins: Array.from({ length: cavities }, (_unused, i) => ({ id: String(i + 1), label: String(i + 1), signal: 'any' })),
    src: 'synthetic example',
  } as ConnectorDefinition;
}

function loose(id: string, label: string, role: 'bundle' | 'twisted-pair', colours: readonly string[]): WireDefinition {
  return {
    id,
    label,
    structure: {
      kind: 'group',
      id,
      label: role === 'bundle' ? 'Bundle' : 'Pair',
      role,
      children: colours.map((color) => ({
        kind: 'conductor',
        id: color,
        label: `Wire (${color})`,
        color,
        material: 'tinned-copper',
        areaMm2: 0.2,
        insulatedOdMm: 1.4,
      })),
    } as WireDefinition['structure'],
    src: 'synthetic example',
  };
}

export const CRIMP_HOUSINGS: readonly ConnectorDefinition[] = [
  housing('synthetic-crimp-2x3', 'Synthetic crimp housing, 2 x 3', 6),
  housing('synthetic-crimp-2x2', 'Synthetic crimp housing, 2 x 2', 4),
  housing('synthetic-crimp-1x2', 'Synthetic crimp housing, 1 x 2', 2),
];

export const CRIMP_STOCKS: readonly WireDefinition[] = [
  loose('synthetic-bundle-4', 'Synthetic hook-up wire, 4 loose, 24 AWG', 'bundle', ['red', 'black', 'white', 'green']),
  loose('synthetic-pair', 'Synthetic twisted pair, 24 AWG', 'twisted-pair', ['yellow', 'blue']),
  loose('synthetic-bundle-2', 'Synthetic hook-up wire, 2 loose, 24 AWG', 'bundle', ['red', 'black']),
];

export function crimpHarness(): { db: Db; design: CableDesign } {
  const base = loadDb();
  const db: Db = { ...base, connectors: [...base.connectors, ...CRIMP_HOUSINGS], wires: [...base.wires, ...CRIMP_STOCKS] };
  const land = (segment: string, end: 'a' | 'b', terminal: string, instance: string, pin: string) => ({
    a: { instance: segment, terminal, end },
    b: { instance, terminal: pin },
  });
  const design = {
    schemaVersion: 5,
    id: 'synthetic-crimp-harness',
    label: 'Synthetic crimped harness',
    instances: {
      connectors: [
        { id: 'j1', def: 'synthetic-crimp-2x3', role: 'controller' },
        { id: 'j2', def: 'synthetic-crimp-2x2', role: 'load' },
        { id: 'j3', def: 'synthetic-crimp-1x2', role: 'sensor' },
        { id: 'j4', def: 'synthetic-crimp-1x2', role: 'fan' },
      ],
      segments: [
        { id: 'w1', def: 'synthetic-bundle-4', lengthMm: 600, role: 'main run' },
        { id: 'w2', def: 'synthetic-pair', lengthMm: 300, role: 'sensor pair' },
        { id: 'w3', def: 'synthetic-bundle-2', lengthMm: 150, role: 'fan lead' },
      ],
      components: [],
      pcbas: [],
    },
    joints: [
      // the bundle: cavities 1, 3, 5 and 6 of the 2 x 3 housing, straight across to the 2 x 2
      land('w1', 'a', 'red', 'j1', '1'),
      land('w1', 'a', 'black', 'j1', '3'),
      land('w1', 'a', 'white', 'j1', '5'),
      land('w1', 'a', 'green', 'j1', '6'),
      land('w1', 'b', 'red', 'j2', '1'),
      land('w1', 'b', 'black', 'j2', '2'),
      land('w1', 'b', 'white', 'j2', '3'),
      land('w1', 'b', 'green', 'j2', '4'),
      // the pair: the two cavities the bundle left
      land('w2', 'a', 'yellow', 'j1', '2'),
      land('w2', 'a', 'blue', 'j1', '4'),
      land('w2', 'b', 'yellow', 'j3', '1'),
      land('w2', 'b', 'blue', 'j3', '2'),
      // the lead: spliced onto the bundle's supply wires at the first housing's end
      { a: { instance: 'w3', terminal: 'red', end: 'a' }, b: { instance: 'w1', terminal: 'red', end: 'a' } },
      { a: { instance: 'w3', terminal: 'black', end: 'a' }, b: { instance: 'w1', terminal: 'black', end: 'a' } },
      land('w3', 'b', 'red', 'j4', '1'),
      land('w3', 'b', 'black', 'j4', '2'),
    ],
    src: 'synthetic example',
  } as unknown as CableDesign;
  return { db, design };
}
