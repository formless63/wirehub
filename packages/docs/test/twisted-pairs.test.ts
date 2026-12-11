/**
 * Twisted pairs marked on the documents when the design or the hub asks: a twist mark across the
 * pair's two rows of the drawing's wire table, and the pairs named in the build sheet's prep.
 * Off unless set, so nothing changes for a design that never asks.
 */

import { loadDb, loadDesign } from '@wirehub/catalog';
import { findWire, validateDesign } from '@wirehub/model';
import { describe, expect, it } from 'vitest';

import { deriveDrawing, pairsNote, registerDrawingArt, renderBuildSheet, renderDrawingSheet, stockPairs, twistedPairsShown } from '../src/index.ts';
import { TWISTED, twistedPairDesign, twistedPairHalfUsed } from '../../model/test/fixtures/twisted-pairs.ts';

const db = loadDb();
const marks = (svg: string): number => (svg.match(/class="ra-pair"/g) ?? []).length;

describe('the fixture', () => {
  it('is a valid design', () => {
    expect(validateDesign(twistedPairDesign(), db).filter((issue) => issue.severity === 'error')).toEqual([]);
  });
});

describe('a stock\'s twisted pairs', () => {
  it('are its twisted-pair groups of two conductors, named by colour', () => {
    const pairs = stockPairs(findWire(db, TWISTED.stock)!);
    expect(pairs).toEqual([
      { group: 'pair-1', label: 'Pair 1', conductors: ['pair-1.a', 'pair-1.b'], names: ['White', 'Blue'] },
      { group: 'pair-2', label: 'Pair 2', conductors: ['pair-2.a', 'pair-2.b'], names: ['White', 'Orange'] },
    ]);
    expect(pairsNote(pairs)).toBe('Twisted pairs: White and Blue (Pair 1); White and Orange (Pair 2).');
    expect(pairsNote(pairs.slice(0, 1))).toBe('Twisted pair: White and Blue (Pair 1).');
    expect(pairsNote([])).toBe('');
  });

  it('leave out a pair a scoped run does not carry whole', () => {
    const wire = findWire(db, TWISTED.stock)!;
    expect(stockPairs(wire, { scope: ['pair-1'] }).map((p) => p.group)).toEqual(['pair-1']);
    expect(stockPairs(wire, { scope: ['pair-1', 'pair-2.a'] }).map((p) => p.group)).toEqual(['pair-1']);
  });

  it('are none for a stock without a twisted-pair group', () => {
    expect(stockPairs(findWire(db, 'dc-2core-24awg')!)).toEqual([]);
  });
});

describe('the drawing\'s wire table', () => {
  const design = twistedPairDesign();

  it('draws no mark unless asked, and off is the same sheet as unset', () => {
    const plain = renderDrawingSheet(design, db);
    expect(marks(plain)).toBe(0);
    expect(renderDrawingSheet(design, db, { meta: { twistedPairs: 'off' } })).toBe(plain);
    expect(deriveDrawing(design, db).rows.every((row) => row.pair === undefined)).toBe(true);
  });

  it('joins each pair\'s two rows with one twist mark when on', () => {
    const drawing = deriveDrawing(design, db, { twistedPairs: 'on' });
    expect(drawing.rows.map((row) => [row.name, row.pair])).toEqual([
      ['White', 'pair-1'],
      ['Blue', 'pair-1'],
      ['White', 'pair-2'],
      ['Orange', 'pair-2'],
    ]);
    const sheet = renderDrawingSheet(design, db, { meta: { twistedPairs: 'on' } });
    expect(marks(sheet)).toBe(2);
    // the mark is added to the sheet; nothing else on it moves
    expect(sheet.replace(/<path class="ra-pair"[^>]*\/>/g, '')).toBe(renderDrawingSheet(design, db));
  });

  it('does not mark a pair with a conductor that lands nowhere', () => {
    const half = twistedPairHalfUsed();
    const drawing = deriveDrawing(half, db, { twistedPairs: 'on' });
    expect(drawing.rows.map((row) => row.pair)).toEqual(['pair-1', 'pair-1', undefined, undefined]);
    expect(marks(renderDrawingSheet(half, db, { meta: { twistedPairs: 'on' } }))).toBe(1);
  });

  it('marks the pairs of a bundled design on its trunk rows', () => {
    const splitter = loadDesign('dc-y-splitter');
    expect(marks(renderDrawingSheet(splitter, db))).toBe(0);
    expect(marks(renderDrawingSheet(splitter, db, { meta: { twistedPairs: 'on' } }))).toBe(2);
  });
});

describe('the hub default', () => {
  const design = twistedPairDesign();

  it('is off, turns the marks on for a design with no choice of its own, and a design can turn them off', () => {
    const before = renderDrawingSheet(design, db);
    expect(twistedPairsShown(undefined)).toBe(false);
    const off = registerDrawingArt({ titleBlock: { twistedPairs: true } });
    try {
      expect(twistedPairsShown(undefined)).toBe(true);
      expect(twistedPairsShown({ twistedPairs: 'off' })).toBe(false);
      expect(marks(renderDrawingSheet(design, db))).toBe(2);
      expect(renderDrawingSheet(design, db, { meta: { twistedPairs: 'off' } })).toBe(before);
    } finally {
      off();
    }
    expect(renderDrawingSheet(design, db)).toBe(before);
    expect(twistedPairsShown({ twistedPairs: 'on' })).toBe(true);
  });
});

describe('the build sheet', () => {
  const design = twistedPairDesign();
  const note = 'Twisted pairs: White and Blue (Pair 1); White and Orange (Pair 2).';

  it('names the pairs in the stock\'s prep block when on, and is unchanged when not', () => {
    const plain = renderBuildSheet(design, db, { depictions: false });
    expect(plain).not.toContain('Twisted pair');
    const on = renderBuildSheet(design, db, { depictions: false, drawing: { twistedPairs: 'on' } });
    expect(on).toContain(note);
    expect(on.replace(`<p class="cs-legend" data-pairs>${note}</p>`, '')).toBe(plain);
    expect(renderBuildSheet(design, db, { depictions: false, drawing: { twistedPairs: 'off' } })).toBe(plain);
  });

  it('follows the hub default', () => {
    const off = registerDrawingArt({ titleBlock: { twistedPairs: true } });
    try {
      expect(renderBuildSheet(design, db, { depictions: false })).toContain(note);
      expect(renderBuildSheet(design, db, { depictions: false, drawing: { twistedPairs: 'off' } })).not.toContain('Twisted pair');
    } finally {
      off();
    }
  });
});
