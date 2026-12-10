/**
 * A synthetic traced face for the 2 x 3 housing of `crimp-harness.ts`, seen from the wire side:
 * two rows of three square cavities, 1 to 3 over 4 to 6, with a subtitle of its own. Drawn here
 * for the tests; it is no real housing.
 */

import type { FaceArt } from '../../src/index.ts';

const cavity = (id: string, x: number, y: number): FaceArt['pins'][number] => ({ id, x, y, w: 14, h: 14, shape: 'rect' });

export const SYNTHETIC_2X3_FACE: FaceArt = {
  material: 'Synthetic crimp housing 2 x 3',
  width: 120,
  height: 76,
  art: [{ d: 'M8 8H112V68H8Z', fill: '#ffffff', stroke: '#000000', width: 1 }],
  pins: [cavity('1', 32, 26), cavity('2', 60, 26), cavity('3', 88, 26), cavity('4', 32, 50), cavity('5', 60, 50), cavity('6', 88, 50)],
  labels: [
    { text: '1', x: 14, y: 30 },
    { text: '3', x: 106, y: 30 },
    { text: '4', x: 14, y: 54 },
    { text: '6', x: 106, y: 54 },
  ],
  src: 'synthetic example',
  subtitle: 'Wire Side',
};
