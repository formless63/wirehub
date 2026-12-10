/** The `ring` lay: however many cores are named, evenly on one pitch circle, nothing inside. */

import { describe, expect, it } from 'vitest';

import {
  compileWire,
  LAY_ARRANGEMENT_RING_COUNT,
  LAY_ARRANGEMENTS,
  LAY_RING_MIN_CORES,
  layEnvelope,
  layRingCount,
  validateWireLayOrder,
  type WireDefinition,
  type WireLayOrder,
  type WirePart,
  type WireRecipe,
} from '../src/index.ts';

const COLOURS = ['red', 'black', 'yellow', 'green', 'blue'];

/** A loose bundle of `n` hook-up wires, 1.6 mm over the insulation. */
function bundle(n: number, layOrder?: Partial<WireLayOrder>): WireDefinition {
  const ids = COLOURS.slice(0, n);
  return {
    id: `bundle-${n}`,
    label: `Bundle of ${n}`,
    structure: {
      kind: 'group',
      id: `bundle-${n}`,
      role: 'bundle',
      children: ids.map((id) => ({ kind: 'conductor', id, color: id, areaMm2: 0.33, insulatedOdMm: 1.6 })),
    },
    layOrder: { arrangement: 'ring', direction: 'cw', ring: ids, src: 'synthetic example', ...layOrder },
    src: 'synthetic example',
  };
}

const codes = (wire: WireDefinition): string[] => validateWireLayOrder(wire).map((issue) => issue.code);

describe('ring lay: the count', () => {
  it('is whatever the ring names, never under three', () => {
    expect(layRingCount('ring', 3)).toBe(3);
    expect(layRingCount('ring', 4)).toBe(4);
    expect(layRingCount('ring', 5)).toBe(5);
    expect(layRingCount('ring', 12)).toBe(12);
    expect(layRingCount('ring', 2)).toBe(LAY_RING_MIN_CORES);
    expect(layRingCount('ring', 0)).toBe(LAY_RING_MIN_CORES);
  });

  it('leaves the fixed arrangements at their own count', () => {
    expect(LAY_ARRANGEMENT_RING_COUNT).toEqual({ '6-around-1': 6, '7-around-1': 7, '6-around-2': 6, pair: 2, 'figure-8': 2 });
    for (const [arrangement, count] of Object.entries(LAY_ARRANGEMENT_RING_COUNT)) {
      expect(layRingCount(arrangement as WireLayOrder['arrangement'], 4)).toBe(count);
    }
  });

  it('is listed with every other arrangement', () => {
    expect([...LAY_ARRANGEMENTS].sort()).toEqual([...Object.keys(LAY_ARRANGEMENT_RING_COUNT), 'ring'].sort());
  });
});

describe('ring lay: validation', () => {
  for (const n of [3, 4, 5]) {
    it(`accepts a ring of ${n}`, () => {
      expect(validateWireLayOrder(bundle(n))).toEqual([]);
    });
  }

  it('refuses a ring of two: that is a pair', () => {
    const issues = validateWireLayOrder(bundle(2));
    expect(issues.map((issue) => issue.code)).toEqual(['lay-order-arrangement-mismatch']);
    expect(issues[0]!.message).toContain("needs at least 3 (two side by side is 'pair')");
  });

  it('refuses a core inside the ring', () => {
    const centred = bundle(5, { ring: COLOURS.slice(0, 4), center: 'blue' });
    expect(codes(centred)).toEqual(['lay-order-ring-not-empty']);
    const inner = bundle(5, { ring: COLOURS.slice(0, 3), inner: ['green', 'blue'] });
    expect(codes(inner)).toEqual(['lay-order-ring-not-empty']);
  });

  it('still checks members against the element tree', () => {
    expect(codes(bundle(4, { ring: ['red', 'black', 'yellow', 'white'] }))).toEqual(['unknown-lay-order-element']);
    expect(codes(bundle(4, { ring: ['red', 'black', 'yellow', 'red'] }))).toEqual(['duplicate-lay-order-element']);
  });

  it('words a fixed arrangement with the wrong count as before', () => {
    const wire = bundle(4, { arrangement: '6-around-1' });
    expect(validateWireLayOrder(wire).map((issue) => issue.message)).toEqual([
      "wire 'bundle-4' lay order is '6-around-1' but names 4 ring core(s), not 6",
    ]);
  });
});

describe('ring lay: the envelope', () => {
  it('puts neighbours touching on the pitch circle: R = d / (2·sin(π/n))', () => {
    for (const n of [3, 4, 5]) {
      const env = layEnvelope('ring', 1.6, 0, [], n);
      expect(env.pitchRadius).toBeCloseTo(0.8 / Math.sin(Math.PI / n), 9);
      expect(env.od).toBeCloseTo(2 * (env.pitchRadius + 0.8), 9);
      expect(env.formula.startsWith(`ring of ${n}: `)).toBe(true);
    }
    // four touching cores: the diagonal is d·(1 + √2)
    expect(layEnvelope('ring', 1.6, 0, [], 4).od).toBeCloseTo(1.6 * (1 + Math.SQRT2), 9);
  });

  it('does not change what a fixed arrangement works out to', () => {
    expect(layEnvelope('6-around-1', 2.4)).toEqual(layEnvelope('6-around-1', 2.4, 0, [], 9));
    expect(layEnvelope('6-around-1', 2.4).formula).toBe('6-around-1: R = d/(2·sin(π/6)) = 2.4/(2·sin(π/6)) = 2.4; Ø = 2·(R + d/2) = 7.2');
  });

  it('is derived by the builder for a ring of any count', () => {
    const parts: WirePart[] = [
      { kind: 'conductor', id: 'c-7', label: '7x0.25', material: 'tinned copper', strands: 7, strandMm: 0.25, src: 'synthetic example' },
      { kind: 'insulation', id: 'i-16', label: 'PVC 1.6', material: 'PVC', odMm: 1.6, src: 'synthetic example' },
      { kind: 'core', id: 'core-wire', label: 'hook-up wire', builtAs: 'plain', conductor: 'c-7', insulation: 'i-16', src: 'synthetic example' },
    ];
    for (const n of [3, 4, 5]) {
      const ids = COLOURS.slice(0, n).map((colour) => `core-${colour}`);
      const recipe: WireRecipe = {
        id: `ring-${n}`,
        label: `Ring of ${n}`,
        cores: COLOURS.slice(0, n).map((colour) => ({ id: `core-${colour}`, colour, part: 'core-wire' })),
        lay: { arrangement: 'ring', direction: 'cw', ring: ids, src: 'synthetic example' },
        src: 'synthetic example',
      };
      const compiled = compileWire(recipe, parts);
      expect(compiled.issues.filter((issue) => issue.severity !== 'warning')).toEqual([]);
      expect(compiled.envelopeMm).toBeCloseTo(layEnvelope('ring', 1.6, 0, [], n).od, 3);
      expect(compiled.wire.layOrder).toMatchObject({ arrangement: 'ring', ring: ids });
      expect(compileWire(recipe, parts)).toEqual(compiled);
    }
  });
});
