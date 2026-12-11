/**
 * Render views of a depiction (`specs/depictions.md` section 10): a supplied picture of the real
 * part with its own pin anchors. Every picture here is built in code; none is of a real product.
 */

import { describe, expect, it } from 'vitest';

import {
  DEPICTION_VIEWS,
  MAX_RENDER_BYTES,
  MAX_RENDER_SIDE,
  RENDER_VIEWS,
  anchorsFor,
  isRenderView,
  loadDb,
  parseDepictionMeta,
  validateDepiction,
} from '../src/index.ts';
import { prepareDepictionImport, sniffPicture, type DepictionImportPlan, type DepictionImportRefusal } from '../src/depictions/index.ts';

const db = loadDb();
/** a two-way housing of the starter catalog: pins `1` and `2` */
const HOUSING = 'jst-xh-2-dc';

/** A PNG's signature and header, enough for the importer to read its size: w × h pixels. */
function pngHeader(width: number, height: number): Uint8Array {
  const be = (value: number): number[] => [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...be(13), 0x49, 0x48, 0x44, 0x52, ...be(width), ...be(height), 8, 2, 0, 0, 0, 0, 0, 0, 0]);
}

const text = (value: string): Uint8Array => new TextEncoder().encode(value);

const HOSTILE_SVG = [
  '<?xml version="1.0"?>',
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80">',
  '  <script>fetch("https://example.invalid/")</script>',
  '  <foreignObject width="10" height="10"><p xmlns="http://www.w3.org/1999/xhtml">hello</p></foreignObject>',
  '  <rect x="10" y="10" width="100" height="60" fill="#c8ccd0" stroke="#30363d" onclick="boom()"/>',
  '  <image href="https://example.invalid/x.png" x="0" y="0" width="10" height="10"/>',
  '  <circle cx="40" cy="40" r="6" fill="#8a9099"/>',
  '</svg>',
].join('\n');

function plan(view: string, fileName: string, bytes: Uint8Array, extra: Record<string, unknown> = {}): DepictionImportPlan {
  const result = prepareDepictionImport({ fileName, bytes, defId: HOUSING, view, expectedIds: ['1', '2'], ...extra });
  if (!result.ok) throw new Error(result.guidance.join(' '));
  return result;
}

function refusal(view: string, fileName: string, bytes: Uint8Array): DepictionImportRefusal {
  const result = prepareDepictionImport({ fileName, bytes, defId: HOUSING, view });
  if (result.ok) throw new Error('expected a refusal');
  return result;
}

describe('render views', () => {
  it('are part of the view vocabulary', () => {
    expect([...RENDER_VIEWS]).toEqual(['render-wire-side', 'render-mating', 'render-iso']);
    for (const view of RENDER_VIEWS) expect(DEPICTION_VIEWS).toContain(view);
    expect(isRenderView('render-iso')).toBe(true);
    expect(isRenderView('mating-face')).toBe(false);
  });
});

describe('what a file is, by its bytes', () => {
  it('knows a PNG, a JPEG and an SVG, and nothing else', () => {
    expect(sniffPicture(pngHeader(4, 2))).toBe('png');
    expect(sniffPicture(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16]))).toBe('jpeg');
    expect(sniffPicture(text('﻿  <?xml version="1.0"?>\n<svg viewBox="0 0 1 1"/>'))).toBe('svg');
    expect(sniffPicture(text('<html><body>svg</body></html>'))).toBeUndefined();
    expect(sniffPicture(text('GIF89a'))).toBeUndefined();
    expect(sniffPicture(new Uint8Array([0x3c, 0x73, 0x76, 0x67, 0x00, 0x3e]))).toBeUndefined();
  });
});

describe('importing a render', () => {
  it('stores a PNG as supplied, with its pixel frame and no scale asked for', () => {
    const made = plan('render-wire-side', 'housing.png', pngHeader(800, 600));
    expect(made.fileName).toBe('render-wire-side.png');
    expect(made.content).toEqual(pngHeader(800, 600));
    expect(made.asset).toMatchObject({ file: 'render-wire-side.png', kind: 'raster', mmPerUnit: 1, sourceKind: 'photo', widthUnits: 800, heightUnits: 600 });
    expect(made.asset.anchors).toBeUndefined();
    // nothing but a render: it holds the anchor frame's place, and no anchor is owed
    expect(made.meta['anchorFrame']).toBe('render-wire-side');
    expect(made.meta['pinAnchors']).toEqual({});
    expect(made.meta['pinAnchorsTodo']).toBeUndefined();
    const parsed = parseDepictionMeta(made.meta, 'depictions/x');
    expect(parsed.issues).toEqual([]);
    expect(validateDepiction(parsed.meta!, { db })).toEqual([]);
  });

  it('goes by what the file holds, not by what it is called', () => {
    expect(plan('render-iso', 'drawing.svg', pngHeader(10, 10)).fileName).toBe('render-iso.png');
    const refused = refusal('render-iso', 'picture.png', text('this is a text file'));
    expect(refused.reason).toBe('unsupported-format');
    expect(refused.guidance.join(' ')).toContain('judged by what the file holds');
  });

  it('takes a PNG or an SVG and nothing else, a JPEG included', () => {
    const jpeg = refusal('render-wire-side', 'housing.png', new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0]));
    expect(jpeg.reason).toBe('unsupported-format');
    expect(jpeg.message).toContain('a render is a PNG or an SVG');
  });

  it('refuses a picture too heavy or too large to embed', () => {
    expect(refusal('render-mating', 'big.png', new Uint8Array(MAX_RENDER_BYTES + 1)).reason).toBe('too-large');
    const wide = refusal('render-mating', 'wide.png', pngHeader(MAX_RENDER_SIDE + 1, 10));
    expect(wide.reason).toBe('too-large');
    expect(wide.message).toContain(`${MAX_RENDER_SIDE} px a side`);
    expect(refusal('render-mating', 'cut.png', pngHeader(4, 2).subarray(0, 12)).reason).toBe('unreadable-header');
  });

  it('keeps an SVG as drawn, without anything that runs or reaches out', () => {
    const made = plan('render-wire-side', 'housing.svg', text(HOSTILE_SVG));
    const svg = made.content as string;
    expect(made.fileName).toBe('render-wire-side.svg');
    expect(made.asset).toMatchObject({ kind: 'vector', widthUnits: 120, heightUnits: 80 });
    for (const gone of ['<script', 'foreignObject', 'onclick', 'example.invalid', '<image']) expect(svg).not.toContain(gone);
    // the picture's own paint stays: a render is not repainted to the house line style
    expect(svg).toContain('fill="#c8ccd0"');
    expect(svg).toContain('<circle');
    expect(made.warnings.join(' ')).toContain('removed from the file');
  });

  it('refuses an SVG with an entity declaration or no frame', () => {
    expect(refusal('render-iso', 'a.svg', text('<!DOCTYPE svg [<!ENTITY a "b">]><svg viewBox="0 0 1 1"/>')).reason).toBe('cannot-normalise');
    expect(refusal('render-iso', 'b.svg', text('<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>')).reason).toBe('cannot-normalise');
  });

  it('keeps the anchors already placed when the new picture has the same proportions', () => {
    const first = plan('render-wire-side', 'a.png', pngHeader(800, 600));
    const anchored = structuredClone(first.meta) as { views: Record<string, { anchors?: unknown }> };
    anchored.views['render-wire-side']!.anchors = { '1': { x: 200, y: 300 }, '2': { x: 600, y: 300 } };
    const larger = plan('render-wire-side', 'b.png', pngHeader(1600, 1200), { existingMeta: anchored });
    expect(larger.asset.anchors).toEqual({ '1': { x: 400, y: 600 }, '2': { x: 1200, y: 600 } });
    expect(larger.warnings.join(' ')).toContain('scaled');
    const reshaped = plan('render-wire-side', 'c.png', pngHeader(800, 800), { existingMeta: anchored });
    expect(reshaped.asset.anchors).toBeUndefined();
    expect(reshaped.warnings.join(' ')).toContain('cleared');
  });

  it('hands the anchor frame to a drawn view when one arrives', () => {
    const render = plan('render-wire-side', 'a.png', pngHeader(800, 600));
    const face = plan('mating-face', 'face.svg', text('<svg xmlns="http://www.w3.org/2000/svg" width="10mm" height="5mm" viewBox="0 0 10 5"><rect x="1" y="1" width="8" height="3"/></svg>'), {
      existingMeta: render.meta,
    });
    expect(face.meta['anchorFrame']).toBe('mating-face');
    expect(face.meta['pinAnchorsTodo']).toEqual(['1', '2']);
    expect(Object.keys(face.meta['views'] as object)).toEqual(['mating-face', 'render-wire-side']);
    // and a render uploaded after a face leaves the frame where it is
    const again = plan('render-iso', 'iso.png', pngHeader(40, 30), { existingMeta: face.meta });
    expect(again.meta['anchorFrame']).toBe('mating-face');
  });
});

describe('validating a render view', () => {
  const base = (): Record<string, unknown> => plan('render-wire-side', 'a.png', pngHeader(800, 600)).meta;
  const withAnchors = (anchors: unknown): Record<string, unknown> => {
    const meta = structuredClone(base()) as { views: Record<string, Record<string, unknown>> };
    meta.views['render-wire-side']!['anchors'] = anchors;
    return meta;
  };
  const codes = (raw: Record<string, unknown>): string[] => {
    const parsed = parseDepictionMeta(raw, 'depictions/x');
    return [...parsed.issues, ...(parsed.meta === undefined ? [] : validateDepiction(parsed.meta, { db }))].map((issue) => issue.code);
  };

  it('reads its anchors in its own picture', () => {
    const parsed = parseDepictionMeta(withAnchors({ '2': { x: 600, y: 300 }, '1': { x: 200, y: 300 } }), 'depictions/x');
    expect(parsed.issues).toEqual([]);
    expect(anchorsFor(parsed.meta!, 'render-wire-side')).toEqual({ '1': { x: 200, y: 300 }, '2': { x: 600, y: 300 } });
    expect(validateDepiction(parsed.meta!, { db })).toEqual([]);
  });

  it('names an anchor that is not a pin, or sits outside the picture', () => {
    expect(codes(withAnchors({ '9': { x: 1, y: 1 } }))).toEqual(['unknown-render-anchor']);
    expect(codes(withAnchors({ '1': { x: 801, y: 1 } }))).toEqual(['render-anchor-outside-frame']);
    expect(codes(withAnchors({ '1': { x: 'left', y: 1 } }))).toContain('depiction-bad-field');
  });

  it('keeps own anchors off a drawn view, and a render out of the anchor frame once a drawn view exists', () => {
    const drawn = plan('mating-face', 'face.svg', text('<svg xmlns="http://www.w3.org/2000/svg" width="10mm" height="5mm" viewBox="0 0 10 5"><rect x="1" y="1" width="8" height="3"/></svg>'), {
      existingMeta: base(),
    }).meta as { views: Record<string, Record<string, unknown>>; anchorFrame: string };
    const strayAnchors = structuredClone(drawn);
    strayAnchors.views['mating-face']!['anchors'] = { '1': { x: 1, y: 1 } };
    expect(codes(strayAnchors)).toContain('anchors-on-drawn-view');
    const wrongFrame = structuredClone(drawn);
    wrongFrame.anchorFrame = 'render-wire-side';
    expect(codes(wrongFrame)).toContain('render-anchor-frame');
    const mirrored = structuredClone(drawn);
    mirrored.views['render-wire-side']!['mirrorOf'] = 'mating-face';
    expect(codes(mirrored)).toContain('render-mirrored');
  });
});
