/**
 * Wire identification labels: what to print on the marker at each end of each
 * wire run, and where on the wire to put it.
 *
 * Generated, never authored: the designation of a run is `W<n>`, n counting the
 * design's wire segments in order (the trunk first, as the bench does); an end
 * is `W<n>-A` or `W<n>-B` (`a` = source side, `b` = destination side), and its
 * label also names what the end connects to. Same design, same labels.
 * Runs the contract manufacturer supplies terminated are not labelled here.
 *
 * A design's harness labels (`CableDesign.labels`, `@wirehub/model` `harness-labels.ts`) are
 * authored: one or two identification labels a person placed on the harness. They follow the
 * generated ones in the same list (`deriveLabels`), so every label export prints them, and each
 * says where it sits (`WireLabel.harness`).
 */

import { findMechanical, findWire, harnessLabelLines, harnessLabelOd, harnessLabelPlace, harnessLabelsOf, resolveElementPath, tagValue, type CableDesign, type Db, type HarnessLabel } from '@wirehub/model';

import { trunkSegment } from '../drawing/model.ts';
import { suppliedEnds } from '../supplied.ts';
import { compareStrings, escapeHtml, htmlTable } from '../text.ts';
import { PLEX_MONO_STACK, PLEX_SANS_STACK, fitText, frameFontStyle, frameGeometry, frameSvgGroup, type PaperId, type SheetFrameSpec } from '../frame/index.ts';
import { registeredTitleBlock } from '../drawing/assets.ts';
import { LABEL_PRESETS, defaultLabelPreset, labelPresetOf, mmAndInches, tubePresetForOd, type LabelPreset } from './label-presets.ts';
import { qrPayload, qrSvg } from './qr.ts';
import { labelOwnFacts, tapeLabelSvg, tapeLayout, type TapeContent } from './tape-label.ts';
import { PAPERS } from '../frame/paper.ts';
import type { Table } from './table.ts';

export interface WireLabel {
  /** `trunk/a` */
  id: string;
  segment: string;
  end: 'a' | 'b';
  /** the run's designation: `W1`, or the run's own label */
  designation: string;
  /** a core's conductor path, for a per-core label */
  core?: string;
  /** the label's text lines, top to bottom: `W1-A`, `Source end: J1`, `Destination end: J2` (this end first) */
  lines: string[];
  /** distance from the end of the jacket to the near edge of the marker (mm) */
  offsetMm: number;
  /** the same in words */
  position: string;
  stock?: string;
  lengthMm?: number;
  /**
   * A harness label (`CableDesign.labels`), not a generated wire label: its own id, its short name
   * (a template's `{friendly}`), the template it asks for and the part it sits on. `placed` is
   * false when its part has no place on the cable; `segment`, `end` and `offsetMm` then say nothing.
   */
  harness?: {
    id: string;
    friendly?: string;
    template?: string;
    mechanical?: string;
    placed: boolean;
    /**
     * The label stock this label is printed on (a tape or tube preset id), when it has one of its
     * own: the stock the design names for it (`own`), else the heat-shrink tube that fits the
     * outside diameter `odMm` of what it sits on (`od`). Absent: the print's stock.
     */
    stock?: { preset: string; picked: 'od' | 'own'; odMm?: number };
    /** why the label has no stock of its own, in words */
    stockNote?: string;
    /** a clear heat-shrink cover goes over the label */
    cover?: true;
  };
  /** the design's platform: the value of its `platform/…` tag in capitals (a template's `{platform}`); absent when it has none */
  platform?: string;
}

const DEFAULT_OFFSET_MM = 40;
const MIN_OFFSET_MM = 10;

/** The words for a wire end: `a` is the source end, `b` the destination end. */
export function endWord(end: 'a' | 'b'): 'Source end' | 'Destination end' {
  return end === 'a' ? 'Source end' : 'Destination end';
}

function designationOf(design: CableDesign, instance: string): string {
  const own = design.instances.connectors.find((c) => c.id === instance)?.label?.trim();
  return own !== undefined && own !== '' ? own : instance.toUpperCase();
}

function connectedTo(design: CableDesign, segment: string, end: 'a' | 'b'): string[] {
  const out = new Set<string>();
  for (const joint of design.joints) {
    for (const [near, far] of [[joint.a, joint.b], [joint.b, joint.a]] as const) {
      if (near.instance === segment && near.end === end && far.instance !== segment) out.add(far.instance);
    }
  }
  return [...out].sort(compareStrings);
}

/** The design's platform as a label carries it: its `platform/…` tag value in capitals. */
export function labelPlatform(design: CableDesign): string | undefined {
  return tagValue(design.tags, 'platform')?.toUpperCase();
}

/**
 * Every label of a design: one per end of every wire run, in designation order, `a` before `b`
 * (`deriveRunLabels`), then its harness labels in the order the design lists them
 * (`deriveHarnessLabels`).
 */
export function deriveLabels(design: CableDesign, db: Db): WireLabel[] {
  const labels = [...deriveRunLabels(design, db), ...deriveHarnessLabels(design, db)];
  const platform = labelPlatform(design);
  return platform === undefined ? labels : labels.map((label) => ({ ...label, platform }));
}

/**
 * The harness labels a person placed (`CableDesign.labels`), as labels the exports print. Its
 * lines are the ones written for it, else its short name over the design's name (the design's
 * name alone when it has no short name); a label template adds the part number and revision.
 */
export function deriveHarnessLabels(design: CableDesign, db: Db): WireLabel[] {
  const authored = harnessLabelsOf(design);
  if (authored.length === 0) return [];
  const designations = new Map(deriveRunLabels(design, db).map((label) => [label.segment, label.designation]));
  const cut = (text: string): string => text.trim().slice(0, 40);
  const derived = authored.map((label): WireLabel => {
    const place = harnessLabelPlace(design, label);
    const own = harnessLabelLines(label);
    const friendly = typeof label.friendly !== 'string' || label.friendly.trim() === '' ? undefined : cut(label.friendly);
    const part = 'mechanical' in label.at ? label.at.mechanical : undefined;
    const partDef = part === undefined ? undefined : findMechanical(db, (design.instances.mechanical ?? []).find((m) => m.id === part)?.def ?? '');
    const segment = place === undefined ? undefined : design.instances.segments.find((s) => s.id === place.segment);
    const wire = segment === undefined ? undefined : findWire(db, segment.def);
    // a label on a run says so even when the design has no such run (the check names it); one on a part has a run only once placed
    const said = place ?? ('segment' in label.at ? label.at : undefined);
    const offset = said === undefined ? 0 : Math.round(said.offsetMm * 10) / 10;
    const onRun = said === undefined ? undefined : `${offset} mm from the ${said.end === 'a' ? 'source' : 'destination'} end of ${designations.get(said.segment) ?? said.segment.toUpperCase()}`;
    const onPart = part === undefined ? undefined : `on ${partDef?.label ?? part} (${part.toUpperCase()})`;
    return {
      id: `harness:${label.id}`,
      segment: place?.segment ?? '',
      end: place?.end ?? 'a',
      designation: label.id.toUpperCase(),
      lines: own.length > 0 ? own : friendly === undefined ? [cut(design.label)] : [friendly, cut(design.label)],
      offsetMm: place === undefined ? 0 : offset,
      position: onPart === undefined ? (onRun ?? '') : onRun === undefined || offset === 0 ? onPart : `${onPart}, ${onRun}`,
      ...(wire?.partNumber === undefined ? {} : { stock: wire.partNumber }),
      ...(segment?.lengthMm === undefined ? {} : { lengthMm: segment.lengthMm }),
      harness: {
        id: label.id,
        ...(friendly === undefined ? {} : { friendly }),
        ...(typeof label.template !== 'string' ? {} : { template: label.template }),
        ...(part === undefined ? {} : { mechanical: part }),
        placed: place !== undefined,
        ...harnessLabelStock(design, db, label),
        ...(label.cover === true ? { cover: true as const } : {}),
      },
    };
  });
  // one cassette at a time: the labels of one stock together, the stocks in the order the design first uses them, the design's order within a stock
  const stocks: string[] = [];
  for (const label of derived) {
    const stock = label.harness?.stock?.preset ?? '';
    if (!stocks.includes(stock)) stocks.push(stock);
  }
  return stocks.flatMap((stock) => derived.filter((label) => (label.harness?.stock?.preset ?? '') === stock));
}

/**
 * The label stock a harness label is printed on: the tape or tube the design names for it, else
 * the smallest heat-shrink tube whose range holds the outside diameter of what it sits on
 * (`@wirehub/model` `harnessLabelOd`). Neither: no stock of its own, and why.
 */
function harnessLabelStock(design: CableDesign, db: Db, label: HarnessLabel): { stock?: { preset: string; picked: 'od' | 'own'; odMm?: number }; stockNote?: string } {
  let note: string | undefined;
  if (typeof label.stock === 'string') {
    const own = labelPresetOf(label.stock);
    if (own?.kind === 'tape') return { stock: { preset: own.id, picked: 'own' } };
    note = own === undefined ? `'${label.stock}' is not a label stock` : `'${label.stock}' is not a tape or a tube`;
  }
  const od = harnessLabelOd(design, db, label);
  if ('why' in od) return { stockNote: note === undefined ? od.why : `${note}; ${od.why}` };
  const tube = tubePresetForOd(od.odMm);
  if (tube === undefined) return { stockNote: `${note === undefined ? '' : `${note}; `}no heat-shrink tube fits ${od.odMm} mm` };
  return { stock: { preset: tube.id, picked: 'od', odMm: od.odMm }, ...(note === undefined ? {} : { stockNote: note }) };
}

/** The tape or tube a label is printed on in place of the print's stock: a harness label's own, when it has one. */
export function labelOwnPreset(label: Pick<WireLabel, 'harness'>): LabelPreset | undefined {
  const own = labelPresetOf(label.harness?.stock?.preset);
  return own?.kind === 'tape' ? own : undefined;
}

/** A label's stock in words for a bench: `Heat-shrink tube 17.7 mm (0.70 in)`, or a tape by its name; empty when it has none of its own. */
export function labelStockText(label: Pick<WireLabel, 'harness'>): string {
  const own = labelOwnPreset(label);
  if (own === undefined) return '';
  const tube = own.tape?.tube;
  return tube === undefined ? own.label : `Heat-shrink tube ${mmAndInches(tube.widthMm)}`;
}

/** A clear cover is this much longer than its label at each end (mm). */
export const COVER_MARGIN_MM = 5;

/**
 * The clear heat-shrink cover over a harness label that asks for one: the label's tube size, cut
 * `COVER_MARGIN_MM` longer than the printed label at each end. The length is known once the label
 * is laid out on a tape or tube (its own, else `fallback` when that is one); the size, when the
 * label is on a tube.
 */
export function labelCover(label: WireLabel, content: TapeContent = {}, fallback?: LabelPreset): { tubeMm?: number; lengthMm?: number; text: string } | undefined {
  if (label.harness?.cover !== true) return undefined;
  const own = labelOwnPreset(label);
  const preset = own ?? (fallback?.kind === 'tape' ? fallback : undefined);
  const tubeMm = own?.tape?.tube?.widthMm;
  const lengthMm = preset === undefined ? undefined : Math.ceil(tapeLayout(label, preset, content).lengthMm + 2 * COVER_MARGIN_MM);
  const size = tubeMm === undefined ? 'Clear heat-shrink tube, sized to the cable' : `Clear heat-shrink tube ${mmAndInches(tubeMm)}`;
  const length = lengthMm === undefined ? `cut ${COVER_MARGIN_MM} mm longer than the label at each end` : `cut ${lengthMm} mm`;
  return { ...(tubeMm === undefined ? {} : { tubeMm }), ...(lengthMm === undefined ? {} : { lengthMm }), text: `${size}, ${length}` };
}

/** The generated wire labels: one per end of every wire run, in designation order, `a` before `b`. */
export function deriveRunLabels(design: CableDesign, db: Db): WireLabel[] {
  const trunk = trunkSegment(design, db)?.id;
  const covered = new Set(suppliedEnds(design, db).flatMap((s) => [...s.covers]));
  const order = [
    ...design.instances.segments.filter((s) => s.id === trunk),
    ...design.instances.segments.filter((s) => s.id !== trunk),
  ];
  const labels: WireLabel[] = [];
  let n = 0;
  for (const segment of order) {
    if (covered.has(segment.id)) continue;
    n += 1;
    const designation = segment.label?.trim() || `W${n}`;
    const wire = findWire(db, segment.def);
    const offset =
      segment.lengthMm === undefined ? DEFAULT_OFFSET_MM : Math.max(MIN_OFFSET_MM, Math.min(DEFAULT_OFFSET_MM, Math.floor(segment.lengthMm / 4)));
    for (const end of ['a', 'b'] as const) {
      const here = connectedTo(design, segment.id, end).map((i) => designationOf(design, i));
      const there = connectedTo(design, segment.id, end === 'a' ? 'b' : 'a').map((i) => designationOf(design, i));
      // an end's own text replaces the generated lines (at most 3 of 40 characters)
      const own = (segment.endLabels?.[end] ?? []).map((l) => l.trim()).filter((l) => l !== '').slice(0, 3).map((l) => l.slice(0, 40));
      labels.push({
        id: `${segment.id}/${end}`,
        segment: segment.id,
        end,
        designation,
        lines:
          own.length > 0
            ? own
            : [
                `${designation}-${end.toUpperCase()}`,
                ...(here.length === 0 ? [] : [`${endWord(end)}: ${here.join(', ')}`]),
                ...(there.length === 0 ? [] : [`${endWord(end === 'a' ? 'b' : 'a')}: ${there.join(', ')}`]),
              ],
        offsetMm: offset,
        position: `${offset} mm from the ${end === 'a' ? 'source' : 'destination'} end of the jacket`,
        ...(wire?.partNumber === undefined ? {} : { stock: wire.partNumber }),
        ...(segment.lengthMm === undefined ? {} : { lengthMm: segment.lengthMm }),
      });
    }
    // per-core labels: only the cores someone named, at both ends, after the run's own labels
    for (const [path, raw] of Object.entries(segment.coreLabels ?? {}).sort(([x], [y]) => compareStrings(x, y))) {
      const text = raw.trim().slice(0, 40);
      if (text === '') continue;
      // a label for a core the stock does not have is not printed (the validator warns about it)
      if (wire === undefined || resolveElementPath(wire.structure, path)?.kind !== 'conductor') continue;
      for (const end of ['a', 'b'] as const) {
        labels.push({
          id: `${segment.id}/${end}/${path}`,
          segment: segment.id,
          end,
          designation,
          core: path,
          lines: [text, `${designation}-${end.toUpperCase()} · ${path}`],
          offsetMm: DEFAULT_OFFSET_MM,
          position: `on the ${path} core, ${DEFAULT_OFFSET_MM} mm from the ${end === 'a' ? 'source' : 'destination'} end of the jacket`,
          ...(wire?.partNumber === undefined ? {} : { stock: wire.partNumber }),
          ...(segment.lengthMm === undefined ? {} : { lengthMm: segment.lengthMm }),
        });
      }
    }
  }
  return labels;
}

export const LABEL_HEADERS = ['label_id', 'segment', 'end', 'designation', 'line_1', 'line_2', 'line_3', 'offset_mm', 'position', 'stock_part_number', 'length_mm', 'core'] as const;

/** The columns a table gains when a label has a stock of its own or a clear cover: the stock's preset id, the tube's width (mm), and `yes` for a cover. */
export const LABEL_STOCK_HEADERS = ['label_stock', 'tube_mm', 'cover'] as const;

export function labelsTable(labels: readonly WireLabel[]): Table {
  // a design none of whose labels has a stock of its own keeps the table it had
  const stocked = labels.some((l) => l.harness?.stock !== undefined || l.harness?.cover === true);
  return {
    name: 'Labels',
    headers: stocked ? [...LABEL_HEADERS, ...LABEL_STOCK_HEADERS] : LABEL_HEADERS,
    rows: labels.map((l) => [
      // a harness label whose part has no place on the cable names no run end
      l.id, l.segment, l.harness?.placed === false ? '' : l.end, l.designation, l.lines[0] ?? '', l.lines[1] ?? '', l.lines[2] ?? '', l.harness?.placed === false ? '' : l.offsetMm, l.position, l.stock ?? '', l.lengthMm ?? '', l.core ?? '',
      ...(stocked ? [l.harness?.stock?.preset ?? '', labelOwnPreset(l)?.tape?.tube?.widthMm ?? '', l.harness?.cover === true ? 'yes' : ''] : []),
    ]),
  };
}

/** The build sheet's block for the harness labels: what each reads and where it goes. */
export function harnessLabelsHtml(labels: readonly WireLabel[], content: TapeContent = {}): string {
  const harness = labels.filter((l) => l.harness !== undefined);
  if (harness.length === 0) return '';
  const name = (l: WireLabel): string => l.harness?.friendly ?? l.designation;
  // a design none of whose labels has a stock of its own or a cover keeps the table it had
  if (!harnessStocked(harness)) {
    return htmlTable(
      'cs-cut cs-labels',
      ['Label', 'Reads', 'Position'],
      harness.map((l) => [name(l), l.lines.join(' · '), l.position]),
    ).replace('<table', '<table data-labels="harness"');
  }
  // each label, then its clear cover: the cover goes on over the label it belongs to
  const rows = harness.flatMap((l) => {
    const cover = labelCover(l, content, labelPresetOf(registeredTitleBlock().labelPreset));
    return [
      [name(l), l.lines.join(' · '), harnessStockCell(l), l.position],
      ...(cover === undefined ? [] : [[`${name(l)} cover`, '', cover.text, `over the label, shrunk after it`]]),
    ];
  });
  return htmlTable('cs-cut cs-labels', ['Label', 'Reads', 'Stock', 'Position'], rows).replace('<table', '<table data-labels="harness"');
}

/** Whether any of a design's harness labels has a stock of its own or a clear cover (the sheets then say so). */
export function harnessStocked(labels: readonly WireLabel[]): boolean {
  return labels.some((l) => l.harness?.stock !== undefined || l.harness?.cover === true);
}

/** A harness label's stock for a sheet: its own in words, else that it is on the print's stock and why. */
export function harnessStockCell(label: WireLabel): string {
  const own = labelStockText(label);
  if (own !== '') return label.harness?.stock?.picked === 'od' && label.harness.stock.odMm !== undefined ? `${own}, for ${label.harness.stock.odMm} mm` : own;
  return label.harness?.stockNote === undefined ? `the print's stock` : `the print's stock (${label.harness.stockNote})`;
}

/** The build sheet's block: the same labels, in words a bench can apply. */
export function labelsHtml(labels: readonly WireLabel[]): string {
  if (labels.length === 0) return '';
  return htmlTable(
    'cs-cut cs-labels',
    ['Label', 'Reads', 'Position'],
    labels.map((l) => [l.lines[0] ?? '', l.lines.slice(1).join(' · '), `${l.offsetMm} mm from end`]),
  ).replace('<table', '<table data-labels="wire"');
}

/* ------------------------------------------------------------------ *
 * The printable sheet
 * ------------------------------------------------------------------ */

export interface LabelSheetLayout {
  /** page size in mm */
  pageWidth: number;
  pageHeight: number;
  columns: number;
  rows: number;
  labelWidth: number;
  labelHeight: number;
  /** left / top margin to the first label (mm) */
  marginLeft: number;
  marginTop: number;
  /** gutter between labels (mm) */
  gapX: number;
  gapY: number;
}

/** 3 × 7 labels of 63.5 × 38.1 mm on A4 (the common L7160 stock): the `a4-l7160` preset (`label-presets.ts`). */
export const LABEL_LAYOUT_A4: LabelSheetLayout = (LABEL_PRESETS.find((p) => p.id === 'a4-l7160') as LabelPreset).layout;

/** 3 × 10 labels of 66.7 × 25.4 mm on US letter (the common 5160 stock): the `letter-5160` preset. */
export const LABEL_LAYOUT_LETTER: LabelSheetLayout = (LABEL_PRESETS.find((p) => p.id === 'letter-5160') as LabelPreset).layout;

export interface LabelSheetOptions {
  /** label stock comes in two grids: A4 and Letter; any other paper takes the one of its standard (ISO sizes A4, ANSI sizes Letter) */
  paper?: PaperId;
  /** the shared frame's strip and state stamp, printed in the free band under the labels (`frame/`); absent: the labels alone */
  frame?: SheetFrameSpec;
  layout?: LabelSheetLayout;
  /** a label-stock preset id (`label-presets.ts`): the sheet takes its geometry; default: the hub's setting, else the paper's own grid */
  preset?: string;
  /** a QR code on each label (the part number and revision, or the URL pattern); default: the hub's setting, else none */
  qr?: boolean;
  /** the QR's URL pattern, `{pn}` `{rev}` `{design}` `{label}` `{revShort}` `{friendly}` `{platform}`; default: the hub's setting, else the part number and revision as text */
  qrUrl?: string;
  /** the part number and revision the label carries; default: the frame's */
  pn?: string;
  rev?: string;
  /** the design's id, for a URL pattern */
  design?: string;
  /** 1-based page, when the labels need more than one */
  page?: number;
  /** copies of each label (a label is printed twice to flag both sides of a wire) */
  copies?: number;
  /** tape labels: a label template id (`label-templates.ts`); default: the hub's setting, else the built-in */
  template?: string;
  /** `.lbx`: the P-touch printer written into the file (`lbx.ts` `LBX_PRINTERS` id); default: the hub's setting, else generic */
  printer?: string;
}

const n3 = (v: number): string => String(Math.round(v * 1000) / 1000);

/** Which stock grid a paper prints on: Letter for Letter, else by the paper's own standard. */
export function labelPaperOf(paper: PaperId | undefined): 'A4' | 'letter' {
  if (paper === undefined || paper === 'A4') return 'A4';
  return paper === 'letter' ? 'letter' : PAPERS[paper].standard === 'ansi' ? 'letter' : 'A4';
}

/** The preset a sheet is laid out on: the layout it was handed, else the preset asked for, else the hub's, else the paper's grid. */
export function labelPresetFor(options: LabelSheetOptions): LabelPreset {
  const named = labelPresetOf(options.preset) ?? labelPresetOf(registeredTitleBlock().labelPreset);
  return named ?? defaultLabelPreset(labelPaperOf(options.paper));
}

function layoutOf(options: LabelSheetOptions): LabelSheetLayout {
  return options.layout ?? labelPresetFor(options).layout;
}

export function labelSheetPages(count: number, options: LabelSheetOptions = {}): number {
  const layout = layoutOf(options);
  return Math.max(1, Math.ceil((count * (options.copies ?? 1)) / (layout.columns * layout.rows)));
}

/**
 * One page of the label sheet as SVG, in millimetres, on the label stock's grid:
 * print at 100% (no scale to fit). Cut guides are hairlines in light grey.
 */
export function labelSheetSvg(labels: readonly WireLabel[], options: LabelSheetOptions = {}): string {
  const layout = layoutOf(options);
  const tapePreset = options.layout === undefined ? labelPresetFor(options) : undefined;
  if (tapePreset?.kind === 'tape') return tapeSheetSvg(labels, tapePreset, options);
  const copies = Math.max(1, Math.floor(options.copies ?? 1));
  const all = labels.flatMap((l) => Array.from({ length: copies }, () => l));
  const perPage = layout.columns * layout.rows;
  const pages = Math.max(1, Math.ceil(all.length / perPage));
  const page = Math.min(Math.max(1, Math.floor(options.page ?? 1)), pages);
  const slice = all.slice((page - 1) * perPage, page * perPage);
  const out: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n3(layout.pageWidth)} ${n3(layout.pageHeight)}" width="${n3(layout.pageWidth)}mm" height="${n3(layout.pageHeight)}mm" data-page="${page}" data-pages="${pages}" font-family="${PLEX_SANS_STACK}">`,
    frameFontStyle(),
    `<rect width="${n3(layout.pageWidth)}" height="${n3(layout.pageHeight)}" fill="#ffffff"/>`,
  ];
  const pn = options.pn ?? options.frame?.pn;
  const rev = options.rev ?? options.frame?.rev;
  const withQr = options.qr ?? registeredTitleBlock().labelQr === true;
  const pattern = options.qrUrl ?? registeredTitleBlock().labelQrUrl;
  const pad = Math.min(2.5, layout.labelHeight * 0.1);
  slice.forEach((label, index) => {
    const col = index % layout.columns;
    const row = Math.floor(index / layout.columns);
    const x = layout.marginLeft + col * (layout.labelWidth + layout.gapX);
    const y = layout.marginTop + row * (layout.labelHeight + layout.gapY);
    out.push(`<g data-label="${escapeHtml(label.id)}">`);
    // a single label on a roll is its own page: no cut guide
    if (layout.columns * layout.rows > 1) out.push(`<rect x="${n3(x)}" y="${n3(y)}" width="${n3(layout.labelWidth)}" height="${n3(layout.labelHeight)}" rx="1.5" fill="none" stroke="#cfcfcf" stroke-width="0.15"/>`);
    const qrSize = withQr ? Math.min(layout.labelHeight - 2 * pad, layout.labelWidth * 0.42, 22) : 0;
    const room = layout.labelWidth - 2 * pad - (withQr ? qrSize + pad : 0);
    // the headline scales with the label's height; the detail lines and the part number sit under it, the whole shrunk to fit
    const lines = label.lines.slice(1);
    const pnText = pn === undefined || pn === '' ? undefined : `${pn}${rev === undefined || rev === '' || rev === '—' ? '' : ` rev ${rev}`}`;
    let head = Math.min(layout.labelHeight * 0.3, 7);
    let detail = Math.min(layout.labelHeight * 0.16, 3.6);
    const content = head * 1.05 + lines.length * detail * 1.25 + (pnText === undefined ? 0 : detail * 1.35);
    const k = Math.min(1, (layout.labelHeight - 2 * pad) / content);
    head *= k;
    detail *= k;
    let cursor = y + pad + head * 0.85;
    const headFit = fitText(label.lines[0] ?? '', room, head, 'semi', 1);
    out.push(`<text x="${n3(x + pad)}" y="${n3(cursor)}" font-size="${n3(headFit.size)}" font-weight="bold" fill="#000000">${escapeHtml(headFit.lines[0] ?? '')}</text>`);
    cursor += head * 0.2;
    for (const line of lines) {
      cursor += detail * 1.25;
      const fit = fitText(line, room, detail, 'sans', 1);
      out.push(`<text x="${n3(x + pad)}" y="${n3(cursor)}" font-size="${n3(fit.size)}" fill="#000000">${escapeHtml(fit.lines[0] ?? '')}</text>`);
    }
    if (pnText !== undefined) {
      const fit = fitText(pnText, room, detail * 0.9, 'mono', 1);
      out.push(`<text x="${n3(x + pad)}" y="${n3(y + layout.labelHeight - pad)}" font-size="${n3(fit.size)}" font-family="${PLEX_MONO_STACK}" fill="#000000" data-label-pn="${escapeHtml(pnText)}">${escapeHtml(fit.lines[0] ?? '')}</text>`);
    }
    if (withQr) out.push(qrSvg(qrPayload({ ...(pn === undefined ? {} : { pn }), ...(rev === undefined ? {} : { rev }), ...(options.design === undefined ? {} : { design: options.design }), label: label.id, ...labelOwnFacts(label) }, pattern), x + layout.labelWidth - pad - qrSize, y + (layout.labelHeight - qrSize) / 2, qrSize));
    out.push('</g>');
  });
  if (options.frame !== undefined && layout.columns * layout.rows > 1) {
    // the strip sits in the band under the stock, 5 mm from the edge; the stock itself is never framed (its registration is the printer's)
    const stockPaper = (['A4', 'letter'] as const).find((id) => PAPERS[id].widthMm === layout.pageWidth && PAPERS[id].heightMm === layout.pageHeight) ?? labelPaperOf(options.paper);
    const spec: SheetFrameSpec = { ...options.frame, paper: stockPaper, orientation: 'portrait', variant: 'strip', inset: 5, sheet: `${page} of ${pages}` };
    out.push(frameSvgGroup(frameGeometry(spec), { border: false }));
  }
  out.push('</svg>');
  return out.join('');
}

/** A tape preset's page: one label, the page being the label at its own length. */
function tapeSheetSvg(labels: readonly WireLabel[], preset: LabelPreset, options: LabelSheetOptions): string {
  const copies = Math.max(1, Math.floor(options.copies ?? 1));
  const all = labels.flatMap((l) => Array.from({ length: copies }, () => l));
  const pages = Math.max(1, all.length);
  const page = Math.min(Math.max(1, Math.floor(options.page ?? 1)), pages);
  const label = all[page - 1];
  if (label === undefined) return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n3(preset.layout.pageWidth)} ${n3(preset.layout.pageHeight)}" width="${n3(preset.layout.pageWidth)}mm" height="${n3(preset.layout.pageHeight)}mm" data-page="1" data-pages="1"/>`;
  // a harness label with a stock of its own is drawn on that, not on the print's tape
  return tapeLabelSvg(label, labelOwnPreset(label) ?? preset, tapeContent(options), { page, pages });
}

/** What a tape label carries besides its own lines: the part number and revision, the QR and the template. */
export function tapeContent(options: LabelSheetOptions): TapeContent {
  const pn = options.pn ?? options.frame?.pn;
  const rev = options.rev ?? options.frame?.rev;
  const qrUrl = options.qrUrl ?? registeredTitleBlock().labelQrUrl;
  return {
    ...(pn === undefined ? {} : { pn }),
    ...(rev === undefined ? {} : { rev }),
    ...(options.design === undefined ? {} : { design: options.design }),
    qr: options.qr ?? registeredTitleBlock().labelQr === true,
    ...(qrUrl === undefined ? {} : { qrUrl }),
    ...(options.template === undefined ? {} : { template: options.template }),
  };
}
