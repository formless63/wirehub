/**
 * A tape label at true geometry (cs-gqbj): the layout of one wire label on a Brother TZe tape,
 * drawn as SVG (the preview, the PNG and the PDF) and written as `.lbx` text objects (`lbx.ts`)
 * from the same numbers, so what the screen shows is what the file asks P-touch Editor for.
 *
 * Everything is millimetres on the tape: x along its length from the leading edge, y across it
 * from one edge. The printable band is the print head's height centred on the tape. Lines come from the
 * label template (`label-templates.ts`); each takes its share of the band, set as large as fits and
 * shrunk to the length when that is fixed. A template's side column is one line turned a quarter
 * turn at the leading end, reading from the bottom edge to the top, in front of the lines. A QR code
 * is placed only when its modules are at least two dots (0.28 mm) square, else it is left out and
 * the layout says why.
 */

import { PLEX_SANS_STACK, frameFontStyle, plexWidth } from '../frame/index.ts';
import { registeredBrandFont, registeredLabelTemplate, registeredTitleBlock } from '../drawing/assets.ts';
import { DEFAULT_TEMPLATE_ID, HARNESS_TEMPLATE_ID, fillTemplate, type LabelTemplate, type LabelTemplateLine } from './label-templates.ts';
import type { LabelPreset, TapeStock } from './label-presets.ts';
import { qrModules, qrPayload, qrSvg } from './qr.ts';
import type { WireLabel } from './labels.ts';
import { escapeHtml } from '../text.ts';

export const MM_PER_DOT = 25.4 / 180;
export const PT_PER_MM = 72 / 25.4;
/** the printer's unprintable lead-in at each end of a label (2 mm, 5.6 pt) */
export const END_MARGIN_MM = 5.6 / PT_PER_MM;
const LINE_SPACING = 1.15;
const MIN_QR_DOTS = 2;
/** a side column set without a size is no wider than this share of the printable band */
const SIDE_WIDTH_SHARE = 0.5;
/** the space between a side column and the lines (mm) */
const SIDE_GAP_MM = 1;

export interface TapeContent {
  pn?: string;
  rev?: string;
  design?: string;
  qr?: boolean;
  qrUrl?: string;
  /** a template id; absent: the hub's, else the default */
  template?: string;
}

export interface TapeRow {
  text: string;
  /** the font family written for the line: the template's, else the hub typeface's; undefined: the bundled sans (SVG) / Arial (.lbx) */
  family: string | undefined;
  bold: boolean;
  sizePt: number;
  align: 'left' | 'center' | 'right';
  /** the line's box on the tape (mm) */
  top: number;
  height: number;
}

export interface TapeLayout {
  tape: TapeStock;
  template: LabelTemplate;
  lengthMm: number;
  autoLength: boolean;
  /** the band the text sits in: x from `left` to `left + width` (mm) */
  left: number;
  width: number;
  /** the printable band across the tape (mm from the edge) */
  bandTop: number;
  bandHeight: number;
  rows: TapeRow[];
  /**
   * the side column: its text turned a quarter turn, reading from the bottom edge of the tape to
   * the top, centred in the box `x`..`x + width` along the tape and `top`..`top + height` across it
   */
  side?: { text: string; family: string | undefined; bold: boolean; sizePt: number; x: number; width: number; top: number; height: number };
  qr?: { x: number; y: number; size: number; payload: string; modules: number; dark: boolean };
  /** why a QR that was asked for is not on the label */
  qrNote?: string;
}

const luminance = (hex: string): number => {
  const n = parseInt(hex.replace('#', ''), 16);
  return (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
};
/** a tape the ink is lighter than */
export const isDarkTape = (tape: TapeStock): boolean => luminance(tape.inkColor) > luminance(tape.tapeColor);

/** The template asked for, else the hub's, else the built-in (`fallback`: the wire label layout unless a harness label asks). */
export function labelTemplateFor(id: string | undefined, fallback: string = DEFAULT_TEMPLATE_ID): LabelTemplate {
  return (id === undefined ? undefined : registeredLabelTemplate(id)) ?? registeredLabelTemplate(registeredTitleBlock().labelTemplate ?? fallback) ?? (registeredLabelTemplate(fallback) as LabelTemplate);
}

/**
 * Whether a label carries a QR code: a harness label's own choice (`HarnessLabel.qr`), else what
 * the print asks for, which defaults to the hub's setting.
 */
export function labelWantsQr(label: Pick<WireLabel, 'harness'>, asked: boolean | undefined): boolean {
  return label.harness?.qr ?? asked === true;
}

/**
 * What a label's QR code says (`qrPayload`): the address pattern when one is set, else the text
 * pattern of the template the label prints with, else the part number and revision.
 */
export function labelQrPayload(label: WireLabel, content: Pick<TapeContent, 'pn' | 'rev' | 'design' | 'qrUrl' | 'template'>): string {
  const template = labelTemplateOf(label, content.template);
  return qrPayload({ ...(content.pn === undefined ? {} : { pn: content.pn }), ...(content.rev === undefined ? {} : { rev: content.rev }), ...(content.design === undefined ? {} : { design: content.design }), label: label.id, ...labelOwnFacts(label) }, content.qrUrl, template.qr);
}

/** The template a label prints with: a harness label's own layout unless the print asks for one (the label's, else the hub's, else the built-in harness layout). */
export function labelTemplateOf(label: Pick<WireLabel, 'harness'>, asked: string | undefined): LabelTemplate {
  return label.harness === undefined ? labelTemplateFor(asked) : labelTemplateFor(asked ?? label.harness.template, HARNESS_TEMPLATE_ID);
}

/** What a label itself adds to a template's or a QR pattern's facts: a harness label's short name, the design's platform. */
export function labelOwnFacts(label: Pick<WireLabel, 'harness' | 'platform'>): { friendly?: string; platform?: string } {
  return { ...(label.harness?.friendly === undefined ? {} : { friendly: label.harness.friendly }), ...(label.platform === undefined ? {} : { platform: label.platform }) };
}

const round = (v: number, places = 3): number => Math.round(v * 10 ** places) / 10 ** places;

export function tapeLayout(label: WireLabel, preset: LabelPreset, content: TapeContent = {}): TapeLayout {
  const tape = preset.tape as TapeStock;
  const template = labelTemplateOf(label, content.template);
  const bandHeight = tape.width.printableDots * MM_PER_DOT;
  const bandTop = (tape.width.mm - bandHeight) / 2;
  const facts = { lines: label.lines, designation: label.designation, end: label.end, label: label.id, ...(content.pn === undefined ? {} : { pn: content.pn }), ...(content.rev === undefined ? {} : { rev: content.rev }), ...(content.design === undefined ? {} : { design: content.design }), ...labelOwnFacts(label) };
  const separator = template.separator ?? ' · ';
  type Active = { line: LabelTemplateLine; text: string };
  let active: Active[] = template.lines
    .filter((l) => (l.minTapeMm === undefined || tape.width.mm >= l.minTapeMm) && (l.maxTapeMm === undefined || tape.width.mm <= l.maxTapeMm))
    .map((line) => ({ line, text: fillTemplate(line.text, facts, separator) }))
    .filter((a) => a.text !== '');
  if (active.length === 0) active = [{ line: { text: '{headline}', weight: 'bold' }, text: fillTemplate('{headline}', facts, separator) }];
  const brand = registeredBrandFont()?.regular.family;
  const shares = active.reduce((sum, a) => sum + (a.line.share ?? 1), 0);
  let cursor = bandTop;
  const rows: TapeRow[] = active.map(({ line, text }) => {
    const height = (bandHeight * (line.share ?? 1)) / shares;
    const fit = height / LINE_SPACING / (1 / PT_PER_MM);
    const row: TapeRow = {
      text,
      family: line.family ?? template.family ?? brand,
      bold: line.weight === 'bold',
      sizePt: round(Math.max(3, Math.min(line.size ?? Infinity, fit)), 2),
      align: line.align ?? template.align ?? 'left',
      top: round(cursor),
      height: round(height),
    };
    cursor += height;
    return row;
  });

  // the side column: one line up the tape, as tall as the band and (unless it names a size) no wider than half of it
  let side: TapeLayout['side'];
  const column = template.side;
  if (column !== undefined && (column.minTapeMm === undefined || tape.width.mm >= column.minTapeMm) && (column.maxTapeMm === undefined || tape.width.mm <= column.maxTapeMm)) {
    const sideText = fillTemplate(column.text, facts, separator);
    if (sideText !== '') {
      const bold = column.weight === 'bold';
      const face = bold ? 'semi' : 'sans';
      const mmPerPt = 1 / PT_PER_MM;
      // the size at which the text is exactly as long as the band is high
      const spans = bandHeight / plexWidth(sideText, mmPerPt, face);
      const widest = (bandHeight * SIDE_WIDTH_SHARE) / LINE_SPACING / mmPerPt;
      const sizePt = round(Math.max(3, Math.min(column.size ?? widest, spans)), 2);
      side = { text: sideText, family: column.family ?? template.family ?? brand, bold, sizePt, x: 0, width: round(sizePt * mmPerPt * LINE_SPACING), top: round(bandTop), height: round(bandHeight) };
    }
  }

  // the QR code: only where its modules print at two dots or more
  let qr: TapeLayout['qr'];
  let qrNote: string | undefined;
  if (labelWantsQr(label, content.qr)) {
    const payload = labelQrPayload(label, content);
    const modules = qrModules(payload).length;
    const dark = isDarkTape(tape);
    const cells = modules + (dark ? 2 : 0);
    const dots = Math.floor(tape.width.printableDots / cells);
    if (dots >= MIN_QR_DOTS) {
      const size = round(cells * dots * MM_PER_DOT);
      qr = { x: 0, y: round(bandTop + (bandHeight - size) / 2), size, payload, modules, dark };
    } else qrNote = `QR omitted: ${tape.width.mm} mm tape has ${tape.width.printableDots} printable dots, ${cells} modules need ${cells * MIN_QR_DOTS}.`;
  }

  const pad = END_MARGIN_MM + (template.padding ?? 1);
  const gap = qr === undefined ? 0 : 1.5;
  const qrWidth = qr === undefined ? 0 : qr.size + gap;
  const sideWidth = side === undefined ? 0 : side.width + SIDE_GAP_MM;
  const widest = Math.max(0, ...rows.map((r) => plexWidth(r.text, r.sizePt / PT_PER_MM, r.bold ? 'semi' : 'sans')));
  const lengthSetting = template.length ?? tape.length;
  const natural = Math.max(tape.minLengthMm, Math.ceil((2 * pad + sideWidth + widest + qrWidth) * 2) / 2);
  // an auto label that would outgrow the template's limit is that long and no longer, its text shrunk as on a fixed length
  const limit = lengthSetting === 'auto' && template.maxLength !== undefined && natural > template.maxLength ? Math.max(tape.minLengthMm, template.maxLength) : undefined;
  const autoLength = lengthSetting === 'auto' && limit === undefined;
  const lengthMm = autoLength ? natural : (limit ?? (lengthSetting as number));
  if (side !== undefined) side.x = round(pad);
  const left = pad + sideWidth;
  const width = Math.max(1, lengthMm - 2 * pad - sideWidth - qrWidth);
  // a fixed length shrinks the text that does not fit, as P-touch's shrink-to-fit does
  for (const r of rows) {
    const w = plexWidth(r.text, r.sizePt / PT_PER_MM, r.bold ? 'semi' : 'sans');
    if (w > width) r.sizePt = round(Math.max(3, (r.sizePt * width) / w), 2);
  }
  if (qr !== undefined) qr.x = round(lengthMm - pad - qr.size);
  return { tape, template, lengthMm: round(lengthMm), autoLength, left: round(left), width: round(width), bandTop: round(bandTop), bandHeight: round(bandHeight), rows, ...(side === undefined ? {} : { side }), ...(qr === undefined ? {} : { qr }), ...(qrNote === undefined ? {} : { qrNote }) };
}

const n3 = (v: number): string => String(round(v));
const q = (family: string | undefined): string => (family === undefined ? PLEX_SANS_STACK : `'${family.replace(/'/g, '')}',${PLEX_SANS_STACK}`);

/** One tape label as SVG in millimetres: the tape's colour, the ink's, the page being the label. */
export function tapeLabelSvg(label: WireLabel, preset: LabelPreset, content: TapeContent = {}, page?: { page: number; pages: number }): string {
  const layout = tapeLayout(label, preset, content);
  const { tape } = layout;
  const out: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n3(layout.lengthMm)} ${n3(tape.width.mm)}" width="${n3(layout.lengthMm)}mm" height="${n3(tape.width.mm)}mm" data-tape="${escapeHtml(preset.id)}" data-tape-colors="${escapeHtml(tape.colors)}" data-length-mm="${n3(layout.lengthMm)}" data-auto-length="${layout.autoLength}" data-page="${page?.page ?? 1}" data-pages="${page?.pages ?? 1}" font-family="${q(undefined)}">`,
    frameFontStyle(),
    `<rect width="${n3(layout.lengthMm)}" height="${n3(tape.width.mm)}" fill="${tape.tapeColor}"${tape.clear ? ' stroke="#9aa7b0" stroke-width="0.15"' : ''}/>`,
    `<g data-label="${escapeHtml(label.id)}">`,
  ];
  if (layout.qrNote !== undefined) out.push(`<desc data-qr-omitted="true">${escapeHtml(layout.qrNote)}</desc>`);
  for (const r of layout.rows) {
    const size = r.sizePt / PT_PER_MM;
    const x = r.align === 'left' ? layout.left : r.align === 'center' ? layout.left + layout.width / 2 : layout.left + layout.width;
    const baseline = r.top + r.height / 2 + size * 0.35;
    const anchor = r.align === 'left' ? 'start' : r.align === 'center' ? 'middle' : 'end';
    out.push(`<text x="${n3(x)}" y="${n3(baseline)}" font-size="${n3(size)}"${r.bold ? ' font-weight="bold"' : ''} text-anchor="${anchor}" font-family="${q(r.family)}" fill="${tape.inkColor}">${escapeHtml(r.text)}</text>`);
  }
  if (layout.side !== undefined) {
    const s = layout.side;
    const size = s.sizePt / PT_PER_MM;
    const cx = s.x + s.width / 2;
    const cy = s.top + s.height / 2;
    // a quarter turn anticlockwise about the middle of the column: the text reads from the bottom edge to the top
    out.push(`<g data-side="true" transform="rotate(-90 ${n3(cx)} ${n3(cy)})"><text x="${n3(cx)}" y="${n3(cy + size * 0.35)}" font-size="${n3(size)}"${s.bold ? ' font-weight="bold"' : ''} text-anchor="middle" font-family="${q(s.family)}" fill="${tape.inkColor}">${escapeHtml(s.text)}</text></g>`);
  }
  if (layout.qr !== undefined) {
    const { x, y, size, payload, dark } = layout.qr;
    // on dark tape the code is the tape showing through an ink-coloured square, so it scans as a normal code
    const quiet = dark ? size / (layout.qr.modules + 2) : 0;
    if (dark) out.push(`<rect x="${n3(x)}" y="${n3(y)}" width="${n3(size)}" height="${n3(size)}" fill="${tape.inkColor}"/>`);
    out.push(qrSvgColoured(payload, x + quiet, y + quiet, size - 2 * quiet, dark ? tape.tapeColor : tape.inkColor));
  }
  out.push('</g></svg>');
  return out.join('');
}

const qrSvgColoured = (payload: string, x: number, y: number, size: number, fill: string): string => qrSvg(payload, x, y, size).replace('fill="#000000"', `fill="${fill}"`);
