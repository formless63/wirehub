/**
 * Solder-side connector faces for the drawing sheet.
 *
 * A face is presentation, not truth: outline artwork plus where each pin sits,
 * keyed by connector definition id. Traced faces (hand-drawn artwork a
 * deployment may supply, `assets.ts`) win, then depictions (`depiction-art.ts`); otherwise a connector is drawn from
 * the canvas's reviewed connector geometry (`drawn-faces.ts`), in the same
 * visual language, and marked where that geometry is approximate. One nobody
 * has drawn at all still gets a face — a plain pin grid — because a drawing
 * that refuses to render is worse than one with a generic block on it.
 *
 * Traced *plugs* are side views of secondary plugs (TRS, RCA, BNC), supplied
 * the same way.
 *
 * Coordinates are PostScript points (1/72 in), origin top-left of the face,
 * exactly the unit the ANSI A sheet is laid out in.
 */

import type { ConnectorDefinition, Db } from '@wirehub/model';

import { faceFromConnectorArt } from './art-faces.ts';

import { registeredDepictions, registeredFace, registeredFaceIds, registeredPlug, registeredPlugIds } from './assets.ts';
import { depictedFace } from './depiction-art.ts';
import { drawnFace } from './drawn-faces.ts';
import { plexWidth } from '../frame/measure.ts';

export interface FaceArtPath {
  d: string;
  fill?: string | null;
  stroke?: string | null;
  width?: number;
  evenOdd?: boolean;
  /** this path is a contact seen from the side (an RCA's centre pin): fill it by what lands on that pin */
  pin?: string;
}

export interface FacePin {
  id: string;
  /** centre */
  x: number;
  y: number;
  w: number;
  h: number;
  /** `ring`: an annulus, `w` across the outside and `inner` across the hole (a sleeve seen end-on) */
  shape: 'circle' | 'rect' | 'ring';
  inner?: number;
  /**
   * `false`: the contact is not drawn — only its number, where `labels` puts it
   * (a SCART's shell contact 21, named beside the face where its ground lead
   * arrives). It still takes part in what the face says (the ground list).
   */
  drawn?: boolean;
  /**
   * This contact is the connector's shell — the face's outline. Not drawn
   * (`drawn: false`) and carrying something (a grounded SCART 21), the outline
   * itself is drawn as a band filled like a contact: a grey ground band between
   * an outer and an inner line. A hidden contact named `shell` is one too.
   */
  shell?: boolean;
}

/**
 * How a plug drawn in side view sits on its lead: which way its business end
 * points, and where (art coordinates) and which way the lead leaves it.
 */
export interface PlugGeometry {
  tip: 'left' | 'right' | 'up';
  lead: { x: number; y: number; dir: 'left' | 'right' | 'down' };
}

export interface FaceArt {
  /** what the BOM calls it: "Male Mini-DIN 10" */
  material: string;
  width: number;
  height: number;
  art: readonly FaceArtPath[];
  pins: readonly FacePin[];
  /** corner pin numbers, baseline-anchored and centred */
  labels: readonly { text: string; x: number; y: number }[];
  src: string;
  /**
   * The geometry is the family's general shape, not a mechanical drawing
   * (`specs/connector-art-review.md`): the short note the sheet prints under
   * the face ("Approx. outline").
   */
  approximate?: string;
  /** what the sheet prints under the designator; defaults to "Solder Side" */
  subtitle?: string;
  /**
   * Lines set under the subtitle, like it, by the end of the cable the face is
   * drawn at (`a` the source end, `b` the destination): a male SCART's
   * `"To Display"` at the destination. A mirrored face (the other gender's) has none.
   */
  endCaptions?: { a?: readonly string[]; b?: readonly string[] };
  /** side-view plugs only */
  plug?: PlugGeometry;
  /**
   * Print the face's ground pins as a line over it, "GND: 4, 5, 9, 13" — every
   * pin the design grounds, in pin order (a face whose ground contacts are too
   * many to read off the grey alone).
   */
  groundList?: boolean;
  /** lines printed under the subtitle ("Note: DIN IEC 60574-18 Shown (Plug Marking)") */
  notes?: readonly string[];
  /**
   * The artwork already shows the connector's shell (a traced metal band): no
   * shell tab is added when the design lands something on the shell.
   */
  shellInArt?: boolean;
}

/**
 * Title-case the gender word, keep everything before the parenthetical — and
 * before a `, <construction>` segment and without a `21-pin` count, which the
 * naming rule adds to the label but a face drawing does
 * not need ("DIN-8 270° male, solder cup (the source device)" → "Male DIN-8 270°").
 */
export function materialFromLabel(def: ConnectorDefinition): string {
  const base = def.label
    .replace(/\s*\(.*$/, '')
    .replace(/,.*$/, '')
    .replace(/\s+\d+-pin\b/i, '')
    .replace(/\s+(male|female)\b/i, '')
    .trim();
  const gender = def.gender === undefined ? '' : `${def.gender[0]?.toUpperCase()}${def.gender.slice(1)} `;
  return `${gender}${base}`;
}

const GRID_PITCH = 13;
const GRID_PIN = 8;
const GRID_PER_ROW = 10;
/** the size a generic face's pin names are set in (`render.ts`) */
const GENERIC_LABEL_PT = 6.5;

/**
 * The fallback: a rounded plate with every mating pin in reading order, pitch
 * and pin size borrowed from the traced mini-DIN so it sits comfortably next to
 * a traced face. Each pin gets its id printed above it — with no artwork to
 * orient by, the numbers are the only way to read it. Pins named in words
 * ("ring", "sleeve") spread out so no two names run into each other.
 */
export function genericFace(def: ConnectorDefinition, pinIds: readonly string[]): FaceArt {
  const ids = pinIds.length > 0 ? pinIds : def.pins.map((pin) => pin.id);
  const perRow = Math.min(GRID_PER_ROW, Math.max(1, ids.length));
  const rows = Math.max(1, Math.ceil(ids.length / perRow));
  // the names are set at the generic face's 6.5 pt, centred over their pins
  const widest = Math.max(0, ...ids.map((id) => plexWidth(id, GENERIC_LABEL_PT)));
  const pitch = Math.max(GRID_PITCH, Math.ceil(widest + 2.5));
  const pad = Math.max(10, Math.ceil(widest / 2 - GRID_PIN / 2 + 2));
  const rowHeight = GRID_PITCH + 9;
  const width = pad * 2 + (perRow - 1) * pitch + GRID_PIN;
  const height = 20 + rows * rowHeight - 4;
  const pins: FacePin[] = ids.map((id, index) => ({
    id,
    x: pad + GRID_PIN / 2 + (index % perRow) * pitch,
    y: 10 + 9 + GRID_PIN / 2 + Math.floor(index / perRow) * rowHeight,
    w: GRID_PIN,
    h: GRID_PIN,
    shape: 'circle',
  }));
  return {
    material: materialFromLabel(def),
    width,
    height,
    art: [
      {
        d: `M4 0H${width - 4}Q${width} 0 ${width} 4V${height - 4}Q${width} ${height} ${width - 4} ${height}H4Q0 ${height} 0 ${height - 4}V4Q0 0 4 0Z`,
        fill: '#ffffff',
        stroke: '#000000',
        width: 1,
      },
    ],
    pins,
    // a name with a descender ("ring", "tip") stands a little higher, so its tail clears the pin
    labels: pins.map((pin) => ({ text: pin.id, x: pin.x, y: pin.y - GRID_PIN / 2 - (/[gjpqy]/.test(pin.id) ? 3 : 1.5) })),
    src: `generic pin grid for ${def.id} — no traced face yet`,
  };
}

export type FaceSource = 'traced' | 'drawn' | 'generic';

/** The library a face lookup may read: the connectors (for faces shared on one body) and the bodies. */
export type FaceLibrary = Pick<Db, 'connectors'> & Partial<Pick<Db, 'bodies'>>;

const GENDER_WORD = /(^|-)(male|female)($|-)/;

/** `scart-21-male` ↔ `scart-21-female`: the same id with the other gender word, if it has one. */
function otherGender(id: string): string | undefined {
  const m = GENDER_WORD.exec(id);
  if (m === null) return undefined;
  return id.replace(GENDER_WORD, `$1${m[2] === 'male' ? 'female' : 'male'}$3`);
}

/** The registered (traced or data) face for a key list: the first that has one. */
function firstFace(keys: readonly (string | undefined)[]): { face: FaceArt; key: string } | undefined {
  for (const key of keys) {
    if (key === undefined) continue;
    const face = registeredFace(key);
    if (face !== undefined) return { face, key };
  }
  return undefined;
}

/**
 * The art keys a connector's traced face is looked for under, in order: its own (its id, its body's
 * id, another connector on the same body), then its mate's of the other gender (drawn mirrored).
 * `suppliedFace` reads these and nothing else, so they are also the keys a saved version keeps
 * (`usedDrawingArt`).
 */
export function suppliedFaceKeys(def: ConnectorDefinition, library?: FaceLibrary): { own: string[]; mate: string[] } {
  const present = (keys: readonly (string | undefined)[]): string[] => keys.filter((key): key is string => key !== undefined);
  const sameBody = (body: string | undefined): string[] =>
    body === undefined || library === undefined ? [] : library.connectors.filter((c) => c.body === body && c.id !== def.id).map((c) => c.id);
  const own = present([def.id, def.body, ...sameBody(def.body)]);
  if (def.gender !== 'male' && def.gender !== 'female') return { own, mate: [] };
  const mateBody = def.body === undefined ? undefined : otherGender(def.body);
  const mates = library === undefined ? [] : library.connectors.filter((c) => c.gender !== def.gender && c.gender !== undefined && mateBody !== undefined && c.body === mateBody).map((c) => c.id);
  return { own, mate: present([otherGender(def.id), mateBody, ...mates]) };
}

/**
 * A traced face supplied as art (a module's, a pack's `drawing-art.json`, the hub's own), found for
 * this connector by, in turn: its own id; its body's id; another connector on the same body (a
 * second pinout on one shell draws the same face); and — mirrored — the same for its mate of the
 * other gender, since a socket's solder side is the plug's mating face, i.e. the plug's solder
 * side seen in a mirror.
 */
export function suppliedFace(def: ConnectorDefinition, library?: FaceLibrary): { face: FaceArt; mirrored: boolean; key: string } | undefined {
  const keys = suppliedFaceKeys(def, library);
  const own = firstFace(keys.own);
  if (own !== undefined) return { face: own.key === def.id ? own.face : renamed(own.face, def, own.key), mirrored: false, key: own.key };
  const mate = firstFace(keys.mate);
  if (mate === undefined) return undefined;
  return { face: mirrorFace(renamed(mate.face, def, mate.key), `${mate.key}, mirrored for the ${def.gender}`), mirrored: true, key: mate.key };
}

/** A face drawn for another record, named as this connector (the BOM line is this connector's). */
function renamed(face: FaceArt, def: ConnectorDefinition, from: string): FaceArt {
  return { ...face, material: materialFromLabel(def), src: `${face.src} (drawn for ${from})` };
}

/**
 * The owner's traced face when there is one (or its mate's, mirrored); else a
 * depiction; else a face drawn from the canvas's reviewed geometry
 * (`drawn-faces.ts`); else the family's connector drawing (a pack's art
 * record or a built-in, `art-faces.ts`); else the generic numbered grid.
 * `traced` is true for every real face.
 */
export function faceFor(def: ConnectorDefinition, pinIds: readonly string[], library?: FaceLibrary): { face: FaceArt; traced: boolean; source: FaceSource } {
  // supplied art wins; then a depiction (a catalog's or a pack's SVG face)
  const traced = suppliedFace(def, library)?.face ?? depictedFace(registeredDepictions(), def);
  if (traced !== undefined) return { face: traced, traced: true, source: 'traced' };
  const drawn = drawnFace(def);
  if (drawn !== undefined) return { face: drawn, traced: true, source: 'drawn' };
  const body = def.body === undefined ? undefined : library?.bodies?.find((b) => b.id === def.body);
  const fromArt = faceFromConnectorArt(def, body);
  if (fromArt !== undefined) return { face: fromArt, traced: true, source: 'drawn' };
  return { face: genericFace(def, pinIds), traced: false, source: 'generic' };
}

/* ------------------------------------------------------------------ *
 * Mirroring a face left to right
 * ------------------------------------------------------------------ */

const NUM = /-?\d*\.?\d+(?:e-?\d+)?/gi;

/** An SVG path reflected across x = width/2: absolute and relative M L H V C S Q T A Z. */
export function mirrorPathX(d: string, width: number): string {
  const out: string[] = [];
  let first = true;
  for (const [, command, args] of d.matchAll(/([MLHVCSQTAZmlhvcsqtaz])([^MLHVCSQTAZmlhvcsqtaz]*)/g)) {
    const c = command!;
    const v = (args!.match(NUM) ?? []).map(Number);
    const fx = (x: number): number => Math.round((width - x) * 100) / 100;
    const nx = (x: number): number => Math.round(-x * 100) / 100;
    let mapped: number[];
    switch (c) {
      case 'M': case 'L': case 'C': case 'S': case 'Q': case 'T':
        mapped = v.map((value, i) => (i % 2 === 0 ? fx(value) : value));
        break;
      case 'm':
        // a path's opening `m` is absolute for its first pair
        mapped = v.map((value, i) => (i % 2 === 0 ? (first && i === 0 ? fx(value) : nx(value)) : value));
        break;
      case 'l': case 'c': case 's': case 'q': case 't':
        mapped = v.map((value, i) => (i % 2 === 0 ? nx(value) : value));
        break;
      case 'H':
        mapped = v.map(fx);
        break;
      case 'h':
        mapped = v.map(nx);
        break;
      case 'A': case 'a':
        // rx ry rotation large sweep x y: the sweep flips, the rotation turns the other way
        mapped = v.map((value, i) => {
          const at = i % 7;
          if (at === 2) return -value;
          if (at === 4) return value === 0 ? 1 : 0;
          if (at === 5) return c === 'A' ? fx(value) : nx(value);
          return value;
        });
        break;
      default:
        mapped = v;
    }
    first = false;
    out.push(`${c}${mapped.join(' ')}`);
  }
  return out.join('');
}

/** A face seen in a mirror: outline, pins and numbers reflected left to right. */
export function mirrorFace(face: FaceArt, src: string): FaceArt {
  const w = face.width;
  const { plug: _plug, endCaptions: _captions, ...rest } = face;
  return {
    ...rest,
    art: face.art.map((path) => ({ ...path, d: mirrorPathX(path.d, w) })),
    pins: face.pins.map((pin) => ({ ...pin, x: Math.round((w - pin.x) * 100) / 100 })),
    labels: face.labels.map((label) => ({ ...label, x: Math.round((w - label.x) * 100) / 100 })),
    src: `${face.src}; ${src}`,
  };
}

/** Connector definition ids that have a traced face. */
export function tracedFaceIds(): string[] {
  return registeredFaceIds();
}

/**
 * A plug drawn in side view at the end of its lead (a TRS or RCA whip, a
 * breakout's BNCs), when one is traced. `angled` asks for the 90° version
 * where the owner has drawn one (the 3.5 mm TRS).
 */
export function plugFor(defId: string, options: { angled?: boolean } = {}): FaceArt | undefined {
  const [straight, rightAngle] = plugKeys(defId);
  if (options.angled === true) {
    const angled = registeredPlug(rightAngle);
    if (angled !== undefined) return angled;
  }
  return registeredPlug(straight);
}

/** The art keys `plugFor` reads for a connector or body id: its own, and the 90° version's. */
export function plugKeys(defId: string): [straight: string, rightAngle: string] {
  return [defId, `${defId}-ra`];
}

/** Connector definition ids with a side-view plug (the `-ra` ones are the 90° versions). */
export function tracedPlugIds(): string[] {
  return registeredPlugIds();
}

/* ------------------------------------------------------------------ *
 * Where a line meets the face's outline
 *
 * The cable's two outline lines, and a lead's two lines, have to stop at the
 * face's outer edge — as the owner's sheets draw them — not run on to its
 * centre. The edge is read off the artwork itself: every path is flattened to
 * a polyline and intersected with the line, so a round DIN, the SCART's
 * chamfered corner and a D-sub's shell all come out right.
 * ------------------------------------------------------------------ */

type Point = { x: number; y: number };

const NUMBER = /-?\d*\.?\d+(?:e-?\d+)?/gi;

/** Flatten an SVG path (the M L H V C Q Z and relative h v our faces use) to polylines. */
export function flattenPath(d: string): Point[][] {
  const out: Point[][] = [];
  let line: Point[] = [];
  let at: Point = { x: 0, y: 0 };
  let start: Point = at;
  for (const [, command, args] of d.matchAll(/([MLHVCQZmlhvcqz])([^MLHVCQZmlhvcqz]*)/g)) {
    const v = (args!.match(NUMBER) ?? []).map(Number);
    switch (command) {
      case 'M':
        if (line.length > 1) out.push(line);
        at = { x: v[0]!, y: v[1]! };
        start = at;
        line = [at];
        for (let i = 2; i + 1 < v.length; i += 2) line.push((at = { x: v[i]!, y: v[i + 1]! }));
        break;
      case 'L':
        for (let i = 0; i + 1 < v.length; i += 2) line.push((at = { x: v[i]!, y: v[i + 1]! }));
        break;
      case 'H':
        for (const x of v) line.push((at = { x, y: at.y }));
        break;
      case 'h':
        for (const dx of v) line.push((at = { x: at.x + dx, y: at.y }));
        break;
      case 'V':
        for (const y of v) line.push((at = { x: at.x, y }));
        break;
      case 'v':
        for (const dy of v) line.push((at = { x: at.x, y: at.y + dy }));
        break;
      case 'C':
        for (let i = 0; i + 5 < v.length; i += 6) {
          const [c1, c2, end] = [
            { x: v[i]!, y: v[i + 1]! },
            { x: v[i + 2]!, y: v[i + 3]! },
            { x: v[i + 4]!, y: v[i + 5]! },
          ];
          const from = at;
          for (let t = 1; t <= 12; t += 1) {
            const u = t / 12;
            const w = 1 - u;
            line.push({
              x: w * w * w * from.x + 3 * w * w * u * c1.x + 3 * w * u * u * c2.x + u * u * u * end.x,
              y: w * w * w * from.y + 3 * w * w * u * c1.y + 3 * w * u * u * c2.y + u * u * u * end.y,
            });
          }
          at = end;
        }
        break;
      case 'Q':
        for (let i = 0; i + 3 < v.length; i += 4) {
          const [c, end] = [{ x: v[i]!, y: v[i + 1]! }, { x: v[i + 2]!, y: v[i + 3]! }];
          const from = at;
          for (let t = 1; t <= 8; t += 1) {
            const u = t / 8;
            const w = 1 - u;
            line.push({ x: w * w * from.x + 2 * w * u * c.x + u * u * end.x, y: w * w * from.y + 2 * w * u * c.y + u * u * end.y });
          }
          at = end;
        }
        break;
      case 'Z':
      case 'z':
        line.push((at = start));
        break;
      default:
        break;
    }
  }
  if (line.length > 1) out.push(line);
  return out;
}

function crossings(face: FaceArt, axis: 'x' | 'y', value: number): number[] {
  const other = axis === 'y' ? 'x' : 'y';
  const hits: number[] = [];
  for (const path of face.art) {
    for (const poly of flattenPath(path.d)) {
      for (let i = 1; i < poly.length; i += 1) {
        const p = poly[i - 1]!;
        const q = poly[i]!;
        if ((p[axis] - value) * (q[axis] - value) > 0 || p[axis] === q[axis]) continue;
        const t = (value - p[axis]) / (q[axis] - p[axis]);
        hits.push(p[other] + t * (q[other] - p[other]));
      }
    }
  }
  return hits;
}

/**
 * The outermost x where the horizontal line `y` meets the face's outline, on
 * the given side (face coordinates). Falls back to the face's box edge.
 */
export function faceEdgeX(face: FaceArt, y: number, side: 'left' | 'right'): number {
  const hits = crossings(face, 'y', y);
  if (hits.length === 0) return side === 'right' ? face.width : 0;
  return side === 'right' ? Math.max(...hits) : Math.min(...hits);
}

/** The topmost y where the vertical line `x` meets the face's outline. */
export function faceEdgeTop(face: FaceArt, x: number): number {
  const hits = crossings(face, 'x', x);
  return hits.length === 0 ? 0 : Math.min(...hits);
}
