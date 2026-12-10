/**
 * `deriveDrawing(design, db, meta?)` — everything the ANSI A drawing sheet
 * says, as data, before anything is placed on paper.
 *
 * The sheet is the owner's house format (`racc/sample-schematics`): a BOM
 * table of P-designated connectors, the cable and the boards; the solder side
 * of each end's connector with every pin coloured by what lands on it; one
 * row per conductor saying which pin it leaves and which pin it reaches
 * (`15 via "R" pad`); length variants; remarks. None of that is authored here.
 * Every fact is read off the canonical model:
 *
 * - **Which end is which** comes from the trunk: whatever a trunk conductor
 *   reaches from end `a` without running back down the trunk is on the P1
 *   side, from end `b` the far side.
 * - **What a conductor reaches** is a walk over core's `buildGraph`, plain
 *   copper first. Only when copper alone reaches no mating pin does it step
 *   through components and `via` links, and then it keeps the pins at the
 *   fewest steps — so a termination resistor to ground cannot drag every
 *   ground pin into a signal's row.
 * - **Grey (ground)** is whatever the shields and the drain reach at that end.
 *
 * What the model cannot know — part number, revision, designer, date, the
 * orderable length variants, the assembled-board part numbers the BOM prints —
 * comes in as `DrawingMeta`, the per-design sidecar the studio edits. Every
 * field is optional and has a stated default, so a design with no sidecar
 * still draws.
 */

import { spell } from '@wirehub/model';
import type { PaperId } from '../frame/paper.ts';
import {
  breakoutsOf,
  buildGraph,
  findConnector,
  findMechanical,
  findPcba,
  pcbaName,
  findWire,
  placedDesign,
  resolveTerminal,
  terminalKey,
  fittedSeparately,
  integratedConnectorDuplicates,
  isGroundPin,
  mainLineOf,
  mainLineRoot,
  passThroughRuns,
  ncPinsAt,
  ncPinsText,
  removedPinsAt,
  removedPinsText,
  ringColorOf,
  sortPins,
  type CableDesign,
  type ConductorElement,
  type Db,
  type Element,
  type GraphEdge,
  type ResolvedTerminal,
  type SegmentInstance,
  type WireDefinition,
} from '@wirehub/model';

import { compareStrings } from '../text.ts';
import { faceFor, materialFromLabel, plugFor, type FaceArt, type FaceSource } from './faces.ts';
import { clearFaceLabels, faceHeaderLines, outlineShell, withShellTab } from './face-extras.ts';

/* ------------------------------------------------------------------ *
 * Inputs
 * ------------------------------------------------------------------ */

/** One orderable length: `-36 = 1830 MM`, optionally `(… MM Overall)`. */
export interface LengthVariant {
  suffix: string;
  mm: number;
  overallMm?: number;
}

import type { TestParameters } from '../exports/test-params.ts';

/**
 * The drawing sidecar: what goes on the sheet that the electrical model does
 * not (and should not) carry. Stored beside the design as
 * `catalog/data/drawings/<design-id>.json`.
 */
export interface DrawingMeta {
  /** defaults to the design label */
  title?: string;
  /** "CBL-00101-3X"; defaults to the design's productRef, else blank */
  partNumber?: string;
  /** the drawing's own revision: what the title block's REV prints (`revisionCell`) */
  revision?: string;
  /** set by the host for a printed target: the design revision label, printed beside the drawing's own REV */
  version?: string;
  designer?: string;
  /** printed verbatim — the house style is `2026.08.02` */
  date?: string;
  /** title-block MATERIAL cell; defaults to "See BOM" */
  material?: string;
  /** defaults to the trunk's own length */
  lengths?: LengthVariant[];
  /**
   * BOM material text per design instance id, where the catalog's wording is
   * not what purchasing orders — typically the assembled board
   * (`{ "u2": "PCA-00103-00" }`) rather than the bare PCB's 3E number.
   */
  materials?: Record<string, string>;
  /** extra remarks, numbered after the derived ones */
  remarks?: string[];
  /**
   * The cable illustration: `art` — the owner's hand-drawn cutaway where one
   * exists (the default), `drawn` — generated from the stock's element tree.
   */
  cutaway?: 'art' | 'drawn';
  /**
   * The assembly illustration (`assembly.ts`): absent, in the cable's place on the drawing when it
   * fits there, else on a second sheet; `sheet` always on a second sheet; `off` none.
   */
  assembly?: 'off' | 'sheet';
  /**
   * Set by the host for a revision released before a change of the sheet's rules, so its drawing
   * prints as released: `before-assembly` (a BOM line per mold, no bond bars, no grey shell on its
   * faces, no assembly view), `before-bands` (the assembly view in the cable's place between the
   * faces; plug lines grouped by their material text only, no bond brackets in the pin map, no
   * plug symbols beside it), `bands-1` (the three bands as first laid out, 2026-12-07: bond
   * brackets tagged `[P1]`, the assembly view stepping round the faces), `bands-2` (the bands
   * clearly spaced, with the cable cutaway at the top left), `bands-3` (no cutaway; angled hoods
   * on one side of the cable, one turned a quarter), `bands-4` (two hoods alike, a grounded shell as
   * a grey ring inside the outline), `bands-5` (a grounded shell as the outline's grey band; a
   * breakout's legs ordered by their landings), `bands-6` (legs in the design's order; a mold on a
   * leg borrowing its plug's `P2 MOLD` line and not drawn), `bands-7` (a turned part's lettering
   * turned with it; the title measured in Plex alone). Absent: today's rules
   * (`specs/drawing-language.md`).
   */
  rules?: 'before-assembly' | 'before-bands' | 'bands-1' | 'bands-2' | 'bands-3' | 'bands-4' | 'bands-5' | 'bands-6' | 'bands-7';
  /**
   * Today's sheet draws no cable cutaway (the wire spec sheet carries it); `true` puts it back at
   * the top left of this drawing. Absent: off.
   */
  cutawayOnSheet?: true;
  /**
   * How the build sheet, BOM and continuity spec print for this design
   * — kept here because this sidecar is already the
   * per-design home of title-block facts. The drawing sheet ignores it.
   */
  sheet?: SheetSettings;
  /**
   * The continuity spec's test parameters for this design (threshold, isolation
   * and hipot voltage and dwell); anything unset takes the organisation's
   * default, then the base's (`exports/test-params.ts`).
   */
  test?: TestParameters;
  src?: string;

}

/** The printed sheets' page and document identity, as the studio stores them. */
export interface SheetSettings {
  /** the paper (`frame/paper.ts`): `A4` (the renderers' default), `letter`, `A3`, … */
  paper?: PaperId;
  /** document number; the host defaults it to the part number */
  number?: string;
  revision?: string;
  /** free text — `DRAFT`, `RELEASED`, … */
  status?: string;
  /** print the date the sheet was rendered; the renderers own no clock, so the host passes it */
  stampDate?: boolean;
}

/* ------------------------------------------------------------------ *
 * Output
 * ------------------------------------------------------------------ */

export type Side = 'a' | 'b';

/** A mating connector on the drawing: a connector instance, or a board's own. */
export interface DrawingPort {
  designator: string;
  /** design instance that owns the pins */
  instance: string;
  /** for a board-integrated connector, the terminal prefix (`scart`) */
  prefix?: string;
  connectorDef?: string;
  side: Side | undefined;
  material: string;
  /** mating pin ids in definition order */
  pins: string[];
  /** the lead that reaches this plug, when it is not the trunk (mm) */
  leadMm?: number;
  /** that lead's segment instance — plugs sharing one are drawn on one lead */
  leadSegment?: string;
  /** a 90° plug: its lead is a right-angle stock, or the instance says so */
  angled?: boolean;
  /** a molded plug fitted by the contract manufacturer (the instance's note says so) */
  molded?: boolean;
  /** the splitter its lead leaves (a breakout on a lead, not the trunk's), when there is one */
  splitter?: string;
}

/**
 * A secondary plug: drawn in side view at the end of its lead, beside its
 * side's face (a whip), or in a row off an overmolded breakout.
 */
export interface DrawingPlug {
  port: DrawingPort;
  art: FaceArt;
  /** pin id → what the art's pin-tagged paths (an RCA's centre pin) are filled with */
  pins: Record<string, PinState>;
  /**
   * A jack with no lead of its own, mounted in the hood (a light-gun
   * RCA): drawn end-on at the face, not on a lead.
   */
  mounted?: boolean;
  /** a plug with no side view, drawn by its end view (today's sheet, beside the pin map) */
  endView?: boolean;
  /** its ground terminals, by name ("Sleeve", "Shell"), for the "GND: …" under its symbol; absent = none (or a revision released before) */
  grounds?: string[];
  /** the paint of its ring band (`ringPaint`), when it has one */
  ring?: string;
}

/**
 * An end with no multi-pin face, only round single-signal plugs (a BNC
 * breakout): the trunk runs into an overmolded breakout — carrying the board
 * and any jack embedded in it — and a lead leaves it to each plug.
 */
export interface Breakout {
  plugs: DrawingPlug[];
  /** more than one plug, or a board in the hood: an overmold, not a bare plug */
  overmold: boolean;
  /** a jack molded into the breakout (the BNC breakout's 3.5 mm audio out) */
  jack?: { designator?: string; label: string };
  /** the lead to each plug, when the design gives one (mm) */
  leadMm?: number;
}

export type PinState =
  /** `row`: the wire-table row it lands on (-1 on a sheet with no cable: a joined pin) */
  | { kind: 'signal'; color: string; row: number }
  | { kind: 'ground' }
  | { kind: 'unused' };

export interface DrawingFace {
  port: DrawingPort;
  face: FaceArt;
  /** a real face (the owner's, or drawn from the reviewed connector geometry), not the generic grid */
  traced: boolean;
  source: FaceSource;
  /** pin id → what the drawing fills it with */
  pins: Record<string, PinState>;
  /**
   * Parts fitted by hand straight across two of this face's pins (the bare
   * SCART's 180 Ω from 8 to 16), drawn on the face.
   */
  bridges: FaceBridge[];
  /** pins pulled out of this connector (`removedPins`) or marked not connected (`ncPins`): crossed out on the face; absent = none */
  removed?: string[];
  /** lines printed over the face, top first ("Remove pins 6, 7, 10", "GND: 4, 5, 9"); absent = none */
  headers?: string[];
  /** lines under the subtitle for the end this face is at (the face's `endCaptions`); absent = none */
  captions?: string[];
  /** pins bonded together that are not ground (a jumper), each group drawn as a bar between its pins; absent = none */
  shorts?: string[][];
  /** its shell is on the ground net: the outline is drawn as a grey shell */
  groundedShell?: boolean;
}

export interface FaceBridge {
  /** pin ids on this face */
  from: string;
  to: string;
  /** "R1 180 Ω" */
  label: string;
  kind: 'resistor' | 'capacitor' | 'other';
}

export interface BomRow {
  n: number;
  reference: string;
  material: string;
  /** a number, or "X" for cut-to-length stock */
  qty: string;
}

export interface WireRow {
  /** "Red" */
  name: string;
  /** fill for the face pins */
  swatch: string;
  /** coax / shielded cores draw long-dash, plain cores short-dash */
  line: 'shielded' | 'plain';
  left: string;
  right: string;
  /**
   * The ends that land on something the design does not have (a pin its connector lacks, an
   * instance that is gone): printed as an error endpoint, never as NC.
   */
  errors?: ('left' | 'right')[];
}

/**
 * A run that is not the trunk and that none of the trunk's conductors reach (a 3.5 mm audio lead
 * from the source plug's audio pins to its own TRS): its conductors, each with its own endpoints,
 * listed under the trunk's in the wire table.
 */
export interface LeadTable {
  /** the segment instance (`w2`) */
  segment: string;
  /** what the BOM's line for it says ("2C LEAD, 500 MM") */
  material: string;
  /** its cut length (mm), when the design gives one */
  lengthMm?: number;
  /** one per conductor: `left` is the lead's end a, `right` its end b, every endpoint tagged with its plug */
  rows: WireRow[];
}

/**
 * A design with no cable segment (a Y made only from placed sub-assemblies and a terminal block):
 * one line per part pin and what is joined to it, drawn instead of a cable and a wire table.
 */
export interface Connection {
  /** "P1 pin 1" */
  from: string;
  /** "LEAD-1 w1@b:red" — every terminal joined to it */
  to: string[];
  /** the joints' own notes */
  note?: string;
}

export interface Remark {
  text: string;
  /** draw a sample of this line type after the text */
  line?: WireRow['line'];
}

export interface Drawing {
  title: string;
  partNumber: string;
  revision: string;
  designer: string;
  date: string;
  material: string;
  bom: BomRow[];
  ports: DrawingPort[];
  /** the P1-side face and the far-side face, when each exists */
  faces: { a?: DrawingFace; b?: DrawingFace };
  /** secondary plugs with artwork (TRS/RCA whips, hood-mounted jacks), drawn beside their side's face */
  plugs: DrawingPlug[];
  /** an end drawn as a breakout instead of a face */
  breakouts: { a?: Breakout; b?: Breakout };
  /**
   * An end with no plug and nothing soldered to the trunk there: the cable is
   * supplied stripped ("Stripped Per Photo" on the owner's sheets).
   */
  stripped: { a: boolean; b: boolean };
  /**
   * An end whose conductors land on board pads, not on a mating connector:
   * the boards' designators ("U1"), written at the cable end instead of NC.
   */
  boardEnds: { a?: string; b?: string };
  lengths: LengthVariant[];
  rows: WireRow[];
  /** separate runs beside the trunk, each with its own conductors; absent when there are none */
  leads?: LeadTable[];
  remarks: Remark[];
  /** which stock the cutaway illustrates */
  trunkDef?: string;
  /** that stock's definition, for the cutaway */
  trunkWire?: WireDefinition;
  /** which cutaway style the sidecar asked for */
  cutawayStyle: 'art' | 'drawn';
  /**
   * Things a reviewer should know the sheet could not show, and the design's own connectivity
   * problems (`Error: …` / `Warning: …` first): printed on the sheet under the remarks.
   */
  caveats: string[];
  /** no cable segment at all: the parts' own joints, listed in place of the cable and its wire table */
  connections?: Connection[];
  /** per designator, the colours of the conductors landing on its pins, in pin order (the assembly illustration's rings and lines) */
  portColors: Record<string, string[]>;
  /**
   * Today's sheet (no `rules` in the sidecar): the three-band layout — cutaway, remarks and BOM over
   * the assembly view over the pin map (`render.ts`). Absent for a revision released before.
   */
  bands?: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  /** today's sheet with the cable cutaway put back (`DrawingMeta.cutawayOnSheet`) */
  cutawayOnSheet?: true;
  /** plugs with no face and no side view, drawn by their end view beside the pin map; absent = none */
  endViews?: DrawingPlug[];
  /** pins bonded on a face that are not ground, as the pin map prints them at that face's side ("[P1] 4"); absent = none */
  pinBonds?: { side: Side; pins: string[] }[];
  /** the BOM line of each lead that is not the trunk, by segment id (identical leads share a line); absent for a revision released before */
  leadBom?: Record<string, number>;
  /**
   * Bands 7: the molds placed along a segment rather than over an end (a mechanical with a mold
   * body whose `attachedTo` is a segment: a wire retention mold on a breakout's leg), each with its
   * BOM line (`RETAINER`; `INLINE MOLD` under bands 7; identical ones share it). The assembly view draws each on its leg, at
   * the centre (several on one segment spread evenly). Absent before bands 7, or when there is none.
   */
  inlineParts?: InlinePart[];
  /** the trunk continues through a breakout: the line it makes (`MainLine`). Absent when no leg continues. */
  mainLine?: MainLine;
}

/**
 * The cable's main line, where the trunk continues through a breakout (a leg marked `continues`):
 * its segments in reading order, end a first, and the breakouts it runs through. The sheet's two
 * ends are this line's ends, its length is the line's, and each breakout is drawn on the cable
 * where it sits, its other legs leaving it as branches.
 */
export interface MainLine {
  /** each segment of the line and its length (mm), when the design gives one */
  segments: { segment: string; lengthMm?: number }[];
  /** the breakouts along it, in order */
  breakouts: MainLineBreakout[];
}

export interface MainLineBreakout {
  id: string;
  /** it sits between `segments[after]` and the next one */
  after: number;
  /** the side of the sheet its trunk lies on; its legs leave towards the other */
  trunkSide: Side;
  /** the mold part's mechanical instance, when it has one */
  mold?: string;
  /** the legs that branch off the line here, in the design's leg order */
  branches: string[];
}

/** A mold placed along a segment (`Drawing.inlineParts`). */
export interface InlinePart {
  /** the mechanical instance */
  instance: string;
  /** its definition id (the profile it is drawn from) */
  def: string;
  /** the segment it sits on */
  segment: string;
  /** where along the segment, 0 at its `a` end to 1 at its `b` end */
  at: number;
  /** its BOM line */
  n: number;
  /** the mold's part number, printed beside its balloon; absent when it has none */
  partNumber?: string;
}

/* ------------------------------------------------------------------ *
 * Colours — sampled from the owner's sheets, so a generated face reads
 * exactly like a hand-drawn one
 * ------------------------------------------------------------------ */

export const PIN_COLORS: Readonly<Record<string, string>> = {
  red: '#a30000',
  green: '#46a000',
  blue: '#0f33b7',
  yellow: '#e2b700',
  white: '#dbdbdb',
  black: '#1e1e1e',
  brown: '#5e4324',
  purple: '#aa0eaa',
  violet: '#aa0eaa',
  orange: '#e27000',
  grey: '#919191',
  gray: '#919191',
};
export const GROUND_FILL = '#919191';
export const UNUSED_FILL = '#ffffff';

const WORDS = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];

function titleCase(value: string): string {
  return value.length === 0 ? value : `${value[0]?.toUpperCase()}${value.slice(1)}`;
}

function count(n: number): string {
  return WORDS[n] ?? String(n);
}

/* ------------------------------------------------------------------ *
 * The trunk and its conductors
 * ------------------------------------------------------------------ */

/**
 * The segment the sheet is about: the one with the most cores (a 300 mm AV
 * link's trunk beats its longer 2-core audio lead), then the longest, then
 * the first. Where that one is a leg its breakout's trunk continues on
 * (`continues`), the trunk it continues: the root of its main line.
 */
export function trunkSegment(design: CableDesign, db: Db): SegmentInstance | undefined {
  const cores = (segment: SegmentInstance): number => {
    const wire = findWire(db, segment.def);
    return wire === undefined ? 0 : walkStructure(wire.structure).cores.length;
  };
  // a leg out of a breakout mold is never the trunk, however long (a Y-audio's
  // 300 mm legs on a 200 mm stem)
  const legs = new Set((design.instances.breakouts ?? []).flatMap((b) => b.legs.map((l) => l.segment)));
  const trunks = new Set((design.instances.breakouts ?? []).map((b) => b.trunk.segment));
  let best: SegmentInstance | undefined;
  for (const segment of design.instances.segments) {
    // a run out of a breakout carries only part of its stock: never the sheet's trunk
    if (segment.scope !== undefined) continue;
    if (legs.has(segment.id) && !trunks.has(segment.id)) continue;
    if (best === undefined) {
      best = segment;
      continue;
    }
    const more = cores(segment) - cores(best);
    if (more > 0 || (more === 0 && (segment.lengthMm ?? 0) > (best.lengthMm ?? 0))) best = segment;
  }
  if (best === undefined) return undefined;
  const root = mainLineRoot(design, best.id);
  return root === best.id ? best : (design.instances.segments.find((segment) => segment.id === root) ?? best);
}

interface Core {
  path: string;
  element: ConductorElement;
  shielded: boolean;
  /** inside a `coax` group: a 75 Ω line */
  coax: boolean;
}

interface Shield {
  path: string;
}

/** Signal conductors (not drains) and every shield/drain, in structure order. */
function walkStructure(root: Element): { cores: Core[]; grounds: Shield[]; overall: OverallScreen | undefined } {
  const cores: Core[] = [];
  const grounds: Shield[] = [];
  let overall: OverallScreen | undefined;
  const visit = (element: Element, prefix: string, shielded: boolean, coax: boolean): void => {
    const path = prefix === '' ? element.id : `${prefix}.${element.id}`;
    switch (element.kind) {
      case 'conductor':
        if (element.bare === true) grounds.push({ path });
        else cores.push({ path, element, shielded, coax });
        return;
      case 'shield':
        grounds.push({ path });
        // a screen around the whole cable: a direct child of the cable, not a core's or pair's own
        if (prefix === '' && overall === undefined) overall = { construction: element.construction ?? 'shield', drain: false };
        return;
      case 'insulation':
        return;
      case 'group': {
        const inner = shielded || element.role === 'coax' || element.role === 'shielded-core';
        for (const child of element.children) visit(child, path, inner, coax || element.role === 'coax');
      }
    }
  };
  // paths are relative to the root group's children
  if (root.kind === 'group') for (const child of root.children) visit(child, '', false, false);
  else visit(root, '', false, false);
  if (overall !== undefined && root.kind === 'group') {
    overall.drain = root.children.some((child) => child.kind === 'conductor' && child.bare === true);
  }
  return { cores, grounds, overall };
}

/** The cable's overall screen ("foil", "braid"), and whether a drain runs with it. */
interface OverallScreen {
  construction: string;
  drain: boolean;
}

/* ------------------------------------------------------------------ *
 * Mating pins
 * ------------------------------------------------------------------ */

interface MatingPin {
  /** port key: instance, or instance + prefix */
  port: string;
  pin: string;
  /** the board pad the conductor landed on, for a board-integrated pin */
  pad?: string;
  /** reached only through a component or `via` (a resistor, a jumper), not bare copper */
  stepped?: boolean;
}

interface PortSeed {
  key: string;
  instance: string;
  prefix?: string;
  connectorDef?: string;
  label: string;
  pins: string[];
}

function portSeeds(design: CableDesign, db: Db): Map<string, PortSeed> {
  const seeds = new Map<string, PortSeed>();
  for (const instance of design.instances.connectors) {
    const def = findConnector(db, instance.def);
    seeds.set(instance.id, {
      key: instance.id,
      instance: instance.id,
      connectorDef: instance.def,
      label: def === undefined ? instance.def : materialFromLabel(def),
      pins: def?.pins.map((pin) => pin.id) ?? [],
    });
  }
  for (const instance of design.instances.pcbas) {
    const pcba = findPcba(db, instance.def);
    if (pcba === undefined) continue;
    for (const integrated of pcba.integratedConnectors ?? []) {
      const def = findConnector(db, integrated.connectorDefId);
      const key = `${instance.id}.${integrated.terminalPrefix}`;
      seeds.set(key, {
        key,
        instance: instance.id,
        prefix: integrated.terminalPrefix,
        connectorDef: integrated.connectorDefId,
        label: def === undefined ? integrated.connectorDefId : materialFromLabel(def),
        pins: def?.pins.map((pin) => pin.id) ?? [],
      });
    }
  }
  return seeds;
}

/**
 * A placed sub-assembly's ports, by the flat terminal each stands for (`lead-1/w1:red@b` →
 * `lead-1` port `w1@b:red`): the sheet stops there and names the sub-assembly and its port — what
 * lies inside it is drawn on its own sheet.
 */
type SubLandings = Map<string, { sub: string; port: string }>;

/** The port key a sub-assembly landing is tallied under (never a seed's). */
const SUB_PORT = 'sub:';

function subLandings(edges: GraphEdge[]): SubLandings {
  const out: SubLandings = new Map();
  for (const edge of edges) {
    if (edge.kind !== 'port') continue;
    const [sub, flat] = edge.a.instanceKind === 'subassembly' ? [edge.a, edge.b] : [edge.b, edge.a];
    out.set(flat.key, { sub: sub.instance, port: sub.terminal });
  }
  return out;
}

function matingPin(terminal: ResolvedTerminal, seeds: Map<string, PortSeed>, subs?: SubLandings): { port: string; pin: string } | undefined {
  const landing = subs?.get(terminal.key);
  if (landing !== undefined) return { port: `${SUB_PORT}${landing.sub}`, pin: landing.port };
  if (terminal.instanceKind === 'subassembly') return { port: `${SUB_PORT}${terminal.instance}`, pin: terminal.terminal };
  if (terminal.instanceKind === 'connector') return { port: terminal.instance, pin: terminal.terminal };
  if (terminal.instanceKind !== 'pcba') return undefined;
  const dot = terminal.terminal.indexOf('.');
  if (dot < 0) return undefined;
  const key = `${terminal.instance}.${terminal.terminal.slice(0, dot)}`;
  if (!seeds.has(key)) return undefined;
  return { port: key, pin: terminal.terminal.slice(dot + 1) };
}

interface Adjacent {
  to: ResolvedTerminal;
  stepped: boolean;
}

function adjacency(edges: GraphEdge[], skip: ReadonlySet<string>, subs: SubLandings = new Map()): Map<string, Adjacent[]> {
  const map = new Map<string, Adjacent[]>();
  const add = (from: ResolvedTerminal, to: ResolvedTerminal, stepped: boolean): void => {
    // a walk ends at a sub-assembly's port: never into the placed design's own parts
    if (subs.has(from.key) || from.instanceKind === 'subassembly') return;
    const list = map.get(from.key);
    if (list === undefined) map.set(from.key, [{ to, stepped }]);
    else list.push({ to, stepped });
  };
  for (const edge of edges) {
    // never run back down the trunk: that is the other side of the sheet
    if (edge.kind === 'wire' && skip.has(edge.a.instance)) continue;
    if (edge.kind === 'port') continue;
    const stepped = edge.passage !== undefined;
    add(edge.a, edge.b, stepped);
    add(edge.b, edge.a, stepped);
  }
  return map;
}

/**
 * Mating pins reachable from `start`, with the fewest component/`via` steps
 * that reaches any (0-1 BFS). Each pin remembers the first pad of its own
 * board the walk landed on — the "via R pad" of the house format.
 */
function reachFrom(start: string, graph: Map<string, Adjacent[]>, seeds: Map<string, PortSeed>, byKey: Map<string, ResolvedTerminal>, subs?: SubLandings): MatingPin[] {
  interface State {
    key: string;
    steps: number;
    /** first pad per board instance on the way here */
    pads: Record<string, string>;
  }
  const best = new Map<string, number>();
  const deque: State[] = [{ key: start, steps: 0, pads: {} }];
  best.set(start, 0);
  const found: { pin: MatingPin; steps: number }[] = [];
  const seen = new Set<string>();
  while (deque.length > 0) {
    const state = deque.shift() as State;
    if ((best.get(state.key) ?? Infinity) < state.steps) continue;
    const terminal = byKey.get(state.key);
    if (terminal !== undefined) {
      const mating = matingPin(terminal, seeds, subs);
      if (mating !== undefined) {
        const tag = `${mating.port}#${mating.pin}`;
        if (!seen.has(tag)) {
          seen.add(tag);
          // a board's own connector: the pad of that board; a plug soldered behind a board: the
          // board pad the conductor landed on first ("15 via “R” pad")
          const pad = mating.port.startsWith(SUB_PORT) ? undefined : terminal.instanceKind === 'connector' ? Object.values(state.pads)[0] : state.pads[terminal.instance];
          found.push({ pin: { ...mating, ...(pad === undefined || (terminal.instanceKind !== 'connector' && mating.port === terminal.instance) ? {} : { pad }), ...(state.steps > 0 ? { stepped: true } : {}) }, steps: state.steps });
        }
      }
    }
    for (const next of graph.get(state.key) ?? []) {
      const steps = state.steps + (next.stepped ? 1 : 0);
      if ((best.get(next.to.key) ?? Infinity) <= steps) continue;
      best.set(next.to.key, steps);
      const pads = { ...state.pads };
      if (next.to.instanceKind === 'pcba' && pads[next.to.instance] === undefined && matingPin(next.to, seeds) === undefined) {
        pads[next.to.instance] = next.to.terminal;
      }
      const item = { key: next.to.key, steps, pads };
      if (next.stepped) deque.push(item);
      else deque.unshift(item);
    }
  }
  if (found.length === 0) return [];
  const fewest = Math.min(...found.map((f) => f.steps));
  return found.filter((f) => f.steps === fewest).map((f) => f.pin);
}

/** Every copper-connected mating pin, no stepping — for ground. */
function copperFrom(start: string, graph: Map<string, Adjacent[]>, seeds: Map<string, PortSeed>, byKey: Map<string, ResolvedTerminal>, subs?: SubLandings): MatingPin[] {
  const out: MatingPin[] = [];
  const visited = new Set([start]);
  const queue = [start];
  while (queue.length > 0) {
    const key = queue.shift() as string;
    const terminal = byKey.get(key);
    const mating = terminal === undefined ? undefined : matingPin(terminal, seeds, subs);
    if (mating !== undefined) out.push(mating);
    for (const next of graph.get(key) ?? []) {
      if (next.stepped || visited.has(next.to.key)) continue;
      visited.add(next.to.key);
      queue.push(next.to.key);
    }
  }
  return out;
}

/**
 * The board pads (not a board's own connector) a conductor is soldered to: the first pads its
 * copper reaches, no stepping — never further along the board's own nets.
 */
function padsFrom(start: string, graph: Map<string, Adjacent[]>, seeds: Map<string, PortSeed>, byKey: Map<string, ResolvedTerminal>, subs?: SubLandings): BoardPad[] {
  const out: BoardPad[] = [];
  const visited = new Set([start]);
  const queue = [start];
  while (queue.length > 0) {
    const key = queue.shift() as string;
    const terminal = byKey.get(key);
    if (subs?.has(key) === true) continue;
    if (terminal?.instanceKind === 'pcba' && matingPin(terminal, seeds) === undefined) {
      out.push({ board: terminal.instance, pad: terminal.terminal });
      continue;
    }
    for (const next of graph.get(key) ?? []) {
      if (next.stepped || visited.has(next.to.key)) continue;
      visited.add(next.to.key);
      queue.push(next.to.key);
    }
  }
  return out;
}

interface BoardPad {
  /** the board instance */
  board: string;
  /** its terminal (pad) id */
  pad: string;
}

/* ------------------------------------------------------------------ *
 * The derivation
 * ------------------------------------------------------------------ */

/** Numbered pins by number, then names in code-point order — never the machine's locale. */
function comparePins(a: string, b: string): number {
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  return compareStrings(a, b);
}

const SIDE_PIN_WORDS: Readonly<Record<string, string>> = { tip: 'T', ring: 'R', sleeve: 'S' };

function pinWord(pin: string, port: DrawingPort): string {
  if (port.connectorDef?.startsWith('bnc') === true && pin === 'tip') return 'Center';
  return SIDE_PIN_WORDS[pin] ?? pin;
}

/** "Male RCA, Red" → "Male RCA": a trailing ring colour is not part of a plug's material. */
export function withoutRingColor(material: string): string {
  const words = Object.keys(PIN_COLORS).join('|');
  return material.replace(new RegExp(`,\\s*(?:${words})\\s*$`, 'i'), '');
}

/** The splitter a lead leaves: a breakout whose legs include it and whose trunk is not on the cable's main line. */
function splitterOf(design: CableDesign, segment: string, line: ReadonlySet<string>): string | undefined {
  return breakoutsOf(design).find((b) => !line.has(b.trunk.segment) && b.legs.some((l) => l.segment === segment))?.id;
}

/**
 * The paint of a plug's ring band: the ring colour set on the plug or its mold (`ringColorOf`),
 * else a colour word in its connector's name ("RCA male, red"), else the first conductor landing on
 * it (`landing`, its colours in pin order).
 */
export function ringPaint(port: DrawingPort, design: CableDesign, db: Db, landing: readonly string[]): string | undefined {
  const set = port.prefix === undefined ? ringColorOf(design, port.instance) : undefined;
  if (set !== undefined) return PIN_COLORS[set] ?? PIN_COLORS[set.split('-')[0] ?? ''] ?? landing[0];
  const def = port.connectorDef === undefined ? undefined : findConnector(db, port.connectorDef);
  const words = `${def?.label ?? ''} ${(def?.aliases ?? []).join(' ')}`.toLowerCase().match(/[a-z]+/g) ?? [];
  const named = words.find((w) => PIN_COLORS[w] !== undefined);
  return named === undefined ? landing[0] : PIN_COLORS[named];
}

export function deriveDrawing(design: CableDesign, db: Db, meta: DrawingMeta = {}): Drawing {
  // the three-band rules: a sidecar with no `rules`, or a revision released under the first bands
  // (a revision released before them carries another); `spaced`: today's (bands 2)
  const current = meta.rules === undefined || meta.rules === 'bands-1' || meta.rules === 'bands-2' || meta.rules === 'bands-3' || meta.rules === 'bands-4' || meta.rules === 'bands-5' || meta.rules === 'bands-6' || meta.rules === 'bands-7';
  const spaced = meta.rules === undefined || meta.rules === 'bands-2' || meta.rules === 'bands-3' || meta.rules === 'bands-4' || meta.rules === 'bands-5' || meta.rules === 'bands-6' || meta.rules === 'bands-7';
  // bands 3: no cutaway unless the drawing asks for it, hoods at both ends on one side of the cable
  const bands3 = meta.rules === undefined || meta.rules === 'bands-3' || meta.rules === 'bands-4' || meta.rules === 'bands-5' || meta.rules === 'bands-6' || meta.rules === 'bands-7';
  // bands 4: two hoods alike over the cable, leads over the cable where the sheet has room
  const bands4 = meta.rules === undefined || meta.rules === 'bands-4' || meta.rules === 'bands-5' || meta.rules === 'bands-6' || meta.rules === 'bands-7';
  // bands 5: a grounded shell is a grey band on the face's outline, on every face
  const bands5 = meta.rules === undefined || meta.rules === 'bands-5' || meta.rules === 'bands-6' || meta.rules === 'bands-7';
  // bands 6: a breakout's legs drawn in the design's leg order (`assembly.ts`)
  const bands6 = meta.rules === undefined || meta.rules === 'bands-6' || meta.rules === 'bands-7';
  // bands 7: a mold placed along a segment has a BOM line of its own and is drawn on its leg
  const bands7 = meta.rules === undefined || meta.rules === 'bands-7';
  // bands 8 (today's): a turned part's lettering reads (`assembly.ts`); a long title fits any face of its stack (`render.ts`)
  const bands8 = meta.rules === undefined;
  const trunk = trunkSegment(design, db);
  const wire = trunk === undefined ? undefined : findWire(db, trunk.def);
  // the main line: the trunk, and every segment it continues on through a breakout (`continues`).
  // The sheet's ends are the line's ends; with no continuing leg they are the trunk's own
  const line = trunk === undefined ? [] : mainLineOf(design, trunk.id);
  const onLine = new Set(line.map((step) => step.segment));
  const lineEnd = (side: Side): { segment: string; end: Side } | undefined => {
    const step = side === 'a' ? line[0] : line[line.length - 1];
    if (step === undefined) return undefined;
    return { segment: step.segment, end: side === 'a' ? step.from : step.from === 'a' ? 'b' : 'a' };
  };
  const lineEnds = { a: lineEnd('a'), b: lineEnd('b') };
  /** is this joint end the main line's end on `side`? */
  const atLineEnd = (ref: { instance: string; end?: Side }, side: Side): boolean => ref.instance === lineEnds[side]?.segment && ref.end === lineEnds[side]?.end;
  const graph = buildGraph(design, db);
  // the design's own connectivity problems come first: a joint to a pin that is not there is
  // missing from every walk below, so the sheet must say so rather than draw an open end
  const caveats: string[] = [...new Set(graph.issues.map((i) => `${i.severity === 'error' ? 'Error' : 'Warning'}: ${i.message}${i.where === undefined ? '' : ` (${i.where})`}.`.replace(/\.\.$/, '.')))];
  const byKey = new Map<string, ResolvedTerminal>();
  for (const node of graph.nodes) byKey.set(node.key, node);
  const seeds = portSeeds(design, db);
  const subs = subLandings(graph.edges);
  const reach = (start: string, graph: Map<string, Adjacent[]>, seeds: Map<string, PortSeed>, byKey: Map<string, ResolvedTerminal>): MatingPin[] =>
    reachFrom(start, graph, seeds, byKey, subs);
  const copperReach = (start: string, graph: Map<string, Adjacent[]>, seeds: Map<string, PortSeed>, byKey: Map<string, ResolvedTerminal>): MatingPin[] =>
    copperFrom(start, graph, seeds, byKey, subs);
  const padReach = (start: string, graph: Map<string, Adjacent[]>, seeds: Map<string, PortSeed>, byKey: Map<string, ResolvedTerminal>): BoardPad[] =>
    padsFrom(start, graph, seeds, byKey, subs);
  const adj = adjacency(graph.edges, new Set([trunk?.id ?? '']), subs);

  const { cores, grounds, overall } = wire === undefined ? { cores: [], grounds: [], overall: undefined } : walkStructure(wire.structure);
  const endKey = (path: string, end: Side): string => `${trunk?.id ?? ''}:${path}@${end}`;

  // what each core reaches at each end
  const coreReach = cores.map((core) => ({
    core,
    a: reach(endKey(core.path, 'a'), adj, seeds, byKey),
    b: reach(endKey(core.path, 'b'), adj, seeds, byKey),
  }));
  // where a core lands on board pads instead of a mating connector: the
  // sheet names the pad ("U1 “A” pad"), never NC
  const corePads = cores.map((core) => ({
    a: padReach(endKey(core.path, 'a'), adj, seeds, byKey),
    b: padReach(endKey(core.path, 'b'), adj, seeds, byKey),
  }));
  const groundReach = {
    a: grounds.flatMap((g) => copperReach(endKey(g.path, 'a'), adj, seeds, byKey)),
    b: grounds.flatMap((g) => copperReach(endKey(g.path, 'b'), adj, seeds, byKey)),
  };
  // a ground pin a core reaches only through a part (a 75 Ω termination to ground) is a load,
  // not where the core goes: drop it while the core lands somewhere else
  for (const r of coreReach) {
    for (const side of ['a', 'b'] as const) {
      const kept = r[side].filter((p) => p.stepped !== true || !groundReach[side].some((g) => g.port === p.port && g.pin === p.pin));
      if (kept.length > 0) r[side] = kept;
    }
  }

  // separate runs: a segment beside the trunk that none of the trunk's conductors reach (an audio
  // lead from the source plug's audio pins to its own TRS). Its conductors are walked from the lead
  // itself, never along the lead or back down the trunk
  const separate = separateLeads(design, db, trunk, cores, adj, byKey).map(({ segment, wire: leadWire }) => {
    const lead = walkStructure(leadWire.structure);
    const leadAdj = adjacency(graph.edges, new Set([trunk?.id ?? '', segment.id]), subs);
    const at = (path: string, end: Side): string => `${segment.id}:${path}@${end}`;
    return {
      segment,
      cores: lead.cores.map((core) => ({
        core,
        a: reach(at(core.path, 'a'), leadAdj, seeds, byKey),
        b: reach(at(core.path, 'b'), leadAdj, seeds, byKey),
        pads: { a: padReach(at(core.path, 'a'), leadAdj, seeds, byKey), b: padReach(at(core.path, 'b'), leadAdj, seeds, byKey) },
      })),
      grounds: lead.grounds.flatMap((g) => [...copperReach(at(g.path, 'a'), leadAdj, seeds, byKey), ...copperReach(at(g.path, 'b'), leadAdj, seeds, byKey)]),
      overall: lead.overall,
    };
  });

  // which side each port sits on: whichever end reaches more of its pins
  const hits = new Map<string, { a: number; b: number }>();
  const bump = (pins: MatingPin[], side: Side): void => {
    for (const pin of pins) {
      const tally = hits.get(pin.port) ?? { a: 0, b: 0 };
      tally[side] += 1;
      hits.set(pin.port, tally);
    }
  };
  for (const r of coreReach) {
    bump(r.a, 'a');
    bump(r.b, 'b');
  }
  bump(groundReach.a, 'a');
  bump(groundReach.b, 'b');

  // drop a board's integrated port when a real connector instance is wired
  // to the board instead (the board is the connector's carrier, not a port)
  // (or an instance standing for that very connector — it is drawn once, as the instance)
  const onBoard = integratedConnectorDuplicates(db, design);
  const standsIn = (seed: PortSeed): boolean =>
    [...onBoard].some(([connector, board]) => board === seed.instance && seeds.get(connector)?.connectorDef === seed.connectorDef);
  const seedList = [...seeds.values()].filter((seed) => seed.prefix === undefined || (hits.has(seed.key) && !standsIn(seed)));
  const tallied = (key: string): Side | undefined => {
    const tally = hits.get(key);
    if (tally === undefined) return undefined;
    return tally.b > tally.a ? 'b' : 'a';
  };
  // a plug only a separate lead reaches sits on the side of the plug at the lead's other end (a whip)
  const leadSides = new Map<string, Side>();
  for (const lead of separate) {
    const ends = { a: lead.cores.flatMap((c) => c.a), b: lead.cores.flatMap((c) => c.b) };
    for (const [here, there] of [['a', 'b'], ['b', 'a']] as const) {
      const side = ends[there].map((p) => tallied(p.port)).find((s) => s !== undefined);
      if (side === undefined) continue;
      for (const pin of ends[here]) if (!hits.has(pin.port) && !leadSides.has(pin.port)) leadSides.set(pin.port, side);
    }
  }
  const sideOf = (seed: PortSeed): Side | undefined => tallied(seed.key) ?? leadSides.get(seed.key);
  // the connector drawn as each end's face is the one most conductors land
  // on; the faces are P1 and P2 and everything else (whips, breakout plugs)
  // follows, source side first — the numbering the owner's sheets use
  const landings = (seed: PortSeed, side: Side): number =>
    coreReach.filter((r) => r[side].some((p) => p.port === seed.key)).length;
  // a female 3.5 mm jack (the BNC breakout's audio out, molded into the
  // breakout) is never an end's face while a plug shares its end: it numbers
  // after the plugs, the way the owner's BNC sheets number them
  const isJackSeed = (seed: PortSeed): boolean => {
    const def = seed.connectorDef === undefined ? undefined : findConnector(db, seed.connectorDef);
    return def?.gender === 'female' && /3\.5|trs/i.test(def.family ?? '');
  };
  // a line that runs on through a breakout ends at the plug on its last segment: that plug is the
  // end's face, however many conductors a branch takes
  const endsLine = (seed: PortSeed, side: Side): boolean =>
    design.joints.some((j) => (j.a.instance === seed.instance && atLineEnd(j.b, side)) || (j.b.instance === seed.instance && atLineEnd(j.a, side)));
  const pickPrimary = (side: Side): PortSeed | undefined => {
    let best: PortSeed | undefined;
    const plugsHere = seedList.some((seed) => sideOf(seed) === side && !isJackSeed(seed));
    const continued = lineEnds[side] !== undefined && lineEnds[side]!.segment !== trunk?.id && seedList.some((seed) => sideOf(seed) === side && endsLine(seed, side));
    for (const seed of seedList) {
      if (sideOf(seed) !== side) continue;
      if (continued && !endsLine(seed, side)) continue;
      if (plugsHere && isJackSeed(seed)) continue;
      if (best === undefined || landings(seed, side) > landings(best, side)) best = seed;
    }
    return best;
  };
  const primarySeeds = { a: pickPrimary('a'), b: pickPrimary('b') };
  const rank = (seed: PortSeed): number => {
    if (seed === primarySeeds.a) return 0;
    if (seed === primarySeeds.b) return 1;
    const side = sideOf(seed);
    const jack = isJackSeed(seed) ? 0.5 : 0;
    return (side === 'a' ? 2 : side === 'b' ? 3 : 4) + jack;
  };
  const ordered = seedList
    .map((seed, index) => ({ seed, index, side: sideOf(seed) }))
    .sort((x, y) => rank(x.seed) - rank(y.seed) || x.index - y.index);

  const ports: DrawingPort[] = ordered.map(({ seed, side }, index) => {
    const lead = leadOf(design, db, seed.instance, onLine);
    const material = meta.materials?.[seed.key] ?? faceMaterial(seed, db, lead.angled === true);
    // today's sheet: a plug's ring colour is not part of what it is ("Male RCA, Red" is a Male RCA)
    const splitter = current && lead.leadSegment !== undefined ? splitterOf(design, lead.leadSegment, onLine) : undefined;
    return {
      designator: `P${index + 1}`,
      instance: seed.instance,
      ...(seed.prefix === undefined ? {} : { prefix: seed.prefix }),
      ...(seed.connectorDef === undefined ? {} : { connectorDef: seed.connectorDef }),
      side,
      material: current ? withoutRingColor(material) : material,
      pins: seed.pins,
      ...lead,
      ...(splitter === undefined ? {} : { splitter }),
    };
  });
  const portByKey = new Map(ordered.map(({ seed }, index) => [seed.key, ports[index] as DrawingPort]));
  const primaries = {
    a: primarySeeds.a === undefined ? undefined : portByKey.get(primarySeeds.a.key),
    b: primarySeeds.b === undefined ? undefined : portByKey.get(primarySeeds.b.key),
  };
  // "[P1] 6" only when a bare "6" could mean two plugs on that end — the
  // owner's HD15 sheet writes "13" and "T" untagged, another sheet tags
  // "[P1] 1" / "[P3] 4" because both plugs have numbered pins
  const collides = (side: Side): boolean => {
    const words = new Map<string, number>();
    for (const port of ports.filter((p) => p.side === side)) {
      for (const pin of new Set(port.pins.map((id) => pinWord(id, port)))) words.set(pin, (words.get(pin) ?? 0) + 1);
    }
    return [...words.values()].some((count) => count > 1);
  };
  const multi = { a: collides('a'), b: collides('b') };

  const strippedEnd = (end: Side): boolean =>
    trunk !== undefined &&
    !ports.some((p) => p.side === end) &&
    !design.joints.some((j) => [j.a, j.b].some((r) => atLineEnd(r, end)));
  const stripped = { a: strippedEnd('a'), b: strippedEnd('b') };

  // a placed sub-assembly is referenced by its instance ("LEAD-1"), as its BOM line is
  const subDesignator = (port: string): string => port.slice(SUB_PORT.length).toUpperCase();
  const subText = (pins: MatingPin[]): string[] => {
    const own = pins.filter((p) => p.port.startsWith(SUB_PORT));
    return [...new Set(own.map((p) => p.port))].sort().map((port) => {
      const ids = own.filter((p) => p.port === port).map((p) => p.pin).sort(comparePins);
      return `${subDesignator(port)} ${ids.join(', ')}`;
    });
  };
  // what a conductor end is jointed to directly that the walks cannot see: a pin its connector lacks
  // or an instance that is gone (an error endpoint, never NC), or a sub-assembly that could not be
  // opened (named by its instance and port, unverified — the caveats say why)
  const brokenEnds = new Map<string, string>();
  for (const joint of design.joints) {
    for (const [mine, other] of [
      [joint.a, joint.b],
      [joint.b, joint.a],
    ] as const) {
      if (mine.end === undefined || brokenEnds.has(terminalKey(mine))) continue;
      const resolved = resolveTerminal(design, db, other);
      if (resolved.ok) {
        // a sub-assembly that cannot be opened here (no library, a missing version): its joints are
        // not in the flattened graph, but the sheet still names where the conductor lands
        if (resolved.terminal.instanceKind === 'subassembly') brokenEnds.set(terminalKey(mine), `${other.instance.toUpperCase()} ${other.terminal}`);
        continue;
      }
      const port = portByKey.get(other.instance);
      const which = port === undefined ? `${other.instance.toUpperCase()} ${other.terminal}` : `${port.designator} pin ${pinWord(other.terminal, port)}`;
      const code = resolved.issues[0]?.code ?? '';
      brokenEnds.set(terminalKey(mine), `ERROR ${which}: ${code === 'unknown-instance' ? 'no such part' : code === 'unknown-terminal' ? 'no such pin' : 'unresolved'}`);
    }
  }

  const describe = (pins: MatingPin[], side: Side, pads: BoardPad[] = [], tagAll = false, broken?: string): string => {
    if (pins.length === 0 && pads.length === 0 && broken !== undefined) return broken;
    if (pins.length === 0 && pads.length > 0) {
      const boards = [...new Set(pads.map((p) => p.board))];
      return boards
        .map((board) => {
          const own = [...new Set(pads.filter((p) => p.board === board).map((p) => p.pad))].sort(comparePins);
          return `${board.toUpperCase()} ${own.map((pad) => `“${pad}”`).join('/')} ${own.length === 1 ? 'pad' : 'pads'}`;
        })
        .join(', ');
    }
    if (pins.length === 0) return stripped[side] && !tagAll ? '' : 'NC';
    const groups = new Map<string, MatingPin[]>();
    // only plugs the sheet draws (a board footprint that a fitted plug stands for is not one)
    for (const pin of pins.filter((p) => portByKey.has(p.port))) {
      const list = groups.get(pin.port);
      if (list === undefined) groups.set(pin.port, [pin]);
      else list.push(pin);
    }
    const parts: string[] = [];
    const keys = [...groups.keys()].sort(
      (x, y) => Number(portByKey.get(x)?.designator.slice(1) ?? 0) - Number(portByKey.get(y)?.designator.slice(1) ?? 0),
    );
    for (const key of keys) {
      const list = groups.get(key) ?? [];
      const port = portByKey.get(key);
      if (port === undefined) continue;
      const sorted = [...list].sort((x, y) => comparePins(x.pin, y.pin));
      const pads = [...new Set(sorted.map((p) => p.pad).filter((p): p is string => p !== undefined))];
      const numbers = sorted.map((p) => pinWord(p.pin, port)).join(', ');
      // tag when a bare pin could be misread: names shared across this end's
      // plugs, a row that lands on more than one plug, or a plug on the far end
      const tag = tagAll || multi[side] || groups.size > 1 || port.side !== side ? `[${port.designator}] ` : '';
      const via = pads.length === 1 ? ` via “${pads[0]}” pad` : pads.length > 1 ? ` via ${pads.map((p) => `“${p}”`).join('/')} pads` : '';
      parts.push(`${tag}${numbers}${via}`);
    }
    parts.push(...subText(pins));
    return parts.join(', ');
  };
  const errorSides = (left: string, right: string): Pick<WireRow, 'errors'> => {
    const errors = [...(left.startsWith('ERROR ') ? (['left'] as const) : []), ...(right.startsWith('ERROR ') ? (['right'] as const) : [])];
    return errors.length === 0 ? {} : { errors };
  };

  // one endpoint per plug per side: a conductor whose walk reaches several pins of one plug (a
  // board net that also ties ground pins in) names the one it lands on — a pin that is not ground,
  // the lowest — and the rest go in a remark, never squeezed onto its row
  const isGround = (side: Side, pin: MatingPin): boolean => groundReach[side].some((g) => g.port === pin.port && g.pin === pin.pin);
  const split = (pins: MatingPin[], side: Side): { primary: MatingPin[]; extras: MatingPin[] } => {
    const primary: MatingPin[] = [];
    const extras: MatingPin[] = [];
    for (const port of [...new Set(pins.map((p) => p.port))]) {
      const own = pins.filter((p) => p.port === port);
      const live = own.filter((p) => !isGround(side, p));
      const pick = [...(live.length > 0 ? live : own)].sort((x, y) => comparePins(x.pin, y.pin))[0]!;
      primary.push(pick);
      extras.push(...own.filter((p) => p !== pick));
    }
    return { primary, extras };
  };
  const landed = coreReach.map((r) => ({ a: split(r.a, 'a'), b: split(r.b, 'b') }));

  const rows: WireRow[] = coreReach.map(({ core }, index) => {
    const colorWord = core.element.color ?? '';
    const ends = landed[index]!;
    const left = describe(ends.a.primary, 'a', corePads[index]?.a, false, brokenEnds.get(endKey(core.path, 'a')));
    const right = describe(ends.b.primary, 'b', corePads[index]?.b, false, brokenEnds.get(endKey(core.path, 'b')));
    return {
      name: colorWord === '' ? (core.element.label ?? core.path) : titleCase(colorWord),
      swatch: PIN_COLORS[colorWord.toLowerCase()] ?? UNUSED_FILL,
      line: core.shielded ? 'shielded' : 'plain',
      left,
      right,
      ...errorSides(left, right),
    };
  });
  // "Yellow also reaches P2 pins 4, 5 and 9 (ground) through the “S” pad."
  const reachRemarks: Remark[] = [];
  rows.forEach((row, index) => {
    const parts: string[] = [];
    for (const side of ['a', 'b'] as const) {
      const extras = landed[index]![side].extras;
      for (const port of [...new Set(extras.map((p) => p.port))]) {
        const designator = portByKey.get(port);
        if (designator === undefined) continue;
        const own = extras.filter((p) => p.port === port).sort((x, y) => comparePins(x.pin, y.pin));
        const words = own.map((p) => pinWord(p.pin, designator));
        const list = words.length === 1 ? words[0]! : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
        const ground = own.every((p) => isGround(side, p)) ? ' (ground)' : '';
        const pads = [...new Set(own.map((p) => p.pad).filter((p): p is string => p !== undefined))];
        const via = pads.length === 0 ? '' : ` through the ${pads.map((p) => `“${p}”`).join('/')} ${pads.length === 1 ? 'pad' : 'pads'}`;
        parts.push(`${designator.designator} ${own.length === 1 ? 'pin' : 'pins'} ${list}${ground}${via}`);
      }
    }
    if (parts.length > 0) reachRemarks.push({ text: `${row.name} also reaches ${parts.join('; ')}.` });
  });

  // each separate lead's conductors: one endpoint per plug at each of its ends, every one tagged
  const leadGround = (pin: MatingPin): boolean =>
    [...groundReach.a, ...groundReach.b, ...separate.flatMap((l) => l.grounds)].some((g) => g.port === pin.port && g.pin === pin.pin);
  const firstPerPort = (pins: MatingPin[]): MatingPin[] =>
    [...new Set(pins.map((p) => p.port))].map((port) => {
      const own = pins.filter((p) => p.port === port);
      const live = own.filter((p) => !leadGround(p));
      return [...(live.length > 0 ? live : own)].sort((x, y) => comparePins(x.pin, y.pin))[0]!;
    });
  const leadLanded = separate.map((lead) => lead.cores.map((c) => ({ a: firstPerPort(c.a), b: firstPerPort(c.b) })));
  const leadRows: WireRow[][] = separate.map((lead, l) =>
    lead.cores.map(({ core, pads }, index) => {
      const colorWord = core.element.color ?? '';
      const ends = leadLanded[l]![index]!;
      const at = (end: Side): string | undefined => brokenEnds.get(`${lead.segment.id}:${core.path}@${end}`);
      const left = describe(ends.a, 'a', pads.a, true, at('a'));
      const right = describe(ends.b, 'b', pads.b, true, at('b'));
      return {
        name: colorWord === '' ? (core.element.label ?? core.path) : titleCase(colorWord),
        swatch: PIN_COLORS[colorWord.toLowerCase()] ?? UNUSED_FILL,
        line: core.shielded ? 'shielded' : 'plain',
        left,
        right,
        ...errorSides(left, right),
      };
    }),
  );

  /** what each of a port's pins is filled with: its conductor's colour, ground grey, or open */
  const pinStates = (port: DrawingPort, side: Side, ids: readonly string[]): Record<string, PinState> => {
    const key = port.prefix === undefined ? port.instance : `${port.instance}.${port.prefix}`;
    const pins: Record<string, PinState> = {};
    for (const id of ids) pins[id] = { kind: 'unused' };
    for (const pin of groundReach[side]) if (pin.port === key && pins[pin.pin] !== undefined) pins[pin.pin] = { kind: 'ground' };
    landed.forEach((r, row) => {
      // the conductor's own pin, and any other it reaches that is not ground (ground stays grey)
      for (const pin of [...r[side].primary, ...r[side].extras.filter((p) => !isGround(side, p))]) {
        if (pin.port !== key || pins[pin.pin] === undefined) continue;
        pins[pin.pin] = { kind: 'signal', color: rows[row]?.swatch ?? UNUSED_FILL, row };
      }
    });
    // a separate lead's own screen and conductors (rows numbered on after the trunk's)
    let next = rows.length;
    separate.forEach((lead, l) => {
      for (const pin of lead.grounds) if (pin.port === key && pins[pin.pin]?.kind === 'unused') pins[pin.pin] = { kind: 'ground' };
      leadLanded[l]!.forEach((ends, index) => {
        for (const pin of [...ends.a, ...ends.b]) {
          if (pin.port !== key || pins[pin.pin] === undefined) continue;
          pins[pin.pin] = { kind: 'signal', color: leadRows[l]![index]!.swatch, row: next + index };
        }
      });
      next += leadLanded[l]!.length;
    });
    return pins;
  };

  /** the colours of the conductors landing on a port's pins, in pin order */
  const portColorsOf = (port: DrawingPort): string[] => {
    const states = Object.values(pinStates(port, port.side ?? 'a', port.pins));
    return [...new Set(states.flatMap((s) => (s.kind === 'signal' ? [s.color] : [])))];
  };
  const defOf = (port: DrawingPort | undefined) =>
    port?.connectorDef === undefined ? undefined : findConnector(db, port.connectorDef);
  /** a round single-signal plug (BNC, RCA, 3.5 mm): drawn in side view, not as a face */
  const isRound = (port: DrawingPort | undefined): boolean => ROUND_FAMILIES.has((defOf(port)?.family ?? '').toLowerCase());
  /** the boards soldered to any of these ports */
  const boardsOf = (list: DrawingPort[]) =>
    design.instances.pcbas.filter((board) => list.some((p) => p.instance !== board.id && boardServes(design, board.id, p.instance)));
  // an end whose connectors are all round plugs, more than one or behind a
  // board, is a breakout: no face, a molded hood and a lead to each plug
  // — or, first, where the design says so: the trunk end sits in a breakout
  const modelBreakout = (side: Side) =>
    trunk === undefined ? undefined : breakoutsOf(design).find((b) => atLineEnd({ instance: b.trunk.segment, end: b.trunk.end }, side));
  const breakoutSide = (side: Side): boolean => {
    if (modelBreakout(side) !== undefined) return true;
    const onSide = ports.filter((p) => p.side === side);
    return isRound(primaries[side]) && onSide.every(isRound) && (onSide.length > 1 || boardsOf(onSide).length > 0);
  };
  const isBreakout = { a: breakoutSide('a'), b: breakoutSide('b') };

  const faceOf = (side: Side): DrawingFace | undefined => {
    const port = primaries[side];
    if (port === undefined || isBreakout[side]) return undefined;
    const def = defOf(port);
    if (def === undefined) return undefined;
    // generic faces show mating pins only — shells and screw lugs have no hole
    const matable = port.pins.filter((id) => id !== 'shell' && !/^S\d+$/.test(id));
    const found = faceFor(def, matable, db);
    const { traced, source } = found;
    let face = found.face;
    // a shell the design lands something on, on a face whose art has none: a tab on the outline
    const wantsShell = traced && port.pins.includes('shell') && face.shellInArt !== true && !face.pins.some((pin) => pin.id === 'shell');
    let pins = pinStates(port, side, [...face.pins.map((pin) => pin.id), ...(wantsShell ? ['shell'] : [])]);
    // bands 5: a grounded shell on a face that draws none is the outline itself, drawn as a grey band
    // (a hidden shell contact), as the designers' sheets draw it; carrying anything else, a tab
    if (wantsShell && bands5 && pins['shell']?.kind === 'ground' && outlineShell(face) === undefined) {
      face = { ...face, pins: [...face.pins, { id: 'shell', x: 0, y: 0, w: 0, h: 0, shape: 'rect', drawn: false, shell: true }] };
    } else if (wantsShell && pins['shell']?.kind !== 'unused') face = withShellTab(face);
    else if (wantsShell) {
      const { shell: _shell, ...rest } = pins;
      pins = rest;
    }
    // a traced face's numbers stay clear of its contacts, its lines and each other
    if (traced) face = clearFaceLabels(face);
    const pulled = removedPinsAt(design, port.instance, port.prefix);
    // pins left in but not connected (`ncPins`): crossed out as a removed pin is, no pull instruction
    const nc = port.prefix === undefined ? ncPinsAt(design, port.instance).filter((pin) => !pulled.includes(pin)) : [];
    const removed = nc.length === 0 ? pulled : sortPins([...pulled, ...nc]);
    // pins bonded together on this connector (`bonds`): all ground, listed as a ground group; else a
    // short, drawn as a bar between them and listed (as the designers' sheets do); a revision released
    // before keeps its faces as released
    const shorts: string[][] = [];
    const groundBonds: string[] = [];
    if (meta.rules !== 'before-assembly' && port.prefix === undefined) {
      for (const bond of design.instances.connectors.find((c) => c.id === port.instance)?.bonds ?? []) {
        const on = bond.pins.filter((pin) => pins[pin] !== undefined && face.pins.some((p) => p.id === pin && p.drawn !== false));
        if (on.length < 2) continue;
        if (on.every((pin) => pins[pin]?.kind === 'ground')) groundBonds.push(...on);
        else shorts.push(sortPins(on));
      }
    }
    const listed = face.groundList === true ? Object.entries(pins).filter(([, state]) => state.kind === 'ground').map(([id]) => id) : [];
    let grounds = face.groundList === true || groundBonds.length > 0 ? sortPins([...new Set([...listed, ...groundBonds])]) : undefined;
    // today's sheet: a face that lists its grounds lists a grounded shell too
    const shellGround = pins['shell']?.kind === 'ground' || pins[outlineShell(face)?.id ?? '']?.kind === 'ground';
    if (current && grounds !== undefined && shellGround && !grounds.some((g) => /^shell$/i.test(g))) grounds = [...grounds.filter((g) => g !== outlineShell(face)?.id), 'Shell'];
    const headers = [...faceHeaderLines(pulled, grounds, removedPinsText, nc.length === 0 ? undefined : ncPinsText(nc)), ...shorts.map((pins) => `Short: ${pins.join(', ')}`)];
    if (!traced) caveats.push(`${port.designator} (${def.label}) has no traced face yet — drawn as a numbered pin grid.`);
    if (face.approximate !== undefined) approximate.push({ designator: port.designator, label: face.approximate });
    // a component whose two terminals are both soldered to this plug's pins
    const bridges: FaceBridge[] = [];
    if (port.prefix === undefined) {
      for (const instance of design.instances.components) {
        const def = db.components.find((c) => c.id === instance.def);
        if (def === undefined || def.terminals.length !== 2) continue;
        const landing = (terminal: string): string | undefined => {
          for (const j of design.joints) {
            const pair = [j.a, j.b];
            const mine = pair.find((r) => r.instance === instance.id && r.terminal === terminal);
            const far = pair.find((r) => r !== mine);
            if (mine !== undefined && far !== undefined && far.instance === port.instance && pins[far.terminal] !== undefined) return far.terminal;
          }
          return undefined;
        };
        const from = landing(def.terminals[0]!.id);
        const to = landing(def.terminals[1]!.id);
        if (from === undefined || to === undefined) continue;
        bridges.push({
          from,
          to,
          label: [instance.id.toUpperCase(), def.value].filter(Boolean).join(' '),
          kind: def.kind === 'resistor' ? 'resistor' : def.kind === 'capacitor' ? 'capacitor' : 'other',
        });
      }
    }
    const captions = [...(face.endCaptions?.[side] ?? [])];
    return {
      port,
      face,
      traced,
      source,
      pins,
      bridges,
      ...(removed.length === 0 ? {} : { removed }),
      ...(headers.length === 0 ? {} : { headers }),
      ...(captions.length === 0 ? {} : { captions }),
      ...(shorts.length === 0 ? {} : { shorts }),
      // a shell on the ground net: the face's outline drawn as a grey shell, as the designers' sheets do
      // (bands 5: the outline's own grey band, `artSvg`; before, a grey ring inside it)
      ...(meta.rules !== 'before-assembly' && !bands5 && (pins['shell']?.kind === 'ground' || pins[outlineShell(face)?.id ?? '']?.kind === 'ground') ? { groundedShell: true } : {}),
    };
  };
  // faces drawn from their family's general shape: one caveat for all of them, so the CHECK block stays short
  const approximate: { designator: string; label: string }[] = [];
  const faces = { a: faceOf('a'), b: faceOf('b') };
  // today's sheet: a face's non-ground bonds are printed in the pin map too, at that face's side
  const pinBonds: { side: Side; pins: string[] }[] = [];
  for (const side of ['a', 'b'] as const) {
    const face = faces[side];
    if (!current || face === undefined) continue;
    // beside its own face a bond's pins need no tag (bands 1 tagged them as the rows are)
    const tag = !spaced && multi[side] ? `[${face.port.designator}] ` : '';
    for (const group of face.shorts ?? []) pinBonds.push({ side, pins: group.map((pin) => `${tag}${pinWord(pin, face.port)}`) });
  }
  for (const label of [...new Set(approximate.map((f) => f.label))]) {
    const ports = approximate.filter((f) => f.label === label).map((f) => f.designator);
    caveats.push(
      `${ports.join(' and ')} ${ports.length === 1 ? 'is' : 'are'} drawn from ${ports.length === 1 ? 'its' : 'their'} family's general shape — "${label}" on the sheet (specs/connector-art-review.md).`,
    );
  }
  // an end with no mating connector whose cores land on board pads or on a placed sub-assembly's
  // ports: the boards and sub-assemblies, by their BOM references
  const subIds = new Set((design.instances.subassemblies ?? []).map((sub) => sub.id));
  const boardEndOf = (side: Side): string | undefined => {
    if (primaries[side] !== undefined) return undefined;
    const boards = [...new Set(corePads.flatMap((p) => p[side].map((pad) => pad.board)))];
    const reached = coreReach.flatMap((r) => r[side]).filter((p) => p.port.startsWith(SUB_PORT)).map((p) => p.port.slice(SUB_PORT.length));
    const jointed = design.joints.flatMap((j) =>
      [
        [j.a, j.b],
        [j.b, j.a],
      ].filter(([mine, other]) => atLineEnd(mine!, side) && subIds.has(other!.instance)).map(([, other]) => other!.instance),
    );
    const ends = [...new Set([...boards, ...[...new Set([...reached, ...jointed])].sort()])];
    return ends.length === 0 ? undefined : ends.map((b) => b.toUpperCase()).join(', ');
  };
  const boardEnds = { a: boardEndOf('a'), b: boardEndOf('b') };
  // no cable segment at all: no ends to speak of — the sheet lists the parts and how they are joined
  const connections = trunk === undefined ? connectionsOf(design, portByKey, pinWord) : undefined;
  if (connections !== undefined) {
    caveats.push('The design has no cable segment: no cable is drawn; its parts and the joints between them are listed instead.');
    // its connectors still show their solder side beside the list: a joined pin filled black (grey
    // when the pin is a ground), the rest open; the first two connectors in BOM order, P1 first
    const drawable = ports.filter((p) => p.prefix === undefined && !isRound(p) && defOf(p) !== undefined).slice(0, 2);
    drawable.forEach((port, i) => {
      const def = defOf(port)!;
      const matable = port.pins.filter((id) => id !== 'shell' && !/^S\d+$/.test(id));
      const { face, traced, source } = faceFor(def, matable, db);
      const joined = new Set(design.joints.flatMap((j) => [j.a, j.b]).filter((r) => r.instance === port.instance).map((r) => r.terminal));
      for (const bond of design.instances.connectors.find((c) => c.id === port.instance)?.bonds ?? []) for (const pin of bond.pins) joined.add(pin);
      const pins: Record<string, PinState> = {};
      for (const pin of face.pins) {
        pins[pin.id] = !joined.has(pin.id) ? { kind: 'unused' } : isGroundPin(db, def.id, pin.id) ? { kind: 'ground' } : { kind: 'signal', color: '#000000', row: -1 };
      }
      if (!traced) caveats.push(`${port.designator} (${def.label}) has no traced face yet — drawn as a numbered pin grid.`);
      faces[i === 0 ? 'a' : 'b'] = { port, face, traced, source, pins, bridges: [] };
    });
  } else {
    if (faces.a === undefined && !stripped.a && !isBreakout.a && boardEnds.a === undefined) caveats.push('Nothing on the source end reaches a mating connector, so there is no P1 face.');
    if (faces.b === undefined && !stripped.b && !isBreakout.b && boardEnds.b === undefined) caveats.push('Nothing on the destination end reaches a mating connector, so there is no far-end face.');
  }

  /** a plug's ground terminals by name, and its ring's paint (today's sheet only) */
  const plugExtras = (port: DrawingPort, side: Side): Pick<DrawingPlug, 'grounds' | 'ring'> => {
    if (!current) return {};
    const all = pinStates(port, side, port.pins);
    const grounds = sortPins(Object.entries(all).filter(([, state]) => state.kind === 'ground').map(([id]) => id)).map(titleCase);
    const ring = ringPaint(port, design, db, portColorsOf(port));
    return { ...(grounds.length === 0 ? {} : { grounds }), ...(ring === undefined ? {} : { ring }) };
  };
  /** a port drawn in side view on its lead, or end-on in the hood when it has no lead */
  const plugOf = (port: DrawingPort, side: Side): DrawingPlug | undefined => {
    if (port.connectorDef === undefined) return undefined;
    // today's sheet: a plug with no side view of its own is drawn with its body's ("rca-male-red" → "rca-male")
    const body = current ? defOf(port)?.body : undefined;
    const art = plugFor(port.connectorDef, { angled: port.angled === true }) ?? (body === undefined ? undefined : plugFor(body, { angled: port.angled === true }));
    if (art !== undefined) {
      const tagged = art.art.map((path) => path.pin).filter((id): id is string => id !== undefined);
      return { port, art, pins: pinStates(port, side, tagged), ...plugExtras(port, side) };
    }
    const def = defOf(port);
    if (def === undefined || port.leadSegment !== undefined) return undefined;
    // a jack in the hood (the light-gun leg's RCA): its end view, pins coloured
    const { face, source } = faceFor(def, [], db);
    if (source === 'generic') return undefined;
    return { port, art: face, pins: pinStates(port, side, face.pins.map((pin) => pin.id)), mounted: true, ...plugExtras(port, side) };
  };

  const plugs: DrawingPlug[] = [];
  const breakouts: Drawing['breakouts'] = {};
  for (const side of ['a', 'b'] as const) {
    const onSide = ports.filter((p) => p.side === side);
    if (isBreakout[side]) {
      // the jack the design houses in the mold — else a female 3.5 mm on a breakout is the jack molded into it
      const housed = modelBreakout(side)?.housed ?? [];
      const jackPort =
        onSide.find((p) => housed.includes(p.instance)) ??
        onSide.find((p) => defOf(p)?.gender === 'female' && /3\.5|trs/i.test(defOf(p)?.family ?? ''));
      const list = onSide
        .filter((p) => p !== jackPort)
        .map((p) => plugOf(p, side))
        .filter((p): p is DrawingPlug => p !== undefined);
      const boards = boardsOf(onSide);
      let jack: Breakout['jack'];
      if (jackPort !== undefined) jack = { designator: jackPort.designator, label: 'TRS' };
      else {
        // a jack the catalog models as the board's own pads (PCA-00104's
        // audio out), not as a connector: drawn, not numbered
        const onBoard = boards.find((board) =>
          (findPcba(db, board.def)?.terminals ?? []).some((t) => /3\.5\s*mm|stereo_3\.5/i.test(`${t.label ?? ''} ${t.note ?? ''}`)),
        );
        if (onBoard !== undefined) {
          jack = { label: 'TRS' };
          caveats.push(
            spell`The breakout's 3.5 mm jack is part of ${onBoard.id} (${onBoard.def}), not a connector in the design — drawn in the overmold, not numbered, and its audio rows read NC.`,
          );
        }
      }
      const lengths = [...new Set(list.map((p) => p.port.leadMm))];
      breakouts[side] = {
        plugs: list,
        overmold: modelBreakout(side)?.mould !== undefined || list.length > 1 || boards.length > 0 || jack !== undefined,
        ...(jack === undefined ? {} : { jack }),
        ...(lengths.length === 1 && lengths[0] !== undefined ? { leadMm: lengths[0] } : {}),
      };
      if (list.length > 0 && lengths.length === 1 && lengths[0] === undefined) {
        caveats.push(`The ${side === 'a' ? 'source' : 'destination'} breakout's lead to each plug has no length in the design — drawn undimensioned.`);
      }
      continue;
    }
    for (const port of onSide) {
      if (port === primaries[side]) continue;
      const plug = plugOf(port, side);
      if (plug !== undefined) plugs.push(plug);
    }
  }
  const drawnPorts = new Set<DrawingPort>([
    ...plugs.map((p) => p.port),
    ...[breakouts.a, breakouts.b].flatMap((b) => b?.plugs.map((p) => p.port) ?? []),
  ]);
  const jacks = new Set([breakouts.a?.jack?.designator, breakouts.b?.jack?.designator]);
  const undrawn = ports.filter((p) => p !== faces.a?.port && p !== faces.b?.port && !drawnPorts.has(p) && !jacks.has(p.designator));
  // today's sheet: a plug with no side view (a Mini-DIN 4 off a breakout) is drawn by its end view beside the pin map
  const endViews: DrawingPlug[] = [];
  if (current && connections === undefined) {
    for (const port of undrawn) {
      const def = defOf(port);
      if (def === undefined || port.side === undefined) continue;
      const matable = port.pins.filter((id) => id !== 'shell' && !/^S\d+$/.test(id));
      const { face } = faceFor(def, matable, db);
      endViews.push({ port, art: face, pins: pinStates(port, port.side, face.pins.map((pin) => pin.id)), endView: true, ...plugExtras(port, port.side) });
    }
  }
  if (undrawn.length > 0 && connections === undefined && endViews.length < undrawn.length) {
    caveats.push(
      `${undrawn.map((p) => p.designator).join(', ')} ${undrawn.length === 1 ? 'is' : 'are'} in the BOM and the wire table but not drawn — no side-view art for ${undrawn.length === 1 ? 'it' : 'them'} yet.`,
    );
  }

  // BOM: one line per part — identical connectors share a line, the way the sheets write "P1, P2",
  // but a connector and a board are never one line. A connector the board carries as its own
  // pads (integrated, no instance) is part of the populated board unless the board arrives without
  // it (`fitted: 'separately'`) — and so is a connector instance drawn for that very connector; any
  // other connector instance, or a separately fitted integrated connector, is a part of its own, even
  // when it is soldered to a board ("P2 | Male SCART", "P2 PCBA | <board>").
  const bom: BomRow[] = [];
  const connectorLines = new Map<string, string[]>();
  const boardPorts = new Map<string, string[]>();
  const fittedApart = (port: DrawingPort): boolean => {
    if (port.prefix === undefined) return false;
    const def = design.instances.pcbas.find((i) => i.id === port.instance)?.def;
    const pcba = def === undefined ? undefined : findPcba(db, def);
    return (pcba?.integratedConnectors ?? []).some((entry) => entry.terminalPrefix === port.prefix && fittedSeparately(entry));
  };
  // a connector instance standing for a board's own connector that the board arrives with fitted:
  // it is the board's line (as in the BOM), not a part of its own
  const boardFitted = (port: DrawingPort): boolean => {
    const board = port.prefix === undefined ? onBoard.get(port.instance) : undefined;
    if (board === undefined) return false;
    const def = design.instances.pcbas.find((i) => i.id === board)?.def;
    const pcba = def === undefined ? undefined : findPcba(db, def);
    return !(pcba?.integratedConnectors ?? []).some((entry) => entry.connectorDefId === port.connectorDef && fittedSeparately(entry));
  };
  for (const port of ports) {
    const board = port.prefix !== undefined ? port.instance : onBoard.get(port.instance);
    if (board !== undefined) boardPorts.set(board, [...(boardPorts.get(board) ?? []), port.designator]);
    if (port.prefix !== undefined && !fittedApart(port)) continue;
    if (boardFitted(port)) continue;
    const list = connectorLines.get(port.material);
    if (list === undefined) connectorLines.set(port.material, [port.designator]);
    else list.push(port.designator);
  }
  for (const [material, refs] of connectorLines) {
    bom.push({ n: bom.length + 1, reference: refs.join(', '), material, qty: String(refs.length) });
  }
  if (trunk !== undefined) {
    bom.push({ n: bom.length + 1, reference: 'CABLE', material: cableMaterial(cores, wire?.label ?? trunk.def), qty: 'X' });
  }
  // a run passing through a breakout uncut is the trunk cable itself
  const runIds = new Set(passThroughRuns(design, db).map((r) => r.segment));
  const leadTables: LeadTable[] = [];
  // today's sheet: identical leads share a line ("LEAD | 2C SHIELDED LEAD, 120 MM | 2"); each lead's line by segment
  const leadBom: Record<string, number> = {};
  const leadLines = new Map<string, BomRow>();
  for (const segment of design.instances.segments) {
    if (segment === trunk || runIds.has(segment.id)) continue;
    const material = leadMaterial(db, segment);
    // a separate run is named by its segment, so its wire-table block and its BOM line read as one
    const at = separate.findIndex((lead) => lead.segment === segment);
    const shared = current && at < 0 ? leadLines.get(material) : undefined;
    if (shared !== undefined) {
      shared.qty = String(Number(shared.qty) + 1);
      leadBom[segment.id] = shared.n;
    } else {
      const row: BomRow = { n: bom.length + 1, reference: at < 0 ? 'LEAD' : `LEAD ${segment.id.toUpperCase()}`, material, qty: '1' };
      bom.push(row);
      leadBom[segment.id] = row.n;
      if (at < 0) leadLines.set(material, row);
    }
    if (at >= 0) {
      leadTables.push({
        segment: segment.id,
        material,
        ...(segment.lengthMm === undefined ? {} : { lengthMm: Math.round(segment.lengthMm) }),
        rows: leadRows[at]!,
      });
    }
  }
  // the breakout mold itself: "OVERMOLD BREAKOUT", one line per mold part number (one per mold
  // for a revision released before, `rules: 'before-assembly'`)
  const breakoutLines = new Map<string, number>();
  for (const breakout of breakoutsOf(design)) {
    const mold = breakout.mould === undefined ? undefined : (design.instances.mechanical ?? []).find((m) => m.id === breakout.mould);
    if (mold === undefined) continue;
    const def = findMechanical(db, mold.def);
    const material = meta.materials?.[mold.id] ?? (def?.partNumber ?? 'OVERMOLD BREAKOUT');
    if (meta.rules === 'before-assembly') bom.push({ n: bom.length + 1, reference: 'MOLD', material, qty: String(mold.qty) });
    else breakoutLines.set(material, (breakoutLines.get(material) ?? 0) + mold.qty);
  }
  for (const [material, qty] of breakoutLines) bom.push({ n: bom.length + 1, reference: 'MOLD', material, qty: String(qty) });
  for (const instance of design.instances.pcbas) {
    const pcba = findPcba(db, instance.def);
    // the board behind one plug is that plug's board ("P2 PCBA"); otherwise its own designator
    const carried = boardPorts.get(instance.id) ?? [];
    const served = [...new Set([...carried, ...ports.filter((p) => p.prefix === undefined && boardServes(design, instance.id, p.instance)).map((p) => p.designator)])];
    const reference = served.length === 1 ? `${served[0]} PCBA` : [instance.id.toUpperCase(), ...carried].join(', ');
    const material = meta.materials?.[instance.id] ?? (pcba === undefined ? instance.def : pcbaName(pcba));
    bom.push({ n: bom.length + 1, reference, material, qty: '1' });
  }
  // an overmold placed over an end (a mechanical whose record is a mold body) that is not a
  // breakout's mold: named for the plugs it covers, one line per mold part number like the
  // connectors' ("P2, P4, P5, P6 MOLD | 3P-307602 | 4"); `rules: 'before-assembly'` (a revision released
  // before) keeps a line per mold
  const breakoutMolds = new Set(breakoutsOf(design).map((b) => b.mould).filter((m): m is string => m !== undefined));
  const moldLines = new Map<string, { refs: string[]; qty: number; plain: boolean }>();
  // bands 7: a mold placed along a segment (a wire retention mold on a leg) is not its plug's mold:
  // a line of its own, `RETAINER` (`INLINE MOLD` in a revision released under bands 7), after the
  // others (identical ones share it)
  const segmentIds = new Set(design.instances.segments.map((s) => s.id));
  const inlineLines = new Map<string, { qty: number; instances: { id: string; def: string; segment: string; qty: number; partNumber?: string }[] }>();
  for (const instance of design.instances.mechanical ?? []) {
    if (breakoutMolds.has(instance.id)) continue;
    const def = findMechanical(db, instance.def);
    if (def?.mould === undefined) continue;
    if (bands7 && instance.attachedTo !== undefined && segmentIds.has(instance.attachedTo)) {
      const material = meta.materials?.[instance.id] ?? def.partNumber ?? def.label;
      const line = inlineLines.get(material) ?? { qty: 0, instances: [] };
      line.qty += instance.qty;
      line.instances.push({ id: instance.id, def: instance.def, segment: instance.attachedTo, qty: instance.qty, ...(def.partNumber === undefined ? {} : { partNumber: def.partNumber }) });
      inlineLines.set(material, line);
      continue;
    }
    const at = instance.attachedTo;
    const served =
      at === undefined
        ? []
        : [...new Set(ports.filter((p) => p.instance === at || (p.prefix === undefined && boardServes(design, at, p.instance))).map((p) => p.designator))];
    const material = meta.materials?.[instance.id] ?? def.partNumber ?? def.label;
    if (meta.rules === 'before-assembly') {
      bom.push({ n: bom.length + 1, reference: served.length === 1 ? `${served[0]} MOLD` : 'MOLD', material, qty: String(instance.qty) });
      continue;
    }
    const line = moldLines.get(material) ?? { refs: [], qty: 0, plain: false };
    if (served.length === 1) line.refs.push(served[0]!);
    else line.plain = true;
    line.qty += instance.qty;
    moldLines.set(material, line);
  }
  for (const [material, line] of moldLines) {
    // in designator order, P2 before P10
    const key = (ref: string): [string, number] => [ref.replace(/\d+$/, ''), Number(/\d+$/.exec(ref)?.[0] ?? 0)];
    const refs = line.plain ? [] : [...line.refs].sort((x, y) => (key(x)[0] === key(y)[0] ? key(x)[1] - key(y)[1] : key(x)[0] < key(y)[0] ? -1 : 1));
    bom.push({ n: bom.length + 1, reference: refs.length === 0 ? 'MOLD' : `${refs.join(', ')} MOLD`, material, qty: String(line.qty) });
  }
  // each inline mold where it sits: at the centre of its segment, several on one segment (or a
  // quantity above one) spread evenly along it
  const inlineParts: InlinePart[] = [];
  const perSegment = new Map<string, number>();
  for (const line of inlineLines.values()) for (const i of line.instances) perSegment.set(i.segment, (perSegment.get(i.segment) ?? 0) + Math.max(1, i.qty));
  const placed = new Map<string, number>();
  for (const [material, line] of inlineLines) {
    const n = bom.length + 1;
    bom.push({ n, reference: bands8 ? 'RETAINER' : 'INLINE MOLD', material, qty: String(line.qty) });
    for (const i of line.instances) {
      for (let q = 0; q < Math.max(1, i.qty); q += 1) {
        const k = placed.get(i.segment) ?? 0;
        placed.set(i.segment, k + 1);
        const at = Math.round(((k + 1) / (perSegment.get(i.segment)! + 1)) * 1000) / 1000;
        inlineParts.push({ instance: i.id, def: i.def, segment: i.segment, at, n, ...(i.partNumber === undefined ? {} : { partNumber: i.partNumber }) });
      }
    }
  }
  // discrete parts: referenced by designator, named plainly ("180 Ω
  // resistor" — what it is, not the catalog's note on what it is for)
  const componentLines = new Map<string, string[]>();
  for (const instance of design.instances.components) {
    const def = db.components.find((c) => c.id === instance.def);
    const label = (def?.label ?? instance.def).replace(/\s*\(.*\)\s*$/, '');
    const value = def?.value;
    const material = meta.materials?.[instance.id] ?? (value === undefined || label.includes(value) ? label : `${value} ${label}`);
    const refs = componentLines.get(material) ?? [];
    refs.push(instance.id.toUpperCase());
    componentLines.set(material, refs);
  }
  for (const [material, refs] of componentLines) {
    bom.push({ n: bom.length + 1, reference: refs.join(', '), material, qty: String(refs.length) });
  }
  // placed sub-assemblies: one line per design and revision, as the BOM has them — its part number
  // (else its name) and the revision it is pinned to (`placedDesign`: a pinned version, else the
  // working copy); built to its own sheet, so nothing inside it is listed here
  const subLines = new Map<string, string[]>();
  for (const instance of design.instances.subassemblies ?? []) {
    const opened = placedDesign(db, instance);
    const placed = opened?.ok === true ? opened.placed.design : undefined;
    const name = placed?.productRef ?? placed?.label ?? instance.def;
    const rev = instance.rev === undefined ? 'working copy (not frozen)' : `Rev ${instance.rev}`;
    const material = meta.materials?.[instance.id] ?? `${name}, ${rev}`;
    subLines.set(material, [...(subLines.get(material) ?? []), instance.id.toUpperCase()]);
  }
  for (const [material, refs] of subLines) {
    bom.push({ n: bom.length + 1, reference: refs.join(', '), material, qty: String(refs.length) });
  }

  // "Gray indicates Ground" only when a grey pin is actually on the sheet
  const greyDrawn = (): boolean =>
    [faces.a?.pins, faces.b?.pins, ...plugs.map((p) => p.pins), ...[breakouts.a, breakouts.b].flatMap((b) => b?.plugs.map((p) => p.pins) ?? [])].some(
      (pins) => pins !== undefined && Object.values(pins).some((state) => state.kind === 'ground'),
    );

  // the length the sheet prints is the main line's: the trunk's own, plus every segment it
  // continues on (none of it when any of them has no length)
  const lineLengths = line.map((step) => design.instances.segments.find((s) => s.id === step.segment)?.lengthMm);
  const lineMm = lineLengths.every((mm) => mm !== undefined) && line.length > 0 ? (lineLengths as number[]).reduce((sum, mm) => sum + mm, 0) : undefined;
  const lengths =
    meta.lengths !== undefined && meta.lengths.length > 0
      ? meta.lengths
      : lineMm === undefined
        ? []
        : [{ suffix: '', mm: Math.round(lineMm) }];
  const lineBreakouts: MainLineBreakout[] = [];
  line.forEach((step, after) => {
    const breakout = step.through === undefined ? undefined : breakoutsOf(design).find((b) => b.id === step.through);
    if (breakout === undefined) return;
    lineBreakouts.push({
      id: breakout.id,
      after,
      // read towards the root, a leg comes before its trunk: the trunk is on the far side
      trunkSide: breakout.trunk.segment === step.segment ? 'a' : 'b',
      ...(breakout.mould === undefined ? {} : { mold: breakout.mould }),
      branches: breakout.legs.filter((l) => !onLine.has(l.segment)).map((l) => l.segment),
    });
  });
  const mainLine: MainLine | undefined =
    line.length < 2
      ? undefined
      : { segments: line.map((step, i) => ({ segment: step.segment, ...(lineLengths[i] === undefined ? {} : { lengthMm: Math.round(lineLengths[i]!) }) })), breakouts: lineBreakouts };

  return {
    title: meta.title ?? design.label,
    partNumber: meta.partNumber ?? design.productRef ?? '',
    revision: meta.revision ?? '',
    designer: meta.designer ?? '',
    date: meta.date ?? '',
    material: meta.material ?? 'See BOM',
    bom,
    ports,
    faces,
    plugs,
    breakouts,
    stripped,
    boardEnds: {
      ...(boardEnds.a === undefined ? {} : { a: boardEnds.a }),
      ...(boardEnds.b === undefined ? {} : { b: boardEnds.b }),
    },
    lengths,
    rows,
    ...(leadTables.length === 0 ? {} : { leads: leadTables }),
    remarks: [
      ...deriveRemarks(cores, overall, greyDrawn()),
      ...reachRemarks,
      ...separate.map((lead) =>
        leadRemark(
          lead.segment.id,
          lead.cores.map((c) => c.core),
          lead.overall,
          [...new Set(lead.cores.flatMap((c) => [...c.a, ...c.b]).map((p) => portByKey.get(p.port)?.designator))].filter((d): d is string => d !== undefined),
        ),
      ),
      ...(meta.remarks ?? []).map((text) => ({ text })),
    ],
    ...(trunk === undefined ? {} : { trunkDef: trunk.def }),
    ...(wire === undefined ? {} : { trunkWire: wire }),
    cutawayStyle: meta.cutaway ?? 'art',
    caveats,
    ...(connections === undefined ? {} : { connections }),
    portColors: Object.fromEntries(ports.map((port) => [port.designator, portColorsOf(port)])),
    ...(current ? { bands: bands8 ? (8 as const) : bands7 ? (7 as const) : bands6 ? (6 as const) : bands5 ? (5 as const) : bands4 ? (4 as const) : bands3 ? (3 as const) : spaced ? (2 as const) : (1 as const) } : {}),
    ...(bands3 && meta.cutawayOnSheet === true ? { cutawayOnSheet: true as const } : {}),
    ...(pinBonds.length === 0 ? {} : { pinBonds }),
    ...(endViews.length === 0 ? {} : { endViews }),
    ...(current ? { leadBom } : {}),
    ...(inlineParts.length === 0 ? {} : { inlineParts }),
    ...(mainLine === undefined ? {} : { mainLine }),
  };
}

/**
 * The joints of a design with no cable segment, one line per part pin: a connector's pin first
 * ("P1 pin 1"), then whatever is joined to it — a placed sub-assembly's port, a board pad, a part's
 * leg — in the order the design lists them.
 */
function connectionsOf(design: CableDesign, ports: ReadonlyMap<string, DrawingPort>, word: (pin: string, port: DrawingPort) => string): Connection[] {
  const kinds = new Map<string, 'connector' | 'pcba' | 'component' | 'subassembly' | 'mechanical'>();
  for (const c of design.instances.connectors) kinds.set(c.id, 'connector');
  for (const p of design.instances.pcbas) kinds.set(p.id, 'pcba');
  for (const c of design.instances.components) kinds.set(c.id, 'component');
  for (const s of design.instances.subassemblies ?? []) kinds.set(s.id, 'subassembly');
  for (const m of design.instances.mechanical ?? []) kinds.set(m.id, 'mechanical');
  const name = (ref: { instance: string; terminal: string }): string => {
    const port = ports.get(ref.instance);
    if (port !== undefined) return `${port.designator} pin ${word(ref.terminal, port)}`;
    const kind = kinds.get(ref.instance);
    const id = ref.instance.toUpperCase();
    if (kind === 'pcba') return `${id} “${ref.terminal}” pad`;
    return `${id} ${ref.terminal}`;
  };
  // a connector's pin leads its line; between two of the same kind, the joint's own order
  const rank = (instance: string): number => (ports.has(instance) ? 0 : kinds.get(instance) === 'pcba' ? 1 : kinds.get(instance) === 'component' ? 2 : 3);
  const lines = new Map<string, Connection>();
  for (const joint of design.joints) {
    const [from, to] = rank(joint.b.instance) < rank(joint.a.instance) ? [joint.b, joint.a] : [joint.a, joint.b];
    const key = name(from);
    const line = lines.get(key) ?? { from: key, to: [] };
    const far = name(to);
    if (!line.to.includes(far)) line.to.push(far);
    if (joint.note !== undefined && joint.note.trim() !== '') line.note = line.note === undefined ? joint.note : `${line.note}; ${joint.note}`;
    lines.set(key, line);
  }
  return [...lines.values()];
}

const ROUND_FAMILIES = new Set(['bnc', 'rca', '3.5mm', 'trs']);

/**
 * The runs beside the trunk that the sheet would otherwise leave out: a segment that is not the
 * trunk, not a breakout's leg or a run through one, has conductors, and none of them is reached by
 * walking the trunk's conductors from either end (a lead that continues a trunk conductor is drawn
 * through that conductor's row already).
 */
function separateLeads(
  design: CableDesign,
  db: Db,
  trunk: SegmentInstance | undefined,
  cores: Core[],
  adj: Map<string, Adjacent[]>,
  byKey: Map<string, ResolvedTerminal>,
): { segment: SegmentInstance; wire: WireDefinition }[] {
  if (trunk === undefined || design.instances.segments.length < 2) return [];
  const legs = new Set((design.instances.breakouts ?? []).flatMap((b) => [b.trunk.segment, ...b.legs.map((l) => l.segment)]));
  const runs = new Set(passThroughRuns(design, db).map((r) => r.segment));
  // everything the trunk's conductors reach, through parts and `via` links too
  const seen = new Set<string>();
  const queue = cores.flatMap((core) => (['a', 'b'] as const).map((end) => `${trunk.id}:${core.path}@${end}`));
  for (const key of queue) seen.add(key);
  while (queue.length > 0) {
    const key = queue.shift() as string;
    for (const next of adj.get(key) ?? []) {
      if (seen.has(next.to.key) || !byKey.has(next.to.key)) continue;
      seen.add(next.to.key);
      queue.push(next.to.key);
    }
  }
  const out: { segment: SegmentInstance; wire: WireDefinition }[] = [];
  for (const segment of design.instances.segments) {
    if (segment.id === trunk.id || segment.scope !== undefined || legs.has(segment.id) || runs.has(segment.id)) continue;
    const wire = findWire(db, segment.def);
    if (wire === undefined) continue;
    const own = walkStructure(wire.structure).cores;
    if (own.length === 0) continue;
    if (own.some((core) => seen.has(`${segment.id}:${core.path}@a`) || seen.has(`${segment.id}:${core.path}@b`))) continue;
    out.push({ segment, wire });
  }
  return out;
}

/** A lead's BOM material: "2C SHIELDED LEAD, 300 MM", or the stock's name when it has no cores. */
function leadMaterial(db: Db, segment: SegmentInstance): string {
  const def = findWire(db, segment.def);
  const length = segment.lengthMm === undefined ? '' : `, ${Math.round(segment.lengthMm)} MM`;
  const leadCores = def === undefined ? { cores: [], grounds: [] } : walkStructure(def.structure);
  const count = leadCores.cores.length;
  const kind = count > 0 && leadCores.cores.every((c) => c.shielded) ? 'SHIELDED ' : '';
  return count > 0 ? `${count}C ${kind}LEAD${length}` : `${(def?.label ?? segment.def).toUpperCase()}${length}`;
}

/** "Lead W2 (P1 to P3): two conductors under an overall spiral shield; insulation colors: Red, White." */
function leadRemark(segment: string, cores: Core[], overall: OverallScreen | undefined, designators: string[]): Remark {
  const between = designators.length === 0 ? '' : ` (${designators.length === 1 ? designators[0] : `${designators.slice(0, -1).join(', ')} to ${designators[designators.length - 1]}`})`;
  const n = cores.length;
  const word = `${count(n).toLowerCase()} ${n === 1 ? 'conductor' : 'conductors'}`;
  const screened = cores.every((c) => c.shielded) ? `${word}, each shielded` : overall === undefined ? `${word}, unshielded` : `${word} under an overall ${overall.construction} shield${overall.drain ? ' with drain' : ''}`;
  const colors = cores.map((c) => titleCase(c.element.color ?? c.path)).join(', ');
  return { text: `Lead ${segment.toUpperCase()}${between}: ${screened}; insulation ${n === 1 ? 'color' : 'colors'}: ${colors}.` };
}

const ANGLED = /90°|right[- ]angle/i;
const MOLDED = /\bmou?lded\b|overmou?ld/i;

interface Lead {
  leadMm?: number;
  leadSegment?: string;
  angled?: boolean;
  molded?: boolean;
}

/**
 * The non-trunk segment soldered to a plug — its lead — and that lead's
 * length; whether the plug is a 90° one (a right-angle lead stock, or the
 * instance says so) and a molded one. A segment the trunk continues on
 * (`line`: the cable's main line) is no lead.
 */
function leadOf(design: CableDesign, db: Db, instance: string, line: ReadonlySet<string>): Lead {
  const out: Lead = {};
  const connector = design.instances.connectors.find((c) => c.id === instance);
  const words = `${connector?.role ?? ''} ${connector?.note ?? ''}`;
  if (ANGLED.test(words)) out.angled = true;
  if (MOLDED.test(words)) out.molded = true;
  const segments = new Set(design.instances.segments.filter((s) => !line.has(s.id)).map((s) => s.id));
  for (const joint of design.joints) {
    const pair = [joint.a, joint.b];
    const plug = pair.find((ref) => ref.instance === instance);
    const lead = pair.find((ref) => segments.has(ref.instance));
    if (plug === undefined || lead === undefined) continue;
    const segment = design.instances.segments.find((s) => s.id === lead.instance);
    if (segment === undefined) continue;
    out.leadSegment = segment.id;
    const stock = findWire(db, segment.def);
    if (/-ra$/.test(segment.def) || ANGLED.test(`${stock?.label ?? ''} ${segment.role ?? ''}`)) out.angled = true;
    if (segment.lengthMm !== undefined) out.leadMm = Math.round(segment.lengthMm);
    break;
  }
  return out;
}

function faceMaterial(seed: PortSeed, db: Db, angled: boolean): string {
  const plug = seed.connectorDef === undefined ? undefined : plugFor(seed.connectorDef, { angled });
  if (plug !== undefined) return plug.material;
  const def = seed.connectorDef === undefined ? undefined : findConnector(db, seed.connectorDef);
  if (def === undefined) return seed.label;
  return faceFor(def, [], db).face.material;
}

/** A board "serves" a connector instance it is soldered to. */
function boardServes(design: CableDesign, board: string, connector: string): boolean {
  return design.joints.some(
    (j) => (j.a.instance === board && j.b.instance === connector) || (j.b.instance === board && j.a.instance === connector),
  );
}

/** "6+2C 75 OHM MINI-COAX" — shielded + plain cores, then the stock's name. */
function cableMaterial(cores: Core[], label: string): string {
  const shielded = cores.filter((c) => c.shielded).length;
  const plain = cores.length - shielded;
  const coax = cores.some((c) => c.coax);
  const name = /coax/i.test(label)
    ? 'MINI-COAX'
    : label
          .replace(/\s*\(.*$/, '')
          .replace(/\b\d+(\+\d+)?C\b|\d+-core|\bshielded\b|75\s*Ω/gi, '')
          .trim();
  return `${shielded}${plain > 0 ? `+${plain}` : ''}C ${coax ? '75 OHM ' : ''}${name}`.toUpperCase().replace(/\s+/g, ' ').trim();
}

/** The remarks block, from the stock's own structure. */
function deriveRemarks(cores: Core[], overall: OverallScreen | undefined, hasGround: boolean): Remark[] {
  const out: Remark[] = [{ text: 'All units 100% QC tested.' }];
  const shielded = cores.filter((c) => c.shielded);
  const plain = cores.filter((c) => !c.shielded);
  const colors = (list: Core[]): string => list.map((c) => titleCase(c.element.color ?? c.path)).join(', ');
  const plural = (n: number, word: string): string => `${word}${n === 1 ? '' : 's'}`;
  if (shielded.length > 0) {
    const kind = shielded.every((c) => c.coax) ? '75 ohm' : 'shielded';
    out.push({
      text: `${count(shielded.length)} total ${kind} ${plural(shielded.length, 'conductor')} with insulation ${plural(shielded.length, 'color')}: ${colors(shielded)}.`,
      line: 'shielded',
    });
  }
  if (plain.length > 0) {
    // under an overall screen the cores are screened together, not unshielded; a foil or tape screen is trimmed
    // back at every end and never indicated (specs/shield-bonding.md §4), so the remark does not name it
    const trimmed = overall !== undefined && (overall.construction === 'foil' || overall.construction === 'tape');
    const screen =
      overall === undefined
        ? 'unshielded with'
        : trimmed
          ? `${plural(plain.length, 'conductor')} without their own shields;`
          : `${plural(plain.length, 'conductor')} under an overall ${overall.construction} shield${overall.drain ? ' with drain' : ''};`;
    out.push({
      text: `${count(plain.length)} total ${screen} insulation ${plural(plain.length, 'color')}: ${colors(plain)}`,
      line: 'plain',
    });
  }
  if (hasGround) out.push({ text: 'Gray indicates Ground.' });
  return out;
}
