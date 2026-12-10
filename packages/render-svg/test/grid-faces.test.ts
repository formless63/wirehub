/**
 * A two-row housing drawn as its traced face, wires jogged onto cavities that
 * share a level (`layout/test/grid-faces.test.ts` holds the geometry): the
 * finished page reads back clean, with no wire through a pin label and no two
 * nets on one line.
 */

import { describe, expect, it } from 'vitest';

import { gridFaceSource, gridHarness, type GridFace } from '../../layout/test/grid-face-fixtures.ts';
import { renderSchematic } from '../src/index.ts';
import { auditDrawing } from './audit.ts';

const CASES: { name: string; face: GridFace; used: number[] }[] = [
  { name: 'two rows of three at 3 mm, every cavity used', face: { ways: 6, pitchMm: 3, marginMm: 3 }, used: [1, 2, 3, 4, 5, 6] },
  { name: 'two rows of four at 2.54 mm, every cavity used', face: { ways: 8, pitchMm: 2.54, marginMm: 2.54 }, used: [1, 2, 3, 4, 5, 6, 7, 8] },
  { name: 'two rows of four at 2 mm, some cavities empty', face: { ways: 8, pitchMm: 2, marginMm: 2 }, used: [1, 2, 5, 6, 8] },
];

describe('a two-row housing drawn as its traced face', () => {
  for (const { name, face, used } of CASES) {
    describe(name, () => {
      const { db, design } = gridHarness(face.ways, used);
      const svg = renderSchematic(design, db, { depictions: gridFaceSource(face) });

      it('draws the face in both blocks', () => {
        const blocks = svg.match(new RegExp(`<g class="block [^"]*block-depicted[^"]*"[^>]*data-depiction="x-grid-${face.ways}/mating-face"`, 'g'));
        expect(blocks).toHaveLength(2);
      });

      it('audits clean: no label under a wire or another label, no shared line, nothing off the page', () => {
        expect(auditDrawing(svg).findings).toEqual([]);
      });

      it('prints every used pin once per block, and its signal', () => {
        const audit = auditDrawing(svg);
        for (const n of used) {
          expect(audit.texts.filter((text) => text.className.split(' ').includes('pin-id') && text.content === String(n))).toHaveLength(2);
          expect(audit.texts.filter((text) => text.className.split(' ').includes('pin-label') && text.content === `Line ${n}`)).toHaveLength(2);
        }
      });

      it('renders the same bytes twice', () => {
        expect(renderSchematic(design, db, { depictions: gridFaceSource(face) })).toBe(svg);
      });
    });
  }
});
