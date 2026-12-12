/**
 * The sheet frame's geometry: one border, one title block, one state stamp, for
 * every sheet WireHub prints (build sheet, continuity spec, drawing, formboard,
 * BOM, labels, schematic). Everything is computed here, in millimetres, from a
 * `SheetFrameSpec`; the SVG and HTML renderers only draw what this file
 * decided, so a sheet carries the same frame wherever it is rendered, and a
 * test can measure every cell without a browser.
 *
 * The title-block layouts are data (`TITLE_BLOCKS`): the ANSI layout is a
 * full-width block along the bottom edge, the ISO 7200 layout a block at the
 * bottom right. Which one a sheet uses is a setting (Settings › Documents),
 * defaulting to the paper's own convention (`PAPERS[paper].standard`). The
 * studio block (`studio`, a toggle in the same settings) is a classic
 * three-row block across the bottom, laid out on a grid of proportions
 * (`STUDIO_GRID`) rather than rows of cells.
 *
 * Drawing language, after the schematic: IBM Plex Sans for words, IBM Plex Mono
 * for identifiers (part number, revision, sheet), 0.5 pt hairlines, small
 * upper-case captions over larger values.
 */

import { ellipsize, fitText, plexWidth, stackWidth, wrapLines, type Measure, type PlexKind } from './measure.ts';
import { PAPERS, paperSize, paperSizeCode, paperText, type Orientation, type PaperId, type TitleBlockLayoutId } from './paper.ts';

/* ------------------------------------------------------------------ *
 * The spec
 * ------------------------------------------------------------------ */

export interface RevisionRow {
  rev: string;
  description: string;
  date?: string;
  by?: string;
}

export interface FrameLogo {
  pngBase64: string;
  /** width over height */
  aspect: number;
}

export interface FrameExtras {
  material?: string;
  /** general notes, one per line */
  notes?: readonly string[];
  tolerances?: readonly (readonly [string, string])[];
  /** the units note (the studio block's UNITS cell), one line each: `ALL DIMENSIONS ARE` … */
  units?: readonly string[];
  /** the studio block's SCALE, WEIGHT and FINISH cells; absent prints `-` */
  scale?: string;
  weight?: string;
  finish?: string;
}

export interface SheetFrameSpec {
  paper: PaperId;
  orientation: Orientation;
  standard: TitleBlockLayoutId;
  /** `full`: the whole title block; `strip`: the one-row strip continuation pages, tiles and label sheets carry */
  variant: 'full' | 'strip';
  /** the document's kind, the title cell's caption: `Build sheet` */
  kind: string;
  org?: string;
  logo?: FrameLogo;
  /** the organisation's rights line and website (the studio block's rights cell) */
  rights?: string;
  website?: string;
  title: string;
  pn?: string;
  rev?: string;
  /** `RELEASED`, `UNAPPROVED · awaiting approval`, … */
  state?: string;
  drawn?: string;
  checked?: string;
  date?: string;
  /** `2 of 5`; absent hides the cell on a full block, and leaves it for the page counter on a strip */
  sheet?: string;
  /** a revision table above the title block (drawings) */
  revisions?: readonly RevisionRow[];
  extras?: FrameExtras;
  /** paper edge to border, mm (default `FRAME_METRICS.margin`); a label sheet, whose stock owns most of the page, keeps its frame to the edge band */
  inset?: number;
  /** the full block's rows a little lower (`COMPACT_ROWS`), for a sheet that wants the room (today's drawing sheet); every field stays */
  compact?: boolean;
  /**
   * `stack`: the title is fitted (shrunk to its floor, then set on two lines) for the widest face its
   * stack may print in (`stackWidth`), so it stays in its cell where the embedded face is not loaded
   * (today's drawing sheet, bands 8). Absent: measured in the embedded face alone.
   */
  titleFit?: 'stack';
}

/** How much lower a compact block's rows are. */
export const COMPACT_ROWS = 0.86;

/** The studio grid's row heights for a spec, mm. */
function gridRows(spec: Pick<SheetFrameSpec, 'compact'>): readonly number[] {
  return spec.compact === true ? STUDIO_GRID.rows.map((r) => Math.round(r * COMPACT_ROWS * 100) / 100) : STUDIO_GRID.rows;
}

/* ------------------------------------------------------------------ *
 * Metrics, shared by every sheet
 * ------------------------------------------------------------------ */

export const FRAME_METRICS = {
  /** paper edge to border, mm */
  margin: 8,
  /** border to content, mm (flow documents; drawings place their own content) */
  pad: 4,
  /** gap between the content area and the revision table or title block, mm */
  gap: 2.5,
  /** hairline, mm (0.5 pt) */
  rule: 0.1764,
  /** the border, mm (0.75 pt) */
  border: 0.2646,
  /** cell padding, mm */
  cellX: 1.4,
  /** the strip's height, mm */
  stripHeight: 7.5,
  /** type, pt */
  captionPt: 4.8,
  valuePt: 8.5,
  titlePt: 9.5,
  stripCaptionPt: 4.2,
  stripValuePt: 7,
  /** the revision table */
  revisionWidth: 118,
  revisionRow: 4.2,
  revisionMax: 5,
  /** the stamp, mm */
  stampHeight: 4.6,
} as const;

export const PT_MM = 25.4 / 72;

export type Field = 'org' | 'title' | 'pn' | 'rev' | 'state' | 'drawn' | 'checked' | 'date' | 'paper' | 'sheet';

interface CellDef {
  field: Field;
  span: number;
}

interface RowDef {
  height: number;
  cells: readonly CellDef[];
}

export interface TitleBlockLayout {
  id: TitleBlockLayoutId;
  label: string;
  /** the full block: its width (`null` = the whole frame) and rows */
  full: { width: number | null; rows: readonly RowDef[] };
  /** the strip: one row, the whole frame */
  strip: RowDef;
  /** a block laid out on a grid instead of rows (the studio block): `full.rows` is then empty */
  grid?: typeof STUDIO_GRID;
}

/**
 * The studio block's grid: three rows (mm), and column edges as fractions of the
 * frame's width, from a classic hand-drawn US Letter sheet. Row 1 carries
 * TITLE | PART NUMBER | REVISION | MATERIAL; under it the logo, the rights
 * line, UNITS and TOLERANCES each span rows 2 and 3, and the right part splits
 * into DESIGNER | DATE | SIZE | SCALE over WEIGHT | FINISH | SHEET.
 */
export const STUDIO_GRID = {
  rows: [10.6, 11.25, 10.65],
  /** logo | rights | units | tolerances | revision column | date | size | scale */
  cols: [0, 0.2899, 0.4315, 0.5471, 0.6602, 0.7732, 0.8864, 0.9429, 1],
  valuePt: 12,
  smallPt: 6,
} as const;

const STRIP_CELLS: readonly CellDef[] = [
  { field: 'org', span: 2.1 },
  { field: 'title', span: 4.2 },
  { field: 'pn', span: 2.2 },
  { field: 'rev', span: 0.7 },
  { field: 'state', span: 1.5 },
  { field: 'paper', span: 0.95 },
  { field: 'sheet', span: 1.05 },
];

export const TITLE_BLOCKS: Readonly<Record<TitleBlockLayoutId, TitleBlockLayout>> = {
  ansi: {
    id: 'ansi',
    label: 'ANSI (full-width block)',
    full: {
      width: null,
      rows: [
        { height: 11, cells: [{ field: 'title', span: 4.4 }, { field: 'pn', span: 2.6 }, { field: 'rev', span: 1 }, { field: 'state', span: 1.9 }] },
        {
          height: 9,
          cells: [
            { field: 'org', span: 3.6 },
            { field: 'drawn', span: 1.3 },
            { field: 'checked', span: 1.3 },
            { field: 'date', span: 1.3 },
            { field: 'paper', span: 1.2 },
            { field: 'sheet', span: 1.1 },
          ],
        },
      ],
    },
    strip: { height: FRAME_METRICS.stripHeight, cells: STRIP_CELLS },
  },
  iso: {
    id: 'iso',
    label: 'ISO 7200 (block at the bottom right)',
    full: {
      width: 180,
      rows: [
        { height: 8.5, cells: [{ field: 'org', span: 3.2 }, { field: 'state', span: 1.6 }] },
        { height: 10.5, cells: [{ field: 'title', span: 1 }] },
        { height: 8.5, cells: [{ field: 'pn', span: 2.4 }, { field: 'rev', span: 0.8 }, { field: 'paper', span: 1 }] },
        { height: 8.5, cells: [{ field: 'drawn', span: 1 }, { field: 'checked', span: 1 }, { field: 'date', span: 1 }, { field: 'sheet', span: 0.8 }] },
      ],
    },
    strip: { height: FRAME_METRICS.stripHeight, cells: STRIP_CELLS },
  },
  studio: {
    id: 'studio',
    label: 'Studio block',
    full: { width: null, rows: [] },
    strip: { height: FRAME_METRICS.stripHeight, cells: STRIP_CELLS },
    grid: STUDIO_GRID,
  },
};

/* ------------------------------------------------------------------ *
 * Geometry
 * ------------------------------------------------------------------ */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Tone = 'ink' | 'muted' | 'ok' | 'warn';

export interface FrameText {
  lines: string[];
  /** pt */
  size: number;
  kind: PlexKind;
  tone: Tone;
}

export type StudioField = 'material' | 'units' | 'tolerances' | 'logo' | 'rights' | 'scale' | 'weight' | 'finish';

export interface FrameCell extends Rect {
  field: Field | StudioField | 'notes' | 'revision';
  caption: string;
  /** the value, fitted: every line measures within the cell */
  value: FrameText;
  /** the caption's size, pt */
  captionPt: number;
  /** the logo, inside the org cell: its box */
  logo?: Rect & { pngBase64: string };
  /** where the value starts, mm from the cell's left (a logo pushes it right) */
  inset: number;
  /** `middle`: the value lines are centred across the cell (the studio block); default: from `inset` */
  align?: 'start' | 'middle';
  /** `middle`: the lines are centred down the room under the caption (`valueTop`); default: stacked up from the bottom edge */
  valign?: 'bottom' | 'middle';
  /** where the value's room starts, mm from the cell's top (with `valign: 'middle'`) */
  valueTop?: number;
  /** no rule around it: a column of text inside another cell (the tolerance table) */
  bare?: boolean;
  /** a short word set at the caption's size, right-aligned on the caption's line (the studio block's state, in REVISION) */
  note?: { text: string; size: number; kind: PlexKind; tone: Tone };
  /**
   * The SVG holds each value line to its measured width (`textLength`), so a viewer that sets it in
   * a wider face than the embedded one still keeps it in the cell (the title under `titleFit: 'stack'`).
   */
  holdWidth?: true;
}

export interface FrameGeometry {
  spec: SheetFrameSpec;
  page: { width: number; height: number };
  border: Rect;
  /** the title block (or strip) */
  title: Rect;
  titleCells: FrameCell[];
  revision?: Rect;
  revisionCells: FrameCell[];
  /** what is left for the sheet's own drawing, inside the border */
  content: Rect;
  /** the state stamp's word, when the state calls for one */
  stamp?: string;
}

const STAMPED = /^(UNRELEASED|UNAPPROVED|DRAFT|PRELIM\w*|OBSOLETE|SUPERSEDED|REJECTED|WITHDRAWN)\b/i;

/** The word the corner stamp carries for a state, or `undefined` for a quiet one (released, or none given). */
export function stampOf(state: string | undefined): string | undefined {
  if (state === undefined) return undefined;
  const m = STAMPED.exec(state.trim());
  return m === null ? undefined : (m[1] as string).toUpperCase();
}

/** A saved revision's approval, as a printed sheet states it. */
export interface PrintedApproval {
  state: 'submitted' | 'approved' | 'rejected';
  by: string;
  at: string;
}

/**
 * The state word a printed sheet carries for what it prints — one rule for the
 * server render and the in-app preview. The working copy is UNRELEASED. Saving
 * does not certify (SPEC): a saved revision reads SAVED VERSION unless the
 * sheet names its own state. A recorded release remains effective across policy changes.
 */
export function printedState(target: 'working' | number, sheetStatus: string | undefined, approvals?: { approval?: PrintedApproval }, release?: { by: string; at: string; changeOrder?: string }): string {
  if (target === 'working') return 'UNRELEASED';
  const a = approvals?.approval;
  if (release?.changeOrder !== undefined) return `RELEASED · ${release.changeOrder} · ${release.by} ${release.at.slice(0, 10)}`;
  if (release !== undefined && approvals !== undefined && a?.state !== 'approved') return `RELEASED · ${release.by} ${release.at.slice(0, 10)}`;
  if (approvals === undefined) return sheetStatus ?? (release === undefined ? 'SAVED VERSION' : `RELEASED · ${release.by} ${release.at.slice(0, 10)}`);
  return a?.state === 'approved' ? `RELEASED · approved by ${a.by} ${a.at.slice(0, 10)}` : `UNAPPROVED · ${a?.state === 'submitted' ? 'awaiting approval' : a?.state === 'rejected' ? 'rejected' : 'not approved'}`;
}

/**
 * What a sheet's REV cell prints for a target, and the design revision label printed elsewhere on
 * the sheet (`version`): a drawing's revision is its own, so REV is the drawing's revision when it
 * has one, else the design revision label (`label`, short: `3`; the working copy a dash). `legacy`:
 * a revision released before this rule keeps printing its design label in REV, byte for byte.
 */
export function revisionCell(own: string | undefined, target: 'working' | number, label: string | undefined, legacy = false): { rev: string; version?: string } {
  const design = target === 'working' ? '—' : (label ?? String(target));
  if (legacy || own === undefined || own.trim() === '') return { rev: design };
  return target === 'working' ? { rev: own } : { rev: own, version: design };
}

export function toneOfState(state: string | undefined): Tone {
  if (state === undefined || state.trim() === '') return 'muted';
  if (stampOf(state) !== undefined) return 'warn';
  return /^RELEASED\b/i.test(state.trim()) ? 'ok' : 'ink';
}

const CAPTIONS: Readonly<Record<Field, string>> = {
  org: 'ISSUED BY',
  title: 'TITLE',
  pn: 'PART NUMBER',
  rev: 'REV',
  state: 'STATE',
  drawn: 'DRAWN',
  checked: 'CHECKED',
  date: 'DATE',
  paper: 'PAPER',
  sheet: 'SHEET',
};

function valueOf(spec: SheetFrameSpec, field: Field): { text: string; kind: PlexKind; tone: Tone } {
  const dash = '—';
  switch (field) {
    case 'org':
      return { text: spec.org ?? dash, kind: 'sans', tone: spec.org === undefined ? 'muted' : 'ink' };
    case 'title':
      return { text: spec.title === '' ? dash : spec.title, kind: 'semi', tone: 'ink' };
    case 'pn':
      return { text: spec.pn ?? dash, kind: 'monoMedium', tone: spec.pn === undefined ? 'muted' : 'ink' };
    case 'rev':
      return { text: spec.rev ?? dash, kind: 'monoMedium', tone: spec.rev === undefined ? 'muted' : 'ink' };
    case 'state':
      return { text: spec.state ?? dash, kind: 'semi', tone: toneOfState(spec.state) };
    case 'drawn':
      return { text: spec.drawn ?? dash, kind: 'sans', tone: spec.drawn === undefined ? 'muted' : 'ink' };
    case 'checked':
      return { text: spec.checked ?? dash, kind: 'sans', tone: spec.checked === undefined ? 'muted' : 'ink' };
    case 'date':
      return { text: spec.date ?? dash, kind: 'mono', tone: spec.date === undefined ? 'muted' : 'ink' };
    case 'paper':
      return { text: paperText(spec.paper), kind: 'mono', tone: 'ink' };
    case 'sheet':
      return { text: spec.sheet ?? '', kind: 'mono', tone: 'ink' };
  }
}

/**
 * The people a designer value names, one per entry, when it names more than one
 * ("A. Designer, B. Checker" → two): the title block prints one name per line.
 * A single name (or none) gives undefined and is set as before.
 */
export function namesOf(value: string | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  const names = value.split(',').map((name) => name.replace(/\s+/g, ' ').trim()).filter((name) => name !== '');
  return names.length > 1 ? names : undefined;
}

/** Each name on a line of its own, all at one size: the largest (≤ `size`) at which every name stands in `width`, ellipsized past the floor. */
function nameLines(names: readonly string[], width: number, size: number, kind: PlexKind): { lines: string[]; size: number } {
  const fitted = names.map((name) => fitText(name, width, size, kind, 1));
  const s = Math.min(...fitted.map((f) => f.size));
  return { lines: names.map((name) => ellipsize(name, width, s, kind)), size: s };
}

function makeCell(spec: SheetFrameSpec, def: CellDef, box: Rect, strip: boolean): FrameCell {
  const { cellX } = FRAME_METRICS;
  const captionPt = strip ? FRAME_METRICS.stripCaptionPt : FRAME_METRICS.captionPt;
  const base = strip ? FRAME_METRICS.stripValuePt : def.field === 'title' ? FRAME_METRICS.titlePt : FRAME_METRICS.valuePt;
  const v = valueOf(spec, def.field);
  let inset = cellX;
  let logo: FrameCell['logo'];
  if (def.field === 'org' && spec.logo !== undefined && !strip) {
    // under the caption, never over it
    const top = 0.7 + captionPt * PT_MM + 0.5;
    const lh = box.h - top - 0.8;
    const lw = Math.min(lh * spec.logo.aspect, box.w * 0.4);
    logo = { x: box.x + cellX, y: box.y + top, w: lw, h: lw / spec.logo.aspect, pngBase64: spec.logo.pngBase64 };
    inset = cellX + lw + 1.6;
  }
  const width = box.w - inset - cellX;
  const maxWidth = width / PT_MM;
  const measure = def.field === 'title' && spec.titleFit === 'stack' ? stackWidth : plexWidth;
  let fitted = fitText(v.text, maxWidth, base, v.kind, 1, measure);
  const names = def.field === 'drawn' ? namesOf(spec.drawn) : undefined;
  if (names !== undefined) {
    // several designers: one name per line, stacked under the caption inside the cell (the strip has one line: kept as is)
    const captionBottom = 0.7 + captionPt * PT_MM;
    const cap = (box.h - 1.2 - captionBottom) / ((names.length - 0.2) * PT_MM * 1.18);
    if (!strip) fitted = nameLines(names, maxWidth, Math.min(base, cap), v.kind);
  } else if (def.field === 'title' && fitted.lines[0] !== v.text.replace(/\s+/g, ' ').trim()) {
    // too long for one line even shrunk: wrap to a second line, at a size whose two lines
    // stack under the caption inside the cell, then shrink to the floor and ellipsize
    const captionBottom = 0.7 + captionPt * PT_MM;
    const cap = (box.h - 1.2 - captionBottom) / (1.8 * PT_MM * 1.18);
    fitted = fitText(v.text, maxWidth, Math.min(base, cap), v.kind, 2, measure);
  }
  return {
    ...box,
    field: def.field,
    caption: def.field === 'title' ? spec.kind.toUpperCase() : CAPTIONS[def.field],
    value: { lines: fitted.lines, size: fitted.size, kind: v.kind, tone: v.tone },
    captionPt,
    ...(logo === undefined ? {} : { logo }),
    inset,
    ...(def.field === 'title' && spec.titleFit === 'stack' ? { holdWidth: true as const } : {}),
  };
}

function rowCells(spec: SheetFrameSpec, row: RowDef, x: number, y: number, width: number, strip: boolean): FrameCell[] {
  const cells = row.cells.filter((c) => c.field !== 'sheet' || spec.sheet !== undefined);
  const total = cells.reduce((sum, c) => sum + c.span, 0);
  let cx = x;
  return cells.map((def, i) => {
    const w = i === cells.length - 1 ? x + width - cx : Math.round(((width * def.span) / total) * 1000) / 1000;
    const cell = makeCell(spec, def, { x: cx, y, w, h: row.height }, strip);
    cx += w;
    return cell;
  });
}

function extrasRow(spec: SheetFrameSpec, x: number, y: number, width: number, forceHeight?: number): { cells: FrameCell[]; height: number } | undefined {
  const e = spec.extras;
  if (e === undefined) return undefined;
  const tol = e.tolerances ?? [];
  const notes = e.notes ?? [];
  if (e.material === undefined && notes.length === 0 && tol.length === 0) return undefined;
  const small = FRAME_METRICS.stripValuePt;
  const defs: { field: FrameCell['field']; caption: string; span: number; text: string[]; kind: PlexKind }[] = [
    { field: 'material', caption: 'MATERIAL', span: 1.3, text: [e.material ?? '—'], kind: 'sans' },
    { field: 'notes', caption: 'NOTES', span: 3.4, text: notes.length === 0 ? ['—'] : [...notes], kind: 'sans' },
    { field: 'tolerances', caption: 'TOLERANCES', span: 2.2, text: tol.map(([k, v]) => `${k}  ${v}`), kind: 'mono' },
  ];
  const shown = defs.filter((d) => d.field !== 'tolerances' || tol.length > 0);
  const total = shown.reduce((s, d) => s + d.span, 0);
  const widths: number[] = [];
  let used = 0;
  shown.forEach((d, i) => {
    const w = i === shown.length - 1 ? width - used : Math.round(((width * d.span) / total) * 1000) / 1000;
    widths.push(w);
    used += w;
  });
  // every note wraps onto the lines it needs (a long rights line takes two), all at one size; the
  // row grows to hold them — or, where its height is fixed, the text steps down a size until it fits
  const setAt = (size: number): { lines: string[][]; height: number; fits: boolean } => {
    const lines = shown.map((d, i) => {
      const room = (widths[i] as number) - 2 * FRAME_METRICS.cellX;
      return d.text.flatMap((t) => wrapLines(t.replace(/\s+/g, ' ').trim(), room / PT_MM, size, d.kind));
    });
    const fitsWidth = lines.every((cell, i) => cell.every((l) => plexWidth(l, size, shown[i]!.kind) <= ((widths[i] as number) - 2 * FRAME_METRICS.cellX) / PT_MM));
    const height = Math.max(9, 4.6 + Math.max(...lines.map((l) => l.length)) * size * PT_MM * 1.25);
    return { lines, height, fits: fitsWidth && (forceHeight === undefined || height <= forceHeight + 0.01) };
  };
  let set = setAt(small);
  let size = small;
  for (const scale of [0.92, 0.85, 0.8]) {
    if (set.fits) break;
    size = small * scale;
    set = setAt(size);
  }
  const height = forceHeight ?? set.height;
  let cx = x;
  const cells = shown.map((d, i) => {
    const w = widths[i] as number;
    const room = w - 2 * FRAME_METRICS.cellX;
    // the last resort, where even the smallest size cannot hold it: one line per note, ellipsized
    const lines = set.fits ? (set.lines[i] as string[]) : d.text.map((t) => fitText(t, room / PT_MM, size, d.kind, 1).lines[0] ?? '');
    const cell: FrameCell = {
      x: cx,
      y,
      w,
      h: height,
      field: d.field,
      caption: d.caption,
      value: { lines, size, kind: d.kind, tone: 'ink' },
      captionPt: FRAME_METRICS.captionPt,
      inset: FRAME_METRICS.cellX,
    };
    cx += w;
    return cell;
  });
  return { cells, height };
}

function revisionCells(rows: readonly RevisionRow[], box: Rect): FrameCell[] {
  const cols = [
    { id: 'REV', w: 12, kind: 'monoMedium' as PlexKind },
    { id: 'DESCRIPTION', w: box.w - 12 - 20 - 14, kind: 'sans' as PlexKind },
    { id: 'DATE', w: 20, kind: 'mono' as PlexKind },
    { id: 'BY', w: 14, kind: 'sans' as PlexKind },
  ];
  const cells: FrameCell[] = [];
  const head = FRAME_METRICS.revisionRow;
  const size = 6.4;
  const trimmed = rows.length > FRAME_METRICS.revisionMax ? rows.slice(rows.length - (FRAME_METRICS.revisionMax - 1)) : rows;
  const earlier = rows.length - trimmed.length;
  const lines: { rev: string; description: string; date: string; by: string }[] = [
    ...(earlier > 0 ? [{ rev: '…', description: `${earlier} earlier revision${earlier === 1 ? '' : 's'}`, date: '', by: '' }] : []),
    ...trimmed.map((r) => ({ rev: r.rev, description: r.description, date: r.date ?? '', by: r.by ?? '' })),
  ];
  let cx = box.x;
  cols.forEach((col) => {
    cells.push({
      x: cx, y: box.y, w: col.w, h: head, field: 'revision', caption: col.id, captionPt: FRAME_METRICS.captionPt, inset: FRAME_METRICS.cellX,
      value: { lines: [], size, kind: col.kind, tone: 'muted' },
    });
    lines.forEach((row, i) => {
      const text = col.id === 'REV' ? row.rev : col.id === 'DESCRIPTION' ? row.description : col.id === 'DATE' ? row.date : row.by;
      const fit = fitText(text === '' ? ' ' : text, (col.w - 2 * FRAME_METRICS.cellX) / PT_MM, size, col.kind, 1);
      cells.push({
        x: cx, y: box.y + head * (i + 1), w: col.w, h: head, field: 'revision', caption: '', captionPt: 0, inset: FRAME_METRICS.cellX,
        value: { lines: text === '' ? [] : fit.lines, size: fit.size, kind: col.kind, tone: 'ink' },
      });
    });
    cx += col.w;
  });
  return cells;
}

/* ------------------------------------------------------------------ *
 * The studio block
 * ------------------------------------------------------------------ */

/** Room under a caption, mm from the cell's top. */
const studioValueTop = (captioned: boolean): number => (captioned ? 0.7 + FRAME_METRICS.captionPt * PT_MM + 0.5 : 0.8);
const LINE = 1.18;

/** One value fitted into a box: one line at `size` (shrinking to 80 %), else two lines at a size two lines fit the height at. */
function fitValue(text: string, widthMm: number, heightMm: number, size: number, kind: PlexKind, maxLines: number, measure: Measure = plexWidth): { lines: string[]; size: number } {
  const width = widthMm / PT_MM;
  const one = Math.min(size, heightMm / (LINE * PT_MM));
  const single = fitText(text, width, one, kind, 1, measure);
  if (maxLines === 1 || single.lines[0] === text.replace(/\s+/g, ' ').trim()) return single;
  return fitText(text, width, Math.min(size, heightMm / (maxLines * LINE * PT_MM)), kind, maxLines, measure);
}

/** Several short lines (the rights, the units), each wrapped to the width, all at one size, stepping down until they stand in the height. */
function fitParagraphs(paragraphs: readonly string[], widthMm: number, heightMm: number, size: number, kind: PlexKind): { lines: string[]; size: number } {
  const width = widthMm / PT_MM;
  let s = size;
  for (const scale of [1, 0.92, 0.85, 0.8, 0.7]) {
    s = size * scale;
    const lines = paragraphs.flatMap((p) => wrapLines(p.replace(/\s+/g, ' ').trim(), width, s, kind));
    if (lines.length * s * PT_MM * LINE <= heightMm && lines.every((l) => plexWidth(l, s, kind) <= width)) return { lines, size: s };
  }
  // the last resort: as many lines as stand, each cut to the width
  const lines = paragraphs.flatMap((p) => wrapLines(p.replace(/\s+/g, ' ').trim(), width, s, kind));
  const keep = Math.max(1, Math.floor(heightMm / (s * PT_MM * LINE)));
  return { lines: lines.slice(0, keep).map((l) => ellipsize(l, width, s, kind)), size: s };
}

function studioCells(spec: SheetFrameSpec, rect: Rect): FrameCell[] {
  const { cols, valuePt, smallPt } = STUDIO_GRID;
  const rows = gridRows(spec);
  const { cellX, captionPt } = FRAME_METRICS;
  const dash = '-';
  const e = spec.extras;
  const xAt = (i: number): number => rect.x + rect.w * (cols[i] as number);
  const yAt = (r: number): number => rect.y + rows.slice(0, r).reduce((a, b) => a + b, 0);
  const box = (c0: number, c1: number, r0: number, r1: number): Rect => {
    const x = xAt(c0);
    const y = yAt(r0);
    return { x, y, w: xAt(c1) - x, h: yAt(r1) - y };
  };
  const cells: FrameCell[] = [];
  const valueCell = (field: FrameCell['field'], caption: string, b: Rect, text: string, kind: PlexKind, tone: Tone, maxLines = 1, size: number = valuePt): FrameCell => {
    const top = studioValueTop(caption !== '');
    const fit = fitValue(text, b.w - 2 * cellX, b.h - top - 0.6, size, kind, maxLines, field === 'title' && spec.titleFit === 'stack' ? stackWidth : plexWidth);
    const cell: FrameCell = { ...b, field, caption, captionPt, value: { lines: fit.lines, size: fit.size, kind, tone }, inset: cellX, align: 'middle', valign: 'middle', valueTop: top, ...(field === 'title' && spec.titleFit === 'stack' ? { holdWidth: true as const } : {}) };
    cells.push(cell);
    return cell;
  };
  const known = (v: string | undefined): v is string => v !== undefined && v.trim() !== '';
  const plain = (v: string | undefined, kind: PlexKind = 'sans'): [string, PlexKind, Tone] => [known(v) ? v : dash, kind, known(v) ? 'ink' : 'muted'];

  // row 1: TITLE | PART NUMBER | REVISION | MATERIAL (or, on a sheet with no material, its STATE)
  const titleCaption = spec.kind.toLowerCase() === 'drawing' ? 'TITLE' : spec.kind.toUpperCase();
  valueCell('title', titleCaption, box(0, 2, 0, 1), spec.title === '' ? dash : spec.title, 'semi', 'ink', 2);
  valueCell('pn', 'PART NUMBER', box(2, 4, 0, 1), ...plain(spec.pn, 'semi'), 2);
  const rev = valueCell('rev', 'REVISION', box(4, 5, 0, 1), ...plain(spec.rev, 'mono'));
  const material = e?.material;
  if (material !== undefined) {
    valueCell('material', 'MATERIAL', box(5, 8, 0, 1), ...plain(material), 2);
    // the release state, quietly: a short word on the REVISION caption's line (the stamp still marks an unreleased sheet)
    if (known(spec.state)) {
      const word = (spec.state.split('·')[0] as string).trim().toUpperCase();
      const room = (rev.w - 2 * cellX - plexWidth('REVISION', captionPt, 'sans', 0.06) * PT_MM - 1.5) / PT_MM;
      if (room > 4) rev.note = { text: ellipsize(word, room, captionPt, 'monoMedium'), size: captionPt, kind: 'monoMedium', tone: toneOfState(spec.state) };
    }
  } else {
    valueCell('state', 'STATE', box(5, 8, 0, 1), known(spec.state) ? spec.state : dash, 'semi', toneOfState(spec.state), 2, valuePt * 0.8);
  }

  // rows 2 and 3, left: the logo (or the organisation's name), the rights line and website
  const logoBox = box(0, 1, 1, 3);
  if (spec.logo !== undefined) {
    const room = { w: logoBox.w - 2 * cellX, h: logoBox.h - 2 * 1.2 };
    const w = Math.min(room.w, room.h * spec.logo.aspect);
    const h = w / spec.logo.aspect;
    cells.push({
      ...logoBox, field: 'logo', caption: '', captionPt, inset: cellX, value: { lines: [], size: valuePt, kind: 'semi', tone: 'ink' },
      logo: { x: logoBox.x + (logoBox.w - w) / 2, y: logoBox.y + (logoBox.h - h) / 2, w, h, pngBase64: spec.logo.pngBase64 },
    });
  } else {
    valueCell('logo', '', logoBox, spec.org ?? '', 'semi', 'ink', 2);
  }
  const rightsBox = box(1, 2, 1, 3);
  const rightsText = [...(known(spec.rights) ? [spec.rights.toUpperCase()] : []), ...(known(spec.website) ? [spec.website.toUpperCase()] : [])];
  const rights = fitParagraphs(rightsText, rightsBox.w - 2 * cellX, rightsBox.h - 1.6, smallPt, 'sans');
  cells.push({ ...rightsBox, field: 'rights', caption: '', captionPt, inset: cellX, value: { lines: rights.lines, size: rights.size, kind: 'sans', tone: 'ink' }, align: 'middle', valign: 'middle', valueTop: 0.8 });

  // UNITS and TOLERANCES (a drawing's), else who CHECKED it
  const tol = e?.tolerances ?? [];
  const units = e?.units ?? [];
  if (units.length > 0 || tol.length > 0) {
    const unitsBox = box(2, 3, 1, 3);
    const top = studioValueTop(true);
    const u = fitParagraphs(units.length === 0 ? [dash] : units, unitsBox.w - 2 * cellX, unitsBox.h - top - 0.6, smallPt, 'sans');
    cells.push({ ...unitsBox, field: 'units', caption: 'UNITS', captionPt, inset: cellX, value: { lines: u.lines, size: u.size, kind: 'sans', tone: 'ink' }, align: 'middle', valign: 'middle', valueTop: top });
    const tolBox = box(3, 4, 1, 3);
    cells.push({ ...tolBox, field: 'tolerances', caption: 'TOLERANCES', captionPt, inset: cellX, value: { lines: [], size: smallPt, kind: 'sans', tone: 'ink' } });
    const shown = tol.slice(0, 6);
    const gapMm = 1.6;
    const roomW = tolBox.w - 2 * cellX;
    const roomH = tolBox.h - top - 0.6;
    let size = smallPt;
    for (const scale of [1, 0.92, 0.85, 0.8, 0.7]) {
      size = smallPt * scale;
      const kw = Math.max(0, ...shown.map(([k]) => plexWidth(k, size, 'mono'))) * PT_MM;
      const vw = Math.max(0, ...shown.map(([, v]) => plexWidth(v, size, 'mono'))) * PT_MM;
      if (kw + gapMm + vw <= roomW && shown.length * size * PT_MM * LINE <= roomH) break;
    }
    const kw = Math.max(0, ...shown.map(([k]) => plexWidth(k, size, 'mono'))) * PT_MM;
    const vw = Math.max(0, ...shown.map(([, v]) => plexWidth(v, size, 'mono'))) * PT_MM;
    // keys and values as two columns, centred in the cell; what still does not fit is cut
    const keyW = Math.min(kw, roomW * 0.55);
    const valW = Math.min(vw, roomW - keyW - gapMm);
    const left = tolBox.x + cellX + Math.max(0, (roomW - keyW - gapMm - valW) / 2);
    const column = (x: number, w: number, texts: string[]): void => {
      cells.push({
        x, y: tolBox.y, w, h: tolBox.h, field: 'tolerances', caption: '', captionPt: 0, inset: 0, bare: true, valign: 'middle', valueTop: top,
        value: { lines: texts.map((t) => ellipsize(t, w / PT_MM, size, 'mono')), size, kind: 'mono', tone: 'ink' },
      });
    };
    if (shown.length > 0) {
      column(left, keyW, shown.map(([k]) => k));
      column(left + keyW + gapMm, valW, shown.map(([, v]) => v));
    }
  } else {
    valueCell('checked', 'CHECKED', box(2, 4, 1, 3), ...plain(spec.checked), 2);
  }

  // rows 2 and 3, right: DESIGNER | DATE | SIZE | SCALE over WEIGHT | FINISH | SHEET
  const designers = namesOf(spec.drawn);
  if (designers === undefined) valueCell('drawn', 'DESIGNER', box(4, 5, 1, 2), ...plain(spec.drawn));
  else {
    // several designers: one name per line, as large as they all stand in the cell
    const b = box(4, 5, 1, 2);
    const top = studioValueTop(true);
    const fit = nameLines(designers, (b.w - 2 * cellX) / PT_MM, Math.min(valuePt, (b.h - top - 0.6) / (designers.length * LINE * PT_MM)), 'sans');
    cells.push({ ...b, field: 'drawn', caption: 'DESIGNER', captionPt, value: { lines: fit.lines, size: fit.size, kind: 'sans', tone: 'ink' }, inset: cellX, align: 'middle', valign: 'middle', valueTop: top });
  }
  valueCell('date', 'DATE', box(5, 6, 1, 2), ...plain(spec.date, 'mono'));
  valueCell('paper', 'SIZE', box(6, 7, 1, 2), paperSizeCode(spec.paper), 'mono', 'ink');
  valueCell('scale', 'SCALE', box(7, 8, 1, 2), ...plain(e?.scale, 'mono'));
  valueCell('weight', 'WEIGHT', box(4, 5, 2, 3), ...plain(e?.weight));
  valueCell('finish', 'FINISH', box(5, 6, 2, 3), ...plain(e?.finish));
  valueCell('sheet', 'SHEET', box(6, 8, 2, 3), spec.sheet ?? '', 'mono', 'ink');
  return cells;
}

export function frameGeometry(spec: SheetFrameSpec): FrameGeometry {
  const { gap } = FRAME_METRICS;
  const margin = spec.inset ?? FRAME_METRICS.margin;
  const page = paperSize(spec.paper, spec.orientation);
  const border: Rect = { x: margin, y: margin, w: page.width - 2 * margin, h: page.height - 2 * margin };
  const layout = TITLE_BLOCKS[spec.standard];
  let titleCells: FrameCell[] = [];
  let titleRect: Rect;
  if (spec.variant === 'strip') {
    const h = layout.strip.height;
    titleRect = { x: border.x, y: border.y + border.h - h, w: border.w, h };
    titleCells = rowCells(spec, layout.strip, titleRect.x, titleRect.y, titleRect.w, true);
  } else if (layout.grid !== undefined) {
    // the studio block carries the material, units and tolerances in its own cells: no notes row over it
    const h = gridRows(spec).reduce((a, b) => a + b, 0);
    titleRect = { x: border.x, y: border.y + border.h - h, w: border.w, h };
    titleCells = studioCells(spec, titleRect);
  } else {
    const fullRows = spec.compact === true ? layout.full.rows.map((r) => ({ ...r, height: Math.round(r.height * COMPACT_ROWS * 100) / 100 })) : layout.full.rows;
    const width = layout.full.width === null ? border.w : Math.min(layout.full.width, border.w);
    // ANSI stacks the notes row over the block; ISO has room beside it and puts them there
    const beside = layout.full.width !== null && border.w - width >= 60;
    const stacked = beside ? undefined : extrasRow(spec, 0, 0, width);
    const rowsHeight = fullRows.reduce((s, r) => s + r.height, 0) + (stacked?.height ?? 0);
    titleRect = { x: border.x + border.w - width, y: border.y + border.h - rowsHeight, w: width, h: rowsHeight };
    let y = titleRect.y;
    if (stacked !== undefined) {
      const placed = extrasRow(spec, titleRect.x, y, width);
      if (placed !== undefined) {
        titleCells.push(...placed.cells);
        y += placed.height;
      }
    }
    for (const row of fullRows) {
      titleCells.push(...rowCells(spec, row, titleRect.x, y, width, false));
      y += row.height;
    }
    if (beside) {
      const placed = extrasRow(spec, border.x, titleRect.y, border.w - width, rowsHeight);
      if (placed !== undefined) titleCells.push(...placed.cells);
    }
  }
  let revision: Rect | undefined;
  let cells: FrameCell[] = [];
  let bottom = titleRect.y;
  // the studio block has no revision table: the sheet carries its revision in the block alone
  if (spec.revisions !== undefined && layout.grid === undefined) {
    const shown = Math.min(spec.revisions.length, FRAME_METRICS.revisionMax);
    const h = FRAME_METRICS.revisionRow * (shown + 1);
    revision = { x: border.x + border.w - FRAME_METRICS.revisionWidth, y: titleRect.y - h, w: FRAME_METRICS.revisionWidth, h };
    cells = revisionCells(spec.revisions, revision);
    bottom = revision.y;
  }
  const content: Rect = { x: border.x, y: border.y, w: border.w, h: bottom - gap - border.y };
  const stamp = stampOf(spec.state);
  return { spec, page, border, title: titleRect, titleCells, ...(revision === undefined ? {} : { revision }), revisionCells: cells, content, ...(stamp === undefined ? {} : { stamp }) };
}

/** The widest a stamp's word prints, mm (for layout checks and HTML boxes). */
export function stampWidth(word: string): number {
  return plexWidth(word, 7, 'monoMedium', 0.06) * PT_MM + 3.6;
}

/** The page's size in millimetres, for a spec. */
export function framePage(spec: Pick<SheetFrameSpec, 'paper' | 'orientation'>): { width: number; height: number } {
  return paperSize(spec.paper, spec.orientation);
}

export { PAPERS };
