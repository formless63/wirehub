/**
 * Two-row crimp housings with a traced face.
 *
 * A housing with its cavities on a rectangular grid has used pins level with
 * each other whichever way its face turns: two rows of three turn to three
 * rows of two, and each row's far cavity sits right behind its near one. The
 * fixtures here wire every cavity (and, for one, a scattered few) of a 2x3
 * and a 2x4 housing at both ends of a bundle of loose wires.
 *
 * Nothing here is catalog data: the housings, the wire and the face artwork
 * are made up, so no catalog edit changes what these exercise.
 */

import type { CableDesign, ConnectorDefinition, Db, Joint, WireDefinition } from '@wirehub/model';

import type { DepictionSource } from '../src/index.ts';

const COLOURS = ['black', 'brown', 'red', 'orange', 'yellow', 'green', 'blue', 'violet'] as const;

const housing = (ways: number): ConnectorDefinition => ({
  id: `x-grid-${ways}`,
  label: `${ways}-way two-row housing`,
  family: 'test',
  gender: 'female',
  pins: Array.from({ length: ways }, (_, index) => ({ id: String(index + 1), label: `Line ${index + 1}` })),
  src: 'synthetic fixture',
});

const loose = (ways: number): WireDefinition => ({
  id: `x-loose-${ways}`,
  label: `${ways} loose wires`,
  structure: {
    kind: 'group',
    id: `x-loose-${ways}`,
    role: 'cable',
    children: Array.from({ length: ways }, (_, index) => ({
      kind: 'conductor' as const,
      id: `t${index + 1}`,
      label: `Wire ${index + 1}`,
      color: COLOURS[index % COLOURS.length]!,
    })),
  },
  src: 'synthetic fixture',
});

export interface GridFace {
  /** cavities, in two rows of `ways / 2` */
  ways: number;
  /** cavity pitch, mm */
  pitchMm: number;
  /** housing wall around the cavity centres, mm */
  marginMm: number;
}

/** Where cavity `n` (from 1) sits on the face as traced: row by row, wide axis across. */
export function gridCavity(face: GridFace, n: number): { x: number; y: number } {
  const columns = face.ways / 2;
  return {
    x: face.marginMm + ((n - 1) % columns) * face.pitchMm,
    y: face.marginMm + Math.floor((n - 1) / columns) * face.pitchMm,
  };
}

/** A traced mating face for the housing: an outline and a square per cavity, one unit per millimetre. */
export function gridFaceSource(face: GridFace): DepictionSource {
  const columns = face.ways / 2;
  const width = 2 * face.marginMm + (columns - 1) * face.pitchMm;
  const height = 2 * face.marginMm + face.pitchMm;
  const side = face.pitchMm / 2;
  const cavities = Array.from({ length: face.ways }, (_, index) => gridCavity(face, index + 1));
  const artwork =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">` +
    `<rect x="0.2" y="0.2" width="${width - 0.4}" height="${height - 0.4}" fill="none" stroke="#000" stroke-width="0.2"/>` +
    cavities.map((c) => `<rect x="${c.x - side / 2}" y="${c.y - side / 2}" width="${side}" height="${side}" fill="none" stroke="#000" stroke-width="0.15"/>`).join('') +
    '</svg>';
  return {
    meta: (id) =>
      id === `x-grid-${face.ways}`
        ? {
            defId: id,
            anchorFrame: 'mating-face',
            src: 'synthetic fixture',
            views: {
              'mating-face': { file: 'face.svg', kind: 'vector', mmPerUnit: 1, sourceKind: 'hand', widthUnits: width, heightUnits: height, src: 'synthetic fixture' },
            },
            pinAnchors: Object.fromEntries(cavities.map((c, index) => [String(index + 1), c])),
          }
        : undefined,
    artwork: (id) => (id === `x-grid-${face.ways}` ? { kind: 'vector', source: artwork } : undefined),
  };
}

/** The housing at both ends of a bundle, the listed cavities wired straight through. */
export function gridHarness(ways: number, used: readonly number[]): { db: Db; design: CableDesign } {
  const joint = (a: Joint['a'], b: Joint['b']): Joint => ({ a, b });
  return {
    db: { connectors: [housing(ways)], wires: [loose(ways)], components: [], pcbas: [] },
    design: {
      schemaVersion: 1,
      id: `x-grid-${ways}-lead`,
      label: `${ways}-way two-row housing at both ends`,
      instances: {
        connectors: [
          { id: 'j1', def: `x-grid-${ways}` },
          { id: 'j2', def: `x-grid-${ways}` },
        ],
        segments: [{ id: 'w1', def: `x-loose-${ways}`, lengthMm: 300 }],
        components: [],
        pcbas: [],
      },
      joints: used.flatMap((n) => [
        joint({ instance: 'j1', terminal: String(n) }, { instance: 'w1', terminal: `t${n}`, end: 'a' }),
        joint({ instance: 'w1', terminal: `t${n}`, end: 'b' }, { instance: 'j2', terminal: String(n) }),
      ]),
      src: 'synthetic fixture',
    },
  };
}
