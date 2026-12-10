/**
 * Art for the drawing sheet: registered art and depictions are used where
 * they exist, and the sheet is byte-for-byte what it was once they are gone.
 */

import { fileURLToPath } from 'node:url';

import { listDesignIds, loadDb, loadDesign } from '@wirehub/catalog';
import { depictionsFromRoot } from '@wirehub/layout';
import { findConnector, findWire, versionDrawingArt } from '@wirehub/model';
import { describe, expect, it } from 'vitest';

import { cutawayFor, faceFor, registerDrawingArt, renderDrawingSheet, usedDrawingArt, type DrawingArt, type FaceArt, type ProfileArt } from '../src/index.ts';

const db = loadDb();
const art = depictionsFromRoot(fileURLToPath(new URL('../../catalog/depictions', import.meta.url)));
const de9 = findConnector(db, 'de9-male')!;
const pinIds = de9.pins.map((p) => p.id).filter((id) => id !== 'shell');

const stub: FaceArt = {
  material: 'Stub',
  width: 40,
  height: 20,
  art: [{ d: 'M0 0H40V20H0Z', stroke: '#000000', width: 1 }],
  pins: [{ id: '1', x: 10, y: 10, w: 6, h: 6, shape: 'circle' }],
  labels: [],
  src: 'test',
};

describe('registered drawing art', () => {
  it('replaces a face, the title-block text and the logo, and leaves no trace when removed', () => {
    const id = listDesignIds().find((d) => loadDesign(d).instances.connectors.some((c) => c.def === 'de9-male'))!;
    const design = loadDesign(id);
    const before = renderDrawingSheet(design, db);
    const off = registerDrawingArt({
      faces: { 'de9-male': stub },
      titleBlock: { notes: ['DIMENSIONS IN', 'INCHES', 'UNLESS NOTED'], size: 'B' },
      logo: { pngBase64: 'iVBORw0KGgo=', box: [10, 10, 40, 20] },
    });
    try {
      expect(faceFor(de9, pinIds)).toMatchObject({ source: 'traced', face: { material: 'Stub' } });
      const during = renderDrawingSheet(design, db);
      expect(during).toContain('INCHES');
      expect(during).toContain('data:image/png;base64,iVBORw0KGgo=');
      expect(during).not.toBe(before);
    } finally {
      off();
    }
    expect(renderDrawingSheet(design, db)).toBe(before);
    expect(faceFor(de9, pinIds).source).toBe('drawn');
  });

  it('rejects nothing silently: face art without pins is reported by the host check', async () => {
    const { drawingArtProblems } = await import('../src/drawing/assets.ts');
    expect(drawingArtProblems({ faces: { x: { width: 1 } } })).toHaveLength(1);
    expect(drawingArtProblems({ faces: { x: stub } })).toEqual([]);
  });
});

describe('the drawing art a saved version keeps', () => {
  const design = loadDesign('de9-crossover');
  const hood: ProfileArt = {
    label: 'test hood',
    units: 'mm',
    view: 'side',
    views: { side: { box: [0, -8, 30, 8], fills: [{ d: 'M0 -8L30 -8L30 8L0 8Z' }], edges: 'M0 -8L30 -8L30 8L0 8ZM11 -3L19 -3L19 3L11 3Z', exit: [0, 0], mating: [30, 0] } },
    src: 'synthetic example',
  };
  // the socket has no face of its own: it draws its mate's, mirrored; the hood is drawn over this connector only
  const library = { faces: { 'de9-male': stub, 'unused-part': stub }, profiles: { 'de9-backshell.de9-female': hood, 'unused-part': hood } };

  it('lists every key the sheets read for the design, with the entry or none', () => {
    const used = usedDrawingArt(design, { ...db, drawingArt: library });
    expect(used.faces).toEqual({ 'de9-female': null, 'de9-male': stub });
    expect(used.plugs).toEqual({ 'de9-female': null, 'de9-female-ra': null });
    expect(used.profiles).toMatchObject({ 'de9-backshell': null, 'de9-backshell.de9-female': hood, 'de9-female': null });
    expect(Object.keys(used.profiles ?? {})).not.toContain('unused-part');
    expect(used.cutaways).toEqual({ 'shielded-2pair-24awg': null });
    // a library with no art keeps the keys, so art traced later stays out of the version
    expect(usedDrawingArt(design, db).faces).toEqual({ 'de9-female': null, 'de9-male': null });
  });

  it('draws the sheet exactly as the whole library does', () => {
    const draw = (art: DrawingArt | undefined): string => {
      const off = art === undefined ? () => {} : registerDrawingArt(art);
      try {
        return renderDrawingSheet(design, db);
      } finally {
        off();
      }
    };
    const whole = draw(library as DrawingArt);
    expect(whole).not.toBe(draw(undefined));
    const kept = versionDrawingArt(usedDrawingArt(design, { ...db, drawingArt: library }), undefined);
    expect(draw(kept as DrawingArt)).toBe(whole);
    // art that reaches the library afterwards does not reach the version
    const later = { faces: { 'de9-female': { ...stub, material: 'Traced later' } }, profiles: { 'de9-backshell': hood } };
    expect(draw(versionDrawingArt(usedDrawingArt(design, { ...db, drawingArt: library }), later) as DrawingArt)).toBe(whole);
    expect(draw(later as DrawingArt)).not.toBe(whole);
  });
});

describe('depictions on the sheet', () => {
  it('draws a catalog depiction as the connector\'s solder-side face, and the stock\'s illustration as its cutaway', () => {
    const off = registerDrawingArt({ depictions: art });
    try {
      const { face, source } = faceFor(de9, pinIds);
      expect(source).toBe('traced');
      expect(face.pins.map((p) => p.id).sort()).toEqual([...pinIds].sort());
      // solder side: pin 1 (left on the mating face) is on the right
      const p1 = face.pins.find((p) => p.id === '1')!;
      const p5 = face.pins.find((p) => p.id === '5')!;
      expect(p1.x).toBeGreaterThan(p5.x);
      expect(cutawayFor(findWire(db, 'multicore-3coax-4core')!).source).toBe('art');
      expect(cutawayFor(findWire(db, 'cat5e-utp')!).source).toBe('drawn');
    } finally {
      off();
    }
    expect(faceFor(de9, pinIds).source).toBe('drawn');
  });
});

describe('the drawn cutaway', () => {
  it('names an overall foil as the layer it is, and leaves the callouts off on request', () => {
    const wire = findWire(db, 'shielded-2pair-24awg')!;
    const drawn = cutawayFor(wire, 'drawn');
    expect(drawn.body).toContain('Outer Aluminium Foil Shield');
    expect(drawn.body).not.toMatch(/ground/i);
    const bare = cutawayFor(wire, 'drawn', { callouts: false });
    expect(bare.body).not.toContain('<text');
    expect(bare.picture?.height).toBeLessThan(bare.height);
  });
});
