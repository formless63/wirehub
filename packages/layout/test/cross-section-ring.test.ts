/** A `ring` lay draws however many cores it names, evenly spaced on one pitch circle. */

import { describe, expect, it } from 'vitest';
import type { WireDefinition } from '@wirehub/model';

import { crossSectionLayout, endFaceLayout } from '../src/index.ts';

const COLOURS = ['red', 'black', 'yellow', 'green', 'blue'];
const CORE_OD = 1.6;

/** A loose bundle of `n` hook-up wires; its overall Ø is the circle round the touching cores. */
function bundle(n: number, direction: 'cw' | 'ccw' = 'cw'): WireDefinition {
  const ids = COLOURS.slice(0, n);
  const odMm = Math.round((CORE_OD / Math.sin(Math.PI / n) + CORE_OD) * 100) / 100;
  return {
    id: `bundle-${n}`,
    label: `Bundle of ${n}`,
    odMm,
    structure: {
      kind: 'group',
      id: `bundle-${n}`,
      role: 'bundle',
      children: ids.map((id) => ({ kind: 'conductor', id, color: id, areaMm2: 0.33, insulatedOdMm: CORE_OD })),
    },
    layOrder: { arrangement: 'ring', direction, viewedFrom: 'source', ring: ids, src: 'synthetic example' },
    src: 'synthetic example',
  };
}

describe('cross-section of a ring lay', () => {
  for (const n of [3, 4, 5]) {
    it(`a ring of ${n}: every core on one circle, ${360 / n}° apart, first at 12 o'clock`, () => {
      const cs = crossSectionLayout(bundle(n))!;
      expect(cs).toBeDefined();
      expect(cs.arrangement).toBe('ring');
      expect(cs.cores.map((core) => core.elementPath)).toEqual(COLOURS.slice(0, n));
      expect(cs.cores.map((core) => core.tag)).toEqual(COLOURS.slice(0, n).map((_, index) => String(index + 1)));

      // one pitch circle: neighbours touching, R = d / (2·sin(π/n))
      const pitch = ((CORE_OD / 2) * cs.scale) / Math.sin(Math.PI / n);
      for (const core of cs.cores) {
        expect(Math.hypot(core.cx - cs.cx, core.cy - cs.cy)).toBeCloseTo(pitch, 2);
        expect(core.r).toBeCloseTo((CORE_OD / 2) * cs.scale, 6);
      }

      // equal angles, clockwise, starting straight up
      expect(cs.cores[0]!.cx).toBeCloseTo(cs.cx, 2);
      expect(cs.cores[0]!.cy).toBeLessThan(cs.cy);
      const turn = (index: number): number => {
        const core = cs.cores[index]!;
        // degrees clockwise from 12 o'clock, on a page whose y runs down
        return (Math.atan2(core.cx - cs.cx, cs.cy - core.cy) * 180) / Math.PI;
      };
      for (let index = 0; index < n; index += 1) {
        const expected = (360 / n) * index;
        const off = (((turn(index) - expected) % 360) + 540) % 360 - 180;
        expect(Math.abs(off)).toBeLessThan(0.05);
      }

      // nothing inside the ring
      expect(cs.cores.every((core) => core.layIndex >= 0)).toBe(true);
    });

    it(`a ring of ${n} lays out the same every time, and mirrors when read counter-clockwise`, () => {
      expect(crossSectionLayout(bundle(n))).toEqual(crossSectionLayout(bundle(n)));
      const cw = crossSectionLayout(bundle(n, 'cw'))!;
      const ccw = crossSectionLayout(bundle(n, 'ccw'))!;
      for (let index = 0; index < n; index += 1) {
        expect(ccw.cores[index]!.cx - ccw.cx).toBeCloseTo(-(cw.cores[index]!.cx - cw.cx), 2);
        expect(ccw.cores[index]!.cy).toBeCloseTo(cw.cores[index]!.cy, 2);
      }
    });

    it(`a ring of ${n} has an end face at both ends`, () => {
      const near = endFaceLayout(bundle(n), 'a');
      const far = endFaceLayout(bundle(n), 'b');
      expect(near?.arrangement).toBe('ring');
      expect(far?.arrangement).toBe('ring');
      expect(near?.cores.length).toBe(n);
      expect(far?.cores.length).toBe(n);
    });
  }
});
