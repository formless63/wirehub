/**
 * Heat-shrink tube label stock: the `hse-…` presets, the tube a harness label gets from the
 * outside diameter of what it sits on, a label's own stock, the clear cover, and where each shows
 * (the tape preview, the `.lbx`, the labels table, the build sheet's kit and Assembly pages).
 */

import { loadDb, loadDesign, listDesignIds } from '@wirehub/catalog';
import { withHarnessLabels, type CableDesign, type Db, type HarnessLabel } from '@wirehub/model';
import { describe, expect, it } from 'vitest';

import {
  COVER_MARGIN_MM,
  LABEL_HEADERS,
  LABEL_PRESETS,
  LABEL_STOCK_HEADERS,
  TAPE_WIDTHS,
  baseExport,
  buildSheetMarkdown,
  deriveHarnessLabels,
  deriveLabels,
  labelCover,
  labelOwnPreset,
  labelPresetOf,
  labelPresetOptions,
  labelSheetSvg,
  labelStockText,
  labelsTable,
  lbxExport,
  lbxParts,
  mmAndInches,
  renderBuildSheet,
  tapeLayout,
  tubePresetForOd,
  tubePresetList,
  type LabelPreset,
} from '../src/index.ts';

const stock = loadDb();
/** the starter library with its two-core lead made 8 mm over all, as a lead in braided loom is */
const withOd = (odMm: number | undefined): Db => ({
  ...stock,
  wires: stock.wires.map((wire) => {
    if (wire.id !== 'dc-2core-24awg') return wire;
    const { odMm: _old, ...rest } = wire;
    const structure = { ...wire.structure, children: wire.structure.children.map((child) => (child.kind === 'insulation' ? (({ odMm: _jacket, ...layer }) => layer)(child) : child)) };
    return odMm === undefined ? { ...rest, structure } : { ...rest, structure, odMm };
  }),
});
const db = withOd(8);
const lead = (): CableDesign => loadDesign('dc-led-lead');
const labelled = (labels: HarnessLabel[]): CableDesign => withHarnessLabels(lead(), labels);
const MAIN: HarnessLabel = { id: 'main', at: { segment: 'w1', end: 'a', offsetMm: 120 }, friendly: 'P1 end' };
const one = (label: HarnessLabel, library: Db = db) => deriveHarnessLabels(labelled([label]), library)[0]!;

describe('the heat-shrink tube presets', () => {
  it('are the five 2:1 tubes, each with the cable it fits and the tape width it prints as', () => {
    expect(tubePresetList().map((p) => [p.id, p.tape!.tube!.widthMm, p.tape!.tube!.odMinMm, p.tape!.tube!.odMaxMm, p.tape!.width.mm])).toEqual([
      ['hse-5.8', 5.8, 1.7, 3.2, 6],
      ['hse-8.8', 8.8, 2.6, 5.1, 9],
      ['hse-11.7', 11.7, 3.6, 7.0, 12],
      ['hse-17.7', 17.7, 5.4, 10.6, 18],
      ['hse-23.6', 23.6, 7.3, 14.3, 24],
    ]);
  });

  it('are tapes to everything that draws or writes one: the printable dots and paper values of their TZe width', () => {
    for (const preset of tubePresetList()) {
      expect(preset.kind).toBe('tape');
      expect(preset.tape!.width).toBe(TAPE_WIDTHS.find((w) => w.mm === preset.tape!.width.mm));
      expect(preset.layout.pageHeight).toBe(preset.tape!.width.mm);
      expect(preset.tape).toMatchObject({ tapeColor: '#ffffff', inkColor: '#000000', length: 'auto', clear: false });
      expect(preset.tape!.tube!.ratio).toBe('2:1');
      // where the ranges come from, and what is derived
      expect(preset.src).toMatch(/HSe heat shrink tube data sheet/);
      expect(preset.src).toMatch(/Inferred/);
    }
    // no laminated tape says it is a tube
    expect(LABEL_PRESETS.filter((p) => p.id.startsWith('tze-')).every((p) => p.tape?.tube === undefined)).toBe(true);
  });

  it('are offered after the tapes, narrowest first', () => {
    const tubes = labelPresetOptions().filter((option) => option.group === 'Heat-shrink tube');
    expect(tubes.map((option) => option.value)).toEqual(['hse-5.8', 'hse-8.8', 'hse-11.7', 'hse-17.7', 'hse-23.6']);
    expect(labelPresetOptions().slice(-5)).toEqual(tubes);
    expect(labelPresetOf('hse-17.7')!.label).toBe('Heat-shrink tube 17.7 mm (0.70 in), cable 5.4 to 10.6 mm (prints as 18 mm tape)');
    expect(mmAndInches(17.7)).toBe('17.7 mm (0.70 in)');
  });

  it('pick the smallest tube whose range holds the outside diameter, and none outside every range', () => {
    const picked = (odMm: number): string | undefined => tubePresetForOd(odMm)?.id;
    expect(picked(8)).toBe('hse-17.7');
    expect(picked(3)).toBe('hse-5.8');
    // 5 mm is in two ranges: the smaller tube
    expect(picked(5)).toBe('hse-8.8');
    expect(picked(1.7)).toBe('hse-5.8');
    expect(picked(14.3)).toBe('hse-23.6');
    expect(picked(1.6)).toBeUndefined();
    expect(picked(14.4)).toBeUndefined();
  });
});

describe("a harness label's stock", () => {
  it('is the tube that fits the run it sits on', () => {
    const label = one(MAIN);
    expect(label.harness).toMatchObject({ stock: { preset: 'hse-17.7', picked: 'od', odMm: 8 } });
    expect(label.harness!.stockNote).toBeUndefined();
    expect(labelOwnPreset(label)!.id).toBe('hse-17.7');
    expect(labelStockText(label)).toBe('Heat-shrink tube 17.7 mm (0.70 in)');
    // the starter lead as it is (3.5 mm) takes the 8.8 mm tube
    expect(one(MAIN, stock).harness!.stock).toEqual({ preset: 'hse-8.8', picked: 'od', odMm: 3.5 });
  });

  it('is the one the label names, a tape or a tube, whatever the cable', () => {
    expect(one({ ...MAIN, stock: 'tze-12-231' }).harness!.stock).toEqual({ preset: 'tze-12-231', picked: 'own' });
    expect(one({ ...MAIN, stock: 'hse-23.6' }).harness!.stock).toEqual({ preset: 'hse-23.6', picked: 'own' });
    expect(labelStockText(one({ ...MAIN, stock: 'tze-12-231' }))).toBe(labelPresetOf('tze-12-231')!.label);
  });

  it('falls back to the pick, and says so, when the stock it names is not a tape or tube', () => {
    expect(one({ ...MAIN, stock: 'no-such' }).harness).toMatchObject({ stock: { preset: 'hse-17.7', picked: 'od' }, stockNote: "'no-such' is not a label stock" });
    expect(one({ ...MAIN, stock: 'a4-l7160' }).harness).toMatchObject({ stock: { preset: 'hse-17.7', picked: 'od' }, stockNote: "'a4-l7160' is not a tape or a tube" });
  });

  it('is none, with the reason, when nothing gives an outside diameter or no tube fits', () => {
    const none = one(MAIN, withOd(undefined));
    expect(none.harness!.stock).toBeUndefined();
    expect(none.harness!.stockNote).toBe('the stock of w1 has no outside diameter');
    expect(labelOwnPreset(none)).toBeUndefined();
    expect(labelStockText(none)).toBe('');
    expect(one(MAIN, withOd(20)).harness).toMatchObject({ stockNote: 'no heat-shrink tube fits 20 mm' });
    expect(one(MAIN, withOd(20)).harness!.stock).toBeUndefined();
  });

  it('a label on a part takes the tube of the run the part sits at, and none when the part has no place', () => {
    // the splitter's mold sits at the breakout, on the trunk (5 mm over all)
    const split = deriveHarnessLabels(withHarnessLabels(loadDesign('dc-y-splitter'), [{ id: 'split', at: { mechanical: 'm1' } }]), stock)[0]!;
    expect(split.harness).toMatchObject({ mechanical: 'm1', placed: true, stock: { preset: 'hse-8.8', picked: 'od', odMm: 5 } });
    // the lead's sleeve is attached to nothing
    expect(one({ id: 'sleeve', at: { mechanical: 'm1' } }).harness).toMatchObject({ placed: false, stockNote: 'it has no place on the cable' });
  });

  it('on a run that carries part of its stock, takes the diameter of that part when it is one', () => {
    const scoped = (scope: string[], library: Db): ReturnType<typeof one>['harness'] => {
      const design = loadDesign('dc-y-splitter');
      design.instances.segments = design.instances.segments.map((s) => (s.id === 'w1' ? { ...s, scope } : s));
      return deriveHarnessLabels(withHarnessLabels(design, [MAIN]), library)[0]!.harness;
    };
    // a pair with a sheath of its own, 2.2 mm over
    const sheathed: Db = {
      ...stock,
      wires: stock.wires.map((wire) =>
        wire.id !== 'shielded-2pair-24awg'
          ? wire
          : { ...wire, structure: { ...wire.structure, children: wire.structure.children.map((child) => (child.kind === 'group' && child.id === 'pair-1' ? { ...child, children: [...child.children, { kind: 'insulation' as const, id: 'sheath', odMm: 2.2 }] } : child)) } },
      ),
    };
    expect(scoped(['pair-1'], sheathed)).toMatchObject({ stock: { preset: 'hse-5.8', picked: 'od', odMm: 2.2 } });
    expect(scoped(['pair-1'], stock)).toMatchObject({ stockNote: 'the stock of w1 has no outside diameter' });
    expect(scoped(['pair-1', 'pair-2'], stock)).toMatchObject({ stockNote: 'w1 carries 2 parts of its stock, which have no outside diameter together' });
  });

  it('lists the labels of one stock together, the stocks in the order the design first uses them', () => {
    const labels: HarnessLabel[] = [
      { id: 'a', at: { segment: 'w1', end: 'a', offsetMm: 50 } },
      { id: 'b', at: { segment: 'w1', end: 'a', offsetMm: 100 }, stock: 'tze-12-231' },
      { id: 'c', at: { segment: 'w1', end: 'b', offsetMm: 50 } },
      { id: 'd', at: { segment: 'w1', end: 'b', offsetMm: 100 }, stock: 'tze-12-231' },
    ];
    expect(deriveHarnessLabels(labelled(labels), db).map((l) => l.harness!.id)).toEqual(['a', 'c', 'b', 'd']);
    // already together: the design's order
    expect(deriveHarnessLabels(labelled([labels[1]!, labels[3]!, labels[0]!]), db).map((l) => l.harness!.id)).toEqual(['b', 'd', 'a']);
  });
});

describe('printing a label on its own stock', () => {
  const design = labelled([MAIN]);
  const label = deriveHarnessLabels(design, db)[0]!;
  const tube = labelPresetOf('hse-17.7') as LabelPreset;

  it('the tape preview draws it on its tube under any tape preset, at the 18 mm the printer is set to', () => {
    const svg = labelSheetSvg([label], { preset: 'tze-12-335', pn: 'CBL-00001', rev: '1.2.0' });
    expect(svg).toContain('data-tape="hse-17.7"');
    expect(svg).toContain('data-tube-mm="17.7"');
    expect(svg).toContain('height="18mm"');
    expect(svg).toContain('fill="#ffffff"');
    // a wire label on the same print stays on the print's tape
    const wire = deriveLabels(design, db)[0]!;
    expect(labelSheetSvg([wire], { preset: 'tze-12-335' })).toContain('data-tape="tze-12-335"');
    expect(labelSheetSvg([wire], { preset: 'tze-12-335' })).not.toContain('data-tube-mm');
  });

  it('a sheet of die-cut labels still lays it out on the grid', () => {
    const svg = labelSheetSvg([label], { preset: 'a4-l7160' });
    expect(svg).toContain('data-label="harness:main"');
    expect(svg).not.toContain('data-tape=');
  });

  it('the .lbx is written for the tube at the 18 mm paper, whatever tape the download asks for', () => {
    const w18 = TAPE_WIDTHS.find((w) => w.mm === 18)!;
    const made = lbxExport([label], { preset: 'tze-12-335', pn: 'CBL-00001' });
    const own = lbxParts(label, tube, { pn: 'CBL-00001' });
    const xml = new TextDecoder().decode(made.body);
    expect(xml).toContain(`width="${w18.paperPt}pt"`);
    expect(xml).toContain(`format="${w18.format}"`);
    expect(own.labelXml).toContain(`width="${w18.paperPt}pt"`);
    // white tube: the QR is written, where the black 12 mm tape it was asked on would leave it out
    expect(lbxExport([label], { preset: 'tze-12-335', pn: 'CBL-00001', qr: true }).notes).toEqual([]);
    // and a tube is a stock a whole print can ask for
    expect(new TextDecoder().decode(lbxExport([deriveLabels(design, db)[0]!], { preset: 'hse-8.8' }).body)).toContain(`format="${TAPE_WIDTHS.find((w) => w.mm === 9)!.format}"`);
  });

  it('the labels table says the stock, only when a label has one', () => {
    const table = labelsTable(deriveLabels(design, db));
    expect(table.headers).toEqual([...LABEL_HEADERS, ...LABEL_STOCK_HEADERS]);
    expect(table.rows.at(-1)!.slice(-3)).toEqual(['hse-17.7', 17.7, '']);
    expect(table.rows[0]!.slice(-3)).toEqual(['', '', '']);
    const csv = String(baseExport('labels.csv')!.render(labelled([{ ...MAIN, cover: true }]), db).body);
    expect(csv.split('\n')[0]).toContain('length_mm,core,label_stock,tube_mm,cover');
    expect(csv).toMatch(/hse-17\.7,17\.7,yes/);
  });
});

describe('the clear cover', () => {
  const covered = deriveHarnessLabels(labelled([{ ...MAIN, cover: true }]), db)[0]!;
  const tube = labelPresetOf('hse-17.7') as LabelPreset;

  it("is tube of the label's size, cut a margin longer than the printed label at each end", () => {
    expect(COVER_MARGIN_MM).toBe(5);
    const content = { pn: 'CBL-00001', rev: '1.2.0' };
    const cover = labelCover(covered, content)!;
    expect(cover.tubeMm).toBe(17.7);
    expect(cover.lengthMm).toBe(Math.ceil(tapeLayout(covered, tube, content).lengthMm + 10));
    expect(cover.text).toBe(`Clear heat-shrink tube 17.7 mm (0.70 in), cut ${cover.lengthMm} mm`);
    // a label that asks for none has none
    expect(labelCover(deriveHarnessLabels(labelled([MAIN]), db)[0]!, content)).toBeUndefined();
  });

  it('with no tube picked is sized in words, and cut to the print tape when there is one', () => {
    const loose = deriveHarnessLabels(labelled([{ ...MAIN, cover: true }]), withOd(undefined))[0]!;
    expect(labelCover(loose)).toEqual({ text: 'Clear heat-shrink tube, sized to the cable, cut 5 mm longer than the label at each end' });
    const onTape = labelCover(loose, {}, labelPresetOf('tze-12-231'))!;
    expect(onTape.tubeMm).toBeUndefined();
    expect(onTape.text).toBe(`Clear heat-shrink tube, sized to the cable, cut ${onTape.lengthMm} mm`);
  });

  it('is in the kit under its label with its cut length, and on the Assembly page straight after its label', () => {
    const design = labelled([{ ...MAIN, cover: true }, { id: 'far', at: { segment: 'w1', end: 'b', offsetMm: 60 }, friendly: 'P2 end' }]);
    const html = renderBuildSheet(design, db, { depictions: false });
    const kit = html.slice(html.indexOf('data-labels="harness-kit"'), html.indexOf('</table>', html.indexOf('data-labels="harness-kit"')));
    expect(kit).toContain('<th>Stock</th>');
    const kitRows = [...kit.matchAll(/<tr( data-cover)?><td><span class="cs-check"><\/span><\/td><td class="cs-num">1<\/td><td>([^<]*)<\/td><td>[^<]*<\/td><td>([^<]*)<\/td><\/tr>/g)].map((m) => [m[2], m[3]]);
    expect(kitRows.map((row) => row[0])).toEqual(['P1 end', 'P1 end cover', 'P2 end']);
    expect(kitRows[0]![1]).toBe('Heat-shrink tube 17.7 mm (0.70 in), for 8 mm');
    expect(kitRows[1]![1]).toMatch(/^Clear heat-shrink tube 17\.7 mm \(0\.70 in\), cut \d+ mm$/);
    const assembly = html.slice(html.indexOf('data-labels="harness"'), html.indexOf('</table>', html.indexOf('data-labels="harness"')));
    const cells = [...assembly.matchAll(/<tr><td>([^<]*)<\/td>/g)].map((m) => m[1]);
    expect(cells).toEqual(['P1 end', 'P1 end cover', 'P2 end']);
    expect(assembly).toContain('over the label, shrunk after it');
    // the plain-text sheet says the same
    const text = buildSheetMarkdown(design, db);
    expect(text).toContain('| Label | Reads | Stock | Position |');
    expect(text).toMatch(/\| P1 end cover \| {2}\| Clear heat-shrink tube 17\.7 mm \(0\.70 in\), cut \d+ mm \| over the label, shrunk after it \|/);
  });
});

describe('a design the change does not reach', () => {
  it('a harness label with no tube and no cover is listed as it was: no Stock column, no extra table columns', () => {
    const none = withOd(undefined);
    const design = labelled([MAIN]);
    const html = renderBuildSheet(design, none, { depictions: false });
    expect(html).toContain('data-labels="harness-kit"');
    expect(html).toContain('<th>Label</th><th>Reads</th></tr>');
    expect(html).toContain('<th>Label</th><th>Reads</th><th>Position</th>');
    expect(buildSheetMarkdown(design, none)).toContain('| Label | Reads | Position |');
    expect(labelsTable(deriveLabels(design, none)).headers).toEqual(LABEL_HEADERS);
    expect(labelSheetSvg(deriveHarnessLabels(design, none), { preset: 'tze-12-335' })).toContain('data-tape="tze-12-335"');
  });

  it('a design with no harness labels has the labels table it had', () => {
    for (const id of listDesignIds()) {
      const design = loadDesign(id);
      expect(labelsTable(deriveLabels(design, stock)).headers).toEqual(LABEL_HEADERS);
      expect(renderBuildSheet(design, stock, { depictions: false })).not.toContain('data-labels="harness');
    }
  });
});
