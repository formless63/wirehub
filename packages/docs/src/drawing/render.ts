/**
 * The drawing sheet on paper, landscape, on any paper size (`frame/paper.ts`):
 * the shared WireHub frame (border, title block, revision table, state stamp:
 * `frame/`) cut to the paper, and the composition — BOM table, cable and
 * connector faces, wire table, remarks — drawn on one fixed grid and fitted
 * uniformly into what the frame leaves, so the sheet reads the same on A4,
 * Letter or A3. The grid is the owner's Illustrator layout (measured off
 * `racc/sample-schematics`): the BOM table, wire-table rows and remark column
 * sit where the hand-drawn ones do.
 *
 * Set in IBM Plex: Sans for words, Mono for identifiers (designators, pin
 * names, the part number), 0.5 pt hairlines for tables.
 *
 * Same house rules as the rest of the package: deterministic string output,
 * no external resources (the logo and the cutaway are inlined), no script.
 */

import { spell } from '@wirehub/model';
import type { CableDesign, Db } from '@wirehub/model';

import { escapeHtml } from '../text.ts';
import { registeredTitleBlock, twistedPairsShown } from './assets.ts';
import { assemblyInBand, assemblyMarkup } from './assembly.ts';
import { cutawayFor } from './cutaway.ts';
import { brandFontFaces, brandStack, brandWidth, markingFontFace } from './brand-font.ts';
import { gothic, sans, sansBold } from './fonts.generated.ts';
import { framedSvg, frameGeometry, frameSpecFor, framePage, pageSizeCss, PLEX_MONO_STACK, PLEX_SANS_STACK, fitText, plexFontFaceCss, plexWidth, type FrameExtras, type PaperId, type RevisionRow, type TitleBlockLayoutId } from '../frame/index.ts';
import { faceEdgeTop, faceEdgeX, flattenPath, type FaceArt, type FacePin } from './faces.ts';
import { outlineShell, SHELL_BAND_HALF } from './face-extras.ts';
import {
  GROUND_FILL,
  UNUSED_FILL,
  deriveDrawing,
  type Connection,
  type Drawing,
  type Breakout,
  type DrawingFace,
  type DrawingMeta,
  type FaceBridge,
  type DrawingPlug,
  type LeadTable,
  type PinState,
  type WireRow,
} from './model.ts';

/** the composition's own grid, pt: the sheet it was measured on (US Letter landscape) */
export const SHEET_WIDTH = 792;
export const SHEET_HEIGHT = 612;

/** the stacks, with the hub's own typeface first when branding set one */
const fontStack = (): string => brandStack(PLEX_SANS_STACK);
const monoStack = (): string => PLEX_MONO_STACK;

/* ------------------------------------------------------------------ *
 * Text metrics — the embedded faces' own advance widths
 *
 * The sheet carries its fonts (`fonts.generated.ts`: Liberation Sans, metric-
 * compatible with Helvetica, and TeX Gyre Adventor for the BOM table), so the
 * widths used to centre, right-align and wrap here are the widths of the face
 * that actually prints — on any machine, with or without Helvetica.
 * ------------------------------------------------------------------ */

type Face = 'sans' | 'mono';

/**
 * Width of `text` at `size` in the bundled Liberation faces (the hub's typeface first when branding
 * set one): the faces the formboard's vector PDF embeds, so the formboard measures with these.
 * The drawing sheet is set in IBM Plex and measures with `plexMeasure`.
 */
export function textWidth(text: string, size: number, bold = false, face: 'sans' | 'gothic' = 'sans'): number {
  const widths = face === 'gothic' ? gothic.widths : bold ? sansBold.widths : sans.widths;
  let units = 0;
  for (const ch of text) units += brandWidth(ch, bold) ?? widths[ch] ?? 556;
  return (units / 1000) * size;
}

/** Width of `text` at `size` in IBM Plex (the hub's typeface first when branding set one), without headroom. */
function plexMeasure(text: string, size: number, bold = false, face: Face = 'sans'): number {
  return plexWidth(text, size, face === 'mono' ? 'mono' : bold ? 'semi' : 'sans', 0, 1);
}

/** A hair of headroom for kerning and rasterisation, nothing more. */
function roomy(text: string, size: number, bold = false, face: Face = 'sans'): number {
  return plexMeasure(text, size, bold, face) * 1.02;
}

function fontFaces(): string {
  // Plex first; the Liberation faces stay as the fallback for glyphs Plex's Latin subset lacks (arrows, the ohm sign)
  return (
    brandFontFaces() +
    plexFontFaceCss() +
    [sans, sansBold]
      .map(
        (face) =>
          `@font-face{font-family:'${face.family}';font-weight:${face.weight};font-style:normal;src:url(data:font/woff2;base64,${face.woff2}) format('woff2')}`,
      )
      .join('')
  );
}

function wrap(text: string, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter((w) => w !== '')) {
    const candidate = line === '' ? word : `${line} ${word}`;
    if (line !== '' && roomy(candidate, size) > width) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line !== '') lines.push(line);
  return lines;
}

/* ------------------------------------------------------------------ *
 * SVG helpers
 * ------------------------------------------------------------------ */

function n(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function esc(value: string): string {
  return escapeHtml(value);
}

type Anchor = 'start' | 'middle' | 'end';

/** The rights line as the title block's three centred rows: broken at spaces so each row fits, the rest dropped never (the last row takes it). */
function rightsRows(line: string | undefined): string[] {
  const rows = ['', '', ''];
  if (line === undefined) return rows;
  let at = 0;
  for (const word of line.split(/\s+/).filter((w) => w !== '')) {
    const next = rows[at] === '' ? word : `${rows[at]} ${word}`;
    if (next.length > 34 && at < 2 && rows[at] !== '') {
      at += 1;
      rows[at] = word;
    } else rows[at] = next;
  }
  return rows;
}

function text(x: number, y: number, value: string, size: number, options: { anchor?: Anchor; bold?: boolean; family?: string; fill?: string; fit?: number; mono?: boolean } = {}): string {
  const anchor = options.anchor ?? 'start';
  const face: Face = options.mono === true ? 'mono' : 'sans';
  let fontSize = size;
  if (options.fit !== undefined) {
    const width = roomy(value, size, options.bold, face);
    if (width > options.fit) fontSize = Math.max(6, (size * options.fit) / width);
  }
  const family = options.mono === true ? monoStack() : options.family;
  const attrs = [
    `x="${n(x)}"`,
    `y="${n(y)}"`,
    `font-size="${n(fontSize)}"`,
    ...(anchor === 'start' ? [] : [`text-anchor="${anchor}"`]),
    ...(options.bold === true ? ['font-weight="600"'] : []),
    ...(family === undefined ? [] : [`font-family="${esc(family)}"`]),
    ...(options.fill === undefined ? [] : [`fill="${options.fill}"`]),
  ];
  return `<text ${attrs.join(' ')}>${esc(value)}</text>`;
}

function line(x1: number, y1: number, x2: number, y2: number, width = 0.5, extra = ''): string {
  return `<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" stroke="#000" stroke-width="${n(width)}"${extra}/>`;
}

const DASH: Readonly<Record<WireRow['line'], string>> = {
  shielded: '12.15 3.04',
  plain: '3 3',
};

/** How far along a pair's lines its twist mark sits, pt from the lines' start. */
const PAIR_MARK_INSET = 14;

/**
 * The twist mark of a twisted pair: a narrow figure of eight across the pair's two lines (at `y1`
 * and `y2`), one lobe round each, crossing midway between them.
 */
function pairMark(x: number, y1: number, y2: number): string {
  const mid = (y1 + y2) / 2;
  const w = 3.2;
  const over = 2.4;
  const k = (y2 - y1) / 4;
  const top = y1 - over;
  const bottom = y2 + over;
  const d = [
    `M${n(x)} ${n(mid)}`,
    `C${n(x + w)} ${n(mid - k)} ${n(x + w)} ${n(top)} ${n(x)} ${n(top)}`,
    `C${n(x - w)} ${n(top)} ${n(x - w)} ${n(mid - k)} ${n(x)} ${n(mid)}`,
    `C${n(x + w)} ${n(mid + k)} ${n(x + w)} ${n(bottom)} ${n(x)} ${n(bottom)}`,
    `C${n(x - w)} ${n(bottom)} ${n(x - w)} ${n(mid + k)} ${n(x)} ${n(mid)}Z`,
  ].join('');
  return `<path class="ra-pair" d="${d}" fill="none" stroke="#000" stroke-width="0.6"/>`;
}

/**
 * The twist marks of a table's rows (`WireRow.pair`): one for each two rows next to each other that
 * name the same pair, `yOf` giving a row's line.
 */
function pairMarks(rows: readonly WireRow[], yOf: (index: number) => number, lineStart: number): string[] {
  const out: string[] = [];
  rows.forEach((row, i) => {
    const next = rows[i + 1];
    if (row.pair === undefined || next?.pair !== row.pair) return;
    out.push(pairMark(lineStart + PAIR_MARK_INSET, yOf(i), yOf(i + 1)));
  });
  return out;
}

/**
 * The sidecar the sheet is derived from, with the hub's twisted pair setting filled in where the
 * design has none of its own (`twistedPairsShown`). With neither set the sidecar is used as it is.
 */
function pairedMeta(meta: DrawingMeta | undefined): DrawingMeta | undefined {
  if (meta?.twistedPairs !== undefined || !twistedPairsShown(meta)) return meta;
  return { ...meta, twistedPairs: 'on' };
}

/* ------------------------------------------------------------------ *
 * The composition's box (pt): everything the sheet draws sits inside it; the
 * shared frame (`frame/`) owns the border, the title block and the stamp
 * ------------------------------------------------------------------ */

const FRAME = { x: 13.4, y: 10.5, right: 780, bottom: 601.1 };
/** the composition's own bottom edge: where the title block began on the grid it was measured on */
const TB = { top: 508.9 };

/* ------------------------------------------------------------------ *
 * BOM table (top right)
 * ------------------------------------------------------------------ */

const BOM_COLS = [449.7, 477.3, 579.3, 745.5, 780];
const BOM_TOP = 10.5;
const BOM_HEADER = 15;
const BOM_ROW_FULL = 17.3;
const BOM_ROW_COMPACT = 15.2;
const BOM_TEXT = 9;
const BOM_PITCH = BOM_TEXT * 1.2;
const BOM_PAD_FULL = 5;

/**
 * The BOM table. Each cell is set at its own size and wraps to the lines it
 * needs (a long material wraps, up to three lines, and only then shrinks), so
 * no text is squeezed or runs out of its cell; the row grows to hold them.
 */
function bomTable(drawing: Drawing, compact = false): { svg: string; bottom: number } {
  // today's sheet sets the rows a little closer (`compact`); the text keeps its size
  const BOM_ROW = compact ? BOM_ROW_COMPACT : BOM_ROW_FULL;
  const BOM_PAD = compact ? 4 : BOM_PAD_FULL;
  const out: string[] = [];
  const [c0, c1, c2, c3, c4] = BOM_COLS as [number, number, number, number, number];
  const cell = (value: string, width: number, kind: 'sans' | 'mono', lines: number) => fitText(value, width - 2 * BOM_PAD, BOM_TEXT, kind, lines);
  const rows = drawing.bom.map((row) => {
    const ref = cell(row.reference, c2 - c1, 'mono', 2);
    const material = cell(row.material, c3 - c2, 'sans', 3);
    const count = Math.max(ref.lines.length, material.lines.length);
    return { row, ref, material, height: Math.max(BOM_ROW, BOM_PAD * 1.6 + count * BOM_PITCH) };
  });
  const bottom = BOM_TOP + BOM_HEADER + rows.reduce((sum, r) => sum + r.height, 0);
  out.push(`<rect x="${n(c0)}" y="${n(BOM_TOP)}" width="${n(c4 - c0)}" height="${n(bottom - BOM_TOP)}" fill="#fff" stroke="none"/>`);
  for (const cx of BOM_COLS) out.push(line(cx, BOM_TOP, cx, bottom, 0.5));
  out.push(line(c0, BOM_TOP, c4, BOM_TOP, 0.5));
  let y = BOM_TOP + BOM_HEADER;
  out.push(line(c0, y, c4, y, 0.5));
  const head = { bold: true, anchor: 'middle' as const };
  const hy = BOM_TOP + BOM_HEADER - 4.6;
  out.push(text((c0 + c1) / 2, hy, '#', 8.5, head));
  out.push(text((c1 + c2) / 2, hy, 'Reference', 8.5, head));
  out.push(text((c2 + c3) / 2, hy, 'Material', 8.5, head));
  out.push(text((c3 + c4) / 2, hy, 'QTY.', 8.5, head));
  for (const { row, ref, material, height } of rows) {
    const base = y + BOM_PAD + BOM_TEXT * 0.8;
    out.push(text((c0 + c1) / 2, base, String(row.n), BOM_TEXT, { mono: true, anchor: 'middle' }));
    ref.lines.forEach((l, i) => out.push(text(c1 + BOM_PAD, base + i * BOM_PITCH, l, ref.size, { mono: true })));
    material.lines.forEach((l, i) => out.push(text(c2 + BOM_PAD, base + i * BOM_PITCH, l, material.size)));
    out.push(text((c3 + c4) / 2, base, row.qty, BOM_TEXT, { mono: true, anchor: 'middle' }));
    y += height;
    out.push(line(c0, y, c4, y, 0.5));
  }
  return { svg: `<g class="ra-bom">${out.join('')}</g>`, bottom };
}

/* ------------------------------------------------------------------ *
 * Faces and the cable between them
 * ------------------------------------------------------------------ */

const CABLE_Y = 320.5;
const CABLE_HALF = 15;

interface Placed {
  x: number;
  y: number;
  face: DrawingFace;
}

function placeFace(face: DrawingFace, side: 'a' | 'b'): Placed {
  const { width, height, labels } = face.face;
  const y = CABLE_Y - height / 2;
  // corner pin numbers can hang outside the artwork (the PS "12"); keep them
  // inside the frame
  const overhangLeft = Math.max(0, ...labels.map((l) => roomy(l.text, 10) / 2 - l.x));
  const overhangRight = Math.max(0, ...labels.map((l) => l.x + roomy(l.text, 10) / 2 - width));
  if (side === 'a') {
    const x = width < 100 ? 89 - width / 2 : 25;
    return { x: Math.max(x, FRAME.x + 6 + overhangLeft), y, face };
  }
  const x = width < 100 ? 690 - width / 2 : 752 - width;
  return { x: Math.min(x, FRAME.right - 6 - overhangRight - width), y, face };
}

function artPath(path: FaceArt['art'][number], override?: { fill?: string; stroke?: string }): string {
  const fill = override?.fill ?? path.fill ?? 'none';
  const stroke = override?.stroke ?? path.stroke ?? 'none';
  const attrs = [
    `d="${path.d}"`,
    `fill="${fill}"`,
    ...(path.evenOdd === true ? ['fill-rule="evenodd"'] : []),
    `stroke="${stroke}"`,
    ...(stroke === 'none' ? [] : [`stroke-width="${n(path.width ?? 1)}"`]),
  ];
  return `<path ${attrs.join(' ')}/>`;
}

/**
 * A part fitted by hand across two pins (the bare SCART's 180 Ω, 8 → 16):
 * leads rise from each pin's top edge to a run above the face, with the part
 * on the run and its designator and value over it. Drawn in face coordinates.
 */
function bridgeSvg(art: FaceArt, bridge: FaceBridge): string {
  const a = art.pins.find((p) => p.id === bridge.from);
  const b = art.pins.find((p) => p.id === bridge.to);
  if (a === undefined || b === undefined) return '';
  const topOf = (pin: FacePin): number => pin.y - pin.h / 2;
  const runY = Math.min(topOf(a), topOf(b), 0) - 12;
  const [left, right] = a.x <= b.x ? [a, b] : [b, a];
  const mid = (left.x + right.x) / 2;
  const bodyW = Math.min(18, Math.max(10, (right.x - left.x) * 0.45));
  const bodyH = 6;
  const out: string[] = [];
  out.push(
    `<path d="M${n(left.x)} ${n(topOf(left))}V${n(runY)}H${n(mid - bodyW / 2)}M${n(mid + bodyW / 2)} ${n(runY)}H${n(right.x)}V${n(topOf(right))}" fill="none" stroke="#000" stroke-width="0.9"/>`,
  );
  for (const pin of [left, right]) out.push(`<circle cx="${n(pin.x)}" cy="${n(topOf(pin))}" r="1.3" fill="#000"/>`);
  if (bridge.kind === 'capacitor') {
    out.push(`<path d="M${n(mid - 1.5)} ${n(runY - 5)}V${n(runY + 5)}M${n(mid + 1.5)} ${n(runY - 5)}V${n(runY + 5)}" stroke="#000" stroke-width="1.2"/>`);
    out.push(`<path d="M${n(mid - bodyW / 2)} ${n(runY)}H${n(mid - 1.5)}M${n(mid + 1.5)} ${n(runY)}H${n(mid + bodyW / 2)}" stroke="#000" stroke-width="0.9"/>`);
  } else {
    // IEC resistor: a plain rectangle
    out.push(`<rect x="${n(mid - bodyW / 2)}" y="${n(runY - bodyH / 2)}" width="${n(bodyW)}" height="${n(bodyH)}" fill="#fff" stroke="#000" stroke-width="0.9"/>`);
  }
  out.push(text(mid, runY - bodyH / 2 - 2.5, bridge.label, 7.5, { anchor: 'middle' }));
  return `<g class="ra-bridge">${out.join('')}</g>`;
}

function pinFill(state: PinState | undefined): string {
  if (state === undefined) return UNUSED_FILL;
  return state.kind === 'signal' ? state.color : state.kind === 'ground' ? GROUND_FILL : UNUSED_FILL;
}

/** one pin, filled by what lands on it, in face coordinates */
function pinSvg(pin: FacePin, fill: string): string {
  if (pin.shape === 'circle') {
    return `<circle cx="${n(pin.x)}" cy="${n(pin.y)}" r="${n(Math.min(pin.w, pin.h) / 2 - 0.5)}" fill="${fill}" stroke="#070606" stroke-width="1"/>`;
  }
  if (pin.shape === 'ring') {
    // a sleeve end-on: the band between two circles, both outlined
    const ro = Math.min(pin.w, pin.h) / 2 - 0.5;
    const ri = (pin.inner ?? 0) / 2 + 0.5;
    const circle = (r: number): string =>
      `M${n(pin.x - r)} ${n(pin.y)}a${n(r)} ${n(r)} 0 1 0 ${n(r * 2)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-r * 2)} 0Z`;
    return `<path d="${circle(ro)}${circle(ri)}" fill="${fill}" fill-rule="evenodd" stroke="#070606" stroke-width="1"/>`;
  }
  return `<rect x="${n(pin.x - pin.w / 2 + 0.5)}" y="${n(pin.y - pin.h / 2 + 0.5)}" width="${n(pin.w - 1)}" height="${n(pin.h - 1)}" fill="${fill}" stroke="#000" stroke-width="1"/>`;
}

/**
 * Room under a face for its designator, subtitle and any approximation note —
 * and the air the wire table's first row needs below them, so a long pin
 * label under the face never runs into its "Solder Side" caption.
 */
function faceFooter(face: DrawingFace): number {
  const art = face.face;
  return (art.approximate === undefined ? 33 : 45) + (face.captions?.length ?? 0) * CAPTION_PITCH + (art.notes?.length ?? 0) * 9.5;
}

/** The pitch of the caption lines under a face's subtitle ('"To Display"'), set like it at 8 pt. */
const CAPTION_PITCH = 9.5;

/** The width of a shell band (a hidden shell contact drawn as the outline): its fill, and each black line beside it, pt (half of all = `SHELL_BAND_HALF`). */
const BAND_FILL = 2;
const BAND_LINE = (SHELL_BAND_HALF * 2 - BAND_FILL) / 2;

/**
 * The face's artwork: the outline's backing, then every path — the outline
 * drawn as a shell band when the face's shell is its outline and something
 * lands on it (a grey ground band between an outer and an inner line).
 */
function artSvg(art: FaceArt, pins: Readonly<Record<string, PinState>>, groundedShell = false): string {
  const out: string[] = [];
  const outline = art.art[0];
  if (outline !== undefined && groundedShell) out.push(groundedShellSvg(outline.d));
  else if (outline !== undefined) out.push(artPath(outline, { fill: '#fff', stroke: 'none' }));
  const shell = outlineShell(art);
  const state = shell === undefined ? undefined : pins[shell.id];
  const band = !groundedShell && outline !== undefined && state !== undefined && state.kind !== 'unused';
  art.art.forEach((path, i) => {
    if (i === 0 && band) {
      out.push(
        `<g class="ra-shell-band" data-pin="${esc(shell!.id)}">`,
        `<path d="${path.d}" fill="none" stroke="#000" stroke-width="${n(BAND_FILL + BAND_LINE * 2)}" stroke-linejoin="round"/>`,
        `<path d="${path.d}" fill="none" stroke="${pinFill(state)}" stroke-width="${n(BAND_FILL)}" stroke-linejoin="round"/>`,
        '</g>',
      );
    } else out.push(artPath(path));
  });
  return out.join('');
}

/** How wide a grounded shell is drawn inside the face's outline, pt. */
const SHELL_RING = 5;

/**
 * A shell on the ground net: the outline filled grey, the same outline shrunk by `SHELL_RING`
 * white inside it, so the shell reads as a grey ring round the insert ("Gray indicates Ground").
 */
function groundedShellSvg(d: string): string {
  const points = flattenPath(d).flat();
  if (points.length === 0) return '';
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
  const sx = Math.max(0.5, (x1 - x0 - SHELL_RING * 2) / Math.max(1, x1 - x0));
  const sy = Math.max(0.5, (y1 - y0 - SHELL_RING * 2) / Math.max(1, y1 - y0));
  return (
    `<g class="ra-shell-ground"><path d="${d}" fill="${GROUND_FILL}" stroke="none"/>` +
    `<path d="${d}" transform="translate(${n(cx)} ${n(cy)}) scale(${n(sx)} ${n(sy)}) translate(${n(-cx)} ${n(-cy)})" fill="#fff" stroke="#000" stroke-width="${n(0.7 / Math.min(sx, sy))}"/></g>`
  );
}

/** Pins bonded as a short (a jumper): a bar from pin to pin, as the designers' sheets draw it. */
function shortsSvg(art: FaceArt, shorts: readonly (readonly string[])[] | undefined): string {
  const out: string[] = [];
  for (const group of shorts ?? []) {
    const at = group.map((id) => art.pins.find((p) => p.id === id)).filter((p): p is FacePin => p !== undefined);
    for (let i = 1; i < at.length; i += 1) {
      const [a, b] = [at[i - 1]!, at[i]!];
      out.push(`<line x1="${n(a.x)}" y1="${n(a.y)}" x2="${n(b.x)}" y2="${n(b.y)}" stroke="#000" stroke-width="2.4" stroke-linecap="round"/>`);
    }
  }
  return out.length === 0 ? '' : `<g class="ra-shorts">${out.join('')}</g>`;
}

/** The pitch of the lines printed over a face ("Remove pins …", "GND: …"), pt. */
const HEADER_PITCH = 10.5;
const HEADER_PT = 8.5;

/** The top of a face's own drawing, in face coordinates: its art, its contacts and its numbers. */
function faceArtTop(art: FaceArt): number {
  return Math.min(0, ...art.labels.map((l) => l.y - 10), ...art.pins.filter((p) => p.drawn !== false).map((p) => p.y - p.h / 2));
}

/** The top of everything drawn for a face, the lines over it included, in face coordinates. */
function faceTopOf(face: DrawingFace): number {
  const lines = face.headers?.length ?? 0;
  return faceArtTop(face.face) - (lines === 0 ? 0 : 3 + lines * HEADER_PITCH);
}

/** A red X over each removed contact, in face coordinates. */
function removedSvg(art: FaceArt, removed: readonly string[] | undefined): string {
  const out: string[] = [];
  for (const id of removed ?? []) {
    const pin = art.pins.find((p) => p.id === id);
    if (pin === undefined || pin.drawn === false) continue;
    // corner to corner of the contact and a little past, so it reads over a small pin too
    const hx = Math.max(pin.w, 5) / 2 + 1;
    const hy = Math.max(pin.h, 5) / 2 + 1;
    out.push(
      `<path class="ra-removed" data-pin="${esc(id)}" d="M${n(pin.x - hx)} ${n(pin.y - hy)}L${n(pin.x + hx)} ${n(pin.y + hy)}M${n(pin.x + hx)} ${n(pin.y - hy)}L${n(pin.x - hx)} ${n(pin.y + hy)}" fill="none" stroke="#d40000" stroke-width="1.6" stroke-linecap="round"/>`,
    );
  }
  return out.join('');
}

/** The lines over a face, centred on it, the last just above its drawing. */
function headersSvg(face: DrawingFace): string {
  const lines = face.headers ?? [];
  if (lines.length === 0) return '';
  const cx = face.face.width / 2;
  const bottom = faceArtTop(face.face) - 3;
  return `<g class="ra-face-head">${lines.map((line, i) => text(cx, bottom - (lines.length - 1 - i) * HEADER_PITCH, line, HEADER_PT, { anchor: 'middle' })).join('')}</g>`;
}

function faceSvg(placed: Placed): string {
  const { face, x, y } = placed;
  const art = face.face;
  const out: string[] = [];
  out.push(`<g class="ra-face" transform="translate(${n(x)} ${n(y)})">`);
  // an opaque backing in the silhouette of the outline, so the cable lines
  // that run in to the face's centre disappear under it
  out.push(artSvg(art, face.pins, face.groundedShell === true));
  for (const pin of art.pins) if (pin.drawn !== false) out.push(pinSvg(pin, pinFill(face.pins[pin.id])));
  out.push(shortsSvg(art, face.shorts));
  out.push(removedSvg(art, face.removed));
  for (const label of art.labels) out.push(text(label.x, label.y, label.text, face.traced ? 10 : 6.5, { anchor: 'middle' }));
  for (const bridge of face.bridges) out.push(bridgeSvg(art, bridge));
  out.push(headersSvg(face));
  const cx = art.width / 2;
  out.push(text(cx, art.height + 15, face.port.designator, 14, { mono: true, anchor: 'middle' }));
  out.push(text(cx, art.height + 25.5, art.subtitle ?? 'Solder Side', 8, { anchor: 'middle' }));
  const captions = face.captions ?? [];
  captions.forEach((line, i) => out.push(text(cx, art.height + 25.5 + CAPTION_PITCH * (i + 1), line, 8, { anchor: 'middle' })));
  const below = captions.length * CAPTION_PITCH;
  (art.notes ?? []).forEach((note, i) => out.push(text(cx, art.height + 25.5 + below + (art.approximate === undefined ? 0 : 8) + 9.5 * (i + 1), note, 7, { anchor: 'middle' })));
  // the face is the family's general shape, not a mechanical drawing
  if (art.approximate !== undefined) {
    out.push(`<g class="ra-approximate">${text(cx, art.height + 33.5 + below, art.approximate, 6.5, { anchor: 'middle', fill: '#444' })}</g>`);
  }
  out.push('</g>');
  return out.join('');
}

/**
 * A face's own artwork — outline, pins filled by what lands on them, corner
 * pin numbers, hand-fitted bridges — in the face's own coordinates, with no
 * designator underneath. The bench build sheet draws it large and puts its
 * numbered landings over it.
 */
export function faceArtMarkup(art: FaceArt, pins: Readonly<Record<string, PinState>>, traced: boolean, bridges: readonly FaceBridge[] = [], removed: readonly string[] = []): string {
  const out: string[] = [];
  out.push(artSvg(art, pins));
  for (const pin of art.pins) if (pin.drawn !== false) out.push(pinSvg(pin, pinFill(pins[pin.id])));
  out.push(removedSvg(art, removed));
  for (const label of art.labels) out.push(text(label.x, label.y, label.text, traced ? 10 : 6.5, { anchor: 'middle' }));
  for (const bridge of bridges) out.push(bridgeSvg(art, bridge));
  return out.join('');
}

/* ------------------------------------------------------------------ *
 * Secondary plugs, in side view
 *
 * Each traced plug says which way its business end points and where its lead
 * leaves it. On the sheet a plug always points *away* from the cable — left on
 * the P1 side, right on the far side — so the art is mirrored where it points
 * the other way (the RCA is traced pointing right). Its letters (T R S) are
 * set upright either way.
 * ------------------------------------------------------------------ */

interface Oriented {
  art: FaceArt;
  mirror: boolean;
  /** drawn at this scale (a tall stack of whips shrinks to keep the cutaway clear) */
  k: number;
  /** drawn size, pt */
  width: number;
  height: number;
  /** where the lead leaves, in the drawn (mirrored, scaled) frame */
  exit: { x: number; y: number; dir: 'left' | 'right' | 'down' };
}

function orient(art: FaceArt, side: 'a' | 'b', k = 1): Oriented {
  const geometry = art.plug ?? { tip: 'left' as const, lead: { x: art.width, y: art.height / 2, dir: 'right' as const } };
  const mirror = (side === 'a' && geometry.tip === 'right') || (side === 'b' && geometry.tip === 'left');
  const { lead } = geometry;
  const dir = !mirror || lead.dir === 'down' ? lead.dir : lead.dir === 'left' ? 'right' : 'left';
  return {
    art,
    mirror,
    k,
    width: art.width * k,
    height: art.height * k,
    exit: { x: (mirror ? art.width - lead.x : lead.x) * k, y: lead.y * k, dir },
  };
}

/** The plug's art at (x, y): its paths (a pin-tagged one in its wire's colour) and its letters. */
function plugArtSvg(plug: DrawingPlug, o: Oriented, x: number, y: number): string {
  const { art } = o;
  const out: string[] = [];
  const scale = o.k === 1 ? '' : ` scale(${n(o.k)})`;
  const flip = o.mirror ? ` scale(-1 1) translate(${n(-art.width)} 0)` : '';
  out.push(`<g class="ra-plug" data-ref="${esc(plug.port.designator)}" transform="translate(${n(x)} ${n(y)})${scale}${flip}">`);
  const outline = art.art.find((path) => path.stroke !== undefined && path.stroke !== null && path.fill === undefined);
  if (outline !== undefined) out.push(artPath(outline, { fill: '#fff', stroke: 'none' }));
  for (const path of art.art) {
    const pin = path.pin === undefined ? undefined : plug.pins[path.pin];
    out.push(pin === undefined || pin.kind === 'unused' ? artPath(path) : artPath(path, { fill: pinFill(pin) }));
  }
  out.push('</g>');
  // the letters stay upright and full size
  for (const label of art.labels) {
    out.push(text(x + (o.mirror ? art.width - label.x : label.x) * o.k, y + label.y * o.k, label.text, 10, { anchor: 'middle' }));
  }
  return out.join('');
}

/** Two parallel lines — a lead's outline — as one path, from a list of runs. */
function leadPath(runs: string[]): string {
  return `<path d="${runs.join('')}" fill="none" stroke="#000" stroke-width="1"/>`;
}

const LEAD_HALF = 7;

/** Clear air under a whip plug: its designator, and its T R S letters over the next one down. */
function plugGap(o: Oriented): number {
  return o.art.labels.length > 0 ? 34 : 24;
}

/**
 * The lowest the cutaway can end (top-left, at its smallest), plus air: a
 * stack of plugs taller than the room under it — or, on the far side, under
 * the BOM table — is drawn smaller.
 */
const CUTAWAY_FLOOR = 45 + 131 * 0.6 + 10;

function ceilingOf(side: 'a' | 'b', bomBottom: number): number {
  return side === 'a' ? CUTAWAY_FLOOR : Math.max(CUTAWAY_FLOOR, bomBottom + 10);
}

interface PlugLayout {
  svg: string;
  /** the top of everything drawn (letters included) */
  top: number;
}

/**
 * Whips: plugs on leads into their side's face, as the owner's HD15 and
 * the source device 1 sheets draw them — the plug above the face, its lead leaving the
 * plug's back and turning down into the hood, the lead length beside it.
 * Plugs on one lead (a 2×RCA whip) stack, their tails joining the lead.
 */
function whipsSvg(plugs: DrawingPlug[], side: 'a' | 'b', anchor: Placed, ceiling: number): PlugLayout {
  const out: string[] = [];
  const face = anchor.face.face;
  const faceTop = (x: number): number => anchor.y + faceEdgeTop(face, x - anchor.x);
  const dirOut = side === 'a' ? 1 : -1; // toward the cable's middle
  // plugs on one lead are one group; groups stack upward from the face
  const groups: DrawingPlug[][] = [];
  for (const plug of plugs.filter((p) => p.mounted !== true)) {
    const key = plug.port.leadSegment;
    const group = key === undefined ? undefined : groups.find((g) => g[0]?.port.leadSegment === key);
    if (group === undefined) groups.push([plug]);
    else group.push(plug);
  }
  // shrink the lot when the stack would not fit under the cutaway
  const natural = groups.flat().reduce((sum, plug) => {
    const o = orient(plug.art, side);
    return sum + o.height + plugGap(o);
  }, 0);
  const room = anchor.y - 36 - ceiling + 24;
  const k = natural <= room ? 1 : Math.max(0.7, room / natural);

  let top = Infinity;
  let floor = anchor.y - 36;
  groups.forEach((group, g) => {
    const oriented = group.map((plug) => orient(plug.art, side, k));
    const leadMm = group[0]?.port.leadMm;
    const label = leadMm === undefined ? '' : `${leadMm} MM`;
    const labelRoom = label === '' ? 0 : 6 + roomy(label, 14);
    const down = oriented.every((o) => o.exit.dir === 'down');
    // the lead column lands on the face's inner part, clear of the frame
    let column = down
      ? side === 'a'
        ? anchor.x + face.width * 0.62
        : anchor.x + face.width * 0.38
      : side === 'a'
        ? anchor.x + face.width * 0.62 + 22 + g * 22
        : anchor.x + face.width * 0.38 - 22 - g * 22;
    // a plug too wide for the room beside the frame pushes the column inward
    if (!down) {
      for (const o of oriented) {
        column =
          side === 'a' ? Math.max(column, FRAME.x + 8 + o.exit.x + 22) : Math.min(column, FRAME.right - 8 - (o.width - o.exit.x) - 22);
      }
    }
    column =
      side === 'a'
        ? Math.min(column, FRAME.right - 8 - labelRoom - LEAD_HALF)
        : Math.max(column, FRAME.x + 8 + labelRoom + LEAD_HALF);
    // stack the group's plugs upward, bottom plug first
    const placed: { plug: DrawingPlug; o: Oriented; x: number; y: number }[] = [];
    let bottom = floor;
    for (let i = group.length - 1; i >= 0; i -= 1) {
      const plug = group[i]!;
      const o = oriented[i]!;
      const y = bottom - o.height;
      const x = down ? column - o.exit.x : side === 'a' ? column - 22 - o.exit.x : column + 22 - o.exit.x;
      placed.unshift({ plug, o, x, y });
      bottom = y - plugGap(o);
    }
    const runs: string[] = [];
    if (down) {
      for (const { o, x, y } of placed) {
        const ex = x + o.exit.x;
        const ey = y + o.exit.y;
        runs.push(`M${n(ex - LEAD_HALF)} ${n(ey)}V${n(faceTop(ex - LEAD_HALF))}M${n(ex + LEAD_HALF)} ${n(ey)}V${n(faceTop(ex + LEAD_HALF))}`);
      }
    } else {
      // outer line: from the top plug's upper edge round the corner and down;
      // inner line: stepping down past each plug's tail
      const inner = column - dirOut * LEAD_HALF;
      const outer = column + dirOut * LEAD_HALF;
      placed.forEach(({ o, x, y }, j) => {
        const ex = x + o.exit.x;
        const ey = y + o.exit.y;
        if (j === 0) runs.push(`M${n(ex)} ${n(ey - LEAD_HALF)}H${n(outer)}V${n(faceTop(outer))}`);
        else runs.push(`M${n(ex)} ${n(ey - LEAD_HALF)}H${n(inner)}`);
        runs.push(`M${n(ex)} ${n(ey + LEAD_HALF)}H${n(inner)}`);
        const next = placed[j + 1];
        const to = next === undefined ? faceTop(inner) : next.y + next.o.exit.y - LEAD_HALF;
        runs.push(`M${n(inner)} ${n(ey + LEAD_HALF)}V${n(to)}`);
      });
    }
    out.push(leadPath(runs));
    for (const { plug, o, x, y } of placed) {
      out.push(plugArtSvg(plug, o, x, y));
      // the designator under the plug, towards its business end
      const tipward = side === 'a' ? 0.62 : 0.38;
      out.push(text(x + o.width * tipward, y + o.height + 15, plug.port.designator, 14, { mono: true, anchor: 'middle' }));
      top = Math.min(top, y - (o.art.labels.length > 0 ? 12 : 2));
    }
    const first = placed[0];
    if (first !== undefined && label !== '') {
      const ex = down ? first.x + first.o.exit.x : column;
      const ly = down ? (first.y + first.o.exit.y + faceTop(ex)) / 2 + 5 : first.y + first.o.exit.y + 5;
      out.push(text(ex + dirOut * (LEAD_HALF + 6), ly, label, 14, { anchor: side === 'a' ? 'start' : 'end' }));
    }
    const highest = placed[0];
    if (highest !== undefined) floor = highest.y - plugGap(highest.o) - 8;
  });
  // jacks in the hood (the light-gun leg): end-on, sitting on the face's shoulder
  plugs
    .filter((p) => p.mounted === true)
    .forEach((plug, i) => {
      const art = plug.art;
      const cx = side === 'a' ? anchor.x + face.width * 0.82 - i * (art.width + 30) : anchor.x + face.width * 0.18 + i * (art.width + 30);
      const x = cx - art.width / 2;
      const y = faceTop(cx) - art.height - 4;
      const g: string[] = [`<g class="ra-jack" data-ref="${esc(plug.port.designator)}" transform="translate(${n(x)} ${n(y)})">`];
      for (const path of art.art) g.push(artPath(path));
      for (const pin of art.pins) g.push(pinSvg(pin, pinFill(plug.pins[pin.id])));
      g.push('</g>');
      out.push(g.join(''));
      const tx = side === 'a' ? x + art.width + 4 : x - 4;
      const anchorText = side === 'a' ? 'start' : 'end';
      out.push(text(tx, y + art.height / 2 + 2, plug.port.designator, 14, { mono: true, anchor: anchorText }));
      out.push(text(tx, y + art.height / 2 + 12, 'Board-Mounted Jack', 8, { anchor: anchorText }));
      top = Math.min(top, y);
    });
  return { svg: `<g class="ra-lead">${out.join('')}</g>`, top };
}

/** The overmold box of a breakout, as the owner's BNC sheets place it (side b; mirrored for a). */
const BREAKOUT = { right: 590, width: 110, half: 21, stub: 36 };

function mirrorX(x: number, side: 'a' | 'b'): number {
  return side === 'b' ? x : FRAME.x + FRAME.right - x;
}

/**
 * A breakout end (the owner's HD15/SCART to BNC sheets): the trunk runs into
 * an overmold — "Overmold Breakout", with the embedded jack drawn in it — a
 * short broken-off lead leaves it, and the plugs stand in a row beside it,
 * each numbered, with the lead length to each written under them.
 */
function breakoutSvg(breakout: Breakout, side: 'a' | 'b', ceiling: number): { svg: string; inner: number; top: number; bottom: number } {
  const out: string[] = [];
  const outerEdge = mirrorX(BREAKOUT.right, side);
  const innerEdge = mirrorX(BREAKOUT.right - BREAKOUT.width, side);
  const dir = side === 'b' ? 1 : -1; // away from the cable's middle
  const boxX = Math.min(outerEdge, innerEdge);
  const top = CABLE_Y - BREAKOUT.half;
  out.push(`<rect class="ra-overmold" x="${n(boxX)}" y="${n(top)}" width="${BREAKOUT.width}" height="${BREAKOUT.half * 2}" fill="#fff" stroke="#000" stroke-width="1"/>`);
  const mid = boxX + BREAKOUT.width / 2;
  const kind = breakout.overmold ? 'Overmold Breakout' : 'Breakout';
  if (breakout.jack === undefined) {
    out.push(text(mid, top - 5, kind, 9.6, { anchor: 'middle' }));
  } else {
    out.push(text(mid, top - 14.6, kind, 9.6, { anchor: 'middle' }));
    out.push(text(mid, top - 5, `With Embedded ${breakout.jack.label} Jack`, 9.6, { anchor: 'middle' }));
    const jx = mid + dir * 20;
    out.push(`<circle cx="${n(jx)}" cy="${n(top + 13)}" r="9.7" fill="#fff" stroke="#000" stroke-width="1"/>`);
    if (breakout.jack.designator !== undefined) out.push(text(jx, top + 37, breakout.jack.designator, 14, { mono: true, anchor: 'middle' }));
  }
  // the lead leaving the far end, broken off
  const s0 = outerEdge;
  const s1 = outerEdge + dir * BREAKOUT.stub;
  const h = LEAD_HALF;
  out.push(
    `<path d="M${n(s0)} ${n(CABLE_Y - h)}H${n(s1)}C${n(s1 + dir * 3)} ${n(CABLE_Y - h + 3)} ${n(s1 - dir * 3)} ${n(CABLE_Y + h - 3)} ${n(s1)} ${n(CABLE_Y + h)}H${n(s0)}" fill="none" stroke="#000" stroke-width="1"/>`,
  );
  // the plugs: standing in a row (BNC), or stacked (plugs drawn lying down)
  let highest = top - (breakout.jack === undefined ? 14 : 24);
  const plugs = breakout.plugs;
  const upright = plugs.every((p) => p.art.plug?.tip === 'up');
  const noun = shortName(plugs[0]?.art.material ?? '');
  const caption = `${breakout.leadMm === undefined ? '' : `${breakout.leadMm} mm `}Breakout To Each ${noun}`.trim();
  if (upright) {
    const width = Math.max(...plugs.map((p) => p.art.width));
    const room = Math.abs(mirrorX(FRAME.right - 8, side) - (s1 + dir * 8));
    const pitch = plugs.length <= 1 ? 0 : Math.min(36, (room - width) / (plugs.length - 1));
    const rowWidth = (plugs.length - 1) * pitch + width;
    const start = side === 'b' ? Math.min(s1 + 8, FRAME.right - 8 - rowWidth) : Math.max(s1 - 8 - rowWidth, FRAME.x + 8);
    plugs.forEach((plug, i) => {
      const o = orient(plug.art, side);
      const x = start + i * pitch + (width - o.art.width) / 2;
      const y = CABLE_Y - 30 - o.art.height;
      out.push(plugArtSvg(plug, o, x, y));
      out.push(text(x + o.art.width / 2, CABLE_Y - 10.5, plug.port.designator, 14, { mono: true, anchor: 'middle' }));
      highest = Math.min(highest, y);
    });
    out.push(text(side === 'b' ? start : start + rowWidth, CABLE_Y + 9, caption, 9.6, { anchor: side === 'b' ? 'start' : 'end' }));
    // premade molded plugs, fitted by the contract manufacturer
    if (plugs.length > 0 && plugs.every((p) => p.port.molded === true)) {
      out.push(text(side === 'b' ? start : start + rowWidth, CABLE_Y + 20.5, spell`Molded ${noun}s, CM Installed`, 9.6, { anchor: side === 'b' ? 'start' : 'end' }));
    }
  } else {
    // stacked at the sheet's edge, as the owner's S-Video sheets stack RCAs;
    // smaller when the stack would run up into what is above
    const natural = plugs.reduce((sum, plug) => sum + plug.art.height + 18, 0);
    const k = Math.min(1, Math.max(0.5, (CABLE_Y - 18 - ceiling) / natural));
    let bottom = CABLE_Y - 18;
    [...plugs].reverse().forEach((plug) => {
      const o = orient(plug.art, side, k);
      const x = side === 'b' ? FRAME.right - 8 - o.width : FRAME.x + 8;
      const y = bottom - o.height;
      out.push(plugArtSvg(plug, o, x, y));
      out.push(text(side === 'b' ? x + o.width - 14 : x + 14, y + o.height + 13, plug.port.designator, 14, { mono: true, anchor: 'middle' }));
      bottom = y - 18;
      highest = Math.min(highest, y);
    });
    out.push(text(side === 'b' ? s1 + 8 : s1 - 8, CABLE_Y + 22, caption, 9.6, { anchor: side === 'b' ? 'start' : 'end' }));
    if (plugs.length > 0 && plugs.every((p) => p.port.molded === true)) {
      out.push(text(side === 'b' ? s1 + 8 : s1 - 8, CABLE_Y + 33.5, spell`Molded ${noun}s, CM Installed`, 9.6, { anchor: side === 'b' ? 'start' : 'end' }));
    }
  }
  return { svg: `<g class="ra-breakout">${out.join('')}</g>`, inner: innerEdge, top: highest, bottom: CABLE_Y + BREAKOUT.half + 28 };
}

/** "Male BNC" → "BNC", "Male 3.5 MM TRS, 90°" → "3.5 MM TRS" */
function shortName(material: string): string {
  return material.replace(/^(Male|Female)\s+/i, '').replace(/,.*$/, '');
}

/** Top of the stacked length callouts over the cable (their cap height included). */
function lengthsTop(drawing: Drawing): number {
  return CABLE_Y - CABLE_HALF - 6.7 - Math.max(0, drawing.lengths.length - 1) * 16.8 - 11;
}

/** Where a stripped end's break sits, as on the owner's Stripped sheets. */
const STRIP_A = 176;
const STRIP_B = 616;

/**
 * The break symbol for a cable supplied stripped: a leaf-shaped loop at the
 * top and an S-curve down to the bottom line, with "Stripped / Per Photo"
 * beside it (`dir` 1 for the left end, -1 for the right).
 */
function strippedEnd(x0: number, dir: 1 | -1): string {
  const top = CABLE_Y - CABLE_HALF;
  const bottom = CABLE_Y + CABLE_HALF;
  const x = (dx: number): number => x0 - dir * dx;
  const d = [
    `M${n(x0)} ${n(top)}C${n(x(6))} ${n(top + 5)} ${n(x(6))} ${n(top + 12)} ${n(x(3))} ${n(top + 16)}`,
    `M${n(x0)} ${n(top)}C${n(x(-3))} ${n(top + 5)} ${n(x(-3))} ${n(top + 10)} ${n(x(3))} ${n(top + 16)}`,
    `C${n(x(7))} ${n(top + 20)} ${n(x(6))} ${n(top + 26)} ${n(x0)} ${n(bottom)}`,
  ].join('');
  const tx = x0 - dir * 15;
  const anchor = dir === 1 ? 'end' : 'start';
  return (
    `<path class="ra-stripped" d="${d}" fill="none" stroke="#000" stroke-width="1"/>` +
    text(tx, CABLE_Y - 0.1, 'Stripped', 10, { anchor }) +
    text(tx, CABLE_Y + 11.9, 'Per Photo', 10, { anchor })
  );
}

/**
 * The cable between the two faces. `bare`: the faces only, for an assembly illustration drawn in
 * the cable's place — the room the cable, its lengths, breakouts and whips would take is still
 * reserved (`lowest`, `highest`, `top`), and `x0`/`x1` say where the illustration's band runs.
 */
function cableAndFaces(drawing: Drawing, bomBottom: number, bare = false): { svg: string; lowest: number; highest: number; top: number; x0: number; x1: number } {
  const all: string[] = [];
  // bare: what the illustration draws instead is measured but not drawn
  const out = { push: (...items: string[]): void => void (bare ? undefined : all.push(...items)) };
  const faces: string[] = [];
  const a = drawing.faces.a === undefined ? undefined : placeFace(drawing.faces.a, 'a');
  const b = drawing.faces.b === undefined ? undefined : placeFace(drawing.faces.b, 'b');
  const breakA = drawing.breakouts.a === undefined ? undefined : breakoutSvg(drawing.breakouts.a, 'a', ceilingOf('a', bomBottom));
  const breakB = drawing.breakouts.b === undefined ? undefined : breakoutSvg(drawing.breakouts.b, 'b', ceilingOf('b', bomBottom));
  // each outline line stops where it meets the face's own edge, as on the
  // owner's sheets — never at the face's centre
  // …and clear of a pin number standing beside the face at that height (a SCART's row-end "20")
  // (a number inside the outline, past the edge the line stops at, is no matter)
  const clearOf = (p: Placed, y: number, side: 'left' | 'right'): number[] => {
    const edge = faceEdgeX(p.face.face, y - p.y, side);
    return p.face.face.labels
      .filter((l) => y - p.y >= l.y - 9 && y - p.y <= l.y + 2.5)
      .filter((l) => (side === 'right' ? l.x + roomy(l.text, 10) / 2 > edge : l.x - roomy(l.text, 10) / 2 < edge))
      .map((l) => p.x + l.x + (side === 'right' ? 1 : -1) * (roomy(l.text, 10) / 2 + 3));
  };
  const startAt = (y: number): number =>
    a === undefined ? (breakA?.inner ?? (drawing.stripped.a ? STRIP_A : 60)) : Math.max(a.x + faceEdgeX(a.face.face, y - a.y, 'right'), ...clearOf(a, y, 'right'));
  const endAt = (y: number): number =>
    b === undefined ? (breakB?.inner ?? (drawing.stripped.b ? STRIP_B : 732)) : Math.min(b.x + faceEdgeX(b.face.face, y - b.y, 'left'), ...clearOf(b, y, 'left'));
  if (drawing.stripped.a) out.push(strippedEnd(STRIP_A, 1));
  if (drawing.stripped.b) out.push(strippedEnd(STRIP_B, -1));
  for (const y of [CABLE_Y - CABLE_HALF, CABLE_Y + CABLE_HALF]) out.push(line(startAt(y), y, endAt(y), y, 1));
  const startX = startAt(CABLE_Y);
  const endX = endAt(CABLE_Y);
  // an end landing on board pads names the board; only a truly open end reads NC
  if (a === undefined && breakA === undefined && !drawing.stripped.a) out.push(text(52, CABLE_Y + 4, drawing.boardEnds.a ?? 'NC', 10, { anchor: 'end' }));
  if (b === undefined && breakB === undefined && !drawing.stripped.b) out.push(text(740, CABLE_Y + 4, drawing.boardEnds.b ?? 'NC', 10));
  if (breakA !== undefined) out.push(breakA.svg);
  if (breakB !== undefined) out.push(breakB.svg);

  // length callouts, stacked so the last one sits just above the cable
  const lengths = drawing.lengths.map((v) =>
    v.suffix === ''
      ? `${v.mm} MM`
      : `${v.suffix} = ${v.overallMm === undefined ? `${v.mm} MM` : `${v.mm} (${v.overallMm} MM Overall)`}`,
  );
  const leftEdge = a === undefined ? startX : a.x + a.face.face.width;
  const rightEdge = b === undefined ? endX : b.x;
  const widest = Math.max(0, ...lengths.map((l) => plexMeasure(l, 14, false, 'mono')));
  const lx = (leftEdge + rightEdge) / 2 - widest / 2;
  lengths.forEach((l, i) => out.push(text(lx, CABLE_Y - CABLE_HALF - 6.7 - (lengths.length - 1 - i) * 16.8, l, 14, { mono: true })));

  const lowest = Math.max(
    a === undefined ? 0 : a.y + a.face.face.height + faceFooter(a.face),
    b === undefined ? 0 : b.y + b.face.face.height + faceFooter(b.face),
    breakA?.bottom ?? 0,
    breakB?.bottom ?? 0,
  );
  // plugs on leads first, so the lead runs in under the face outline
  const tops: number[] = [breakA?.top ?? Infinity, breakB?.top ?? Infinity];
  for (const side of ['a', 'b'] as const) {
    const anchor = side === 'a' ? a : b;
    const plugs = drawing.plugs.filter((plug) => plug.port.side === side);
    if (anchor === undefined || plugs.length === 0) continue;
    const layout = whipsSvg(plugs, side, anchor, ceilingOf(side, bomBottom));
    out.push(layout.svg);
    tops.push(layout.top);
  }
  if (a !== undefined) faces.push(faceSvg(a));
  if (b !== undefined) faces.push(faceSvg(b));
  // the top of the tallest thing drawn above the cable (a plug on its lead,
  // with its T R S letters), so the cutaway can keep clear of it
  const highest = Math.min(...tops);
  // the top of everything in this group: plugs, the length callouts, each face and the numbers over it
  const faceTop = (p: Placed | undefined): number => (p === undefined ? Infinity : p.y + faceTopOf(p.face) - 2);
  const top = Math.min(highest, drawing.lengths.length > 0 ? lengthsTop(drawing) : Infinity, faceTop(a), faceTop(b), CABLE_Y - CABLE_HALF - 4);
  return {
    svg: `<g class="ra-cable">${all.join('')}${faces.join('')}</g>`,
    lowest,
    highest,
    top,
    x0: a === undefined ? FRAME.x + 4 : startX + 6,
    x1: b === undefined ? FRAME.right - 4 : endX - 6,
  };
}

/**
 * A design with no cable segment: no cable body, no NC ends — a plain statement where the cable
 * would be, its connectors' solder sides either side of it (P1 left, the next right), and the
 * joints listed under it (`connectionsTable`).
 */
function noCable(drawing: Drawing): { svg: string; lowest: number; highest: number; top: number } {
  const x = (60 + 732) / 2;
  const a = drawing.faces.a === undefined ? undefined : placeFace(drawing.faces.a, 'a');
  const b = drawing.faces.b === undefined ? undefined : placeFace(drawing.faces.b, 'b');
  const svg = [
    text(x, CABLE_Y - 2, 'NO CABLE SEGMENT', 14, { anchor: 'middle', mono: true, bold: true }),
    text(x, CABLE_Y + 13, 'The parts are joined directly; each joint is listed below.', 9, { anchor: 'middle' }),
    ...(a === undefined ? [] : [faceSvg(a)]),
    ...(b === undefined ? [] : [faceSvg(b)]),
  ].join('');
  const bottomOf = (p: Placed | undefined): number => (p === undefined ? 0 : p.y + p.face.face.height + faceFooter(p.face));
  const topOf = (p: Placed | undefined): number => (p === undefined ? Infinity : p.y + faceTopOf(p.face) - 2);
  return { svg: `<g class="ra-cable ra-no-cable">${svg}</g>`, lowest: Math.max(CABLE_Y + 16, bottomOf(a), bottomOf(b)), highest: Infinity, top: Math.min(CABLE_Y - 16, topOf(a), topOf(b)) };
}

/** The joints of a design with no cable segment: each part pin, a solid line, everything joined to it (the joint's note over the line). */
function connectionsTable(connections: readonly Connection[], top: number, limit: number): string {
  const out: string[] = [];
  const left = Math.max(0, ...connections.map((c) => plexMeasure(c.from, 10, false, 'mono')));
  const leftEnd = Math.min(FRAME.x + 8 + left, 240);
  const lineStart = leftEnd + 8;
  const lineEnd = lineStart + 110;
  const rightX = lineEnd + 12;
  const pitch = connections.length <= 1 ? ROW_PITCH : Math.max(LEAD_MIN_PITCH, Math.min(ROW_PITCH, (LEAD_ROWS_BOTTOM - top) / (connections.length - 1)));
  connections.forEach((c, i) => {
    const y = top + i * pitch;
    out.push(text(leftEnd, y + 3.4, c.from, 10, { anchor: 'end', fit: leftEnd - FRAME.x - 6, mono: true }));
    out.push(line(lineStart, y, lineEnd, y, 1));
    if (c.note !== undefined) out.push(text((lineStart + lineEnd) / 2, y - 4.3, c.note, 8, { anchor: 'middle', fit: lineEnd - lineStart }));
    out.push(text(rightX, y + 3.4, c.to.join(', '), 10, { fit: Math.max(40, limit - rightX), mono: true }));
  });
  return `<g class="ra-wires ra-connections">${out.join('')}</g>`;
}

/* ------------------------------------------------------------------ *
 * Wire table and remarks
 * ------------------------------------------------------------------ */

const ROWS_TOP = 380.8;
const ROWS_BOTTOM = 497;
const ROW_PITCH = 16.5;
/**
 * A sheet with separate leads never packs its rows so tight that a conductor's name sits on the line
 * above it: the name's cap height and the line's stroke need this much, pt; and it may run on to just
 * above the title block.
 */
const LEAD_MIN_PITCH = 12.5;
const LEAD_ROWS_BOTTOM = TB.top - 8;

/** The wire table's height in lines: the trunk's rows, or the leads' table beside it (a heading and the rows of each lead) when that is taller. */
function tableLines(drawing: Drawing): number {
  return Math.max(drawing.rows.length, (drawing.leads ?? []).reduce((sum, lead) => sum + 1 + lead.rows.length, 0));
}

/** The wire table's columns: left endpoints right-aligned at `leftEnd`, the line, right endpoints from `rightX`. */
interface WireColumns {
  leftEnd: number;
  lineStart: number;
  lineEnd: number;
  rightX: number;
  rightEnd: number;
}

const MIN_LINE = 180;

/** The endpoints' widest text on each side, pt. */
function endpointWidths(drawing: Drawing, cap = Infinity): { left: number; right: number } {
  const { left, right } = rowWidths(drawing.rows);
  return { left: Math.min(cap, left), right: Math.min(cap, right) };
}

/** Today's sheet: the widest an endpoint column of the pin map is, pt; a longer endpoint (two plugs on one row) is set smaller to fit. */
const ENDPOINT_MAX = 170;

function rowWidths(rows: readonly WireRow[]): { left: number; right: number } {
  return {
    left: Math.max(0, ...rows.map((row) => roomy(row.left, 10, false, 'mono'))),
    right: Math.max(0, ...rows.map((row) => roomy(row.right, 10, false, 'mono'))),
  };
}

/** A separate lead's heading in the wire table: "W2 · 2C LEAD, 500 MM" (its BOM line's words). */
function leadHeading(lead: LeadTable): string {
  return `${lead.segment.toUpperCase()} · ${lead.material}`;
}

/** The separate leads' own small table beside the trunk's: its line, the gap before it. */
const LEAD_LINE = 70;
const LEAD_GAP = 18;

/** How wide the separate leads' table is (endpoints, line, endpoints; at least its headings), pt; 0 without leads. */
function leadBlockWidth(drawing: Drawing): number {
  const leads = drawing.leads ?? [];
  if (leads.length === 0) return 0;
  const { left, right } = rowWidths(leads.flatMap((lead) => lead.rows));
  const heading = Math.max(...leads.map((lead) => roomy(leadHeading(lead), 8, true)));
  return Math.max(left + 8 + LEAD_LINE + 12 + right, heading);
}

/**
 * Where the wire table's columns go when it has to end by `limit`: the hand-drawn place (labels to
 * 198, line 206 → 516, far labels from 528) when that fits; else the line shortens, and only then
 * does the whole table move left — every endpoint keeps its full size.
 */
function wireColumns(drawing: Drawing, limit: number): WireColumns {
  const { left, right } = endpointWidths(drawing);
  let lineStart = 206;
  let lineEnd = Math.min(516, limit - 12 - right);
  if (lineEnd - lineStart < MIN_LINE) {
    lineStart = Math.max(FRAME.x + 8 + left + 8, limit - 12 - right - MIN_LINE);
    lineEnd = Math.max(lineStart + MIN_LINE, limit - 12 - right);
    lineStart = Math.min(206, lineStart);
  }
  return { leftEnd: lineStart - 8, lineStart, lineEnd, rightX: lineEnd + 12, rightEnd: lineEnd + 12 + right };
}

/** The narrowest the wire table can be, pt from the frame's left edge to its right end (the leads' table beside it included). */
function wireTableMinRight(drawing: Drawing): number {
  const { left, right } = endpointWidths(drawing);
  const block = leadBlockWidth(drawing);
  return FRAME.x + 8 + left + 8 + MIN_LINE + 12 + right + (block === 0 ? 0 : LEAD_GAP + block);
}

/**
 * The wire table: one row per conductor, its endpoint on each side and its colour over a line of
 * its type, ending short of the remarks column (`limit`).
 */
function wireTable(drawing: Drawing, top: number, limit: number): string {
  const out: string[] = [];
  const leads = drawing.leads ?? [];
  const count = tableLines(drawing);
  const start = top;
  const pitch =
    count <= 1
      ? ROW_PITCH
      : leads.length === 0
        ? Math.min(ROW_PITCH, (ROWS_BOTTOM - start) / (count - 1))
        : Math.max(LEAD_MIN_PITCH, Math.min(ROW_PITCH, (LEAD_ROWS_BOTTOM - start) / (count - 1)));
  // separate leads get a small table of their own at the right, the trunk's ends short of it
  const block = leadBlockWidth(drawing);
  const trunkLimit = block === 0 ? limit : limit - block - LEAD_GAP;
  const c = wireColumns(drawing, trunkLimit);
  const rowSvg = (row: WireRow, y: number, cols: WireColumns, end: number): void => {
    // an end landing on a pin or part the design does not have is printed in the error colour
    const flag = (side: 'left' | 'right') => (row.errors?.includes(side) === true ? { fill: ERROR_FILL, bold: true } : {});
    out.push(text(cols.leftEnd, y + 3.4, row.left, 10, { anchor: 'end', fit: cols.leftEnd - FRAME.x - 6, mono: true, ...flag('left') }));
    out.push(line(cols.lineStart, y, cols.lineEnd, y, 1, ` stroke-dasharray="${DASH[row.line]}"`));
    out.push(text((cols.lineStart + cols.lineEnd) / 2, y - 4.3, row.name, 8, { anchor: 'middle' }));
    out.push(text(cols.rightX, y + 3.4, row.right, 10, { fit: Math.max(40, end - cols.rightX), mono: true, ...flag('right') }));
  };
  drawing.rows.forEach((row, i) => rowSvg(row, start + i * pitch, c, trunkLimit));
  out.push(...pairMarks(drawing.rows, (i) => start + i * pitch, c.lineStart));
  if (leads.length > 0) {
    const { left } = rowWidths(leads.flatMap((lead) => lead.rows));
    const x0 = limit - block;
    const lineStart = x0 + left + 8;
    const cols: WireColumns = { leftEnd: lineStart - 8, lineStart, lineEnd: lineStart + LEAD_LINE, rightX: lineStart + LEAD_LINE + 12, rightEnd: limit };
    let at = 0;
    for (const lead of leads) {
      // the heading on the first line, the rows under it, at the trunk's pitch
      out.push(`<g class="ra-lead-rows" data-segment="${esc(lead.segment)}">`);
      out.push(text(x0, start + at * pitch + 3, leadHeading(lead), 8, { bold: true, fit: block }));
      at += 1;
      const firstRow = at;
      for (const row of lead.rows) {
        rowSvg(row, start + at * pitch, cols, limit);
        at += 1;
      }
      out.push(...pairMarks(lead.rows, (i) => start + (firstRow + i) * pitch, cols.lineStart));
      out.push('</g>');
    }
  }
  return `<g class="ra-wires">${out.join('')}</g>`;
}

interface RemarkLine {
  number?: string;
  text?: string;
  sample?: WireRow['line'];
  /** a caveat (or its heading): set in the error colour */
  caveat?: boolean;
  heading?: boolean;
}

/** The colour of what the sheet flags: an error endpoint, the caveats under the remarks. */
const ERROR_FILL = '#c00000';

/** Where the remarks go: their own column at the right, under everything above it, never over a face. */
export interface RemarksLayout {
  svg: string;
  /** the column's left edge (the wire table ends short of it) */
  x: number;
  top: number;
  bottom: number;
  size: number;
  /** everything fitted at a readable size */
  fits: boolean;
}

/**
 * Lay the remarks out in a column of their own: from just under whatever is drawn above (the far
 * face and its caption: `top`) down to the title block, set at 8.1 pt. When they do not fit, the
 * column widens leftward (the wire table's line shortens to make room) and only then is set a
 * little smaller — never overlapping the face, never squeezed into a single line.
 */
function remarksLayout(drawing: Drawing, top: number): RemarksLayout {
  const bottom = TB.top - 4;
  const fitWith = (x: number, size: number): { lines: RemarkLine[]; lead: number; height: number } => {
    const lead = size * 1.19;
    const indent = x + size * 2.2;
    const width = FRAME.right - indent - 4;
    const lines: RemarkLine[] = [];
    drawing.remarks.forEach((remark, i) => {
      wrap(remark.text, size, width).forEach((t, j) => lines.push({ ...(j === 0 ? { number: `${i + 1}.` } : {}), text: t }));
      if (remark.line !== undefined) lines.push({ text: 'Line Type:', sample: remark.line });
    });
    // what the sheet could not show, and the design's own connectivity problems: under the remarks,
    // in the error colour, so nobody releases a sheet without seeing them
    if (drawing.caveats.length > 0) {
      lines.push({ number: 'CHECK:', caveat: true, heading: true });
      for (const caveat of drawing.caveats) {
        wrap(caveat, size, width).forEach((t, j) => lines.push({ ...(j === 0 ? { number: '!' } : {}), text: t, caveat: true }));
      }
    }
    return { lines, lead, height: (lines.length + 1) * lead + 2 };
  };
  // the hand-drawn column first; wider ones as far left as the wire table can give way
  const floor = wireTableMinRight(drawing) + 10;
  const columns = [633.1, 605, 575, 545, 515, 485, 455, 425].filter((x, i) => i === 0 || x >= floor);
  // the hand-drawn 8.1 pt first; smaller before anything is left off
  const sizes = [8.1, 7.5, 7, 6.5, 6];
  let chosen: { x: number; size: number; fit: ReturnType<typeof fitWith> } | undefined;
  search: for (const size of sizes) {
    for (const x of columns) {
      const fit = fitWith(x, size);
      if (fit.height <= bottom - top) {
        chosen = { x, size, fit };
        break search;
      }
    }
  }
  const fits = chosen !== undefined;
  if (chosen === undefined) {
    // still too tall at the smallest size in the widest column: remarks lines that would run into the
    // title block are left off (then CHECK lines, only if those alone do not fit), and the last line
    // says so (the caveats are in full in the document manifest) — never over the title block
    const x = columns[columns.length - 1]!;
    const size = sizes[sizes.length - 1]!;
    const full = fitWith(x, size);
    const room = Math.max(1, Math.floor((bottom - top - 2) / full.lead) - 1);
    // the CHECK block is kept before the remarks: a sheet must never hide what is wrong with it
    const budget = Math.max(0, room - 1);
    const check = full.lines.filter((l) => l.caveat === true);
    const notes = full.lines.filter((l) => l.caveat !== true);
    const takeCheck = Math.min(check.length, budget);
    const kept = [...notes.slice(0, budget - takeCheck), ...check.slice(0, takeCheck)];
    const lostNotes = notes.length - (budget - takeCheck);
    const lostCheck = check.length - takeCheck;
    const lost = [
      ...(lostNotes > 0 ? [`${lostNotes} remark ${lostNotes === 1 ? 'line' : 'lines'}`] : []),
      ...(lostCheck > 0 ? [`${lostCheck} CHECK ${lostCheck === 1 ? 'line' : 'lines'} (all caveats: the document manifest)`] : []),
    ];
    kept.push({ number: '…', text: `Not shown, no room on the sheet: ${lost.join(' and ')}.`, caveat: true });
    chosen = { x, size, fit: { lines: kept, lead: full.lead, height: (kept.length + 1) * full.lead + 2 } };
  }
  const { x, size, fit } = chosen;
  const indent = x + size * 2.2;
  // bottom-aligned on the title block, as the hand-drawn sheets set them
  const first = bottom - fit.height + fit.lead;
  const out: string[] = [text(x, first, 'REMARKS:', size)];
  fit.lines.forEach((l, i) => {
    const y = first + (i + 1) * fit.lead;
    const flagged = l.caveat === true ? { fill: ERROR_FILL, ...(l.heading === true ? { bold: true } : {}) } : {};
    if (l.number !== undefined) out.push(text(x, y, l.number, size, flagged));
    if (l.text !== undefined) out.push(text(indent, y, l.text, size, flagged));
    if (l.sample !== undefined) {
      const sx = indent + roomy('Line Type: ', size);
      out.push(line(sx, y - 2.6, FRAME.right - 12, y - 2.6, 1, ` stroke-dasharray="${DASH[l.sample]}"`));
    }
  });
  return { svg: `<g class="ra-remarks"${drawing.caveats.length === 0 ? '' : ` data-caveats="${drawing.caveats.length}"`}>${out.join('')}</g>`, x, top: first - size, bottom: first + fit.lines.length * fit.lead, size, fits };
}

/* ------------------------------------------------------------------ *
 * The sheet
 * ------------------------------------------------------------------ */

export interface DrawingSvgOptions {
  /** a product photo for the top-left, as a data URI (png/jpeg) */
  photo?: string;
  /** the paper (default: the organisation's, else A4); the sheet is landscape */
  paper?: PaperId;
  /** the title-block layout (default: the studio block when switched on, else the organisation's standard, else the paper's convention) */
  titleBlock?: TitleBlockLayoutId;
  /** `RELEASED`, `UNRELEASED`, … (the title block's state, and the corner stamp) */
  state?: string;
  /** who checked it (the approver, when approvals are on) */
  checked?: string;
  /** the issuing organisation, when it is not the registered one */
  org?: string;
  /** the revision table: oldest first */
  revisions?: readonly RevisionRow[];
  /** the SHEET cell (default `1 of 1`) */
  sheet?: string;
  /**
   * Draw the assembly illustration in the cable's place (`assembly.ts` `assemblyInBand`): given
   * the band, its markup (axis at y 0, left edge at x 0), or `undefined` when it does not fit.
   */
  illustrate?: (band: { width: number; up: number; down: number; obstacles: { x1: number; x2: number; y: number }[]; floors: { x1: number; x2: number; y: number }[] }) => string | undefined;
}

function cutaway(drawing: Drawing, bomBottom: number, hasPhoto: boolean, floor: number): { svg: string; bottom: number; marking: boolean; x: number; right: number } {
  if (drawing.trunkWire === undefined) return { svg: '', bottom: 0, marking: false, x: 0, right: 0 };
  const art = cutawayFor(drawing.trunkWire, drawing.cutawayStyle);
  // where the sheets put it: right of the photo, under a short BOM — or top
  // left when there is no photo and the BOM runs long (the HD15/BNC sheets)
  const [x, y] = !hasPhoto && bomBottom > 91 ? [20, 45] : [240, Math.max(95, bomBottom + 4)];
  // shrink it when it would run in under the BOM table
  const overlapsBom = y < bomBottom;
  const room = BOM_COLS[0]! - 10 - x;
  // never run down into the length callouts over the cable
  const byWidth = overlapsBom && art.width > room ? room / art.width : 1;
  const byHeight = floor - y < art.height ? Math.max(0.6, (floor - y) / art.height) : 1;
  const scale = Math.min(byWidth, byHeight);
  const svg = (
    `<clipPath id="ra-cutaway-clip"><rect width="${n(art.width)}" height="${n(art.height)}"/></clipPath>` +
    `<g class="ra-cutaway" data-source="${art.source}" transform="translate(${n(x)} ${n(y)})${scale === 1 ? '' : ` scale(${Math.round(scale * 1000) / 1000})`}" clip-path="url(#ra-cutaway-clip)">${art.body}</g>`
  );
  return { svg, bottom: y + art.height * scale, marking: art.source === 'drawn', x, right: x + art.width * scale };
}

/** The composition's own size on its grid, pt. */
const COMPOSITION = { width: FRAME.right - FRAME.x, height: TB.top - FRAME.y };

/** The title block's facts for a drawing: the drawing sidecar's, the sheet's state, the registered wording. */
function frameFor(drawing: Drawing, options: DrawingSvgOptions): Parameters<typeof frameSpecFor>[0] {
  const registered = registeredTitleBlock();
  const designer = drawing.designer === '' ? (registered.designer ?? '') : drawing.designer;
  const notes = registered.notes ?? ['ALL DIMENSIONS ARE', 'IN MM UNLESS', 'OTHERWISE SPECIFIED'];
  const extras: FrameExtras = {
    material: drawing.material === '' ? 'See BOM' : drawing.material,
    notes: [...notes, ...(registered.rights === undefined ? [] : [registered.rights])],
    // the studio block prints the units note on its own, and the rights line in a cell of its own
    units: notes,
    tolerances: registered.tolerances ?? [
      ['x.xx', '± 0.1'],
      ['x.xxx', '± 0.03'],
      ['x.xxx', '± 0.005'],
      ['FRACTIONAL', '± 1/16'],
      ['ANGLE', '± 1°'],
    ],
  };
  return {
    kind: 'Drawing',
    title: drawing.title,
    orientation: 'landscape',
    ...(options.paper === undefined ? {} : { paper: options.paper }),
    ...(options.titleBlock === undefined ? {} : { standard: options.titleBlock }),
    ...(options.org === undefined ? {} : { org: options.org }),
    pn: drawing.partNumber,
    rev: drawing.revision,
    ...(options.state === undefined ? {} : { state: options.state }),
    drawn: designer,
    ...(options.checked === undefined ? {} : { checked: options.checked }),
    date: drawing.date,
    sheet: options.sheet ?? '1 of 1',
    ...(options.revisions === undefined || options.revisions.length === 0 ? {} : { revisions: options.revisions }),
    extras,
    // bands 8: a long title fitted for any face of its stack (`stackWidth`)
    ...((drawing.bands ?? 0) >= 8 ? { titleFit: 'stack' as const } : {}),
  };
}

export function drawingToSvg(drawing: Drawing, options: DrawingSvgOptions = {}): string {
  return sheetOne(drawing, options)?.svg ?? sheetOne(drawing, { ...options, illustrate: undefined })!.svg;
}

/**
 * The first sheet; with `illustrate`, the assembly illustration in the cable's place, or
 * `undefined` when it does not fit there.
 */
export function sheetOne(drawing: Drawing, options: DrawingSvgOptions = {}): { svg: string } | undefined {
  const bom = bomTable(drawing);
  const banded = options.illustrate !== undefined && drawing.connections === undefined;
  const cable = drawing.connections === undefined ? cableAndFaces(drawing, bom.bottom, banded) : { ...noCable(drawing), x0: 0, x1: 0 };
  // separate leads lengthen the wire table: what the cable group must rise (the cutaway smaller to
  // let it) for every row to keep its full pitch above the title block
  const need =
    drawing.leads === undefined
      ? 0
      : Math.max(0, Math.max(ROWS_TOP, cable.lowest) - (LEAD_ROWS_BOTTOM - (tableLines(drawing) - 1) * ROW_PITCH));
  const floor = Math.min(lengthsTop(drawing), cable.highest) - 4;
  // the cutaway ends high enough for the cable group to rise by `need` and keep its 12 pt of air
  const cut = cutaway(drawing, bom.bottom, options.photo !== undefined, need === 0 ? floor : Math.min(floor, cable.top - 12) - need);
  // the cable, its faces and their plugs move up into any air left under the cutaway, the photo
  // and the BOM table, so the wire table and the remarks below them get the room
  const above = Math.max(cut.bottom, options.photo === undefined ? 0 : 221, bom.bottom);
  const lift = Math.max(0, Math.min(Math.max(60, need), cable.top - above - 12));
  const lowest = cable.lowest - lift;
  // the remarks' column starts under the far face's caption (and anything else drawn that low)
  const notes = remarksLayout(drawing, Math.max(lowest - 9, ROWS_TOP - 12 - lift));
  // with the illustration in the cable's place the wire table sits as low as its rows allow, for its room
  const tableTop = Math.max(ROWS_TOP - lift, lowest > 380 - lift ? lowest : 0, banded ? LEAD_ROWS_BOTTOM - (tableLines(drawing) - 1) * ROW_PITCH - 6 : 0);
  // the illustration in the cable's band: from under the BOM, cutaway and photo to over the tables
  let illustration = '';
  if (banded) {
    const axis = CABLE_Y - lift;
    // what is over the band, each across its own span: the BOM table, the cutaway, the photo
    const over = [
      { x1: BOM_COLS[0]!, x2: FRAME.right, y: bom.bottom },
      ...(cut.svg === '' ? [] : [{ x1: cut.x, x2: cut.right, y: cut.bottom }]),
      ...(options.photo === undefined ? [] : [{ x1: 19, x2: 226, y: 221 }]),
    ].map((o) => ({ x1: o.x1 - cable.x0, x2: o.x2 - cable.x0, y: o.y - axis }));
    // and under it: the wire table (and a separate lead's table beside it), the remarks column
    const floors = [
      { x1: FRAME.x, x2: notes.x - 4, y: tableTop - 12 },
      { x1: notes.x - 4, x2: FRAME.right, y: notes.top },
    ].map((o) => ({ x1: o.x1 - cable.x0, x2: o.x2 - cable.x0, y: o.y - axis }));
    const markup = options.illustrate!({ width: cable.x1 - cable.x0, up: axis - (FRAME.y + 6), down: TB.top - 8 - axis, obstacles: over, floors });
    if (markup === undefined) return undefined;
    illustration = `<g transform="translate(${n(cable.x0)} ${n(axis)})">${markup}</g>`;
  }
  const composition = [
    options.photo === undefined
      ? ''
      : `<image x="19" y="15" width="207" height="206" preserveAspectRatio="xMinYMin meet" href="${esc(options.photo)}"/>`,
    cut.svg,
    bom.svg,
    lift === 0 ? cable.svg : `<g transform="translate(0 ${n(-lift)})">${cable.svg}</g>`,
    drawing.connections === undefined
      ? wireTable(drawing, tableTop, notes.x - 8)
      : connectionsTable(drawing.connections, Math.max(ROWS_TOP - lift, lowest + 12), notes.x - 8),
    notes.svg,
    illustration,
  ].join('');
  const spec = frameSpecFor(frameFor(drawing, options));
  const sheet = framedSvg(
    spec,
    {
      markup: `<g class="ra-drawing" font-family="${esc(fontStack())}"><g transform="translate(${n(-FRAME.x)} ${n(-FRAME.y)})">${composition}</g></g>`,
      width: COMPOSITION.width,
      height: COMPOSITION.height,
    },
    // a stock whose marking names its own face carries that face too (drawn cutaways only: supplied art sets its own text)
    { fonts: false, head: `<style>${fontFaces()}${cut.marking ? markingFontFace(drawing.trunkWire?.jacketMarking?.font) : ''}</style>` },
  );
  return { svg: sheet };
}

export interface DrawingSheetOptions extends DrawingSvgOptions {
  meta?: DrawingMeta;
  /** emit only the `<svg>` of one sheet (`page`, default the first) */
  fragment?: boolean;
  /** with `fragment`: which sheet, 1-based (2 is the assembly illustration, when there is one) */
  page?: number;
}

/** The assembly illustration in the drawing's own band: parts never smaller than 0.4:1 (a logo and a ring colour still read in print), never larger than life. */
export const ASSEMBLY_SCALE = { min: 0.4, max: 1 } as const;

/**
 * The drawing's sheets as SVG (`specs/assembly-art.md`). The assembly illustration takes the
 * cable's place on the first sheet when it fits there at `ASSEMBLY_SCALE.min` or larger without
 * touching the faces, the tables or the BOM; else it spills to a second sheet of its own. The
 * sidecar's `assembly` turns it off (`off`) or always gives it its own sheet (`sheet`).
 */
export function drawingSheetsSvg(design: CableDesign, db: Db, options: DrawingSheetOptions = {}): string[] {
  const drawing = deriveDrawing(design, db, pairedMeta(options.meta));
  const svgOptions: DrawingSvgOptions = {
    ...options,
    ...(options.state === undefined && options.meta?.sheet?.status !== undefined ? { state: options.meta.sheet.status } : {}),
    ...(options.paper === undefined && options.meta?.sheet?.paper !== undefined ? { paper: options.meta.sheet.paper } : {}),
  };
  const mode = options.meta?.assembly;
  if (mode === 'off') return [drawingToSvg(drawing, svgOptions)];
  if (mode !== 'sheet' && (drawing.bands ?? 0) >= 2 && drawing.connections === undefined) {
    // today's sheet: the three bands with clear spacing, always one sheet (`sheetSpaced`)
    const shown = { ...drawing, caveats: drawing.caveats.filter((c) => !c.includes('but not drawn — no side-view art')) };
    const one = sheetSpaced(shown, svgOptions, (band) =>
      assemblyInBand(shown, design, db, {
        width: band.width,
        up: band.up,
        down: band.down,
        obstacles: band.obstacles,
        floors: band.floors,
        minScale: band.minScale,
        maxScale: ASSEMBLY_SCALE.max,
        omit: new Set(),
        own: true,
        spacing: (drawing.bands ?? 0) >= 4 ? 4 : drawing.bands === 3 ? 3 : 2,
        ...(band.straight ? { straight: true } : {}),
      }),
    );
    if (one !== undefined) return [one.svg];
  } else if (mode !== 'sheet' && drawing.bands === 1 && drawing.connections === undefined) {
    // today's sheet: three bands, the assembly view in the middle one at the largest scale it fits
    // (`specs/drawing-language.md`); when it does not fit even at the smallest, it has a sheet of its own
    const shown = { ...drawing, caveats: drawing.caveats.filter((c) => !c.includes('but not drawn — no side-view art')) };
    const one = sheetBands(shown, svgOptions, (band) =>
      assemblyInBand(shown, design, db, { ...band, minScale: ASSEMBLY_SCALE.min, maxScale: ASSEMBLY_SCALE.max, omit: new Set(), own: true }),
    );
    if (one !== undefined) return [one.svg];
  } else if (mode !== 'sheet') {
    const omit = new Set([drawing.faces.a?.port.designator, drawing.faces.b?.port.designator].filter((d): d is string => d !== undefined));
    // drawn in the cable's place, every plug is drawn: the sheet's note that some are not goes
    const shown = { ...drawing, caveats: drawing.caveats.filter((c) => !c.includes('but not drawn — no side-view art')) };
    const one = sheetOne(shown, {
      ...svgOptions,
      illustrate: (band) => assemblyInBand(shown, design, db, { ...band, minScale: ASSEMBLY_SCALE.min, maxScale: ASSEMBLY_SCALE.max, omit })?.markup,
    });
    if (one !== undefined) return [one.svg];
  }
  const assembly = assemblyMarkup(drawing, design, db, COMPOSITION);
  if (assembly === undefined) return [drawingToSvg(drawing, svgOptions)];
  const second = framedSvg(
    frameSpecFor(frameFor(drawing, { ...svgOptions, sheet: '2 of 2' })),
    { markup: `<g class="ra-drawing" font-family="${esc(fontStack())}">${assembly}</g>`, width: COMPOSITION.width, height: COMPOSITION.height },
    { fonts: false, head: `<style>${fontFaces()}</style>` },
  );
  return [drawingToSvg(drawing, { ...svgOptions, sheet: '1 of 2' }), second];
}

/**
 * The drawing as a standalone, print-exact HTML document: the paper's landscape
 * page with no page margin, because the frame *is* the margin — one page per sheet. On screen the
 * sheets scale to the width of the window, keeping the paper's proportion.
 */
export function renderDrawingSheet(design: CableDesign, db: Db, options: DrawingSheetOptions = {}): string {
  const sheets = drawingSheetsSvg(design, db, options);
  if (options.fragment === true) return sheets[Math.min(Math.max(1, options.page ?? 1), sheets.length) - 1]!;
  const drawing = deriveDrawing(design, db, pairedMeta(options.meta));
  const svgOptions: DrawingSvgOptions = {
    ...options,
    ...(options.state === undefined && options.meta?.sheet?.status !== undefined ? { state: options.meta.sheet.status } : {}),
    ...(options.paper === undefined && options.meta?.sheet?.paper !== undefined ? { paper: options.meta.sheet.paper } : {}),
  };
  const svg = sheets.join('</div><div class="ra-page">');
  const spec = frameSpecFor(frameFor(drawing, svgOptions));
  const size = pageSizeCss(spec.paper, spec.orientation);
  const page = framePage(spec);
  const title = `${drawing.partNumber === '' ? design.id : drawing.partNumber} — ${drawing.title}`;
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    '<style>',
    `@page{size:${size};margin:0}`,
    'html,body{margin:0;padding:0;background:#e9e9e9}',
    `.ra-page{max-width:${Math.round(page.width * 3.7795)}px;margin:0 auto;box-shadow:0 1px 6px rgba(0,0,0,.25);background:#fff;line-height:0}`,
    '.ra-page svg{width:100%;height:auto;display:block}',
    `@media print{html,body{background:#fff}.ra-page{max-width:none;margin:0;box-shadow:none}.ra-page svg{width:${page.width}mm;height:${page.height}mm}}`,
    // a second sheet (the assembly illustration): its own page, a gap between them on screen
    ...(sheets.length > 1 ? ['.ra-page+.ra-page{margin-top:16px;break-before:page}@media print{.ra-page+.ra-page{margin-top:0}}'] : []),
    '</style>',
    '</head>',
    '<body>',
    `<div class="ra-page">${svg}</div>`,
    '</body>',
    '</html>',
  ].join('');
}

/* ------------------------------------------------------------------ *
 * Today's sheet: three bands (`specs/drawing-language.md`, "The sheet in three bands")
 *
 * Top: the cutaway at the left with the remarks under it, the BOM table at the right. Middle: the
 * assembly view across the whole width, as large as the band lets it be. Bottom: the pin map —
 * the P1-side face at the left, the far face at the right, the wire table between them, and a
 * small symbol for every plug that has no face (an RCA on a whip, a BNC off a breakout) beside the
 * map on its side. The top band is as tall as the BOM or the cutaway and remarks; the bottom band
 * as tall as the faces, the map and the symbols at their own size; the middle band takes the rest.
 * ------------------------------------------------------------------ */

/** Air between the bands, pt. */
const BAND_GAP = 8;
/** The cutaway's largest scale in the top band (the one-band sheet sets it at 0.8). */
const BAND_CUTAWAY = 0.72;
/** The remarks column under the cutaway: from here to short of the BOM table. */
const REMARKS_X = 22;
/** A plug symbol's length along its axis, pt, and the largest scale it is drawn at. */
const SYMBOL_LENGTH = 74;
const SYMBOL_MAX = 0.55;
/** The pitch of the pin map's rows, pt (the one-band sheet's). */
const MAP_PITCH = ROW_PITCH;

/** The remarks (and the CHECK block) as lines set at `size` in `width`. */
function remarkLines(drawing: Drawing, size: number, width: number): RemarkLine[] {
  const lines: RemarkLine[] = [];
  drawing.remarks.forEach((remark, i) => {
    wrap(remark.text, size, width).forEach((t, j) => lines.push({ ...(j === 0 ? { number: `${i + 1}.` } : {}), text: t }));
    if (remark.line !== undefined) lines.push({ text: 'Line Type:', sample: remark.line });
  });
  if (drawing.caveats.length > 0) {
    lines.push({ number: 'CHECK:', caveat: true, heading: true });
    for (const caveat of drawing.caveats) wrap(caveat, size, width).forEach((t, j) => lines.push({ ...(j === 0 ? { number: '!' } : {}), text: t, caveat: true }));
  }
  return lines;
}

/** The remarks from `top` down, in the column from `x` to `right`: the svg and where it ends. */
function remarksBlock(drawing: Drawing, x: number, right: number, top: number, size: number): { svg: string; bottom: number } {
  const indent = x + size * 2.2;
  const lines = remarkLines(drawing, size, right - indent - 4);
  const lead = size * 1.19;
  const first = top + size;
  const out: string[] = [text(x, first, 'REMARKS:', size)];
  lines.forEach((l, i) => {
    const y = first + (i + 1) * lead;
    const flagged = l.caveat === true ? { fill: ERROR_FILL, ...(l.heading === true ? { bold: true } : {}) } : {};
    if (l.number !== undefined) out.push(text(x, y, l.number, size, flagged));
    if (l.text !== undefined) out.push(text(indent, y, l.text, size, flagged));
    if (l.sample !== undefined) {
      const sx = indent + roomy('Line Type: ', size);
      out.push(line(sx, y - 2.6, right - 6, y - 2.6, 1, ` stroke-dasharray="${DASH[l.sample]}"`));
    }
  });
  return { svg: `<g class="ra-remarks"${drawing.caveats.length === 0 ? '' : ` data-caveats="${drawing.caveats.length}"`}>${out.join('')}</g>`, bottom: first + lines.length * lead + size * 0.3 };
}

/** A plug's symbol, its own box from (0, 0): the drawn art, its designator past the tip, its grounds under it. */
interface PlugSymbol {
  plug: DrawingPlug;
  svg: string;
  width: number;
  height: number;
  /** where its lead leaves, in the symbol's box */
  exit: { x: number; y: number };
}

/**
 * A plug that has no face, drawn small beside the pin map (as the designers' sheets draw the RCAs
 * of a whip): its side view with the tip toward the map and the lead toward its end, the ring band
 * in its colour, the pins filled as on a face (grey = ground), its designator beyond the tip and
 * its grounds under it ("GND: Sleeve").
 */
function plugSymbol(plug: DrawingPlug, side: 'a' | 'b'): PlugSymbol {
  const art = plug.art;
  const toward: 'left' | 'right' = side === 'a' ? 'right' : 'left';
  const label = plug.port.designator;
  const labelW = roomy(label, 11, false, 'mono');
  const groundText = plug.grounds === undefined ? undefined : `GND: ${plug.grounds.join(', ')}`;
  const out: string[] = [];
  let w: number;
  let h: number;
  let artSvgText: string;
  let exit: { x: number; y: number };
  if (plug.mounted === true || plug.endView === true || art.plug === undefined) {
    // a jack in the hood, or a plug with no side view: its end view, pins coloured (its numbers readable)
    const k = Math.min(1, (plug.endView === true ? 56 : 24) / Math.max(1, art.height));
    w = art.width * k;
    h = art.height * k;
    if (plug.endView === true) {
      // its numbers at a size that reads, not scaled down with the art
      const body = artSvg(art, plug.pins) + art.pins.filter((pin) => pin.drawn !== false).map((pin) => pinSvg(pin, pinFill(plug.pins[pin.id]))).join('');
      artSvgText = `<g transform="scale(${n(k)})">${body}</g>${art.labels.map((l) => text(l.x * k, l.y * k + 1, l.text, 7, { anchor: 'middle' })).join('')}`;
    } else artSvgText = `<g transform="scale(${n(k)})">${faceArtMarkup(art, plug.pins, false)}</g>`;
    exit = { x: side === 'a' ? 0 : w, y: h / 2 };
  } else {
    const { tip, lead } = art.plug;
    const vertical = tip === 'up';
    const axis = vertical ? art.height : art.width;
    const k = Math.min(SYMBOL_MAX, SYMBOL_LENGTH / Math.max(1, axis));
    const [W, H] = [art.width, art.height];
    // art coordinates → the drawn box (before scaling), the tip toward the map
    let map: (x: number, y: number) => [number, number];
    let transform: string;
    if (!vertical) {
      const mirror = tip !== toward;
      map = mirror ? (x, y) => [W - x, y] : (x, y) => [x, y];
      transform = mirror ? `scale(${n(k)}) scale(-1 1) translate(${n(-W)} 0)` : `scale(${n(k)})`;
      w = W * k;
      h = H * k;
    } else {
      const clockwise = toward === 'right';
      map = clockwise ? (x, y) => [H - y, x] : (x, y) => [y, W - x];
      transform = clockwise ? `scale(${n(k)}) translate(${n(H)} 0) rotate(90)` : `scale(${n(k)}) translate(0 ${n(W)}) rotate(-90)`;
      w = H * k;
      h = W * k;
    }
    const [ex, ey] = map(lead.x, lead.y);
    exit = { x: ex * k, y: ey * k };
    // the ring band: across the body, a little toward the tip from the middle of the lead-to-tip run
    const outline = art.art.find((path) => path.stroke !== undefined && path.stroke !== null && path.fill === undefined);
    const g: string[] = [];
    if (outline !== undefined) g.push(artPath(outline, { fill: '#fff', stroke: 'none' }));
    if (plug.ring !== undefined && outline !== undefined) {
      const id = `ra-ring-${label.replace(/[^A-Za-z0-9_-]/g, '')}`;
      const from = vertical ? lead.y : lead.x;
      const to = vertical ? 0 : tip === 'left' ? 0 : W;
      const [b0, b1] = [from + (to - from) * 0.45, from + (to - from) * 0.56].sort((p, q) => p - q) as [number, number];
      const rect = vertical ? `x="0" y="${n(b0)}" width="${n(W)}" height="${n(b1 - b0)}"` : `x="${n(b0)}" y="0" width="${n(b1 - b0)}" height="${n(H)}"`;
      g.push(`<clipPath id="${id}"><path d="${outline.d}"/></clipPath><rect class="ra-ring" ${rect} fill="${plug.ring}" clip-path="url(#${id})"/>`);
      if (vertical) g.push(`<path d="M0 ${n(b0)}H${n(W)}M0 ${n(b1)}H${n(W)}" stroke="#000" stroke-width="1" clip-path="url(#${id})"/>`);
      else g.push(`<path d="M${n(b0)} 0V${n(H)}M${n(b1)} 0V${n(H)}" stroke="#000" stroke-width="1" clip-path="url(#${id})"/>`);
    }
    for (const path of art.art) {
      const pin = path.pin === undefined ? undefined : plug.pins[path.pin];
      g.push(pin === undefined || pin.kind === 'unused' ? artPath(path) : artPath(path, { fill: pinFill(pin) }));
    }
    artSvgText = `<g transform="${transform}">${g.join('')}</g>`;
  }
  // the designator beyond the tip; the grounds under the art
  const groundW = groundText === undefined ? 0 : roomy(groundText, 7.5);
  const artX = side === 'a' ? 0 : labelW + 5;
  const width = Math.max(w + 5 + labelW, groundW);
  out.push(`<g class="ra-plug-symbol" data-ref="${esc(label)}" transform="translate(${n(artX)} 0)">${artSvgText}</g>`);
  out.push(text(side === 'a' ? w + 5 : labelW, h / 2 + 4, label, 11, { mono: true, anchor: side === 'a' ? 'start' : 'end' }));
  if (groundText !== undefined) out.push(text(artX + w / 2, h + 9.5, groundText, 7.5, { anchor: 'middle' }));
  return { plug, svg: out.join(''), width, height: h + (groundText === undefined ? 0 : 11), exit: { x: artX + exit.x, y: exit.y } };
}

/** Every plug of a side that has no face, in BOM order: its whips' plugs and its breakout's. */
function symbolPlugs(drawing: Drawing, side: 'a' | 'b'): DrawingPlug[] {
  return [...drawing.plugs.filter((p) => p.port.side === side), ...(drawing.breakouts[side]?.plugs ?? []), ...(drawing.endViews ?? []).filter((p) => p.port.side === side)];
}

/**
 * A side's symbols stacked, from (0, 0): plugs on one splitter (or one breakout) joined at their
 * leads by a small splitter mark, as the designers' sheets draw the pair of RCAs.
 */
function symbolStack(drawing: Drawing, side: 'a' | 'b', limit = Infinity): { svg: string; width: number; height: number } | undefined {
  const plugs = symbolPlugs(drawing, side);
  if (plugs.length === 0) return undefined;
  const symbols = plugs.map((p) => plugSymbol(p, side));
  const pitch = 7;
  const joinRoom = 16;
  const stackH = (list: PlugSymbol[]): number => list.reduce((sum, s) => sum + s.height + pitch, 0) - pitch;
  // end views stand in a column of their own, nearer the map, when one column would be taller than the band
  const leaded = symbols.filter((s) => s.plug.endView !== true);
  const views = symbols.filter((s) => s.plug.endView === true);
  const split = leaded.length > 0 && views.length > 0 && stackH(symbols) > limit;
  const mainW = Math.max(...(split ? leaded : symbols).map((s) => s.width)) + joinRoom;
  const viewW = split ? Math.max(...views.map((s) => s.width)) + 10 : 0;
  const width = mainW + viewW;
  const height = split ? Math.max(stackH(leaded), stackH(views)) : stackH(symbols);
  const out: string[] = [];
  const column = (list: PlugSymbol[], x0: number, w: number, own: boolean) => {
    let y = (height - stackH(list)) / 2;
    return list.map((s) => {
      const x = own ? x0 + (w - s.width) / 2 : side === 'a' ? x0 + joinRoom : x0 + w - joinRoom - s.width;
      const at = { s, x, y };
      out.push(`<g transform="translate(${n(x)} ${n(y)})">${s.svg}</g>`);
      y += s.height + pitch;
      return at;
    });
  };
  const mainX = side === 'a' ? 0 : viewW;
  const placed = column(split ? leaded : symbols, mainX, mainW, false);
  if (split) column(views, side === 'a' ? mainW : 0, viewW, true);
  // the leads, into one splitter mark where they share one (a splitter, or the breakout)
  const groupOf = (p: DrawingPlug): string =>
    drawing.breakouts[side] !== undefined && (drawing.breakouts[side]!.plugs.includes(p) || p.endView === true) ? 'breakout' : (p.port.splitter ?? `own-${p.port.designator}`);
  const groups = new Map<string, typeof placed>();
  for (const at of placed) groups.set(groupOf(at.s.plug), [...(groups.get(groupOf(at.s.plug)) ?? []), at]);
  const dir = side === 'a' ? -1 : 1;
  for (const list of groups.values()) {
    const ends = list.map(({ s, x, y: top }) => ({ x: x + s.exit.x, y: top + s.exit.y }));
    const jx = side === 'a' ? mainX + 6 : mainX + mainW - 6;
    for (const e of ends) out.push(line(e.x, e.y, jx, e.y, 1.2));
    if (list.length > 1) {
      const [y0, y1] = [Math.min(...ends.map((e) => e.y)), Math.max(...ends.map((e) => e.y))];
      out.push(line(jx, y0, jx, y1, 1.2));
      const my = (y0 + y1) / 2;
      out.push(`<rect class="ra-splitter" x="${n(jx - 3.5)}" y="${n(my - 5)}" width="7" height="10" fill="#fff" stroke="#000" stroke-width="1"/>`);
      out.push(line(jx + dir * 3.5, my, jx + dir * 6, my, 1.2));
    }
  }
  return { svg: `<g class="ra-plug-symbols">${out.join('')}</g>`, width, height };
}

/** The pin map's columns: left endpoints right-aligned at `leftEnd`, the line, right endpoints from `rightX`; the bond columns outside them. */
interface MapLayout {
  leftEnd: number;
  lineStart: number;
  lineEnd: number;
  rightX: number;
  /** a separate lead's table, from here to `leadsRight` */
  leadsX: number;
  leadsRight: number;
  /** where the bond columns' pin numbers are set: right-aligned at the left, from here at the right */
  bondLeft: number;
  bondRight: number;
}

const BOND_GAP = 18;

/** The widest bond pin text on a side, pt (0 without bonds there). */
function bondWidth(drawing: Drawing, side: 'a' | 'b'): number {
  return Math.max(0, ...(drawing.pinBonds ?? []).filter((b) => b.side === side).flatMap((b) => b.pins.map((p) => roomy(p, 10, false, 'mono'))));
}

/** The narrowest the pin map can be, pt. */
function mapMinWidth(drawing: Drawing, minLine = 120, cap = Infinity): number {
  const { left, right } = endpointWidths(drawing, cap);
  const block = leadBlockWidth(drawing);
  const bonds = (side: 'a' | 'b'): number => (bondWidth(drawing, side) === 0 ? 0 : bondWidth(drawing, side) + BOND_GAP);
  return bonds('a') + left + 8 + minLine + 12 + right + bonds('b') + (block === 0 ? 0 : LEAD_GAP + block);
}

/** The pin map's columns centred in [x0, x1]: its line as long as the room allows, up to the one-band sheet's 310 pt. */
function mapLayout(drawing: Drawing, x0: number, x1: number, minLine = 120, cap = Infinity): MapLayout {
  const { left, right } = endpointWidths(drawing, cap);
  const block = leadBlockWidth(drawing);
  const bondA = bondWidth(drawing, 'a');
  const bondB = bondWidth(drawing, 'b');
  const extra = (bondA === 0 ? 0 : bondA + BOND_GAP) + (bondB === 0 ? 0 : bondB + BOND_GAP) + (block === 0 ? 0 : LEAD_GAP + block);
  const fixed = left + 8 + 12 + right + extra;
  const length = Math.max(minLine, Math.min(310, x1 - x0 - fixed));
  const start = x0 + Math.max(0, (x1 - x0 - fixed - length) / 2);
  const leftEnd = start + (bondA === 0 ? 0 : bondA + BOND_GAP) + left;
  const lineStart = leftEnd + 8;
  const lineEnd = lineStart + length;
  const rightX = lineEnd + 12;
  const leadsX = rightX + right + (bondB === 0 ? 0 : BOND_GAP + bondB) + LEAD_GAP;
  return { leftEnd, lineStart, lineEnd, rightX, leadsX, leadsRight: leadsX + block, bondLeft: start + bondA, bondRight: rightX + right + BOND_GAP };
}

/**
 * The pin map: one row per conductor (`first` the first row's line), a separate lead's own table at
 * its right, and each non-ground bond of a face as its pin numbers joined by a dashed bracket on
 * that face's side of the map, as the designers' sheets write a jumper ("4 ┄ 10").
 */
function pinMapSvg(drawing: Drawing, m: MapLayout, first: number, pitch: number, cap = Infinity): string {
  const out: string[] = [];
  const rowSvg = (row: WireRow, y: number, cols: { leftEnd: number; lineStart: number; lineEnd: number; rightX: number }, end: number): void => {
    const flag = (side: 'left' | 'right') => (row.errors?.includes(side) === true ? { fill: ERROR_FILL, bold: true } : {});
    out.push(text(cols.leftEnd, y + 3.4, row.left, 10, { anchor: 'end', mono: true, ...(cap === Infinity ? {} : { fit: cap }), ...flag('left') }));
    out.push(line(cols.lineStart, y, cols.lineEnd, y, 1, ` stroke-dasharray="${DASH[row.line]}"`));
    out.push(text((cols.lineStart + cols.lineEnd) / 2, y - 4.3, row.name, 8, { anchor: 'middle' }));
    out.push(text(cols.rightX, y + 3.4, row.right, 10, { fit: Math.max(40, end - cols.rightX), mono: true, ...flag('right') }));
  };
  drawing.rows.forEach((row, i) => rowSvg(row, first + i * pitch, m, m.rightX + endpointWidths(drawing, cap).right + 2));
  out.push(...pairMarks(drawing.rows, (i) => first + i * pitch, m.lineStart));
  const leads = drawing.leads ?? [];
  if (leads.length > 0) {
    const { left } = rowWidths(leads.flatMap((lead) => lead.rows));
    const lineStart = m.leadsX + left + 8;
    const cols = { leftEnd: lineStart - 8, lineStart, lineEnd: lineStart + LEAD_LINE, rightX: lineStart + LEAD_LINE + 12 };
    let at = 0;
    for (const lead of leads) {
      out.push(`<g class="ra-lead-rows" data-segment="${esc(lead.segment)}">`);
      out.push(text(m.leadsX, first + at * pitch + 3, leadHeading(lead), 8, { bold: true, fit: m.leadsRight - m.leadsX }));
      at += 1;
      const firstRow = at;
      for (const row of lead.rows) {
        rowSvg(row, first + at * pitch, cols, m.leadsRight);
        at += 1;
      }
      out.push(...pairMarks(lead.rows, (i) => first + (firstRow + i) * pitch, cols.lineStart));
      out.push('</g>');
    }
  }
  // bonds: centred on the map's rows, one pin per row, a dashed bracket on the outside
  const count = Math.max(1, drawing.rows.length);
  for (const side of ['a', 'b'] as const) {
    const groups = (drawing.pinBonds ?? []).filter((b) => b.side === side);
    const total = groups.reduce((sum, g) => sum + g.pins.length, 0) + groups.length - 1;
    let row = Math.max(0, Math.floor((count - total) / 2));
    for (const group of groups) {
      const ys = group.pins.map((_, i) => first + (row + i) * pitch);
      const widest = Math.max(...group.pins.map((p) => roomy(p, 10, false, 'mono')));
      group.pins.forEach((pin, i) => out.push(text(side === 'a' ? m.bondLeft : m.bondRight, ys[i]! + 3.4, pin, 10, { mono: true, anchor: side === 'a' ? 'end' : 'start' })));
      const bx = side === 'a' ? m.bondLeft - widest - 5 : m.bondRight + widest + 5;
      const tick = side === 'a' ? 5 : -5;
      out.push(
        `<path class="ra-bond" d="M${n(bx + tick)} ${n(ys[0]!)}H${n(bx)}V${n(ys[ys.length - 1]!)}H${n(bx + tick)}" fill="none" stroke="#000" stroke-width="0.9" stroke-dasharray="2 2"/>`,
      );
      row += group.pins.length + 1;
    }
  }
  return `<g class="ra-wires ra-pin-map">${out.join('')}</g>`;
}

/** How far a face's drawing reaches over its art's top (its numbers and header lines) and under it (its art, designator and captions), pt. */
function faceReach(face: DrawingFace): { up: number; down: number } {
  return { up: -faceTopOf(face) + 2, down: face.face.height + faceFooter(face) - 6 };
}

/** A face's corner numbers hanging outside its art, pt: left and right. */
function faceOverhang(face: DrawingFace): { left: number; right: number } {
  const { width, labels } = face.face;
  return {
    left: Math.max(0, ...labels.map((l) => roomy(l.text, 10) / 2 - l.x)),
    right: Math.max(0, ...labels.map((l) => l.x + roomy(l.text, 10) / 2 - width)),
  };
}

/**
 * The bottom band, ending at `bottom`: the faces at the frame's edges, each side's plug symbols
 * inside them, the pin map between. Its height is what they need at their own size.
 */
function pinMapBand(drawing: Drawing, bottom: number): { svg: string; top: number; floors: { x1: number; x2: number; y: number }[] } {
  const inline = pinMapLayout(drawing, bottom, false);
  // two wide faces leave the map too little room between them: the map goes under them, across the band
  return inline.fits ? inline : pinMapLayout(drawing, bottom, true);
}

/**
 * The bottom band laid out: the faces at the frame's edges, each side's plug symbols inside them,
 * and the pin map between them (`stacked`: under them, across the band).
 */
function pinMapLayout(drawing: Drawing, bottom: number, stacked: boolean): { svg: string; top: number; fits: boolean; floors: { x1: number; x2: number; y: number }[] } {
  const faceA = drawing.faces.a;
  const faceB = drawing.faces.b;
  const reachA = faceA === undefined ? { up: 0, down: 0 } : faceReach(faceA);
  const reachB = faceB === undefined ? { up: 0, down: 0 } : faceReach(faceB);
  const lines = tableLines(drawing);
  const mapUp = 12;
  const mapH = mapUp + (lines - 1) * MAP_PITCH + 6;
  const tallest = Math.max(mapH, reachA.up + reachA.down, reachB.up + reachB.down);
  const symA = symbolStack(drawing, 'a', tallest);
  const symB = symbolStack(drawing, 'b', tallest);
  const ends = Math.max(reachA.up + reachA.down, reachB.up + reachB.down, symA?.height ?? 0, symB?.height ?? 0);
  // stacked: the map under the faces, rising past their captions (which stand outside its span) to just under their art
  let under = ends + 4;
  if (stacked) {
    const m0 = mapLayout(drawing, FRAME.x + 8, FRAME.right - 8);
    const span = { x1: m0.leftEnd - endpointWidths(drawing).left - (bondWidth(drawing, 'a') === 0 ? 0 : bondWidth(drawing, 'a') + BOND_GAP), x2: Math.max(m0.rightX + endpointWidths(drawing).right, m0.leadsRight) };
    const boxes: { x1: number; x2: number; down: number }[] = [];
    const faceBoxes = (face: DrawingFace | undefined, reach: { up: number; down: number }, side: 'a' | 'b'): void => {
      if (face === undefined) return;
      const over = faceOverhang(face);
      const x = side === 'a' ? FRAME.x + 8 + over.left : FRAME.right - 8 - over.right - face.face.width;
      const top0 = (ends - (reach.up + reach.down)) / 2;
      boxes.push({ x1: x - over.left, x2: x + face.face.width + over.right, down: top0 + reach.up + face.face.height + 4 });
      const capW = Math.max(roomy(face.port.designator, 14, false, 'mono'), roomy(face.face.subtitle ?? 'Solder Side', 8), ...(face.captions ?? []).map((c) => roomy(c, 8)), ...(face.face.notes ?? []).map((c) => roomy(c, 7)));
      boxes.push({ x1: x + face.face.width / 2 - capW / 2, x2: x + face.face.width / 2 + capW / 2, down: top0 + reach.up + reach.down });
    };
    faceBoxes(faceA, reachA, 'a');
    faceBoxes(faceB, reachB, 'b');
    const symBox = (sym: { width: number; height: number } | undefined, x1: number): void => {
      if (sym !== undefined) boxes.push({ x1, x2: x1 + sym.width, down: (ends + sym.height) / 2 });
    };
    symBox(symA, FRAME.x + 8);
    symBox(symB, FRAME.right - 8 - (symB?.width ?? 0));
    under = Math.max(0, ...boxes.filter((b) => b.x1 < span.x2 + 4 && b.x2 > span.x1 - 4).map((b) => b.down)) + 6;
  }
  const height = stacked ? Math.max(ends, under + mapH) : Math.max(ends, mapH);
  const top = bottom - height;
  // the faces and symbols centred on their row; the map on the band (inline) or under them (stacked)
  const mid = stacked ? top + ends / 2 : top + height / 2;
  const mapMid = stacked ? top + under + mapH / 2 : mid;
  const out: string[] = [];
  // what each thing in the band reaches up to, across its own span: the assembly view may come down to it
  const floors: { x1: number; x2: number; y: number }[] = [];
  let x0 = FRAME.x + 8;
  let x1 = FRAME.right - 8;
  if (faceA !== undefined) {
    const over = faceOverhang(faceA);
    const x = FRAME.x + 8 + over.left;
    const y = mid - (reachA.up + reachA.down) / 2 + reachA.up;
    out.push(faceSvg({ x, y, face: faceA }));
    const head = Math.max(faceA.face.width, ...(faceA.headers ?? []).map((h) => roomy(h, HEADER_PT)));
    floors.push({ x1: x + faceA.face.width / 2 - head / 2 - over.left, x2: x + faceA.face.width / 2 + head / 2 + over.right, y: y - reachA.up });
    x0 = x + faceA.face.width + over.right + 14;
  }
  if (faceB !== undefined) {
    const over = faceOverhang(faceB);
    const x = FRAME.right - 8 - over.right - faceB.face.width;
    const y = mid - (reachB.up + reachB.down) / 2 + reachB.up;
    out.push(faceSvg({ x, y, face: faceB }));
    const head = Math.max(faceB.face.width, ...(faceB.headers ?? []).map((h) => roomy(h, HEADER_PT)));
    floors.push({ x1: x + faceB.face.width / 2 - head / 2 - over.left, x2: x + faceB.face.width / 2 + head / 2 + over.right, y: y - reachB.up });
    x1 = x - over.left - 14;
  }
  if (symA !== undefined) {
    out.push(`<g transform="translate(${n(x0)} ${n(mid - symA.height / 2)})">${symA.svg}</g>`);
    floors.push({ x1: x0, x2: x0 + symA.width, y: mid - symA.height / 2 });
    x0 += symA.width + 12;
  }
  if (symB !== undefined) {
    x1 -= symB.width;
    out.push(`<g transform="translate(${n(x1)} ${n(mid - symB.height / 2)})">${symB.svg}</g>`);
    floors.push({ x1, x2: x1 + symB.width, y: mid - symB.height / 2 });
    x1 -= 12;
  }
  // an end supplied stripped: said where its face would be
  for (const side of ['a', 'b'] as const) {
    if (!drawing.stripped[side] || drawing.faces[side] !== undefined || (side === 'a' ? symA : symB) !== undefined) continue;
    const x = side === 'a' ? FRAME.x + 60 : FRAME.right - 60;
    out.push(text(x, mid - 2, 'Stripped', 11, { anchor: 'middle' }), text(x, mid + 11, 'Per Photo', 11, { anchor: 'middle' }));
    if (side === 'a') x0 = Math.max(x0, x + 50);
    else x1 = Math.min(x1, x - 50);
  }
  const [mx0, mx1] = stacked ? [FRAME.x + 8, FRAME.right - 8] : [x0, x1];
  const m = mapLayout(drawing, mx0, mx1);
  const first = mapMid - mapH / 2 + mapUp;
  out.push(pinMapSvg(drawing, m, first, MAP_PITCH));
  floors.push({ x1: stacked ? x0 : x0 - 6, x2: stacked ? x1 : x1 + 6, y: first - mapUp });
  return { svg: `<g class="ra-pin-band">${out.join('')}</g>`, top, fits: mx1 - mx0 >= mapMinWidth(drawing) - 1, floors };
}

/**
 * The least height the three bands get, pt: what US Letter with the compact studio block gives the
 * grid. A squatter sheet (A4, a taller title block) prints the whole a little smaller rather than
 * squeeze the bands.
 */
const BANDS_MIN_HEIGHT = 488;

/** The composition's height on a sheet whose content box is `content` (mm): the grid's width kept, the height filling the box. */
function bandsHeight(spec: ReturnType<typeof frameSpecFor>): number {
  const { content } = frameGeometry(spec);
  const pad = 2;
  return Math.max(BANDS_MIN_HEIGHT, (COMPOSITION.width * (content.h - 2 * pad)) / (content.w - 2 * pad));
}

/** The cutaway in the top band: top left, centred over the remarks column, at most `BAND_CUTAWAY`. */
function bandCutaway(drawing: Drawing, left: number, right: number, top: number, maxScale: number): { svg: string; bottom: number; marking: boolean } {
  if (drawing.trunkWire === undefined) return { svg: '', bottom: top, marking: false };
  const art = cutawayFor(drawing.trunkWire, drawing.cutawayStyle);
  const scale = Math.min(maxScale, (right - left) / art.width);
  const x = left + (right - left - art.width * scale) / 2;
  const svg =
    `<clipPath id="ra-cutaway-clip"><rect width="${n(art.width)}" height="${n(art.height)}"/></clipPath>` +
    `<g class="ra-cutaway" data-source="${art.source}" transform="translate(${n(x)} ${n(top)}) scale(${Math.round(scale * 1000) / 1000})" clip-path="url(#ra-cutaway-clip)">${art.body}</g>`;
  return { svg, bottom: top + art.height * scale, marking: art.source === 'drawn' };
}

/**
 * Today's first sheet in three bands, or `undefined` when the assembly view does not fit its band
 * (`illustrate` answers `undefined`): the caller then gives it a sheet of its own.
 */
type Span = { x1: number; x2: number; y: number };

function sheetBands(
  drawing: Drawing,
  options: DrawingSvgOptions,
  illustrate: (band: { width: number; up: number; down: number; obstacles: Span[]; floors: Span[] }) => { markup: string; scale: number } | undefined,
): { svg: string } | undefined {
  const spec = frameSpecFor({ ...frameFor(drawing, options), compact: true });
  const height = bandsHeight(spec);
  const bottom = FRAME.y + height;
  const bom = bomTable(drawing);
  const colRight = BOM_COLS[0]! - 12;
  // the top band: the cutaway (and a photo beside it) over the remarks, the BOM table at the right;
  // a long set of remarks sets the cutaway smaller before it pushes the band down
  const photoW = options.photo === undefined ? 0 : 120;
  const photo = options.photo === undefined ? '' : `<image x="${n(REMARKS_X - 4)}" y="${n(FRAME.y + 6)}" width="${photoW}" height="${photoW}" preserveAspectRatio="xMinYMin meet" href="${esc(options.photo)}"/>`;
  // the remarks under the cutaway; or, under a short BOM table, under that when it keeps the band lower
  const tryTop = (cutScale: number, size: number, place: 'left' | 'right') => {
    const cut = bandCutaway(drawing, REMARKS_X + (photoW === 0 ? 0 : photoW + 6), colRight, FRAME.y + 8, cutScale);
    const under = Math.max(cut.bottom, options.photo === undefined ? 0 : FRAME.y + 6 + photoW) + 8;
    const notes = place === 'left' ? remarksBlock(drawing, REMARKS_X, colRight, under, size) : remarksBlock(drawing, BOM_COLS[0]!, FRAME.right, bom.bottom + 10, size);
    // what the band reaches down to across each column: the assembly view may rise to it
    const spans: Span[] = [
      { x1: FRAME.x, x2: colRight + 6, y: (place === 'left' ? notes.bottom : under - 8) + BAND_GAP / 2 },
      { x1: BOM_COLS[0]! - 6, x2: FRAME.right, y: (place === 'right' ? notes.bottom : bom.bottom) + BAND_GAP / 2 },
    ];
    return { cut, notes, spans, bottom: Math.max(bom.bottom, notes.bottom, cut.bottom) + BAND_GAP };
  };
  const pins = pinMapBand(drawing, bottom - 6);
  // the cutaway and the remarks at their full size first; smaller only when that draws the assembly
  // view clearly larger (by a tenth or more)
  const attempts: [number, number][] = [
    [BAND_CUTAWAY, 8.1],
    [0.62, 8.1],
    [0.55, 7.5],
  ];
  const originX = FRAME.x + 8;
  let best: { top: ReturnType<typeof tryTop>; axis: number; markup: string; scale: number } | undefined;
  for (const [cutScale, size, place] of attempts.flatMap(([c, z]) => [[c, z, 'left'], [c, z, 'right']] as const)) {
    const top = tryTop(cutScale, size, place);
    // the band runs from the lowest thing over it to the highest under it; each span keeps its own edge
    const ceiling = Math.min(...top.spans.map((o) => o.y));
    const floor = Math.max(...pins.floors.map((f) => f.y)) - BAND_GAP / 2;
    if (floor - ceiling <= 20) continue;
    const axis = (ceiling + floor) / 2;
    const rel = (o: Span, dy: number): Span => ({ x1: o.x1 - originX, x2: o.x2 - originX, y: o.y + dy - axis });
    const drawn = illustrate({
      width: FRAME.right - FRAME.x - 16,
      up: axis - ceiling,
      down: floor - axis,
      obstacles: top.spans.map((o) => rel(o, 0)),
      floors: pins.floors.map((f) => rel(f, -BAND_GAP / 2)),
    });
    if (drawn === undefined) continue;
    if (best === undefined || drawn.scale >= best.scale * 1.1) best = { top, axis, ...drawn };
  }
  if (best !== undefined) {
    const { top, axis, markup } = best;
    const composition = [
      photo,
      top.cut.svg,
      bom.svg,
      top.notes.svg,
      `<g class="ra-assembly-band" transform="translate(${n(originX)} ${n(axis)})">${markup}</g>`,
      pins.svg,
    ].join('');
    const sheet = framedSvg(
      spec,
      {
        markup: `<g class="ra-drawing ra-bands" font-family="${esc(fontStack())}"><g transform="translate(${n(-FRAME.x)} ${n(-FRAME.y)})">${composition}</g></g>`,
        width: COMPOSITION.width,
        height,
      },
      { fonts: false, head: `<style>${fontFaces()}${top.cut.marking ? markingFontFace(drawing.trunkWire?.jacketMarking?.font) : ''}</style>` },
    );
    return { svg: sheet };
  }
  return undefined;
}

/* ------------------------------------------------------------------ *
 * Today's sheet: the three bands with clear spacing (bands 2, `specs/drawing-language.md`)
 *
 * Every gap on the sheet is one of three named distances: `GUTTER` between the blocks of a band
 * (cutaway | BOM, remarks | BOM, a face | the symbols | the pin map), `BAND_SPACE` between the
 * bands (the assembly view never comes nearer the top band or the pin map than that, nor steps
 * in between them), and `CLEARANCE` (`assembly.ts`) between the pieces of the assembly view.
 * Whitespace only: no rules or boxes. Everything must fit one sheet: when the faces, map and
 * view do not fit at full size the sheet steps down a ladder — the faces smaller (to
 * `FACE_FLOOR`), the map under them, the cutaway and remarks smaller (remarks in two columns),
 * the angled hoods drawn straight, and last the view below its usual 0.4:1 (to `VIEW_FLOOR`).
 * ------------------------------------------------------------------ */

/** Between the blocks of a band, pt. */
const GUTTER = 14;
/** Between the bands, pt; `BAND_SPACE_MIN` only on the ladder's last rung. */
const BAND_SPACE = 16;
const BAND_SPACE_MIN = 10;
/** The smallest a face is drawn, of its size (its 10 pt pin numbers print at 8 pt). */
const FACE_FLOOR = 0.8;
/** The pin map's shortest line on today's sheet, pt (the first bands: 120). */
const MAP_MIN_LINE = 90;
/** The smallest the assembly view is drawn when nothing else gives way (its usual floor is `ASSEMBLY_SCALE.min`). */
export const VIEW_FLOOR = 0.3;
/** The very last rung, for the few designs whose leads hang deep under a cable between two tall ends. */
export const VIEW_LAST = 0.22;

/** A column the remarks are set in: from `x` to `right`, from `top` down. */
type RemarkColumn = { x: number; right: number; top: number };

/**
 * The remarks in two columns (`a`, then `b`), each remark whole in one, split where the two come
 * out most even; the second keeps the numbering going and the CHECK block stays with the last.
 */
function remarksTwo(drawing: Drawing, a: RemarkColumn, b: RemarkColumn, size: number): { svg: string; bottoms: [number, number] } {
  const lines = (text: string, col: RemarkColumn): number => wrap(text, size, col.right - col.x - size * 2.2 - 4).length;
  const inA = drawing.remarks.map((r) => lines(r.text, a) + (r.line === undefined ? 0 : 1));
  const inB = drawing.remarks.map((r) => lines(r.text, b) + (r.line === undefined ? 0 : 1));
  const caveat = drawing.caveats.length === 0 ? 0 : 1 + drawing.caveats.reduce((sum, c) => sum + lines(c, b), 0);
  let split = 0;
  let best = Infinity;
  for (let i = 0; i <= drawing.remarks.length; i += 1) {
    const first = inA.slice(0, i).reduce((x, y) => x + y, 0);
    const second = inB.slice(i).reduce((x, y) => x + y, 0) + caveat;
    // in pt from each column's own top
    const worse = Math.max(a.top + first * size * 1.19, b.top + second * size * 1.19);
    if (worse < best) {
      best = worse;
      split = i;
    }
  }
  const one = remarksBlock({ ...drawing, remarks: drawing.remarks.slice(0, split), caveats: [] }, a.x, a.right, a.top, size);
  const two = remarksBlock({ ...drawing, remarks: drawing.remarks.slice(split) }, b.x, b.right, b.top, size);
  // the second column's numbers go on from the first's; its heading line stays empty, so the rows align
  const renumbered = two.svg.replace(/>(\d+)\.</g, (_m, d: string) => `>${Number(d) + split}.<`).replace(/>REMARKS:</, '><');
  return { svg: one.svg + renumbered, bottoms: [one.bottom, two.bottom] };
}

/** The remarks in `columns` columns from `top`, between `x` and `right`: each remark whole in one column. */
function remarksColumns(drawing: Drawing, x: number, right: number, top: number, size: number, columns: 1 | 2): { svg: string; bottom: number } {
  if (columns === 1) return remarksBlock(drawing, x, right, top, size);
  const width = (right - x - GUTTER) / 2;
  const two = remarksTwo(drawing, { x, right: x + width, top }, { x: x + width + GUTTER, right, top }, size);
  return { svg: two.svg, bottom: Math.max(...two.bottoms) };
}

/** The bottom band on today's sheet: its markup and the top of everything in it. */
interface PinBand {
  svg: string;
  top: number;
  fits: boolean;
  /** each block's top edge across its own span (a face with its header, a symbol column, the map) */
  spans: Span[];
}

/**
 * Today's bottom band, ending at `bottom`: the faces at `scale` at the frame's edges, each side's
 * plug symbols inside them, the pin map between them (`stacked`: under them, across the band),
 * `GUTTER` between each.
 */
function pinBand(drawing: Drawing, bottom: number, scale: number, stacked: boolean, tuck = false, low = false): PinBand {
  const faceA = drawing.faces.a;
  const faceB = drawing.faces.b;
  const reach = (face: DrawingFace | undefined) => (face === undefined ? { up: 0, down: 0 } : { up: faceReach(face).up * scale, down: faceReach(face).down * scale });
  const over = (face: DrawingFace) => ({ left: faceOverhang(face).left * scale, right: faceOverhang(face).right * scale });
  const reachA = reach(faceA);
  const reachB = reach(faceB);
  const lines = tableLines(drawing);
  const mapUp = 12;
  const mapH = mapUp + (lines - 1) * MAP_PITCH + 6;
  const tallest = Math.max(mapH, reachA.up + reachA.down, reachB.up + reachB.down);
  const symA = symbolStack(drawing, 'a', tallest);
  const symB = symbolStack(drawing, 'b', tallest);
  // `tuck`: a side's symbols stand under its face rather than beside it (room across for the map)
  const tucked = { a: tuck && faceA !== undefined && symA !== undefined, b: tuck && faceB !== undefined && symB !== undefined };
  const column = (r: { up: number; down: number }, sym: { height: number } | undefined, under: boolean): number => r.up + r.down + (under ? GUTTER + sym!.height : 0);
  const colA = column(reachA, symA, tucked.a);
  const colB = column(reachB, symB, tucked.b);
  const ends = Math.max(colA, colB, tucked.a ? 0 : (symA?.height ?? 0), tucked.b ? 0 : (symB?.height ?? 0));
  const height = stacked ? ends + GUTTER + mapH : Math.max(ends, mapH);
  const top = bottom - height;
  const mid = stacked ? top + ends / 2 : top + height / 2;
  const mapMid = stacked ? bottom - mapH / 2 : low ? bottom - mapH / 2 : mid;
  // `low`: each block stands on the band's foot rather than on its middle (more room over the shorter ones)
  const centreOf = (h: number): number => (low && !stacked ? bottom - h / 2 : mid);
  const out: string[] = [];
  const spans: Span[] = [];
  let x0 = FRAME.x + 8;
  let x1 = FRAME.right - 8;
  const place = (face: DrawingFace, r: { up: number; down: number }, side: 'a' | 'b'): void => {
    const o = over(face);
    const w = face.face.width * scale;
    const x = side === 'a' ? FRAME.x + 8 + o.left : FRAME.right - 8 - o.right - w;
    const col = side === 'a' ? colA : colB;
    const y = centreOf(col) - col / 2 + r.up;
    const sym = side === 'a' ? symA : symB;
    if (tucked[side] && sym !== undefined) {
      const sx = Math.min(Math.max(FRAME.x + 8, x + w / 2 - sym.width / 2), FRAME.right - 8 - sym.width);
      out.push(`<g transform="translate(${n(sx)} ${n(y + r.down + GUTTER)})">${sym.svg}</g>`);
    }
    out.push(scale === 1 ? faceSvg({ x, y, face }) : `<g class="ra-face-scaled" transform="translate(${n(x)} ${n(y)}) scale(${n(scale)})">${faceSvg({ x: 0, y: 0, face })}</g>`);
    const head = Math.max(w + o.left + o.right, ...(face.headers ?? []).map((h) => roomy(h, HEADER_PT) * scale));
    spans.push({ x1: x + w / 2 - head / 2, x2: x + w / 2 + head / 2, y: y - r.up });
    if (side === 'a') x0 = x + w + o.right + GUTTER;
    else x1 = x - o.left - GUTTER;
  };
  if (faceA !== undefined) place(faceA, reachA, 'a');
  if (faceB !== undefined) place(faceB, reachB, 'b');
  if (symA !== undefined && !tucked.a) {
    out.push(`<g transform="translate(${n(x0)} ${n(centreOf(symA.height) - symA.height / 2)})">${symA.svg}</g>`);
    spans.push({ x1: x0, x2: x0 + symA.width, y: centreOf(symA.height) - symA.height / 2 });
    x0 += symA.width + GUTTER;
  }
  if (symB !== undefined && !tucked.b) {
    x1 -= symB.width;
    out.push(`<g transform="translate(${n(x1)} ${n(centreOf(symB.height) - symB.height / 2)})">${symB.svg}</g>`);
    spans.push({ x1, x2: x1 + symB.width, y: centreOf(symB.height) - symB.height / 2 });
    x1 -= GUTTER;
  }
  for (const side of ['a', 'b'] as const) {
    if (!drawing.stripped[side] || drawing.faces[side] !== undefined || (side === 'a' ? symA : symB) !== undefined) continue;
    const x = side === 'a' ? FRAME.x + 60 : FRAME.right - 60;
    out.push(text(x, mid - 2, 'Stripped', 11, { anchor: 'middle' }), text(x, mid + 11, 'Per Photo', 11, { anchor: 'middle' }));
    spans.push({ x1: x - 45, x2: x + 45, y: mid - 12 });
    if (side === 'a') x0 = Math.max(x0, x + 50);
    else x1 = Math.min(x1, x - 50);
  }
  const [mx0, mx1] = stacked ? [FRAME.x + 8, FRAME.right - 8] : [x0, x1];
  const m = mapLayout(drawing, mx0, mx1, MAP_MIN_LINE, ENDPOINT_MAX);
  const first = mapMid - mapH / 2 + mapUp;
  out.push(pinMapSvg(drawing, m, first, MAP_PITCH, ENDPOINT_MAX));
  spans.push({ x1: mx0, x2: mx1, y: first - mapUp });
  return { svg: `<g class="ra-pin-band">${out.join('')}</g>`, top, fits: mx1 - mx0 >= mapMinWidth(drawing, MAP_MIN_LINE, ENDPOINT_MAX) - 1, spans };
}

/** What today's sheet asks of the assembly view: a plain band, its width and height, and how far it may give way. */
export interface ViewBand {
  width: number;
  up: number;
  down: number;
  /** each block over and under it, by its own span, already `BAND_SPACE` away (axis-relative) */
  obstacles: Span[];
  floors: Span[];
  minScale: number;
  straight: boolean;
}

/**
 * Today's first sheet: the three bands with clear spacing, stepping down the ladder until
 * everything fits one sheet; `undefined` only when even the last rung does not (never for a cable
 * in the catalog: `specs/assembly-art.md`).
 */
function sheetSpaced(drawing: Drawing, options: DrawingSvgOptions, illustrate: (band: ViewBand) => { markup: string; scale: number } | undefined): { svg: string } | undefined {
  const spec = frameSpecFor({ ...frameFor(drawing, options), compact: true });
  const height = bandsHeight(spec);
  const bottom = FRAME.y + height;
  const bom = bomTable(drawing, true);
  const colRight = BOM_COLS[0]! - GUTTER;
  const photoW = options.photo === undefined ? 0 : 120;
  const photo = options.photo === undefined ? '' : `<image x="${n(REMARKS_X - 4)}" y="${n(FRAME.y + 6)}" width="${photoW}" height="${photoW}" preserveAspectRatio="xMinYMin meet" href="${esc(options.photo)}"/>`;
  type Top = { cut: ReturnType<typeof bandCutaway>; notes: { svg: string; bottom: number }; bottom: number; spans: Span[] };
  // bands 3: no cable cutaway (the wire spec sheet carries it) unless the drawing puts it back
  const withCutaway = (drawing.bands ?? 0) < 3 || drawing.cutawayOnSheet === true;
  const topBand = (cutScale: number, size: number, place: 'left' | 'right' | 'split', columns: 1 | 2): Top => {
    const cut = withCutaway ? bandCutaway(drawing, REMARKS_X + (photoW === 0 ? 0 : photoW + GUTTER), colRight, FRAME.y + 8, cutScale) : { svg: '', bottom: FRAME.y, marking: false };
    const under = withCutaway || options.photo !== undefined ? Math.max(cut.bottom, options.photo === undefined ? 0 : FRAME.y + 6 + photoW) + GUTTER : FRAME.y + 8;
    // 'split': the remarks begin under the cutaway and go on under the BOM table
    const split = place === 'split' ? remarksTwo(drawing, { x: REMARKS_X, right: colRight, top: under }, { x: BOM_COLS[0]!, right: FRAME.right, top: bom.bottom + GUTTER }, size) : undefined;
    const notes =
      split !== undefined
        ? { svg: split.svg, bottom: Math.max(...split.bottoms) }
        : place === 'left'
          ? remarksColumns(drawing, REMARKS_X, colRight, under, size, columns)
          : remarksColumns(drawing, BOM_COLS[0]!, FRAME.right, bom.bottom + GUTTER, size, columns);
    // the left column (cutaway, and the remarks when they stand under it) and the BOM column (and the remarks under it)
    const cutBottom = Math.max(cut.bottom, options.photo === undefined ? 0 : FRAME.y + 6 + photoW);
    const leftBottom = split !== undefined ? split.bottoms[0] : place === 'left' ? notes.bottom : cutBottom;
    const rightBottom = split !== undefined ? split.bottoms[1] : place === 'right' ? notes.bottom : bom.bottom;
    const spans: Span[] = [
      { x1: FRAME.x, x2: colRight, y: leftBottom },
      { x1: BOM_COLS[0]!, x2: FRAME.right, y: rightBottom },
    ];
    return { cut, notes, spans, bottom: Math.max(bom.bottom, notes.bottom, cut.bottom) };
  };
  // the ladder: the faces at full size before anything else gives way; then the top band smaller,
  // the hoods straight; the view below 0.4:1 last of all
  // bands 3: full-size faces first in every arrangement (symbols under a face, the map under the
  // faces) before any face is drawn smaller
  const fullFirst: [number, boolean, boolean, boolean][] =
    (drawing.bands ?? 0) >= 3
      ? [
          [1, false, true, false],
          [1, false, true, true],
          [1, true, false, false],
        ]
      : [];
  const faces: [number, boolean, boolean, boolean][] = [
    [1, false, false, false],
    ...fullFirst,
    [0.9, false, false, false],
    [FACE_FLOOR, false, false, false],
    [0.9, false, true, false],
    [FACE_FLOOR, false, true, false],
    [FACE_FLOOR, false, false, true],
    [FACE_FLOOR, false, true, true],
    [1, true, false, false],
    [FACE_FLOOR, true, false, false],
  ];
  const tops: [number, number, 'left' | 'right' | 'split', 1 | 2][] = !withCutaway
    ? [
        [0, 8.1, 'left', 1],
        [0, 8.1, 'left', 2],
        [0, 8.1, 'right', 1],
        [0, 8.1, 'split', 1],
        [0, 7.5, 'left', 2],
        [0, 7.5, 'right', 2],
        [0, 7.5, 'split', 1],
      ]
    : [
    [BAND_CUTAWAY, 8.1, 'left', 1],
    [BAND_CUTAWAY, 8.1, 'right', 1],
    [BAND_CUTAWAY, 8.1, 'left', 2],
    [0.62, 8.1, 'left', 2],
    [0.62, 8.1, 'right', 1],
    [0.62, 8.1, 'split', 1],
    [0.55, 7.5, 'left', 2],
    [0.5, 7.5, 'right', 2],
    [0.5, 7.5, 'split', 1],
  ];
  const tryAll = (minScale: number, space = BAND_SPACE): { top: Top; pins: PinBand; axis: number; markup: string; scale: number } | undefined => {
    for (const [scale, stacked, tuck, low] of faces) {
      const pins = pinBand(drawing, bottom - 6, scale, stacked, tuck, low);
      if (!pins.fits) continue;
      let best: { top: Top; pins: PinBand; axis: number; markup: string; scale: number } | undefined;
      for (const straight of [false, true]) {
        for (const [cutScale, size, place, columns] of tops) {
          const top = topBand(cutScale, size, place, columns);
          // the band from the highest bottom over it to the lowest top under it, each block kept
          // `BAND_SPACE` away across its own span widened by a `GUTTER` (the view's own 4 pt included)
          const y0 = Math.min(...top.spans.map((o) => o.y)) + space;
          const y1 = Math.max(...pins.spans.map((f) => f.y)) - space;
          if (y1 - y0 <= 20) continue;
          const axis = (y0 + y1) / 2;
          const originX = FRAME.x + 8;
          const rel = (o: Span, dy: number): Span => ({ x1: o.x1 - GUTTER - originX, x2: o.x2 + GUTTER - originX, y: o.y + dy - axis });
          const drawn = illustrate({
            width: FRAME.right - FRAME.x - 16,
            up: axis - y0,
            down: y1 - axis,
            obstacles: top.spans.map((o) => rel(o, space - 4)),
            floors: pins.spans.map((f) => rel(f, -(space - 4))),
            minScale,
            straight,
          });
          if (drawn === undefined) continue;
          // a smaller top band only for a view a tenth larger
          if (best === undefined || drawn.scale >= best.scale * 1.1) best = { top, pins, axis, ...drawn };
        }
        if (best !== undefined) return best;
      }
    }
    return undefined;
  };
  // last of all the bands come a little closer (`BAND_SPACE_MIN`), still clearly apart
  const best = tryAll(ASSEMBLY_SCALE.min) ?? tryAll(VIEW_FLOOR) ?? tryAll(VIEW_FLOOR, BAND_SPACE_MIN) ?? tryAll(VIEW_LAST, BAND_SPACE_MIN);
  if (best === undefined) return undefined;
  const composition = [
    photo,
    best.top.cut.svg,
    bom.svg,
    best.top.notes.svg,
    `<g class="ra-assembly-band" transform="translate(${n(FRAME.x + 8)} ${n(best.axis)})">${best.markup}</g>`,
    best.pins.svg,
  ].join('');
  const sheet = framedSvg(
    spec,
    {
      markup: `<g class="ra-drawing ra-bands ra-spaced" font-family="${esc(fontStack())}"><g transform="translate(${n(-FRAME.x)} ${n(-FRAME.y)})">${composition}</g></g>`,
      width: COMPOSITION.width,
      height,
    },
    { fonts: false, head: `<style>${fontFaces()}${best.top.cut.marking ? markingFontFace(drawing.trunkWire?.jacketMarking?.font) : ''}</style>` },
  );
  return { svg: sheet };
}
