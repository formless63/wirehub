/**
 * The label template's side column, length limit and QR text (`label-templates.ts`), on the tape
 * layout, its SVG and the P-touch file: one line turned a quarter turn in front of the stacked
 * lines, a name at two thirds of the printable height, a QR that says the part number and short
 * revision, and a harness label's own choice of a QR code.
 */

import { loadDb, loadDesign } from '@wirehub/catalog';
import { withHarnessLabels, type HarnessLabel } from '@wirehub/model';
import { describe, expect, it } from 'vitest';

import {
  BUILTIN_LABEL_TEMPLATES,
  deriveLabels,
  labelPresetOf,
  labelSheetSvg,
  labelTemplateProblems,
  lbxParts,
  qrPayload,
  registerDrawingArt,
  tapeLabelSvg,
  tapeLayout,
  type LabelPreset,
  type LabelTemplate,
  type WireLabel,
} from '../src/index.ts';

const db = loadDb();
const LABELS: HarnessLabel[] = [
  { id: 'main', at: { segment: 'w1', end: 'a', offsetMm: 120 }, friendly: 'P1 END' },
  { id: 'long', at: { segment: 'w1', end: 'b', offsetMm: 120 }, friendly: 'A VERY LONG NAME FOR ONE LABEL' },
];
const labels = deriveLabels(withHarnessLabels(loadDesign('dc-y-splitter'), LABELS), db);
const find = (id: string): WireLabel => labels.find((l) => l.id === id) as WireLabel;
const main: WireLabel = { ...find('harness:main'), platform: 'UTP' };
const wire = labels[0] as WireLabel;
const preset = (id: string): LabelPreset => labelPresetOf(id) as LabelPreset;
const tape18 = preset('tze-18-241');
const facts = { pn: 'CBL-00001', rev: 'V1.1.3' };

/** A hub whose labels print with `template`, for the length of `run`. */
function withTemplate<T>(template: LabelTemplate, run: () => T): T {
  const off = registerDrawingArt({ titleBlock: { labelTemplate: 'house' }, labelTemplates: { house: template } });
  try {
    return run();
  } finally {
    off();
  }
}

describe('the side column of a label template', () => {
  it('sits in front of the lines, as high as the printable band and no wider than half of it', () => {
    const layout = tapeLayout(main, tape18, { ...facts, qr: true });
    const side = layout.side!;
    expect(side.text).toBe('UTP');
    expect(side.bold).toBe(true);
    expect([side.top, side.height]).toEqual([layout.bandTop, layout.bandHeight]);
    expect(side.width).toBeLessThanOrEqual(layout.bandHeight / 2 + 0.001);
    // the lines start a gap after the column, and the code after the lines
    expect(layout.left).toBeCloseTo(side.x + side.width + 1, 3);
    expect(layout.qr!.x).toBeGreaterThanOrEqual(layout.left + layout.width);
    // the code stays inside the printable band
    expect(layout.qr!.y).toBeGreaterThanOrEqual(layout.bandTop);
    expect(layout.qr!.y + layout.qr!.size).toBeLessThanOrEqual(layout.bandTop + layout.bandHeight + 0.001);
    expect(layout.qr!.x + layout.qr!.size).toBeLessThanOrEqual(layout.lengthMm);
  });

  it('is left out with its gap when its text comes out empty, and on tape narrower than it asks for', () => {
    const bare = tapeLayout(find('harness:main'), tape18, facts);
    const full = tapeLayout(main, tape18, facts);
    expect(bare.side).toBeUndefined();
    expect(bare.left).toBeLessThan(full.left);
    expect(bare.left).toBeCloseTo(full.side!.x, 3);
    expect(bare.lengthMm).toBeLessThan(full.lengthMm);
    // the built-in harness layout asks for 12 mm tape before it turns a column
    expect(tapeLayout(main, preset('tze-12-231'), facts).side).toBeDefined();
    expect(tapeLayout(main, preset('tze-9-221'), facts).side).toBeUndefined();
  });

  it('takes the size it is given, cut back to the one at which the text spans the band', () => {
    const house = (size: number): LabelTemplate => ({ label: 'House', src: 'test', side: { text: '{platform}', size }, lines: [{ text: '{headline}' }] });
    const small = withTemplate(house(8), () => tapeLayout(main, tape18, {}));
    expect(small.side!.sizePt).toBe(8);
    expect(small.side!.bold).toBe(false);
    const huge = withTemplate(house(72), () => tapeLayout({ ...main, platform: 'PLATFORM' }, tape18, {}));
    expect(huge.side!.sizePt).toBeLessThan(72);
    // a longer text at the same asking size is set smaller: it is the band that limits it
    const longer = withTemplate(house(72), () => tapeLayout({ ...main, platform: 'PLATFORM NAME' }, tape18, {}));
    expect(longer.side!.sizePt).toBeLessThan(huge.side!.sizePt);
  });

  it('is drawn turned a quarter turn, reading from the bottom edge to the top', () => {
    const svg = tapeLabelSvg(main, tape18, facts);
    const layout = tapeLayout(main, tape18, facts);
    const cx = layout.side!.x + layout.side!.width / 2;
    const cy = layout.side!.top + layout.side!.height / 2;
    const round = (v: number): string => String(Math.round(v * 1000) / 1000);
    expect(svg).toContain(`<g data-side="true" transform="rotate(-90 ${round(cx)} ${round(cy)})"><text x="${round(cx)}"`);
    expect(svg).toMatch(/data-side="true"[^>]*><text[^>]*text-anchor="middle"[^>]*>UTP<\/text><\/g>/);
    // a label with no column has no turned text
    expect(tapeLabelSvg(find('harness:main'), tape18, facts)).not.toContain('data-side');
    expect(tapeLabelSvg(wire, tape18, facts)).not.toContain('rotate(');
  });

  it('is a turned text object in the P-touch file, in the box the preview draws it in', () => {
    const { labelXml } = lbxParts(main, tape18, facts);
    const objects = [...labelXml.matchAll(/<text:text>.*?<\/text:text>/g)].map((m) => m[0]);
    expect(objects).toHaveLength(3);
    const side = objects[0] as string;
    expect(side).toContain('objectName="Side"');
    expect(side).toContain('<pt:data>UTP</pt:data>');
    expect(side).toContain('angle="90"');
    const layout = tapeLayout(main, tape18, facts);
    const pt = (mm: number): string => `${Math.round(mm * (72 / 25.4) * 10) / 10}pt`;
    expect(side).toContain(`x="${pt(layout.side!.x)}" y="${tape18.tape!.width.marginPt}pt" width="${pt(layout.side!.width)}" height="${pt(layout.side!.height)}"`);
    expect(side).toContain('weight="700"');
    // the lines are not turned, and start after the column
    for (const line of objects.slice(1)) {
      expect(line).toContain('angle="0"');
      expect(line).toContain(`x="${pt(layout.left)}"`);
    }
    // no column, no turned object
    expect(lbxParts(find('harness:main'), tape18, facts).labelXml).not.toContain('angle="90"');
    expect(lbxParts(wire, tape18, facts).labelXml).not.toContain('angle="90"');
  });
});

describe('a line much larger than the others', () => {
  it('the harness layout gives the name two thirds of the printable height', () => {
    const layout = tapeLayout(main, tape18, facts);
    expect(layout.rows.map((r) => r.text)).toEqual(['CBL-00001 v1.1', 'P1 END']);
    const [pn, name] = layout.rows as [(typeof layout.rows)[number], (typeof layout.rows)[number]];
    expect(name.height / layout.bandHeight).toBeCloseTo(2 / 3, 3);
    expect(name.sizePt / pn.sizePt).toBeCloseTo(2, 1);
    expect(name.bold).toBe(true);
  });

  it('tape too narrow for two lines carries them as one', () => {
    expect(tapeLayout(main, preset('tze-6-211'), facts).rows.map((r) => r.text)).toEqual(['CBL-00001 v1.1 P1 END']);
    expect(tapeLayout(main, preset('tze-9-221'), facts).rows.map((r) => r.text)).toEqual(['CBL-00001 v1.1', 'P1 END']);
  });

  it('an auto label stops growing at the template limit and shrinks the text that is left over', () => {
    const short = tapeLayout(main, tape18, facts);
    expect(short.autoLength).toBe(true);
    expect(short.lengthMm).toBeLessThan(90);
    const long = tapeLayout({ ...find('harness:long'), platform: 'UTP' }, tape18, facts);
    expect(long.lengthMm).toBe(90);
    // it is written as a fixed length from there on, so the P-touch file asks for the same label
    expect(long.autoLength).toBe(false);
    expect(lbxParts({ ...find('harness:long'), platform: 'UTP' }, tape18, facts).labelXml).toContain('autoLength="false"');
    const [pn, name] = long.rows as [(typeof long.rows)[number], (typeof long.rows)[number]];
    // the long name is the one that shrinks, never under the 3 pt floor, and the part number keeps its size
    expect(name.sizePt).toBeLessThan(short.rows[1]!.sizePt);
    expect(name.sizePt).toBeGreaterThanOrEqual(3);
    expect(pn.sizePt).toBe(short.rows[0]!.sizePt);
    // a template with no limit grows as before
    const free = withTemplate({ ...BUILTIN_LABEL_TEMPLATES['harness-id']!, maxLength: undefined } as unknown as LabelTemplate, () => tapeLayout({ ...find('harness:long'), platform: 'UTP' }, tape18, { ...facts, template: 'house' }));
    expect(free.autoLength).toBe(true);
    expect(free.lengthMm).toBeGreaterThan(90);
  });
});

describe('what the QR code says', () => {
  it('a template can set the text: the harness layout says the part number and short revision', () => {
    expect(tapeLayout(main, tape18, { ...facts, qr: true }).qr!.payload).toBe('CBL-00001 v1.1');
    // a wire label says what it always said
    expect(tapeLayout(wire, tape18, { ...facts, qr: true }).qr!.payload).toBe('CBL-00001 rev V1.1.3');
    // an address pattern, from the print or the hub, comes first
    expect(tapeLayout(main, tape18, { ...facts, qr: true, qrUrl: 'https://hub.example/{pn}/{revShort}' }).qr!.payload).toBe('https://hub.example/CBL-00001/v1.1');
  });

  it('fills a text pattern as written, and falls back when nothing is left of it', () => {
    expect(qrPayload({ pn: 'CBL-00001', rev: 'V1.1.3' }, undefined, '{pn} {revShort}')).toBe('CBL-00001 v1.1');
    expect(qrPayload({ pn: 'CBL-00001', rev: '—' }, undefined, '{pn} {rev} {revShort}')).toBe('CBL-00001');
    expect(qrPayload({ pn: 'CBL 1/2', rev: '2' }, undefined, '{pn} {revShort} {platform}')).toBe('CBL 1/2 v2');
    expect(qrPayload({ pn: 'CBL-00001', rev: '2' }, undefined, '{friendly}')).toBe('CBL-00001 rev 2');
    expect(qrPayload({ pn: 'CBL-00001', rev: '2' }, 'https://hub.example/{pn}', '{pn} {revShort}')).toBe('https://hub.example/CBL-00001');
    // with no text pattern the payload is the one it was
    expect(qrPayload({ pn: 'CBL-00001', rev: '2' })).toBe('CBL-00001 rev 2');
  });

  it('a sheet label carries the same text as the tape', () => {
    const sheet = (label: WireLabel): string => labelSheetSvg([label], { ...facts, qr: true, preset: 'a4-l7160' });
    const expected = (label: WireLabel): string => tapeLabelSvg(label, tape18, { ...facts, qr: true }).match(/data-qr="(\d+)"/)![1]!;
    // the same payload gives the same number of modules
    expect(sheet(main).match(/data-qr="(\d+)"/)![1]).toBe(expected(main));
    expect(sheet(wire).match(/data-qr="(\d+)"/)![1]).toBe(expected(wire));
  });
});

describe("a harness label's own choice of a QR code", () => {
  const off: WireLabel = { ...main, harness: { ...main.harness!, qr: false } };
  const on: WireLabel = { ...main, harness: { ...main.harness!, qr: true } };

  it('comes from the design', () => {
    const made = deriveLabels(withHarnessLabels(loadDesign('dc-y-splitter'), [{ ...LABELS[0]!, qr: false }, { ...LABELS[1]!, qr: true }]), db);
    expect(made.find((l) => l.id === 'harness:main')!.harness!.qr).toBe(false);
    expect(made.find((l) => l.id === 'harness:long')!.harness!.qr).toBe(true);
    expect(main.harness!.qr).toBeUndefined();
  });

  it('holds over the print and the hub, on tape and on a sheet', () => {
    expect(tapeLayout(off, tape18, { ...facts, qr: true }).qr).toBeUndefined();
    expect(tapeLayout(on, tape18, { ...facts, qr: false }).qr).toBeDefined();
    expect(tapeLayout(on, tape18, facts).qr).toBeDefined();
    expect(tapeLayout(main, tape18, facts).qr).toBeUndefined();
    expect(tapeLayout(main, tape18, { ...facts, qr: true }).qr).toBeDefined();
    const sheet = labelSheetSvg([off, on, wire], { ...facts, preset: 'a4-l7160' });
    expect(sheet.match(/data-qr=/g)).toHaveLength(1);
    expect(labelSheetSvg([off, on, wire], { ...facts, qr: true, preset: 'a4-l7160' }).match(/data-qr=/g)).toHaveLength(2);
    // the P-touch file follows
    expect(lbxParts(on, tape18, facts).labelXml).toContain('<barcode:barcode>');
    expect(lbxParts(off, tape18, { ...facts, qr: true }).labelXml).not.toContain('<barcode:barcode>');
  });
});

describe('checking a template that uses them', () => {
  const template = { label: 'House', src: 'Shop', lines: [{ text: '{headline}' }] };

  it('accepts a side column, a length limit and a QR text', () => {
    expect(labelTemplateProblems('house', { ...template, side: { text: '{platform}', weight: 'bold', size: 12, minTapeMm: 12 }, maxLength: 80, qr: '{pn} {revShort}' })).toEqual([]);
    expect(labelTemplateProblems('harness-id', BUILTIN_LABEL_TEMPLATES['harness-id'])).toEqual([]);
  });

  it('says what is wrong with each', () => {
    expect(labelTemplateProblems('house', { ...template, side: 'UTP' })).toEqual(["label template 'house' side column needs text (at most 40 characters)"]);
    expect(labelTemplateProblems('house', { ...template, side: { text: '{nope}', size: 1, weight: 'heavy', family: '<b>', minTapeMm: '12' } })).toHaveLength(5);
    expect(labelTemplateProblems('house', { ...template, maxLength: 5 })).toEqual(["label template 'house': maxLength is 10 to 1000 mm"]);
    expect(labelTemplateProblems('house', { ...template, qr: '' })).toEqual(["label template 'house': qr is text of at most 120 characters"]);
    // a QR pattern knows the QR's tokens, not a label's lines
    expect(labelTemplateProblems('house', { ...template, qr: '{pn} {headline}' })).toEqual(["label template 'house': '{headline}' is not a QR token (pn, rev, design, label, revShort, friendly, platform)"]);
  });

  it('a shop template with a side column lays out with it', () => {
    const house: LabelTemplate = { label: 'House', src: 'test', side: { text: '{designation}' }, lines: [{ text: '{headline}' }, { text: '{details}' }] };
    const layout = withTemplate(house, () => tapeLayout(wire, tape18, facts));
    expect(layout.side!.text).toBe(wire.designation);
    expect(layout.rows[0]!.text).toBe(wire.lines[0]);
  });
});
