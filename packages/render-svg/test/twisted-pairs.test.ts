/**
 * The schematic's twisted pair marks (`RenderOptions.twistedPairs`): a figure of eight across the
 * two conductors of every twisted-pair group, inside the band. Off unless asked.
 */

import { loadDb, loadDesign } from '@wirehub/catalog';
import { describe, expect, it } from 'vitest';

import { renderSchematic } from '../src/index.ts';
import { twistedPairDesign } from '../../model/test/fixtures/twisted-pairs.ts';
import { byClass, parseXml } from './xml.ts';

const db = loadDb();
const design = twistedPairDesign();
const plain = renderSchematic(design, db, { depictions: false });
const marked = renderSchematic(design, db, { depictions: false, twistedPairs: true });

describe('twisted pair marks on the schematic', () => {
  it('are not drawn unless asked: false is the sheet as it was', () => {
    expect(plain).not.toContain('pair-twist');
    expect(renderSchematic(design, db, { depictions: false, twistedPairs: false })).toBe(plain);
  });

  it('are one per pair, added to the band and moving nothing else', () => {
    const marks = byClass(parseXml(marked), 'pair-twist');
    expect(marks.map((mark) => mark.attrs['data-group'])).toEqual(['w1:pair-1', 'w1:pair-2']);
    expect(marked.replace(/<path class="pair-twist".*?<\/path>/g, '')).toBe(plain);
    expect(renderSchematic(design, db, { depictions: false, twistedPairs: true })).toBe(marked);
  });

  it('cross the pair\'s two tracks and stay inside the band', () => {
    const root = parseXml(marked);
    const band = byClass(root, 'band-outline')[0]!;
    const left = Number(band.attrs['x']);
    const right = left + Number(band.attrs['width']);
    const trackY = (element: string): number => Number(byClass(byClass(root, 'track').find((track) => track.attrs['data-element'] === element)!, 'track-line')[0]!.attrs['y1']);
    for (const [group, a, b] of [['w1:pair-1', 'pair-1.a', 'pair-1.b'], ['w1:pair-2', 'pair-2.a', 'pair-2.b']] as const) {
      const mark = byClass(root, 'pair-twist').find((m) => m.attrs['data-group'] === group)!;
      const numbers = (mark.attrs['d'] ?? '').match(/-?\d+(\.\d+)?/g)!.map(Number);
      const xs = numbers.filter((_, i) => i % 2 === 0);
      const ys = numbers.filter((_, i) => i % 2 === 1);
      expect(Math.min(...xs)).toBeGreaterThan(left);
      expect(Math.max(...xs)).toBeLessThan(right);
      // one lobe reaches past each of the two tracks
      expect(Math.min(...ys)).toBeLessThan(Math.min(trackY(a), trackY(b)));
      expect(Math.max(...ys)).toBeGreaterThan(Math.max(trackY(a), trackY(b)));
    }
  });

  it('mark a bundled design\'s pairs, and nothing on a stock without any', () => {
    const count = (svg: string): number => (svg.match(/class="pair-twist"/g) ?? []).length;
    expect(count(renderSchematic(loadDesign('dc-y-splitter'), db, { depictions: false, twistedPairs: true }))).toBe(2);
    expect(count(renderSchematic(loadDesign('dc-led-lead'), db, { depictions: false, twistedPairs: true }))).toBe(0);
  });
});
