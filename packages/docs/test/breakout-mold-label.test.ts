/**
 * A breakout's mold on the drawing sheet: its BOM line, and the note under its balloon in the
 * assembly view, read as the other molds do (the part number, else the record's name). A breakout
 * closed with heat-shrink is not an overmold, so "OVERMOLD BREAKOUT" is only the fallback for a
 * mold instance whose record the library does not have.
 */

import { describe, expect, it } from 'vitest';
import { loadDb, loadDesign } from '@wirehub/catalog';
import type { CableDesign, Db } from '@wirehub/model';

import { deriveDrawing, renderDrawingSheet } from '../src/index.ts';

const base = loadDb();
const db: Db = {
  ...base,
  mechanicals: [
    ...(base.mechanicals ?? []),
    { id: 'shrink-boot-test', label: 'Heat-shrink breakout boot, 3:1', kind: 'other', src: 'synthetic example' },
    { id: 'shrink-boot-numbered-test', label: 'Heat-shrink breakout boot, 3:1', partNumber: 'TEST-BOOT-01', kind: 'other', src: 'synthetic example' },
  ],
};

/** dc-y-splitter with its breakout's mold swapped for another record */
function withMold(def: string): CableDesign {
  const design = loadDesign('dc-y-splitter');
  return {
    ...design,
    instances: { ...design.instances, mechanical: (design.instances.mechanical ?? []).map((m) => (m.id === 'm1' ? { ...m, def } : m)) },
  };
}

const moldRow = (design: CableDesign) => deriveDrawing(design, db).bom.find((r) => r.reference === 'MOLD');

describe("a breakout's mold on the drawing sheet", () => {
  it('reads as its record name when the record has no part number', () => {
    const design = withMold('shrink-boot-test');
    expect(moldRow(design)).toMatchObject({ material: 'Heat-shrink breakout boot, 3:1', qty: '1' });
    const svg = renderDrawingSheet(design, db);
    expect(svg).toContain('Heat-shrink breakout boot, 3:1');
    expect(svg).not.toContain('OVERMOLD BREAKOUT');
  });

  it('reads as its part number when the record has one', () => {
    expect(moldRow(withMold('shrink-boot-numbered-test'))).toMatchObject({ material: 'TEST-BOOT-01', qty: '1' });
    // the starter design's molded Y, as before
    expect(moldRow(loadDesign('dc-y-splitter'))).toMatchObject({ material: 'MEC-00001', qty: '1' });
  });

  it('keeps OVERMOLD BREAKOUT for a mold whose record is not in the library', () => {
    expect(moldRow(withMold('no-such-record-test'))).toMatchObject({ material: 'OVERMOLD BREAKOUT', qty: '1' });
  });
});
