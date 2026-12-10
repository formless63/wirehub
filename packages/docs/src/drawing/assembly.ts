/**
 * The assembly illustration (`specs/assembly-art.md`): the built cable from the side, on the
 * drawing's second sheet. Each end's plug or overmold is drawn from its **profile** — side-view
 * line art at true scale (`ProfileArt`, `assets.ts`), keyed by the mold, hood or shell attached to
 * the connector, else the connector or its body — and every part at one scale, so they stand in
 * proportion. The cable between them is schematic: a band of the stock's diameter with a break
 * mark. A breakout's legs leave its mold as coloured lines in the design's order, to a column of
 * plugs; a separate lead (a whip) hangs under its end. Where the trunk continues through a breakout
 * (`Drawing.mainLine`), the cable runs on to the plug at the far end of the line, the breakout's
 * mold sits on the cable where it falls along the line, and its other legs hang from it as branch
 * leads, each with its own length. Balloons carry the first sheet's BOM line numbers; dimensions
 * are the lengths the first sheet prints.
 *
 * It is drawn from the same `Drawing` the first sheet is, so the two never disagree. A part with
 * no profile gets a plain dashed outline captioned "Generic outline", never a blank.
 * Deterministic: no clock, no randomness; coordinates are rounded.
 */

import { breakoutsOf, findConnector, findWire, mainLineOf, type CableDesign, type Db } from '@wirehub/model';

import { PLEX_MONO_STACK, plexWidth } from '../frame/measure.ts';
import { escapeHtml } from '../text.ts';
import { pathBox, profileView, registeredProfile, type ProfileView } from './assets.ts';
import { PIN_COLORS, ringPaint, trunkSegment, type BomRow, type Drawing, type DrawingPort } from './model.ts';

const R = (v: number): string => String(Math.round(v * 100) / 100);
const esc = escapeHtml;
const PT_PER_MM = 72 / 25.4;

/** A part placed in the illustration. */
interface Part {
  /** the view drawn (a profile's `view`: its top where it has one, so a mold's logo shows) */
  art: ProfileView;
  generic: boolean;
  /** the designator ("P2"), or what the BOM calls a mold */
  name: string;
  /** BOM line numbers this part answers to (the plug, its mold) */
  balloons: number[];
  /** the mold's part number, printed beside its balloon */
  note?: string;
  /** colours landing on its signal pins: the lines a breakout leg is drawn as */
  colors: string[];
  /** the paint of a `ring` fill (an RCA's or BNC's colour band) */
  ring?: string;
}

/** A view turned a quarter (`q` 1: clockwise on the sheet, -1: anticlockwise): its numbers turned, its art turned when drawn (`rotate`). */
type View = ProfileView & { rotate?: 90 | -90 };

function quarter(view: ProfileView, q: 1 | -1): View {
  const r = (p: readonly [number, number]): [number, number] => (q === 1 ? [-p[1], p[0]] : [p[1], -p[0]]);
  const [x0, y0, x1, y1] = view.box;
  const corners = [r([x0, y0]), r([x1, y0]), r([x0, y1]), r([x1, y1])];
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  return {
    ...view,
    box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
    exit: r(view.exit),
    ...(view.cableDir === undefined ? {} : { cableDir: r(view.cableDir) }),
    ...(view.mating === undefined ? {} : { mating: r(view.mating) }),
    ...(view.legs === undefined ? {} : { legs: view.legs.map(r) }),
    rotate: q === 1 ? 90 : -90,
  };
}

function width(art: ProfileView): number {
  return art.box[2] - art.box[0];
}

/* ------------------------------------------------------------------ *
 * Finding the art
 * ------------------------------------------------------------------ */

/** A plain plug or mold body, dashed, for a part nobody has drawn: clearly not the real outline. */
function genericProfile(kind: 'plug' | 'mold', round: boolean): ProfileView {
  const [len, half] = kind === 'mold' ? [42, 8] : round ? [44, 5.5] : [50, 8];
  const grip = kind === 'mold' ? 10 : 14;
  const stub = kind === 'mold' ? 0 : round ? 10 : 7;
  const body = len - stub;
  const stubHalf = round ? 2 : half * 0.6;
  const outline =
    `M0 ${-half * 0.45}L${grip} ${-half}L${body} ${-half}L${body} ${-stubHalf}` +
    (stub > 0 ? `L${len} ${-stubHalf}L${len} ${stubHalf}` : '') +
    `L${body} ${stubHalf}L${body} ${half}L${grip} ${half}L0 ${half * 0.45}Z`;
  return {
    box: [0, -half, len, half],
    fills: [{ d: outline, role: 'body' }],
    edges: `${outline}M${grip} ${-half}L${grip} ${half}`,
    exit: [0, 0],
    ...(kind === 'mold' ? {} : { mating: [len, 0] as const }),
  };
}

/** A small plain block for a part placed along a leg that nobody has drawn, `across` mm wide: dashed, clearly not the real outline. */
function genericInline(across: number): ProfileView {
  const [len, half] = [8, Math.max(3, across / 2 + 1)];
  const outline = `M0 ${-half}L${len} ${-half}L${len} ${half}L0 ${half}Z`;
  return { box: [0, -half, len, half], fills: [{ d: outline, role: 'body' }], edges: outline, exit: [0, 0] };
}

/**
 * A point of a lead drawn by `lead` from (x1, y1) to (x2, y2), `t` along its curve (0 to 1), and
 * the curve's direction there, in radians.
 */
function alongLead(x1: number, y1: number, x2: number, y2: number, t: number): { x: number; y: number; angle: number } {
  const mx = (x1 + x2) / 2;
  const u = 1 - t;
  const x = u * u * u * x1 + 3 * u * u * t * mx + 3 * u * t * t * mx + t * t * t * x2;
  const y = u * u * u * y1 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y2;
  const dx = 3 * u * u * (mx - x1) + 3 * t * t * (x2 - mx);
  const dy = 6 * u * t * (y2 - y1);
  return { x, y, angle: Math.atan2(dy, dx) };
}

const ROUND = new Set(['rca', 'bnc', '3.5mm', 'trs', '2.5mm']);

/**
 * The line art of a connector port: its attached mold or hood (that mold over this connector first,
 * `<mold>.<connector>`, for a mold shared by several plugs), then the connector, then its body;
 * else generic. A port with a shell or mold attached that has no art is generic too: the
 * connector's own art would show another part (a contract mold over an in-house printed shell).
 */
function portProfile(port: DrawingPort, design: CableDesign, db: Db): { art: ProfileView; generic: boolean; mold?: string } {
  const def = port.connectorDef === undefined ? undefined : findConnector(db, port.connectorDef);
  const generic = { art: genericProfile('plug', ROUND.has((def?.family ?? '').toLowerCase())), generic: true };
  const attached = (design.instances.mechanical ?? []).filter((m) => m.attachedTo === port.instance);
  for (const m of attached) {
    const art = registeredProfile(`${m.def}.${port.connectorDef}`) ?? registeredProfile(m.def);
    if (art !== undefined) return { art: profileView(art), generic: false, mold: m.id };
  }
  if (attached.length > 0) return generic;
  for (const key of [port.connectorDef, def?.body]) {
    const art = key === undefined ? undefined : registeredProfile(key);
    if (art !== undefined) return { art: profileView(art), generic: false };
  }
  return generic;
}

/** BOM line numbers by what their reference names: "P2", "P2 MOLD", "CABLE", "MOLD", "LEAD W2" */
function bomIndex(bom: readonly BomRow[]): Map<string, BomRow> {
  const out = new Map<string, BomRow>();
  for (const row of bom) {
    // "P3, P4 MOLD": a line for each plug's mold ("P3 MOLD", "P4 MOLD")
    const suffix = / (MOLD|PCBA)$/.exec(row.reference)?.[0] ?? '';
    const refs = row.reference.slice(0, row.reference.length - suffix.length).split(/,\s*/).map((ref) => `${ref}${suffix}`);
    for (const ref of refs) if (!out.has(ref)) out.set(ref, row);
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Drawing
 * ------------------------------------------------------------------ */

const LINE = 0.7;
/** a mold drawn on a leg (bands 7): finer than the parts at the ends, it is drawn small */
const INLINE_LINE = 0.25;
const INK = '#000';

/**
 * A part with its cable exit at (x, y), `k` pt per mm; `turn`ed half a turn so its mating face
 * points left. Turned, not mirrored. Bands 8 (`upright`): the lettering a view keeps apart
 * (`marks`) is turned back about its own box on a turned part, so it reads as on the part rather
 * than standing on its head; before, or with no `marks`, it turns with the part.
 */
function profileSvg(part: Part, x: number, y: number, k: number, turn: boolean, upright = false): string {
  const { art } = part;
  // a part turned a quarter (`quarter`) is drawn turned: rotated, never mirrored, so its logo reads
  const quarterTurn = (art as View).rotate;
  const t = `translate(${R(x)} ${R(y)}) scale(${R(turn ? -k : k)}) translate(${R(-art.exit[0])} ${R(-art.exit[1])})${quarterTurn === undefined ? '' : ` rotate(${quarterTurn})`}`;
  const ring = part.ring;
  const fills = art.fills
    .map((f) => `<path d="${f.d}" fill="${f.role === 'ring' && ring !== undefined ? ring : '#fff'}"/>`)
    .join('');
  const dash = part.generic ? ` stroke-dasharray="${R(3 / k)} ${R(2 / k)}"` : '';
  // the lettering turned back about its own centre: with the half turn, it reads as unturned
  const box = upright && turn && art.marks !== undefined ? pathBox(art.marks) : undefined;
  const turnBack = box === undefined ? undefined : ([(box[0] + box[2]) / 2, (box[1] + box[3]) / 2] as const);
  return (
    `<g class="ra-assembly-part" data-ref="${esc(part.name)}"${part.generic ? ' data-generic="1"' : ''} transform="${t}">` +
    `<g stroke="none">${fills}</g>` +
    `<path d="${art.edges}${turnBack === undefined ? (art.marks ?? '') : ''}" fill="none" stroke="${INK}" stroke-width="${R(LINE / k)}" stroke-linejoin="round" stroke-linecap="round"${dash}/>` +
    (turnBack === undefined ? '' : `<path d="${art.marks}" transform="rotate(180 ${R(turnBack[0])} ${R(turnBack[1])})" fill="none" stroke="${INK}" stroke-width="${R(LINE / k)}" stroke-linejoin="round" stroke-linecap="round"/>`) +
    '</g>'
  );
}

function text(x: number, y: number, value: string, size: number, options: { anchor?: 'start' | 'middle' | 'end'; mono?: boolean } = {}): string {
  return `<text x="${R(x)}" y="${R(y)}" font-size="${size}"${options.anchor === undefined || options.anchor === 'start' ? '' : ` text-anchor="${options.anchor}"`}${options.mono === true ? ` font-family="${esc(PLEX_MONO_STACK)}"` : ''} fill="${INK}">${esc(value)}</text>`;
}

function line(x1: number, y1: number, x2: number, y2: number, w = 0.5): string {
  return `<line x1="${R(x1)}" y1="${R(y1)}" x2="${R(x2)}" y2="${R(y2)}" stroke="${INK}" stroke-width="${w}"/>`;
}

const BALLOON = 7.5;

/** A balloon with its BOM line number at (x, y), its leader to (tx, ty). */
function balloon(n: number, x: number, y: number, tx: number, ty: number): string {
  const d = Math.hypot(tx - x, ty - y);
  const lead = d <= BALLOON + 1 ? '' : line(x + ((tx - x) / d) * BALLOON, y + ((ty - y) / d) * BALLOON, tx, ty, 0.5) + `<circle cx="${R(tx)}" cy="${R(ty)}" r="1.2" fill="${INK}"/>`;
  return `${lead}<circle cx="${R(x)}" cy="${R(y)}" r="${BALLOON}" fill="#fff" stroke="${INK}" stroke-width="0.7"/>${text(x, y + 3.3, String(n), 9, { anchor: 'middle' })}`;
}

/** A horizontal dimension from x1 to x2 at height y, its text over the middle (one line per entry, last nearest the line). */
function dimension(x1: number, x2: number, y: number, labels: readonly string[], from: number, to: number, textX = (x1 + x2) / 2): string {
  const arrow = (x: number, dir: 1 | -1): string => `<path d="M${R(x)} ${R(y)}L${R(x + dir * 6)} ${R(y - 2)}L${R(x + dir * 6)} ${R(y + 2)}Z" fill="${INK}"/>`;
  const out = [line(x1, y, x2, y), arrow(x1, 1), arrow(x2, -1), line(x1, from, x1, y - 4), line(x2, to, x2, y - 4)];
  labels.forEach((label, i) => out.push(text(textX, y - 4 - (labels.length - 1 - i) * 11, label, 9.5, { anchor: 'middle', mono: true })));
  return out.join('');
}

/** The least air between the assembly view's own pieces on today's sheet, pt. */
export const CLEARANCE = 6;
/** How far under the cable today's sheet hangs the first lead's part, pt (the first bands: 10). */
const LEAD_DROP = 16;

/** The cable as a band between x1 and x2 with a break mark at `at` (default: the middle). */
function cableBand(x1: number, x2: number, y: number, half: number, at?: number): string {
  const mid = at ?? (x1 + x2) / 2;
  const gap = 5;
  const s = (x: number): string => `M${R(x - 2)} ${R(y - half - 2)}C${R(x + 4)} ${R(y - half / 2)} ${R(x - 4)} ${R(y + half / 2)} ${R(x + 2)} ${R(y + half + 2)}`;
  if (x2 - x1 < 40) return `<rect x="${R(x1)}" y="${R(y - half)}" width="${R(x2 - x1)}" height="${R(half * 2)}" fill="#fff" stroke="${INK}" stroke-width="${LINE}"/>`;
  return (
    `<path d="M${R(x1)} ${R(y - half)}H${R(mid - gap)}M${R(x1)} ${R(y + half)}H${R(mid - gap)}M${R(mid + gap)} ${R(y - half)}H${R(x2)}M${R(mid + gap)} ${R(y + half)}H${R(x2)}" stroke="${INK}" stroke-width="${LINE}" fill="none"/>` +
    `<path d="${s(mid - gap)}${s(mid + gap)}" stroke="${INK}" stroke-width="0.5" fill="none"/>`
  );
}

/** A lead from (x1, y1) to (x2, y2): a jacketed band, or coloured coax lines side by side. */
function lead(x1: number, y1: number, x2: number, y2: number, half: number, colors: readonly string[], k: number): string {
  const path = `M${R(x1)} ${R(y1)}C${R((x1 + x2) / 2)} ${R(y1)} ${R((x1 + x2) / 2)} ${R(y2)} ${R(x2)} ${R(y2)}`;
  if (colors.length === 0) {
    return `<path d="${path}" stroke="${INK}" stroke-width="${R(half * 2 + LINE * 2)}" fill="none"/><path d="${path}" stroke="#fff" stroke-width="${R(half * 2)}" fill="none"/>`;
  }
  // one coax line per colour (2.35 mm each), offset across the run
  const w = Math.max(2.2, 2.35 * k);
  return colors
    .map((color, i) => {
      const off = (i - (colors.length - 1) / 2) * w;
      const p = `M${R(x1)} ${R(y1 + off)}C${R((x1 + x2) / 2)} ${R(y1 + off)} ${R((x1 + x2) / 2)} ${R(y2 + off)} ${R(x2)} ${R(y2 + off)}`;
      return `<path d="${p}" stroke="${INK}" stroke-width="${R(w)}" fill="none"/><path d="${p}" stroke="${color}" stroke-width="${R(w - 1)}" fill="none"/>`;
    })
    .join('');
}

/* ------------------------------------------------------------------ *
 * The composition
 * ------------------------------------------------------------------ */

/** A plug at the end of a leg out of a mold, with the leg's length and BOM line. */
interface Leg {
  part: Part;
  /** the leg's segment (bands 7: the molds placed along it are drawn on it) */
  segment?: string;
  leadMm?: number;
  /** the leg's own BOM line, when it is a lead of its own */
  balloon?: number;
}

/** A mold the cable splits in: a breakout at an end, or a splitter on a lead. */
interface Fan {
  mold: Part;
  legs: Leg[];
  /** legs drawn as their conductors' coloured lines (coax out of a breakout), else as jacketed leads */
  coax: boolean;
  /** a jack molded into it: its designator and BOM line */
  jack?: { name: string; balloon?: number };
}

/** A mold placed along a leg, drawn (`inlineOn`), its balloon still to place. */
interface InlineDrawn {
  n: number;
  x: number;
  y: number;
  reach: number;
  note?: string;
  generic: boolean;
  svg: string;
}

/** A separate lead hanging from an end: to a plug, or to a splitter and on to its legs. */
interface Whip {
  plug?: Part;
  fan?: Fan;
  /** the lead's segment (bands 7: the molds placed along it are drawn on it) */
  segment?: string;
  leadMm?: number;
  halfMm: number;
  balloon?: number;
}

/** A breakout the main line runs through (`Drawing.mainLine`): its mold on the cable, its branches hanging from it. */
interface Inline {
  mold: Part;
  /** where it sits along the line, 0 at end a to 1 at end b: by the lengths before and after it */
  at: number;
  /** which way its branches leave along the cable: away from its trunk */
  dir: 1 | -1;
  /** the segments that branch off here */
  branches: readonly string[];
  whips: Whip[];
}

interface End {
  part?: Part;
  /** the trunk ends in a breakout here (`part` is its mold) */
  fan?: Fan;
  whips: Whip[];
}

/** Track the drawn extent while laying out, so the whole can be centred. */
class Sheet {
  readonly art: string[] = [];
  readonly labels: string[] = [];
  minY = Infinity;
  maxY = -Infinity;
  /** what is drawn, with its span across: checked against what the sheet has over and under the band */
  readonly tops: { x1: number; x2: number; y: number; y2: number; group: string }[] = [];
  /** what is being drawn now (an end, a lead, the dimensions): boxes of different groups must not overlap */
  group = '';
  seen(...ys: number[]): void {
    for (const y of ys) {
      this.minY = Math.min(this.minY, y);
      this.maxY = Math.max(this.maxY, y);
    }
  }
  box(x1: number, x2: number, y1: number, y2: number): void {
    this.tops.push({ x1: Math.min(x1, x2), x2: Math.max(x1, x2), y: Math.min(y1, y2), y2: Math.max(y1, y2), group: this.group });
    this.seen(y1, y2);
  }
  /** the least air between two things of different groups, pt (`CLEARANCE` on today's sheet) */
  air = 3;
  /** two things of different groups drawn over each other */
  collides(): boolean {
    const boxes = this.tops.filter((b) => b.group !== '');
    // with a little air between them, so two callouts never read as one
    const air = this.air;
    return boxes.some((a, i) => boxes.slice(i + 1).some((b) => a.group !== b.group && a.x1 < b.x2 + air && b.x1 < a.x2 + air && a.y < b.y2 + air && b.y < a.y2 + air));
  }
}


const FAN = 72;

/**
 * The illustration drawn into the band of the drawing sheet between its two faces
 * (`specs/assembly-art.md`): `width` across, `up` over the cable's axis and `down` under it, every
 * part between `minScale` and `maxScale` (paper mm per part mm). `omit`: designators the sheet already
 * prints under their face.
 */
export interface AssemblyBand {
  width: number;
  up: number;
  down: number;
  minScale: number;
  maxScale: number;
  omit: ReadonlySet<string>;
  /**
   * A band of its own (today's three-band sheet): the drawing centred in the room it has, each
   * end's leads hanging in its own half, no column raised to clear a table under it.
   */
  own?: boolean;
  /**
   * Today's spacing (bands 2): `CLEARANCE` between the drawing's pieces, leads hung lower under the
   * cable with its break mark clear of them, a splitter's callout just under it with the legs'
   * dimension over them. Absent: as the first bands drew it.
   */
  spacing?: 2 | 3 | 4;
  /** a part whose cable leaves at an angle (a SCART hood) drawn without the cable bending into it: less height */
  straight?: boolean;
  /** what the sheet has over the band (the BOM, the cutaway, a photo): its span across and its lower edge, y from the axis */
  obstacles: readonly { x1: number; x2: number; y: number }[];
  /** what the sheet has under the band (the wire table, the remarks): its span across and its upper edge */
  floors: readonly { x1: number; x2: number; y: number }[];
}

/** The band's markup, its axis at y 0 and its left edge at x 0, and the scale it is drawn at; `undefined` when it does not fit at `minScale`. */
export function assemblyInBand(drawing: Drawing, design: CableDesign, db: Db, band: AssemblyBand): { markup: string; scale: number } | undefined {
  const out = layoutAssembly(drawing, design, db, { width: band.width, height: band.up + band.down }, band);
  return out === undefined || typeof out === 'string' ? undefined : out;
}

/**
 * The illustration's markup on a sheet of its own, `width` × `height` pt (origin top left), or
 * `undefined` when the drawing has no cable to draw.
 */
export function assemblyMarkup(drawing: Drawing, design: CableDesign, db: Db, size: { width: number; height: number }): string | undefined {
  const out = layoutAssembly(drawing, design, db, size);
  return typeof out === 'string' ? out : undefined;
}

function layoutAssembly(drawing: Drawing, design: CableDesign, db: Db, size: { width: number; height: number }, band?: AssemblyBand): string | { markup: string; scale: number } | undefined {
  // bands 8: a turned part's lettering (`ProfileView.marks`) turned back so it reads
  const upright = (drawing.bands ?? 0) >= 8;
  if (drawing.connections !== undefined || drawing.trunkWire === undefined) return undefined;
  const bom = bomIndex(drawing.bom);
  const number = (ref: string): number[] => {
    const row = bom.get(ref);
    return row === undefined ? [] : [row.n];
  };
  const trunk = trunkSegment(design, db);
  const breakouts = breakoutsOf(design);
  // the main line (the trunk and what it continues on): the sheet's ends are its ends
  const line = trunk === undefined ? [] : mainLineOf(design, trunk.id);
  const onLine = new Set(line.map((step) => step.segment));
  const atLineEnd = (ref: { segment: string; end: 'a' | 'b' }, side: 'a' | 'b'): boolean => {
    const step = side === 'a' ? line[0] : line[line.length - 1];
    return step !== undefined && ref.segment === step.segment && ref.end === (side === 'a' ? step.from : step.from === 'a' ? 'b' : 'a');
  };
  const jacks = new Set([drawing.breakouts.a?.jack?.designator, drawing.breakouts.b?.jack?.designator]);
  // the BOM's LEAD lines, in order, are the runs that are neither the trunk nor its breakout's legs
  const trunkLegs = new Set(breakouts.filter((b) => b.trunk.segment === trunk?.id).flatMap((b) => b.legs.map((l) => l.segment)));
  const leadRuns = design.instances.segments.filter((s) => s.id !== trunk?.id && !trunkLegs.has(s.id));
  const leadRows = drawing.bom.filter((row) => /^LEAD\b/.test(row.reference));
  const leadRow = (segment: string | undefined): number | undefined => {
    // today's sheet says which line each lead is (identical leads share one)
    if (drawing.leadBom !== undefined) return segment === undefined ? undefined : drawing.leadBom[segment];
    const own = leadRows.find((row) => row.reference === `LEAD ${segment?.toUpperCase()}`);
    if (own !== undefined) return own.n;
    const at = leadRuns.findIndex((s) => s.id === segment);
    return leadRows.length === leadRuns.length && at !== -1 ? leadRows[at]!.n : undefined;
  };
  const moldPart = (instance: string | undefined): Part => {
    const m = instance === undefined ? undefined : (design.instances.mechanical ?? []).find((x) => x.id === instance);
    const art = m === undefined ? undefined : registeredProfile(m.def);
    const row = bom.get('MOLD');
    return {
      art: art === undefined ? genericProfile('mold', false) : profileView(art),
      generic: art === undefined,
      name: 'MOLD',
      balloons: row === undefined ? [] : [row.n],
      ...(row === undefined ? {} : { note: row.material }),
      colors: [],
    };
  };
  const plugPart = (port: DrawingPort): Part => {
    const found = portProfile(port, design, db);
    const mold = found.mold === undefined ? undefined : bom.get(`${port.designator} MOLD`);
    const colors = drawing.portColors[port.designator] ?? [];
    // the ring set on the plug or its mold, else a colour word in its name, else what lands on it (`ringPaint`)
    const ring = ringPaint(port, design, db, colors);
    return {
      art: found.art,
      generic: found.generic,
      name: port.designator,
      // the plug, its mold, and the board in its hood
      balloons: [...number(port.designator), ...(mold === undefined ? [] : [mold.n]), ...number(`${port.designator} PCBA`)],
      ...(mold === undefined ? {} : { note: mold.material }),
      colors,
      ...(ring === undefined ? {} : { ring }),
    };
  };
  const halfMmOf = (segment: string | undefined): number => {
    const s = design.instances.segments.find((x) => x.id === segment);
    return ((s === undefined ? undefined : findWire(db, s.def)?.odMm) ?? 3) / 2;
  };
  // bands 7: the molds placed along a segment (`Drawing.inlineParts`)
  const inlineParts = drawing.inlineParts ?? [];
  const lengthOf = (segment: string | undefined): number | undefined => design.instances.segments.find((x) => x.id === segment)?.lengthMm;

  // bands 6: a mold's legs in the order its breakout lists them (a plug on no listed leg after them);
  // before, in port order (the most-landed plug first)
  const legOrder = (legs: readonly { segment: string }[] | undefined, ports: DrawingPort[]): DrawingPort[] => {
    if ((drawing.bands ?? 0) < 6 || legs === undefined) return ports;
    const at = (port: DrawingPort): number => {
      const i = legs.findIndex((l) => l.segment === port.leadSegment);
      return i === -1 ? legs.length : i;
    };
    return ports.map((port, i) => ({ port, i })).sort((x, y) => at(x.port) - at(y.port) || x.i - y.i).map((x) => x.port);
  };

  // the breakouts the main line runs through, each where it falls along the line's length (evenly
  // spaced when a segment has no length)
  const lineSegments = drawing.mainLine?.segments ?? [];
  const lineKnown = lineSegments.every((seg) => seg.lengthMm !== undefined && seg.lengthMm > 0);
  const lineTotal = lineSegments.reduce((sum, seg) => sum + (seg.lengthMm ?? 0), 0);
  const inlines: Inline[] = (drawing.mainLine?.breakouts ?? []).map((b, i, all) => ({
    mold: moldPart(b.mold),
    at: lineKnown ? lineSegments.slice(0, b.after + 1).reduce((sum, seg) => sum + (seg.lengthMm ?? 0), 0) / lineTotal : (i + 1) / (all.length + 1),
    dir: b.trunkSide === 'a' ? 1 : -1,
    branches: b.branches,
    whips: [],
  }));
  /** the breakout on the main line a lead branches off at, when it does */
  const branchOf = (segment: string | undefined): Inline | undefined => (segment === undefined ? undefined : inlines.find((inline) => inline.branches.includes(segment)));

  const ends: Record<'a' | 'b', End> = { a: { whips: [] }, b: { whips: [] } };
  for (const side of ['a', 'b'] as const) {
    const end = ends[side];
    const face = drawing.faces[side]?.port;
    if (face !== undefined) end.part = plugPart(face);
    const reached = drawing.ports.filter((p) => p.side === side && p !== face && !jacks.has(p.designator));
    // a plug on a branch off the main line hangs from its breakout, not from this end
    const stemOf = (port: DrawingPort): string | undefined =>
      breakouts.find((b) => !onLine.has(b.trunk.segment) && b.legs.some((l) => l.segment === port.leadSegment))?.trunk.segment ?? port.leadSegment;
    const onSide = inlines.length === 0 ? reached : reached.filter((port) => branchOf(stemOf(port)) === undefined);
    const branching = inlines.length === 0 ? [] : reached.filter((port) => branchOf(stemOf(port)) !== undefined);
    const breakout = drawing.breakouts[side];
    if (breakout !== undefined) {
      const model = breakouts.find((b) => atLineEnd(b.trunk, side));
      end.part = moldPart(model?.mould);
      const jack = breakout.jack?.designator;
      end.fan = {
        mold: end.part,
        coax: true,
        legs: legOrder(model?.legs, onSide).map((port) => ({ part: plugPart(port), ...(port.leadSegment === undefined ? {} : { segment: port.leadSegment }), ...(port.leadMm === undefined ? {} : { leadMm: port.leadMm }) })),
        ...(jack === undefined ? {} : { jack: { name: jack, ...(bom.get(jack) === undefined ? {} : { balloon: bom.get(jack)!.n }) } }),
      };
    }
    // a lead's plugs: on their own, or on the legs of a splitter the lead runs into (at a breakout
    // end the plugs are its legs already; only the branches off the main line are leads)
    const splitters = new Map<string, Whip>();
    for (const port of breakout !== undefined ? branching : [...onSide, ...branching]) {
      const splitter = breakouts.find((b) => !onLine.has(b.trunk.segment) && b.legs.some((l) => l.segment === port.leadSegment));
      // it hangs from this end, or from the breakout on the main line it branches off at
      const home = branchOf(splitter === undefined ? port.leadSegment : splitter.trunk.segment)?.whips ?? end.whips;
      const legBalloon = leadRow(port.leadSegment);
      const leg: Leg = { part: plugPart(port), ...(port.leadSegment === undefined ? {} : { segment: port.leadSegment }), ...(port.leadMm === undefined ? {} : { leadMm: port.leadMm }), ...(legBalloon === undefined ? {} : { balloon: legBalloon }) };
      if (splitter === undefined) {
        const { balloon: _b, ...plug } = leg;
        home.push({ plug: plug.part, ...(leg.segment === undefined ? {} : { segment: leg.segment }), ...(leg.leadMm === undefined ? {} : { leadMm: leg.leadMm }), halfMm: halfMmOf(port.leadSegment), ...(legBalloon === undefined ? {} : { balloon: legBalloon }) });
        continue;
      }
      let whip = splitters.get(splitter.id);
      if (whip === undefined) {
        const stem = splitter.trunk.segment;
        const stemBalloon = leadRow(stem);
        const stemMm = lengthOf(stem);
        whip = { fan: { mold: moldPart(splitter.mould), legs: [], coax: false }, segment: stem, halfMm: halfMmOf(stem), ...(stemMm === undefined ? {} : { leadMm: stemMm }), ...(stemBalloon === undefined ? {} : { balloon: stemBalloon }) };
        splitters.set(splitter.id, whip);
        home.push(whip);
      }
      whip.fan!.legs.push(leg);
    }
    for (const [id, whip] of splitters) {
      const legs = breakouts.find((b) => b.id === id)?.legs;
      if (legs === undefined || (drawing.bands ?? 0) < 6) continue;
      const pos = (leg: Leg): number => {
        const port = reached.find((p) => p.designator === leg.part.name);
        const i = legs.findIndex((l) => l.segment === port?.leadSegment);
        return i === -1 ? legs.length : i;
      };
      whip.fan!.legs = whip.fan!.legs.map((leg, i) => ({ leg, i })).sort((x, y) => pos(x.leg) - pos(y.leg) || x.i - y.i).map((x) => x.leg);
    }
  }

  // bands 3: when both ends leave their cable at an angle on opposite sides of it (a SCART hood at
  // each end, one over the cable, one under), one is turned a quarter so both stand on the same
  // side: about half the height. Turned, never mirrored. The near end turns first: turning the far
  // one onto the near one's side would stand its logo on its head (a hood whose cable leaves under
  // it turns over only through a mirror), while the near one, already drawn a half turn round,
  // comes upright.
  if (band?.spacing === 3) {
    const lean = (side: 'a' | 'b', d: readonly [number, number] | undefined): [number, number] | undefined =>
      d === undefined ? undefined : side === 'a' ? [-d[0], -d[1]] : [d[0], d[1]];
    const a = lean('a', ends.a.part?.art.cableDir);
    const b = lean('b', ends.b.part?.art.cableDir);
    if (a !== undefined && b !== undefined && Math.abs(a[1]) >= 0.05 && Math.abs(b[1]) >= 0.05 && Math.sign(a[1]) !== Math.sign(b[1])) {
      search: for (const [move, other] of [
        ['a', b],
        ['b', a],
      ] as const) {
        const part = ends[move].part!;
        const own = lean(move, part.art.cableDir)!;
        for (const q of [-1, 1] as const) {
          const turned = quarter(part.art, q);
          const c = lean(move, turned.cableDir)!;
          if (Math.sign(c[1]) === Math.sign(other[1]) && Math.sign(c[0]) === Math.sign(own[0])) {
            ends[move].part = { ...part, art: turned };
            break search;
          }
        }
      }
    }
  }

  // bands 4: two angled-entry parts (a SCART hood at each end) drawn alike, the far one an identical
  // copy of the near one (turned as it is, never mirrored): both over the cable, the run passing
  // under the far one and curling up into its strain relief
  const twin = (() => {
    if (band?.spacing !== 4 || ends.a.fan !== undefined || ends.b.fan !== undefined) return false;
    const da = ends.a.part?.art.cableDir;
    const db = ends.b.part?.art.cableDir;
    if (da === undefined || db === undefined) return false;
    // both drawn as the near end is (a half turn round): where each one's cable leaves it
    const [ya, yb] = [-da[1], -db[1]];
    return Math.abs(ya) >= 0.05 && Math.abs(yb) >= 0.05 && Math.sign(ya) === Math.sign(yb) && -da[0] > 0 && -db[0] > 0;
  })();
  /** bands 4: the ends whose leads stand over the cable rather than under it (tried both ways) */
  let upSides: ReadonlySet<'a' | 'b'> = new Set();

  // the largest scale that fits, up to 1.5 times life size; the cable takes what is left
  const words = drawing.lengths.map((v) =>
    v.suffix === '' ? `${v.mm} MM` : `${v.suffix} = ${v.overallMm === undefined ? `${v.mm} MM` : `${v.mm} (${v.overallMm} MM Overall)`}`,
  );
  // today's spacing: more than three length variants stand two or three to a line, not one under another
  const per = words.some((w) => w.length > 18) ? 2 : 3;
  const paired =
    band?.spacing !== undefined && words.length > 3
      ? Array.from({ length: Math.ceil(words.length / per) }, (_, i) => words.slice(i * per, i * per + per).join('\u00a0\u00a0\u00a0\u00a0'))
      : undefined;
  // which the drawing uses: side by side first, one under another when side by side runs into a part
  let lengths = paired ?? words;
  const margin = band === undefined ? 24 : 4;
  // a band of its own (today's sheet): nothing over or under it to keep clear of
  const ownBand = band?.own === true;
  const spaced = band?.spacing !== undefined;
  const reach = (side: 'a' | 'b'): number => {
    const end = ends[side];
    const own = end.part === undefined ? 0 : width(end.part.art);
    const leg = Math.max(0, ...(end.fan?.legs ?? []).map((l) => width(l.part.art)));
    return own + leg;
  };
  const fans = (['a', 'b'] as const).filter((s) => ends[s].fan !== undefined).length;
  // a breakout on the main line: its mold on the cable, and beside it the run and the part of its widest branch
  const branchRun = band === undefined ? 90 : 60;
  const branchPart = (whip: Whip): number => width((whip.plug ?? whip.fan!.mold).art) + (whip.fan === undefined ? 0 : Math.max(0, ...whip.fan.legs.map((l) => width(l.part.art))));
  const inlineFixed = inlines.reduce((sum, inline) => sum + 56 + (inline.whips.length === 0 ? 0 : branchRun + 70 + (inline.whips.some((w) => w.fan !== undefined) ? 48 : 0)), 0);
  const inlineReach = inlines.reduce((sum, inline) => sum + width(inline.mold.art) + Math.max(0, ...inline.whips.map(branchPart)), 0);
  const room = size.width - 2 * margin - (band === undefined ? 240 : 90) - fans * (FAN + 50) - inlineFixed;
  let k = Math.min((band?.maxScale ?? 1.5) * PT_PER_MM, room / Math.max(1, reach('a') + reach('b') + inlineReach));
  const bandOf = band;
  if (band !== undefined) {
    // in the band: the largest scale that keeps it inside, no smaller than the minimum
    const min = band.minScale * PT_PER_MM;
    if (k < min) return undefined;
    const k0 = k;
    // bands 4: each end's leads under the cable, or over it where the room is (the left of the
    // sheet under the remarks): the arrangement that draws the view largest
    const sides = (['a', 'b'] as const).filter((side) => ends[side].whips.length > 0);
    // (a breakout on the main line hangs its branches under the cable, so the ends' leads stay there too)
    const variants: ReadonlySet<'a' | 'b'>[] =
      band.spacing === 4 && inlines.length === 0 ? [new Set(), ...sides.map((side) => new Set([side])), ...(sides.length === 2 ? [new Set(sides)] : [])] : [new Set()];
    let bestFit: { markup: string; scale: number } | undefined;
    for (const variant of variants) {
      upSides = variant;
      lengths = paired ?? words;
      k = k0;
      const fit = fitBand();
      if (fit !== undefined && (bestFit === undefined || fit.scale > bestFit.scale * 1.03)) bestFit = fit;
    }
    return bestFit;
  }
  function fitBand(): { markup: string; scale: number } | undefined {
    const band = bandOf!;
    const min = band.minScale * PT_PER_MM;
    for (;;) {
      let tried = compose(k);
      if (paired !== undefined && tried.collides()) {
        lengths = words;
        tried = compose(k);
        if (tried.collides()) {
          lengths = paired;
          tried = compose(k);
        }
      }
      // it may sit higher or lower than the faces' axis: the shift that keeps every part clear of
      // what is over it and under it, as near the axis as it can
      const across = (o: { x1: number; x2: number }, t: { x1: number; x2: number }): boolean => o.x2 > t.x1 && o.x1 < t.x2;
      let lo = -band.up - tried.minY;
      let hi = band.down - tried.maxY;
      for (const t of tried.tops) {
        for (const o of band.obstacles) if (across(o, t)) lo = Math.max(lo, o.y + 4 - t.y);
        for (const f of band.floors) if (across(f, t)) hi = Math.min(hi, f.y - 4 - t.y2);
      }
      if (!tried.overflow && lo <= hi && !tried.collides()) {
        // a band of its own: the drawing centred in it; else as near the faces' axis as it can
        const want = ownBand ? (lo + hi) / 2 : 0;
        const dy = Math.round(Math.min(hi, Math.max(lo, want)) * 100) / 100;
        return { markup: `<g class="ra-assembly" data-scale="${R(k / PT_PER_MM)}"${dy === 0 ? '' : ` transform="translate(0 ${R(dy)})"`}>${tried.art.join('')}${tried.labels.join('')}</g>`, scale: k / PT_PER_MM };
      }
      if (k <= min) return undefined;
      k = Math.max(min, k * 0.92);
    }
  }
  let sheet = compose(k);
  for (let i = 0; i < 12 && (sheet.maxY - sheet.minY > size.height - 34 || sheet.overflow); i += 1) sheet = compose((k *= 0.9));
  // centred in the room over the footnote
  const dy = Math.round(((size.height - 20) / 2 - (sheet.minY + sheet.maxY) / 2) * 100) / 100;
  const note = text(size.width - margin, size.height - 8, 'Parts to scale; cable length not to scale. Balloons: BOM lines on sheet 1.', 8, { anchor: 'end' });
  return `<g class="ra-assembly" data-scale="${R(k / PT_PER_MM)}"><g transform="translate(0 ${R(dy)})">${sheet.art.join('')}${sheet.labels.join('')}</g>${note}</g>`;

  function compose(k: number): Sheet & { overflow: boolean } {
    const s = Object.assign(new Sheet(), { overflow: false });
    if (spaced) s.air = CLEARANCE;
    const axis = 0;
    /** how far a part reaches over and under its cable exit, turned or not */
    const halfOf = (art: ProfileView, turn = false): [number, number] => {
      const up = (art.exit[1] - art.box[1]) * k;
      const down = (art.box[3] - art.exit[1]) * k;
      return turn ? [down, up] : [up, down];
    };
    const cableHalf = Math.max(3, ((drawing.trunkWire?.odMm ?? 6) / 2) * k);
    let top = axis - cableHalf;
    s.seen(axis - cableHalf, axis + cableHalf);

    /** a part's callout under it: designator, balloons (leaders to the part's lower edge), the mold's number */
    const NAME = band === undefined ? 13 : 11;
    const GAP = band === undefined ? 24 : 12;
    const callout = (part: Part, cx: number, below: number, edge: number, extra: { name: string; balloon?: number }[] = [], tx = cx): void => {
      const items = [{ name: part.name === 'MOLD' || band?.omit.has(part.name) === true ? '' : part.name, balloons: part.balloons }, ...extra.map((e) => ({ name: e.name, balloons: e.balloon === undefined ? [] : [e.balloon] }))];
      const widthOf = (item: { name: string; balloons: number[] }): number => (item.name === '' ? 0 : plexWidth(item.name, NAME, 'mono') + 5) + item.balloons.length * (BALLOON * 2 + 4);
      const total = items.reduce((sum, item) => sum + widthOf(item), 0) + (items.length - 1) * 10;
      let x = cx - total / 2;
      let first = true;
      for (const item of items) {
        if (item.name !== '') {
          s.labels.push(text(x, below + 4.5, item.name, NAME, { mono: true }));
          x += plexWidth(item.name, NAME, 'mono') + 5;
        }
        for (const n of item.balloons) {
          // the part's own balloons lead to it; the others (a molded-in jack) stand beside them
          s.labels.push(first ? balloon(n, x + BALLOON, below, tx, edge) : balloon(n, x + BALLOON, below, x + BALLOON, below));
          x += BALLOON * 2 + 4;
        }
        first = false;
        x += 10;
      }
      const sub = [part.note, part.generic ? 'Generic outline' : undefined].filter((t): t is string => t !== undefined);
      sub.forEach((t, i) => s.labels.push(text(cx, below + 17 + i * 9, t, 7.5, { anchor: 'middle' })));
      const subW = Math.max(0, ...sub.map((t) => plexWidth(t, 7.5)));
      s.box(cx - Math.max(total, subW) / 2, cx + Math.max(total, subW) / 2, below - BALLOON, below + BALLOON + sub.length * 9 + (sub.length > 0 ? 2 : 0));
    };

    /**
     * A mold's legs: from its leg point (lx, ly) out to a column of plugs centred on `cy`, pointing
     * `dir`, each named beside its tip, one dimension under the column when the legs are one length.
     * Answers the column's lowest point.
     */
    /**
     * Bands 7: the molds placed along a segment, drawn on its lead from (x1, y1) to (x2, y2) where
     * they sit (`InlinePart.at`), turned along it (turned, never mirrored), the lines passing through
     * them; `across`: the lead's width, pt. Their balloons wait in `pending` until the caller knows
     * where there is room for them (`inlineBalloons`).
     */
    const inlineOn = (segment: string | undefined, x1: number, y1: number, x2: number, y2: number, across: number, pending: InlineDrawn[]): void => {
      for (const p of inlineParts.filter((x) => x.segment === segment)) {
        const { x, y, angle } = alongLead(x1, y1, x2, y2, p.at);
        const profile = registeredProfile(p.def);
        const art = profile === undefined ? genericInline(across / k) : profileView(profile);
        const generic = profile === undefined;
        const [cx0, cy0] = [(art.box[0] + art.box[2]) / 2, (art.box[1] + art.box[3]) / 2];
        const deg = Math.round((angle * 180) / Math.PI * 100) / 100;
        const fills = art.fills.map((f) => `<path d="${f.d}" fill="#fff"/>`).join('');
        const dash = generic ? ` stroke-dasharray="${R(3 / k)} ${R(2 / k)}"` : '';
        pending.push({
          n: p.n,
          x,
          y,
          // how far it reaches from its centre on the sheet, whichever way it is turned
          reach: (Math.hypot(art.box[2] - art.box[0], art.box[3] - art.box[1]) / 2) * k,
          ...(p.partNumber === undefined ? {} : { note: p.partNumber }),
          generic,
          svg:
            `<g class="ra-assembly-part ra-inline" data-ref="INLINE MOLD" data-instance="${esc(p.instance)}"${generic ? ' data-generic="1"' : ''} transform="translate(${R(x)} ${R(y)}) rotate(${R(deg)}) scale(${R(k)}) translate(${R(-cx0)} ${R(-cy0)})">` +
            `<g stroke="none">${fills}</g>` +
            // a part this small in fine line, so its detail (a knurl) reads as detail, not a black block
            `<path d="${art.edges}${art.marks ?? ''}" fill="none" stroke="${INK}" stroke-width="${R((generic ? LINE : INLINE_LINE) / k)}" stroke-linejoin="round" stroke-linecap="round"${dash}/>` +
            '</g>',
        });
      }
    };
    /**
     * The inline molds' art, and each one's balloon `side` of it (1 under, -1 over), no nearer the
     * part than `edge` (the far edge of what is drawn there already); answers the new far edge.
     */
    const inlineBalloons = (drawn: readonly InlineDrawn[], side: 1 | -1, edge: number): number => {
      let far = edge;
      for (const d of drawn) {
        s.art.push(d.svg);
        const by = side === 1 ? Math.max(edge, d.y + d.reach) + BALLOON + 6 : Math.min(edge, d.y - d.reach) - BALLOON - 6;
        s.labels.push(balloon(d.n, d.x, by, d.x, d.y + side * Math.min(d.reach, 3)));
        const sub = [d.note, d.generic ? 'Generic outline' : undefined].filter((t): t is string => t !== undefined);
        sub.forEach((t, i) => s.labels.push(text(d.x + BALLOON + 4, by + 3 + i * 9, t, 7.5)));
        const subW = Math.max(0, ...sub.map((t) => plexWidth(t, 7.5) + BALLOON + 4));
        s.box(d.x - d.reach, d.x + d.reach, d.y - d.reach, d.y + d.reach);
        s.box(d.x - BALLOON, d.x + BALLOON + subW, by - BALLOON, by + BALLOON);
        far = side === 1 ? Math.max(far, by + BALLOON) : Math.min(far, by - BALLOON);
      }
      return far;
    };

    const fanOut = (fan: Fan, at: number, cy: number, dir: 1 | -1, half: number, dimAbove = false): number => {
      // where the legs leave the mold (its own leg points, top to bottom as drawn), else its far end
      const mold = fan.mold.art;
      const points = (mold.legs ?? [[mold.box[2], mold.exit[1]] as const]).map(([px, py]) => [at + dir * (px - mold.exit[0]) * k, cy + dir * (py - mold.exit[1]) * k] as const);
      points.sort((p, q) => p[1] - q[1]);
      const lx = dir === 1 ? Math.max(...points.map((p) => p[0])) : Math.min(...points.map((p) => p[0]));
      const ly = cy;
      const plugX = lx + dir * (band === undefined ? FAN : 48);
      const heights = fan.legs.map((l) => (l.part.art.box[3] - l.part.art.box[1]) * k);
      const pitch = Math.max(...heights) + 10;
      const inlineUp: InlineDrawn[] = [];
      const inlineDown: InlineDrawn[] = [];
      let first = cy - ((fan.legs.length - 1) * pitch) / 2;
      if (band !== undefined && !ownBand) {
        // in the band: the column rises as far as it must to keep its dimension over the table
        const colTop = first - Math.max(...heights) / 2;
        const colBottom = first + (fan.legs.length - 1) * pitch + Math.max(...heights) / 2;
        first -= Math.max(0, Math.min(colBottom - (band.down - 22), colTop + band.up - 2));
      }
      fan.legs.forEach((leg, i) => {
        const y = first + i * pitch;
        const n = fan.legs.length;
        // one leg point each when the mold has them; else the legs spread a little about its one
        const [fromX, fromY] =
          points.length >= n ? points[Math.round((i * (points.length - 1)) / Math.max(1, n - 1))]! : [points[0]![0], points[0]![1] + (i - (n - 1) / 2) * Math.min(3, pitch / 4)];
        s.art.push(lead(fromX, fromY, plugX, y, half, fan.coax ? leg.part.colors : [], k));
        // bands 7: a mold on this leg, over its lines; its balloon over the column (upper legs) or under it
        inlineOn(leg.segment, fromX, fromY, plugX, y, fan.coax ? Math.max(1, leg.part.colors.length) * Math.max(2.2, 2.35 * k) : half * 2, i < (fan.legs.length - 1) / 2 ? inlineUp : inlineDown);
        s.art.push(profileSvg(leg.part, plugX, y, k, dir === -1, upright));
        const [lu, ld] = halfOf(leg.part.art, dir === -1);
        top = Math.min(top, y - lu);
        s.box(plugX, plugX + dir * (width(leg.part.art) * k + 60), y - lu, y + ld);
        const tip = plugX + dir * width(leg.part.art) * k;
        s.labels.push(text(tip + dir * 6, y + 4.5, leg.part.name, 12, { anchor: dir === 1 ? 'start' : 'end', mono: true }));
        let bx = tip + dir * (10 + plexWidth(leg.part.name, 12, 'mono') + BALLOON);
        for (const n of [...leg.part.balloons, ...(leg.balloon === undefined ? [] : [leg.balloon])]) {
          s.labels.push(balloon(n, bx, y, bx, y));
          bx += dir * (BALLOON * 2 + 3);
        }
        if (dir === 1 ? bx > size.width : bx < 0) s.overflow = true;
        const note = [leg.part.note, leg.part.generic ? 'Generic outline' : undefined].filter((t): t is string => t !== undefined).join(', ');
        if (note !== '') s.labels.push(text(tip + dir * 6, y + 14, note, 7, { anchor: dir === 1 ? 'start' : 'end' }));
        // a band of its own: the designator and balloons beside the tip are kept clear of everything else
        if (ownBand) s.box(tip, bx - dir * BALLOON, y - BALLOON, y + (note === '' ? BALLOON : 16));
      });
      const legLengths = [...new Set(fan.legs.map((l) => l.leadMm))];
      let lowest = first + (fan.legs.length - 1) * pitch + Math.max(...heights) / 2;
      if (inlineUp.length > 0) top = Math.min(top, inlineBalloons(inlineUp, -1, first - Math.max(...heights) / 2));
      if (inlineDown.length > 0) lowest = inlineBalloons(inlineDown, 1, lowest);
      if (legLengths.length === 1 && legLengths[0] !== undefined) {
        const [x1, x2] = dir === 1 ? [lx, plugX] : [plugX, lx];
        if (dimAbove) {
          // over the column (a splitter's callout stands under it)
          const y = first - Math.max(...heights) / 2 - 8;
          s.art.push(dimension(x1, x2, y, [`${legLengths[0]} MM`], ly - 4, y + 4));
          s.box(x1, x2, y - 12, y);
        } else {
          const y = lowest + 16;
          s.art.push(dimension(x1, x2, y, [`${legLengths[0]} MM`], ly + 4, lowest - 4));
          lowest = y;
        }
      }
      s.box(lx, plugX + dir * (Math.max(...fan.legs.map((l) => width(l.part.art))) * k + 60), lowest - 8, lowest);
      return lowest;
    };

    /**
     * Where an end's cable exit sits from the trunk's end: on it, or — a part whose cable leaves at
     * an angle (a SCART hood) — back along that angle, the cable bending into it, so the part keeps
     * its own orientation and its logo reads as on the part.
     */
    const BEND = band === undefined ? Math.max(60, cableHalf * 4) : Math.max(24, cableHalf * 3);
    /** the lowest point of what an end's breakout draws (its callout) */
    const fanLow: Partial<Record<'a' | 'b', number>> = {};
    const offsetOf = (side: 'a' | 'b'): [number, number] => {
      const view = ends[side].part?.art;
      const d = view?.cableDir ?? [-1, 0];
      const [dx, dy] = side === 'a' || twin ? [-d[0], -d[1]] : [d[0], d[1]];
      if (Math.abs(dy) < 0.05 || band?.straight === true) return [0, 0];
      // the far hood of two alike stands a little higher, so its cable comes down clear of the run into the curl
      return side === 'b' && twin ? [-dx * BEND, -dy * BEND * 1.7] : [-dx * BEND, -dy * BEND];
    };
    const exitX = (side: 'a' | 'b'): number => {
      const end = ends[side];
      // a breakout's column: its plugs, and beside them each one's designator and balloons
      const labels = Math.max(0, ...(end.fan?.legs ?? []).map((l) => 16 + plexWidth(l.part.name, 12, 'mono') + (l.part.balloons.length + (l.balloon === undefined ? 0 : 1)) * (BALLOON * 2 + 3)));
      const own = end.part === undefined ? 0 : (end.part.art.box[2] - end.part.art.exit[0]) * k + Math.abs(offsetOf(side)[0]) + (end.fan === undefined ? 0 : Math.max(0, ...end.fan.legs.map((l) => width(l.part.art))) * k + (band === undefined ? FAN : 48) + labels);
      if (side === 'b' && twin && end.part !== undefined) {
        // the far hood drawn as the near one: its body left of its cable exit, the run passing under
        // it to curl up into the exit from the right
        const art = end.part.art;
        const d = art.cableDir ?? [-1, 0];
        const ux = Math.max(0.2, -d[0]);
        // the run ends past the exit's reach, then rises round into it
        const right = Math.max((art.exit[0] - art.box[0]) * k, ux * BEND + BEND * 0.55 + cableHalf);
        const ex = size.width - margin - right;
        return ex + ux * BEND + 2;
      }
      return side === 'a' ? margin + own : size.width - margin - own;
    };
    const xA = exitX('a');
    const xB = exitX('b');
    let twinExit: number | undefined;
    // the breakouts on the main line, each where it falls between the ends: kept clear of the ends
    // and of each other, with room on its leg side for the branches that hang from it
    const placedInline = inlines.map((inline) => {
      const w = width(inline.mold.art) * k;
      const note = [inline.mold.note, inline.mold.generic ? 'Generic outline' : undefined].filter((t): t is string => t !== undefined);
      // its callout stands under it on the trunk side, as wide as its balloons or its words
      const words = Math.max(inline.mold.balloons.length * (BALLOON * 2 + 4), ...note.map((t) => plexWidth(t, 7.5)));
      const back = Math.max(w / 2 + 28, words - w / 2 + 12);
      const fore = w / 2 + (inline.whips.length === 0 ? 28 : branchRun + Math.max(...inline.whips.map(branchPart)) * k + 66);
      return { inline, w, words, x: xA + (xB - xA) * inline.at, left: inline.dir === 1 ? back : fore, right: inline.dir === 1 ? fore : back };
    });
    placedInline.forEach((p, i) => {
      const prev = placedInline[i - 1];
      p.x = Math.max(p.x, prev === undefined ? xA + p.left : prev.x + prev.right + p.left);
    });
    for (let i = placedInline.length - 1; i >= 0; i -= 1) {
      const p = placedInline[i]!;
      const next = placedInline[i + 1];
      p.x = Math.min(p.x, next === undefined ? xB - p.right : next.x - next.left - p.right);
    }
    // the cable: one band from end to end, or a band between each breakout on the main line and the next
    const stops = [xA, ...placedInline.flatMap((p) => [p.x - p.w / 2, p.x + p.w / 2]), xB];
    const sections = Array.from({ length: stops.length / 2 }, (_, i) => [stops[i * 2]!, stops[i * 2 + 1]!] as const);
    // today's spacing: the cable's break mark is set once the leads under it are placed, clear of them
    const cableAt = s.art.length;
    for (const [x1, x2] of sections) s.art.push(sections.length === 1 || x2 > x1 ? cableBand(x1, x2, axis, cableHalf) : '');

    s.box(xA, xB, axis - cableHalf, axis + cableHalf);
    for (const side of ['a', 'b'] as const) {
      const end = ends[side];
      const at = side === 'a' ? xA : xB;
      const dir = side === 'a' ? -1 : 1;
      s.group = `end-${side}`;
      if (end.part === undefined) {
        // nothing at this end: the cable stops (stripped, or on board pads)
        const what = drawing.stripped[side] ? 'Stripped' : (drawing.boardEnds[side] ?? 'NC');
        s.labels.push(text(at - dir * 4, axis + cableHalf + 12, what, 9, { anchor: side === 'a' ? 'start' : 'end' }));
        continue;
      }
      const art = end.part.art;
      const [ox, oy] = offsetOf(side);
      if (side === 'b' && twin) {
        // the far hood as the near one: over the cable, its exit leaning down-right; the run goes
        // on under it and curls up into the exit
        const d = art.cableDir ?? [-1, 0];
        const [ux, uy] = [-d[0], -d[1]];
        const ex = at - Math.max(0.2, ux) * BEND - 2;
        const ey = axis + oy;
        const curl = `C${R(at + BEND * 0.55)} ${R(axis)} ${R(ex + ux * BEND)} ${R(ey + uy * BEND)} ${R(ex)} ${R(ey)}`;
        // the white core starts a hair inside the run, so no seam shows where the two meet
        s.art.push(`<path d="M${R(at)} ${R(axis)}${curl}" stroke="${INK}" stroke-width="${R(cableHalf * 2 + LINE * 2)}" fill="none"/><path d="M${R(at - 2)} ${R(axis)}H${R(at)}${curl}" stroke="#fff" stroke-width="${R(cableHalf * 2)}" fill="none"/>`);
        s.art.push(profileSvg(end.part, ex, ey, k, true, upright));
        const [partUp, partDown] = halfOf(art, true);
        const [up, down] = [partUp - oy, partDown + oy];
        top = Math.min(top, axis - up);
        const [x1, x2] = [ex - (art.box[2] - art.exit[0]) * k, ex + (art.exit[0] - art.box[0]) * k];
        // its body over the exit (the run and the length's line pass under it)
        s.box(x1, x2, axis - up, ey - 4);
        twinExit = ex;
        // its callout over it, as the owner's sketch has it
        const cx = (x1 + x2) / 2;
        callout(end.part, cx, axis - up - GAP - 4, axis - up);
        continue;
      }
      if (ox !== 0 || oy !== 0) {
        // the cable bends from the trunk's end into the part's exit, leaving it along its own angle
        const d = art.cableDir ?? [-1, 0];
        const [dx, dy] = side === 'a' ? [-d[0], -d[1]] : [d[0], d[1]];
        const [ex, ey] = [at + ox, axis + oy];
        const path = `M${R(at)} ${R(axis)}C${R(at + dir * BEND * 0.6)} ${R(axis)} ${R(ex + dx * BEND * 0.5)} ${R(ey + dy * BEND * 0.5)} ${R(ex)} ${R(ey)}`;
        s.art.push(`<path d="${path}" stroke="${INK}" stroke-width="${R(cableHalf * 2 + LINE * 2)}" fill="none"/><path d="${path}" stroke="#fff" stroke-width="${R(cableHalf * 2)}" fill="none"/>`);
      }
      const ey = axis + oy;
      s.art.push(profileSvg(end.part, at + ox, ey, k, side === 'a', upright));
      const [partUp, partDown] = halfOf(art, side === 'a');
      const [up, down] = [partUp - oy, partDown + oy];
      top = Math.min(top, axis - up);
      s.box(at + ox - dir * (art.exit[0] - art.box[0]) * k, at + ox + dir * (art.box[2] - art.exit[0]) * k, axis - up, axis + down);
      const cx = at + ox + dir * ((art.box[0] + art.box[2]) / 2 - art.exit[0]) * k;
      if (end.fan !== undefined && end.fan.legs.length > 0) {
        const lowest = fanOut(end.fan, at, axis, dir, 1.5);
        // under the mold; on its own sheet under the plugs' column too (in the band the checks keep them apart)
        const below = (band === undefined ? Math.max(axis + down, lowest) : axis + down) + GAP + 2;
        callout(end.part, cx, below, axis + down, end.fan.jack === undefined ? [] : [end.fan.jack]);
        fanLow[side] = below + 24;
      } else {
        // a part drawn at an angle: the leader to its mating face, which is on the part wherever it lies
        const mating = art.mating;
        if ((ox !== 0 || oy !== 0) && mating !== undefined) {
          const turn = side === 'a' ? -1 : 1;
          callout(end.part, cx, axis + Math.max(down, cableHalf) + GAP, ey + turn * (mating[1] - art.exit[1]) * k, [], at + ox + turn * (mating[0] - art.exit[0]) * k - dir * 4);
        } else callout(end.part, cx, axis + Math.max(down, cableHalf) + GAP, axis + down);
      }
    }

    // a breakout on the main line: its mold on the cable, the cable running on beyond it, its trunk
    // side towards the end the trunk comes from (turned, never mirrored)
    /** how far each one rises over the axis: the lengths' lines stand clear over the tallest */
    let inlineUp = 0;
    placedInline.forEach((p, i) => {
      s.group = `inline-${i}`;
      const art = p.inline.mold.art;
      const turn = p.inline.dir === -1;
      const [up, down] = halfOf(art, turn);
      // centred on its place along the cable
      const exit = p.x - p.inline.dir * ((art.box[0] + art.box[2]) / 2 - art.exit[0]) * k;
      s.art.push(profileSvg(p.inline.mold, exit, axis, k, turn, upright));
      top = Math.min(top, axis - up);
      inlineUp = Math.max(inlineUp, up);
      s.box(p.x - p.w / 2, p.x + p.w / 2, axis - up, axis + down);
    });

    // separate leads: under the trunk, from the end's cable exit, pointing inwards; leads of one
    // length at an end share one dimension, under the last of them. A branch off a breakout on the
    // main line hangs the same way from the breakout's leg side, pointing away from its trunk
    let row = band === undefined ? s.maxY + 34 : axis + cableHalf + 10;
    const hangs: { key: string; side?: 'a' | 'b'; at: number; dir: 1 | -1; whips: Whip[] }[] = [
      { key: 'a', side: 'a', at: xA, dir: 1, whips: ends.a.whips },
      { key: 'b', side: 'b', at: xB, dir: -1, whips: ends.b.whips },
      ...placedInline.map((p, i) => ({ key: `on-${i}`, at: p.x + p.inline.dir * (p.w / 2), dir: p.inline.dir, whips: p.inline.whips })),
    ];
    for (const hang of hangs) {
      const { side, at, dir, whips } = hang;
      // a part pointing back along the cable is turned half a turn
      const turned = dir === -1;
      // bands 4: this end's leads may stand over the cable (`vs` -1) where the sheet has room there
      const vs = side !== undefined && upSides.has(side) ? -1 : 1;
      // a band of its own: each end's leads hang from under the cable in its own half (the checks keep the halves apart)
      if (ownBand) row = axis + vs * (cableHalf + (spaced ? LEAD_DROP : 10));
      const plain = whips.filter((w) => w.plug !== undefined);
      const same = new Set(plain.map((w) => w.leadMm)).size === 1;
      whips.forEach((whip, i) => {
        s.group = `lead-${hang.key}-${i}`;
        const half = Math.max(1.5, whip.halfMm * k);
        const part = whip.plug ?? whip.fan!.mold;
        const [lu, ld] = halfOf(part.art, turned);
        if (side === undefined && band !== undefined) {
          // a branch hangs under whatever an end's leads have drawn where it will be
          const far = at + dir * (branchRun + branchPart(whip) * k + 66);
          const [x1, x2] = [Math.min(at, far) - s.air, Math.max(at, far) + s.air];
          row = Math.max(row, ...s.tops.filter((t) => t.group.startsWith('lead-') && t.group !== s.group && t.x2 > x1 && t.x1 < x2).map((t) => t.y2 + 8));
        }
        const legsTall = whip.fan === undefined ? 0 : (whip.fan.legs.length - 1) * (Math.max(...whip.fan.legs.map((l) => l.part.art.box[3] - l.part.art.box[1])) * k + 10) / 2;
        // today's spacing: the upper leg's whole plug, and the legs' dimension over it, clear under the cable
        const legHalf = whip.fan === undefined ? 0 : (Math.max(...whip.fan.legs.map((l) => l.part.art.box[3] - l.part.art.box[1])) * k) / 2;
        const legDim = whip.fan !== undefined && new Set(whip.fan.legs.map((l) => l.leadMm)).size === 1 && whip.fan.legs[0]?.leadMm !== undefined ? 24 : 0;
        // over the cable: the near side is the part's lower edge (and a splitter's callout under it), the legs' dimension on the far side
        const calloutRoom = whip.fan === undefined ? 0 : BALLOON * 2 + 22;
        const y = vs === -1 ? row - Math.max(ld + calloutRoom, legsTall + legHalf) : row + (spaced ? Math.max(lu, legsTall + legHalf + legDim) : Math.max(lu, legsTall));
        const before = s.maxY;
        // the lead leaves where the end's art says a whip leaves (an overmold's strain relief), else beside the cable
        const endArt = side === undefined ? undefined : ends[side].part?.art;
        const exit = endArt?.legs?.[0];
        const start = exit === undefined || endArt === undefined ? at + dir * (4 + i * 3) : at - dir * (exit[0] - endArt.exit[0]) * k + dir * i * 3;
        // under the cable: a lead that leaves beside it in the art runs down past it
        const from =
          vs === -1
            ? axis - cableHalf + half
            : exit === undefined || endArt === undefined
              ? axis + cableHalf - half
              : Math.max(axis + cableHalf - half, axis - dir * (exit[1] - endArt.exit[1]) * k);
        const base = whip.fan === undefined ? 0.3 : 0.18;
        // (a branch off the main line runs a fixed way along the cable: the room beside its breakout is kept for it)
        const placeAt = (f: number): number => (side === undefined ? at + dir * branchRun : at + dir * Math.max(band === undefined ? 110 : 80, (xB - xA) * f));
        // today's spacing: the part hangs where what is under the band is lowest (over the pin map,
        // not over a tall face), trying a little further along the cable
        const lowestUnder = (x: number): number => {
          const w = width(part.art) * k;
          const [x1, x2] = dir === 1 ? [x, x + w] : [x - w, x];
          // over the cable: where what is over the band ends highest (the most room above)
          if (vs === -1) return -Math.max(-Infinity, ...(band?.obstacles ?? []).filter((o) => o.x2 > x1 && o.x1 < x2).map((o) => o.y));
          return Math.min(Infinity, ...(band?.floors ?? []).filter((fl) => fl.x2 > x1 && fl.x1 < x2).map((fl) => fl.y));
        };
        const partAt = !spaced || side === undefined
          ? placeAt(base)
          : [base, base + 0.12, base + 0.24].map(placeAt).reduce((best, x) => (lowestUnder(x) > lowestUnder(best) + 1 ? x : best));
        s.art.push(lead(start, from, partAt, y, half, [], k));
        s.art.push(profileSvg(part, partAt, y, k, turned, upright));
        // bands 7: a mold placed along the lead, on it, its balloon on the lead's far side from the cable
        const onLead: InlineDrawn[] = [];
        inlineOn(whip.segment, start, from, partAt, y, half * 2, onLead);
        if (onLead.length > 0) inlineBalloons(onLead, vs as 1 | -1, vs === 1 ? Math.max(...onLead.map((d) => d.y)) : Math.min(...onLead.map((d) => d.y)));
        // the lead's balloon, its leader to the middle of the run (bands 7: short of the first mold on it)
        if (whip.balloon !== undefined) {
          const firstMold = Math.min(1, ...inlineParts.filter((p) => p.segment === whip.segment).map((p) => p.at));
          const mid = firstMold < 1 ? alongLead(start, from, partAt, y, firstMold / 2) : undefined;
          const [mx, my] = mid === undefined ? [(start + partAt) / 2, (from + y) / 2] : [mid.x, mid.y];
          s.labels.push(balloon(whip.balloon, mx - dir * 26, my + vs * 6, mx, my));
        }
        // `below`: the far edge of what this lead draws (under it, or over it when it stands over the cable)
        let below = vs === -1 ? y - Math.max(lu, half) : y + Math.max(ld, half);
        if (whip.leadMm !== undefined && (whip.fan !== undefined || !same || plain.indexOf(whip) === plain.length - 1)) {
          const [x1, x2] = dir === 1 ? [start, partAt] : [partAt, start];
          if (vs === -1) {
            // over the plug, its words over the line
            const dimY = below - 16;
            s.art.push(dimension(x1, x2, dimY, [`${whip.leadMm} MM`], dimY + 4, y - half - 2));
            below = dimY - 12;
          } else {
            const dimY = below + 12;
            s.art.push(dimension(x1, x2, dimY, [`${whip.leadMm} MM`], dimY + 4, y + half + 2));
            below = dimY;
          }
        }
        const cx = partAt + dir * (width(part.art) / 2) * k;
        if (whip.fan !== undefined) {
          const lowest = fanOut(whip.fan, partAt, y, dir as 1 | -1, Math.max(1.5, whip.halfMm * k), band === undefined || spaced);
          // a band of its own: the splitter's callout under the legs' dimension, never over it
          // today's spacing: the splitter's callout just under it (its legs' dimension stands over them);
          // the first bands put it under the legs' dimension
          const at2 = spaced ? y + Math.max(ld, half) + BALLOON + 4 : Math.max(below, y + ld, ownBand ? lowest + 4 : -Infinity) + (band === undefined ? 16 : 12);
          callout(part, cx, at2, y + ld);
          // over the cable the legs' column (and its dimension over it) is the far edge
          below = vs === -1 ? Math.min(below, y - legsTall - legHalf - legDim) : Math.max(lowest, at2 + BALLOON);
        } else if (spaced) {
          // today's spacing: a plug's name, balloons and mold number beside its tip, as a leg's are
          const tip = partAt + dir * width(part.art) * k;
          s.labels.push(text(tip + dir * 6, y + 4.5, part.name, 12, { anchor: dir === 1 ? 'start' : 'end', mono: true }));
          let bx = tip + dir * (10 + plexWidth(part.name, 12, 'mono') + BALLOON);
          for (const num of part.balloons) {
            s.labels.push(balloon(num, bx, y, bx, y));
            bx += dir * (BALLOON * 2 + 3);
          }
          if (dir === 1 ? bx > size.width : bx < 0) s.overflow = true;
          const note = [part.note, part.generic ? 'Generic outline' : undefined].filter((t): t is string => t !== undefined).join(', ');
          if (note !== '') s.labels.push(text(tip + dir * 6, y + 14, note, 7, { anchor: dir === 1 ? 'start' : 'end' }));
          s.box(tip, bx - dir * BALLOON, y - BALLOON, y + (note === '' ? BALLOON : 16));
          below = vs === -1 ? Math.min(below, y - BALLOON) : Math.max(below, y + (note === '' ? BALLOON : 16));
        } else {
          const at2 = below + (band === undefined ? 16 : 12);
          callout(part, cx, at2, y + ld);
          below = at2 + BALLOON + (part.note === undefined ? 0 : 9);
        }
        if (vs === -1) {
          s.box(start + dir * 12, partAt + dir * width(part.art) * k, below, y + Math.max(ld + calloutRoom, legsTall + legHalf));
          // the next lead over this one
          row = below - 8;
          return;
        }
        s.box(start + dir * 12, partAt + dir * width(part.art) * k, y - Math.max(lu, legsTall), below);
        // the next lead under this one (on its own sheet, under everything drawn so far)
        row = (band === undefined ? Math.max(before, s.maxY) : below) + (band === undefined ? 16 : 8);
      });
    }

    // each breakout on the main line: its callout (the mold's balloon and number) under it on its
    // trunk side, where its own branches do not hang, and under whatever an end's leads drew there
    placedInline.forEach((p, i) => {
      s.group = `inline-${i}`;
      const mold = p.inline.mold;
      const down = halfOf(mold.art, p.inline.dir === -1)[1];
      const edge = p.x + p.inline.dir * (p.w / 2 - 2);
      const cx = edge - p.inline.dir * (p.words / 2);
      const [x1, x2] = [cx - p.words / 2 - s.air, cx + p.words / 2 + s.air];
      const under = s.tops.filter((t) => t.group.startsWith('lead-') && t.x2 > x1 && t.x1 < x2 && t.y2 > axis).map((t) => t.y2 + BALLOON + s.air);
      callout(mold, cx, Math.max(axis + Math.max(down, cableHalf) + GAP, ...under), axis + down, [], p.x - p.inline.dir * (p.w / 4));
    });

    // today's spacing: the break mark where no lead or part hangs close under the cable
    if (spaced) {
      const near = s.tops.filter((t) => t.group.startsWith('lead-') && t.y < axis + cableHalf + 60);
      const clear = (x: number): boolean => near.every((t) => x + 14 < t.x1 || x - 14 > t.x2);
      sections.forEach(([x1, x2], i) => {
        const at = [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74, 0.82, 0.9, 0.18, 0.1].map((f) => x1 + (x2 - x1) * f).find(clear);
        if (at !== undefined && (sections.length === 1 || x2 > x1)) s.art[cableAt + i] = cableBand(x1, x2, axis, cableHalf, at);
      });
    }

    // the trunk's length over it (the first sheet's words), and the cable's balloon under it
    // leads standing over the cable: the length goes under it instead
    const dimUnder = upSides.size > 0 && band !== undefined;
    // bands 4, two hoods alike: the length runs to the far hood's exit, under its body
    const dimRight = twinExit === undefined ? xB : twinExit - BEND * 0.5;
    // a main line through breakouts: each stretch of it has its own length, on a line over the
    // cable from one breakout to the next, clear over the molds; the whole length stands over that.
    // With length variants the trunk's stretch is the one that varies, so it is left to the variants
    const stretchY = band === undefined ? top - 12 : Math.min(axis - cableHalf - 12, axis - inlineUp - 12);
    const varies = drawing.lengths.length !== 1 || drawing.lengths[0]!.suffix !== '' || !lineKnown || drawing.lengths[0]!.mm !== Math.round(lineTotal);
    const marks = [xA, ...placedInline.map((p) => p.x), dimRight];
    const stretches = placedInline.length === 0 ? [] : lineSegments.flatMap((seg, i) => (seg.lengthMm === undefined || (varies && seg.segment === trunk?.id) || marks[i + 1] === undefined ? [] : [{ x1: marks[i]!, x2: marks[i + 1]!, mm: seg.lengthMm, i }]));
    for (const st of stretches) {
      // the line's ends stand on the cable at an end of it, on the mold at a breakout
      const foot = (j: number): number => (j === 0 || j === marks.length - 1 ? axis - cableHalf - 3 : axis - halfOf(placedInline[j - 1]!.inline.mold.art, placedInline[j - 1]!.inline.dir === -1)[0] - 3);
      const label = `${st.mm} MM`;
      s.art.push(dimension(st.x1, st.x2, stretchY, [label], foot(st.i), foot(st.i + 1)));
      s.group = 'dims';
      const w = plexWidth(label, 9.5, 'mono');
      s.box(st.x1 + 8, st.x2 - 8, stretchY - 4, stretchY);
      s.box((st.x1 + st.x2) / 2 - w / 2, (st.x1 + st.x2) / 2 + w / 2, stretchY - 15, stretchY - 4);
    }
    const dimY = stretches.length > 0 ? stretchY - 22 : placedInline.length > 0 ? stretchY : band === undefined ? top - 12 : dimUnder ? axis + cableHalf + 8 + lengths.length * 11 + 4 : axis - cableHalf - 12;
    if (lengths.length > 0) {
      const textW = Math.max(...lengths.map((l) => plexWidth(l, 9.5, 'mono')));
      // the words over the middle, moved clear of a part that rises over the cable at either end (a SCART hood)
      const rising = (group: string) => s.tops.filter((t) => t.group === group && t.y < dimY);
      const left = Math.max(xA, ...rising('end-a').map((t) => t.x2 + 6));
      const right = Math.min(dimRight, ...rising('end-b').map((t) => t.x1 - 6));
      const textX = Math.min(Math.max((xA + xB) / 2, left + textW / 2), right - textW / 2);
      s.art.push(dimension(xA, dimRight, dimY, lengths, dimUnder ? axis + cableHalf + 3 : axis - cableHalf - 3, dimUnder ? axis + cableHalf + 3 : axis - cableHalf - 3, textX));
      s.group = 'dims';
      // the line runs from end to end, so it meets the ends' parts: it is clear of them inside its arrows
      s.box(xA + 8, dimRight - 8, dimY - 4, dimY);
      s.box(textX - textW / 2, textX + textW / 2, dimY - 4 - lengths.length * 11, dimY - 4);
    }
    const cableRow = bom.get('CABLE');
    if (cableRow !== undefined) {
      // under the cable where nothing else is (the leads hang under it too): with its words, else the
      // balloon alone, else (a crowded band) none — the BOM names the cable
      const by = axis + cableHalf + 18;
      const free = (x: number, w: number): boolean => s.tops.every((t) => t.group === '' || t.x2 <= x - 2 || t.x1 >= x + w + 2 || t.y2 <= by - BALLOON - 2 || t.y >= by + BALLOON + 2);
      const spots = [0.3, 0.45, 0.6, 0.75, 0.88, 0.15].map((f) => xA + (xB - xA) * f);
      const withWords = BALLOON * 2 + 4 + plexWidth(cableRow.material, 8);
      const spot = spots.map((x) => ({ x, w: withWords })).find((c) => c.x + c.w <= xB && free(c.x, c.w)) ?? spots.map((x) => ({ x, w: BALLOON * 2 })).find((c) => free(c.x, c.w));
      if (spot !== undefined) {
        s.labels.push(balloon(cableRow.n, spot.x + BALLOON, by, spot.x + BALLOON, axis + cableHalf));
        if (spot.w === withWords) s.labels.push(text(spot.x + BALLOON * 2 + 4, by + 3.5, cableRow.material, 8));
        s.group = 'cable-label';
        s.box(spot.x, spot.x + spot.w, by - BALLOON, by + BALLOON);
      }
    }

    // a detail of each breakout under it, where there is room: the mold larger, the lines leaving it
    // in their order, each named by its colour and the plug it runs to
    const floor = s.minY + size.height - 34;
    const breakoutsHere = band !== undefined ? [] : (['a', 'b'] as const).filter((side) => ends[side].fan?.coax === true && ends[side].fan!.legs.length > 1);
    // under everything; or, when only the other end hangs leads under the cable, in this end's half under its breakout
    const alone = breakoutsHere.length === 1 && ends[breakoutsHere[0]!].whips.length === 0 && fanLow[breakoutsHere[0]!] !== undefined;
    const y0 = floor - s.maxY >= 150 ? s.maxY + 34 : alone ? fanLow[breakoutsHere[0]!]! + 20 : Infinity;
    const room = floor - y0;
    if (room >= 120 && breakoutsHere.length > 0) {
      breakoutsHere.forEach((side, i) => {
        const fan = ends[side].fan!;
        const mold = fan.mold.art;
        const tall = mold.box[3] - mold.box[1];
        const x0 = margin + 40 + (y0 > s.maxY || side === 'a' ? i * (size.width / 2) : size.width / 2 - 40);
        const names = fan.legs.flatMap((leg) => (leg.part.colors.length === 0 ? [leg.part.name] : leg.part.colors.map((c) => `${COLOR_NAMES[c] ?? ''} to ${leg.part.name}`)));
        const labelW = Math.max(...names.map((t) => plexWidth(t, 8.5)));
        const across = (y0 > s.maxY && breakoutsHere.length === 1 ? size.width - margin : x0 - 40 + size.width / 2 - 20) - x0 - 76 - labelW;
        const k2 = Math.min(4 * PT_PER_MM, (room - 50) / tall, across / width(mold));
        const cy = y0 + 24 + (mold.exit[1] - mold.box[1]) * k2;
        s.labels.push(text(x0 - 30, y0, `DETAIL ${String.fromCharCode(65 + i)}: LINE ORDER AT THE BREAKOUT (SCALE ${R(k2 / PT_PER_MM)}:1)`, 8.5, {}));
        s.art.push(cableBand(x0 - 30, x0, cy, Math.max(3, ((drawing.trunkWire?.odMm ?? 6) / 2) * k2)).replace(/<path d="[^"]*" stroke="#000" stroke-width="0.5" fill="none"\/>/, ''));
        s.art.push(profileSvg(fan.mold, x0, cy, k2, false, upright));
        const points = (mold.legs ?? [[mold.box[2], mold.exit[1]] as const]).map(([px, py]) => [x0 + (px - mold.exit[0]) * k2, cy + (py - mold.exit[1]) * k2] as const).sort((p, q) => p[1] - q[1]);
        const lines = fan.legs.flatMap((leg) => (leg.part.colors.length === 0 ? [{ color: '#fff', name: leg.part.name }] : leg.part.colors.map((color) => ({ color, name: leg.part.name }))));
        const right = Math.max(...points.map((p) => p[0]));
        const pitch = Math.max(9, Math.min(16, (mold.box[3] - mold.box[1]) * k2 / lines.length));
        const top0 = cy - ((lines.length - 1) * pitch) / 2;
        lines.forEach((ln, j) => {
          const from = points.length >= lines.length ? points[j]! : points[Math.min(points.length - 1, Math.round((j * (points.length - 1)) / Math.max(1, lines.length - 1)))]!;
          const y = top0 + j * pitch;
          s.art.push(lead(right, from[1], right + 70, y, 0, [ln.color], 2.2));
          s.labels.push(text(right + 76, y + 3.5, `${COLOR_NAMES[ln.color] ?? ''} to ${ln.name}`.trim(), 8.5));
        });
        s.seen(y0 - 10, cy + (mold.box[3] - mold.exit[1]) * k2, top0 + lines.length * pitch);
      });
    }
    return s;
  }
}

/** A conductor colour's name, from the sheet's colour table. */
const COLOR_NAMES: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(PIN_COLORS)
    .filter(([name]) => name !== 'violet' && name !== 'gray')
    .map(([name, hex]) => [hex, `${name[0]!.toUpperCase()}${name.slice(1)}`]),
);
