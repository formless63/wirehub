/** The cutaway of a `ring` lay: one drawn core per ring member, the same bytes every time. */

import { describe, expect, it } from 'vitest';
import type { WireDefinition } from '@wirehub/model';

import { renderCrossSection } from '../src/index.ts';
import { byClass, parseXml } from './xml.ts';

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
    layOrder: { arrangement: 'ring', direction: 'cw', ring: ids, src: 'synthetic example' },
    src: 'synthetic example',
  };
}

describe('cross-section drawing of a ring lay', () => {
  for (const n of [3, 4, 5]) {
    it(`a ring of ${n}: ${n} cores and ${n} callouts, deterministic`, () => {
      const svg = renderCrossSection(bundle(n));
      expect(renderCrossSection(bundle(n))).toBe(svg);
      const root = parseXml(svg);
      expect(root.name).toBe('svg');
      const panel = byClass(root, 'cross-section')[0]!;
      expect(panel.attrs['data-arrangement']).toBe('ring');
      expect(byClass(root, 'xs-core').length).toBe(n);
      expect(byClass(root, 'xs-callout').length).toBe(n);
      expect(svg).not.toMatch(/<script\b|href="https?:/);
    });
  }
});
