/**
 * Harness labels (`CableDesign.labels`): authored identification labels, listed after the
 * generated wire labels, printed by every label export, drawn where they sit on the assembly view
 * and the formboard, and listed in the build sheet's kit and assembly. The template tokens they
 * bring: `{revShort}`, `{friendly}` and `{platform}`.
 */

import { loadDb, loadDesign, listDesignIds } from '@wirehub/catalog';
import { withDesignTags, withHarnessLabels, type CableDesign, type HarnessLabel } from '@wirehub/model';
import { describe, expect, it } from 'vitest';

import {
  BUILTIN_LABEL_TEMPLATES,
  baseExport,
  buildSheetMarkdown,
  deriveDrawing,
  deriveFormboard,
  deriveHarnessLabels,
  deriveLabels,
  deriveRunLabels,
  drawingSheetsSvg,
  fillTemplate,
  formboardSvg,
  labelPresetOf,
  labelSheetSvg,
  labelTemplateProblems,
  lbxExport,
  lbxParts,
  qrPayload,
  registerDrawingArt,
  renderBuildSheet,
  revShort,
  tapeLayout,
  type LabelPreset,
} from '../src/index.ts';

const db = loadDb();
const LABELS: HarnessLabel[] = [
  { id: 'main', at: { segment: 'w1', end: 'a', offsetMm: 120 }, friendly: 'P1 end' },
  { id: 'split', at: { mechanical: 'm1' }, lines: ['SPLITTER', 'bay 2'] },
];
const base = (): CableDesign => loadDesign('dc-y-splitter');
const labelled = (labels: HarnessLabel[] = LABELS): CableDesign => withHarnessLabels(base(), labels);
const tape = labelPresetOf('tze-12-231') as LabelPreset;

describe('the short revision', () => {
  it('keeps the major and minor numbers behind a v, and a revision with no number as written', () => {
    const cases: [string | undefined, string][] = [
      ['V1.1.3', 'v1.1'],
      ['1.1.0', 'v1.1'],
      ['1.1.0-PT1', 'v1.1'],
      ['1.0', 'v1.0'],
      ['2', 'v2'],
      ['rev 3', 'v3'],
      ['Rev6', 'v6'],
      ['4-PT1.1', 'v4'],
      ['B', 'B'],
      [' B ', 'B'],
      ['', ''],
      ['—', ''],
      [undefined, ''],
    ];
    for (const [rev, short] of cases) expect(revShort(rev), String(rev)).toBe(short);
  });
});

describe('the template tokens', () => {
  const facts = { lines: ['P1 end', 'Y lead'], designation: 'MAIN', end: 'a' as const, label: 'harness:main', pn: 'CBL-00001', rev: 'V1.1.3' };

  it('fills {revShort}, {friendly} and {platform}, each empty when the label has none', () => {
    expect(fillTemplate('{pn} {revShort}', facts)).toBe('CBL-00001 v1.1');
    expect(fillTemplate('{platform} | {friendly}', { ...facts, friendly: 'P1 end', platform: 'UTP' })).toBe('UTP | P1 end');
    expect(fillTemplate('{platform}{friendly}', facts)).toBe('');
  });

  it('accepts them in a template and still refuses an unknown one', () => {
    const template = { label: 'House', src: 'test', lines: [{ text: '{platform} {pn} {revShort}' }, { text: '{friendly}' }] };
    expect(labelTemplateProblems('house', template)).toEqual([]);
    expect(labelTemplateProblems('house', { ...template, lines: [{ text: '{revshort}' }] })).toHaveLength(1);
    expect(labelTemplateProblems('house', { ...template, lines: [{ text: '{nope}' }] })).toHaveLength(1);
    // text in braces that is not lower case was never a token, and is printed as written
    expect(labelTemplateProblems('house', { ...template, lines: [{ text: '{Nope}' }] })).toEqual([]);
    expect(fillTemplate('{Nope} {pn}', facts)).toBe('{Nope} CBL-00001');
  });

  it('a QR address pattern takes them too', () => {
    expect(qrPayload({ pn: 'CBL-00001', rev: 'V1.1.3', friendly: 'P1 end', platform: 'UTP' }, 'https://hub.example/p/{pn}/{revShort}?at={friendly}&on={platform}')).toBe('https://hub.example/p/CBL-00001/v1.1?at=P1%20end&on=UTP');
    // the default payload is unchanged
    expect(qrPayload({ pn: 'CBL-00001', rev: 'V1.1.3' })).toBe('CBL-00001 rev V1.1.3');
  });
});

describe('harness labels in the label list', () => {
  it('a design without them lists what it listed before', () => {
    for (const id of listDesignIds()) {
      const design = loadDesign(id);
      expect(deriveHarnessLabels(design, db)).toEqual([]);
      expect(deriveLabels(design, db)).toEqual(deriveRunLabels(design, db));
    }
  });

  it('follow the generated wire labels, each with its place, its lines and its own facts', () => {
    const labels = deriveLabels(labelled(), db);
    expect(labels.slice(0, 6)).toEqual(deriveRunLabels(base(), db));
    const [main, split] = labels.slice(6);
    expect(main).toMatchObject({
      id: 'harness:main',
      segment: 'w1',
      end: 'a',
      designation: 'MAIN',
      offsetMm: 120,
      position: '120 mm from the source end of W1',
      lines: ['P1 end', base().label.slice(0, 40)],
      harness: { id: 'main', friendly: 'P1 end', placed: true },
    });
    expect(split).toMatchObject({
      id: 'harness:split',
      segment: 'w1',
      end: 'b',
      offsetMm: 0,
      lines: ['SPLITTER', 'bay 2'],
      harness: { id: 'split', mechanical: 'm1', placed: true },
    });
    expect(split!.position).toMatch(/^on .+ \(M1\)$/);
    expect(labels.every((l) => l.platform === undefined)).toBe(true);
  });

  it('a label with no short name reads the design\'s name, and one whose part has no place is still listed', () => {
    const design = base();
    design.instances.mechanical = [...(design.instances.mechanical ?? []), { id: 'm2', def: 'heatshrink-6mm', qty: 1 }];
    const [plain, loose] = deriveHarnessLabels(withHarnessLabels(design, [{ id: 'id-1', at: { segment: 'w2', end: 'b', offsetMm: 30 } }, { id: 'id-2', at: { mechanical: 'm2' } }]), db);
    expect(plain!.lines).toEqual([base().label.slice(0, 40)]);
    expect(plain!.position).toBe('30 mm from the destination end of W2');
    expect(loose).toMatchObject({ segment: '', harness: { id: 'id-2', mechanical: 'm2', placed: false } });
  });

  it('a label on a run the design does not have is listed, says where it was meant, and breaks no sheet', () => {
    const astray = withHarnessLabels(base(), [{ id: 'main', at: { segment: 'w9', end: 'b', offsetMm: 10 } }]);
    expect(deriveHarnessLabels(astray, db)[0]).toMatchObject({ segment: '', offsetMm: 0, position: '10 mm from the destination end of W9', harness: { id: 'main', placed: false } });
    expect(deriveDrawing(astray, db).labels).toBeUndefined();
    expect(deriveFormboard(astray, db).markers).toEqual(deriveFormboard(base(), db).markers);
    expect(renderBuildSheet(astray, db, { depictions: false })).toContain('10 mm from the destination end of W9');
    expect(drawingSheetsSvg(astray, db).join('')).not.toContain('ra-assembly-label');
  });

  it('every label carries the design\'s platform tag in capitals', () => {
    const design = withDesignTags(labelled(), ['export', 'platform/utp']);
    expect(deriveLabels(design, db).map((l) => l.platform)).toEqual(Array.from({ length: 8 }, () => 'UTP'));
  });
});

describe('harness labels on the label exports', () => {
  it('the CSV lists them after the wire labels, a label with no place naming no end', () => {
    const csv = String(baseExport('labels.csv')!.render(labelled(), db, {}).body).trim().split('\n');
    expect(csv).toHaveLength(1 + 8);
    expect(csv[7]).toContain('harness:main,w1,a,MAIN,P1 end,');
    expect(csv[7]).toContain(',120,120 mm from the source end of W1,');
    const design = base();
    design.instances.mechanical = [...(design.instances.mechanical ?? []), { id: 'm2', def: 'heatshrink-6mm', qty: 1 }];
    const loose = String(baseExport('labels.csv')!.render(withHarnessLabels(design, [{ id: 'id-2', at: { mechanical: 'm2' } }]), db, {}).body).trim().split('\n');
    expect(loose[7]).toMatch(/^harness:id-2,,,ID-2,/);
  });

  it('the sheet and the tape print them, the tape with the harness layout unless one is named', () => {
    const labels = deriveLabels(labelled(), db);
    expect(labelSheetSvg(labels)).toContain('data-label="harness:main"');
    const main = labels[6]!;
    const layout = tapeLayout(main, tape, { pn: 'CBL-00001', rev: 'V1.1.3' });
    expect(layout.template).toBe(BUILTIN_LABEL_TEMPLATES['harness-id']);
    expect(layout.rows.map((r) => r.text)).toEqual(['CBL-00001 v1.1', 'P1 end', base().label.slice(0, 40)]);
    // a wire label keeps the wire layout
    expect(tapeLayout(labels[0]!, tape, { pn: 'CBL-00001', rev: 'V1.1.3' }).template).toBe(BUILTIN_LABEL_TEMPLATES['wire-id']);
    // the print's template, then the label's own, then the hub's, come before the built-in
    expect(tapeLayout(main, tape, { template: 'single-line' }).template).toBe(BUILTIN_LABEL_TEMPLATES['single-line']);
    const own = { ...main, harness: { ...main.harness!, template: 'single-line' } };
    expect(tapeLayout(own, tape, {}).template).toBe(BUILTIN_LABEL_TEMPLATES['single-line']);
    const house = { label: 'House', src: 'test', lines: [{ text: '{platform} {friendly}' }] };
    const off = registerDrawingArt({ titleBlock: { labelTemplate: 'house' }, labelTemplates: { house } });
    try {
      expect(tapeLayout({ ...main, platform: 'UTP' }, tape, {}).rows.map((r) => r.text)).toEqual(['UTP P1 end']);
    } finally {
      off();
    }
  });

  it('each is a P-touch file of its own, named for the label', () => {
    const labels = deriveLabels(labelled(), db);
    const parts = lbxParts(labels[6]!, tape, { pn: 'CBL-00001', rev: 'V1.1.3' });
    expect(parts.labelXml).toContain('CBL-00001 v1.1');
    const one = lbxExport(labels, { preset: 'tze-12-231', page: 7, design: 'dc-y-splitter' });
    expect(one.fileName).toBe('dc-y-splitter-harness-main.lbx');
  });
});

describe('harness labels on the sheets', () => {
  it('the drawing carries each placed label and the assembly view flags it on its run', () => {
    expect(deriveDrawing(base(), db).labels).toBeUndefined();
    const drawing = deriveDrawing(labelled(), db);
    expect(drawing.labels).toEqual([
      { id: 'main', name: 'P1 end', segment: 'w1', at: 0.08 },
      { id: 'split', name: 'SPLIT', segment: 'w1', at: 1 },
    ]);
    const sheets = drawingSheetsSvg(labelled(), db).join('');
    expect(sheets).toContain('class="ra-assembly-label" data-label="main"');
    expect(sheets).toContain('data-label="split"');
    expect(sheets).toContain('>P1 end<');
    expect(drawingSheetsSvg(base(), db).join('')).not.toContain('ra-assembly-label');
  });

  it('the formboard ticks each one where it sits, apart from the run end\'s wire label', () => {
    const plain = deriveFormboard(base(), db);
    const board = deriveFormboard(labelled(), db);
    expect(board.runs).toEqual(plain.runs);
    const own = board.markers.filter((m) => m.id !== undefined);
    expect(own).toEqual([
      { kind: 'label', segment: 'w1', end: 'a', text: 'P1 end', offsetMm: 120, id: 'main' },
      { kind: 'label', segment: 'w1', end: 'b', text: 'SPLIT', offsetMm: 0, id: 'split' },
    ]);
    expect(board.markers.filter((m) => m.id === undefined)).toEqual(plain.markers);
    const tile = formboardSvg(board, 1, { scale: 1 });
    expect(tile).toContain('data-marker="harness:main"');
    expect(tile).toContain('data-marker="w1/a"');
  });

  it('the build sheet lists them in the kit and on the assembly page, the wire labels as before', () => {
    const plain = renderBuildSheet(base(), db, { depictions: false });
    expect(plain).not.toContain('Harness labels');
    const sheet = renderBuildSheet(labelled(), db, { depictions: false });
    expect(sheet).toContain('data-labels="harness-kit"');
    expect(sheet).toContain('data-labels="harness"');
    expect(sheet).toContain('120 mm from the source end of W1');
    const wire = (html: string): string => /<table data-labels="wire".*?<\/table>/s.exec(html)![0];
    expect(wire(sheet)).toBe(wire(plain));
    const text = buildSheetMarkdown(labelled(), db);
    expect(text).toContain('## Harness labels');
    expect(text).toContain('| P1 end |');
    expect(buildSheetMarkdown(base(), db)).not.toContain('## Harness labels');
  });
});
