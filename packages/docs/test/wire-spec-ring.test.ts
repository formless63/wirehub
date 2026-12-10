/** A stock with a `ring` lay prints its colour order and its cross-section like any other lay. */

import { describe, expect, it } from 'vitest';
import type { WireDefinition } from '@wirehub/model';

import { drawCutaway, renderWireSpecSheet } from '../src/index.ts';

const COLOURS = ['red', 'black', 'yellow', 'green', 'blue'];

function bundle(n: number): WireDefinition {
  const ids = COLOURS.slice(0, n);
  return {
    id: `bundle-${n}`,
    label: `Bundle of ${n}`,
    odMm: Math.round((1.6 / Math.sin(Math.PI / n) + 1.6) * 100) / 100,
    structure: {
      kind: 'group',
      id: `bundle-${n}`,
      role: 'bundle',
      children: ids.map((id) => ({ kind: 'conductor', id, color: id, areaMm2: 0.33, insulatedOdMm: 1.6 })),
    },
    layOrder: { arrangement: 'ring', direction: 'cw', viewedFrom: 'source', ring: ids, src: 'synthetic example' },
    src: 'synthetic example',
  };
}

describe('wire spec sheet of a ring lay', () => {
  for (const n of [3, 4, 5]) {
    it(`a ring of ${n} states the order and draws the cross-section`, () => {
      const html = renderWireSpecSheet(bundle(n));
      expect(renderWireSpecSheet(bundle(n))).toBe(html);
      const order = COLOURS.slice(0, n)
        .map((colour) => colour[0]!.toUpperCase() + colour.slice(1))
        .join(', ');
      // the note under the drawing (the apostrophe is escaped on the sheet)
      expect(html).toContain(`CW from 12 o&#39;clock: ${order} (looking into the source end; the destination end reads CCW).`);
      expect(html).not.toContain('Centre');
      expect(html).toContain('data-arrangement="ring"');
    });

    it(`a ring of ${n} has a drawn cutaway`, () => {
      const cutaway = drawCutaway(bundle(n));
      expect(cutaway.source).toBe('drawn');
      expect(drawCutaway(bundle(n))).toEqual(cutaway);
    });
  }
});
