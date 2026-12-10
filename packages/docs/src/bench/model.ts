/**
 * The bench build sheet's model: what the bench does,
 * in the order it does it — derived, never authored.
 *
 * `deriveBench(design, db)` answers, per end of the cable:
 *
 * - which conductor, braid twist or shield mass lands on which pad, on which
 *   board face, and **in what order** (standard work: "Solder R/G/B + ground,
 *   then RA/LA/S + ground" — the RGB face first, its cores then its twist; the
 *   other face the same; anything straight onto a connector pin last);
 * - what happens to every element of the stock at that end — landed, twisted
 *   into a pigtail, or cut back (the strip plan). The foil is never listed:
 *   it is trimmed back and never indicated; a bonded multi-core
 *   mass is one row; a coax drain lands at the source only;
 * - the non-wire work at that end: pin bridges and hand-fitted parts.
 *
 * Everything here is a fold of the design's joints and pigtails against the
 * definitions. Presentation (the board drawings, the numbered markers) lives
 * in `figures.ts` and `render.ts`.
 */

import {
  assemblySides,
  breakoutFates,
  inScope,
  findComponent,
  findConnector,
  findPcba,
  findWire,
  isFoilPath,
  mainLineOf,
  massWords,
  pigtailLandedScreens,
  resolveElementPath,
  stockScreens,
  terminalKey,
  type CableDesign,
  type Db,
  type Element,
  type GroupElement,
  type TerminalRef,
  type WireDefinition, pinBondsOf, removedPinsOf, removedPinsText, sortPins, stripMakerSuffix } from '@wirehub/model';

import type {
  Bench,
  BenchBranch,
  BenchEnd,
  BoardFace,
  Bridge,
  EndSide,
  Landing,
  LandingElement,
  LandingTarget,
  SegmentEnd,
  StockElement,
  StripRow,
  StripTreatment,
  Termination,
} from '@wirehub/model';

import { trunkSegment } from '../drawing/model.ts';
import { compareStrings } from '../text.ts';

// the bench types live in `@wirehub/model` (`bench-types.ts`) so a module can name them; re-exported here
export type { Bench, BenchBranch, BenchEnd, BoardFace, Bridge, EndSide, Landing, LandingElement, LandingTarget, SegmentEnd, StockElement, StripRow, StripTreatment, Termination };

const COLOUR_ORDER = ['red', 'green', 'blue', 'yellow', 'white', 'black', 'brown', 'purple', 'violet', 'orange', 'grey', 'gray'];

function titleCase(value: string): string {
  return value.length === 0 ? value : `${value[0]?.toUpperCase()}${value.slice(1)}`;
}

function colourOf(element: Element | undefined): string | undefined {
  if (element === undefined) return undefined;
  if ('color' in element && element.color !== undefined) return element.color;
  return undefined;
}

/** The stock's cores, screens and drains in structure order — the foil left out. */
export function stockElements(wire: WireDefinition): StockElement[] {
  const out: StockElement[] = [];
  const visit = (element: Element, prefix: string, group: GroupElement | undefined): void => {
    const path = prefix === '' ? element.id : `${prefix}.${element.id}`;
    if (element.kind === 'group') {
      for (const child of element.children) visit(child, path, element);
      return;
    }
    if (element.kind === 'conductor') {
      const colour = element.color ?? (group === undefined ? undefined : group.children.map(colourOf).find((c) => c !== undefined));
      const shielded = group !== undefined && group.children.some((c) => c.kind === 'shield');
      if (element.bare === true) {
        out.push({ path, kind: 'drain', name: 'Drain', ...(element.label === undefined ? {} : { label: element.label }), shielded: false });
        return;
      }
      out.push({
        path,
        kind: 'core',
        ...(colour === undefined ? {} : { colour }),
        name: colour === undefined ? (element.label ?? path) : titleCase(colour),
        ...(element.label === undefined ? {} : { label: element.label }),
        shielded,
        ...(group === undefined ? {} : { group: group.id }),
      });
      return;
    }
    if (element.kind === 'shield') {
      if (isFoilPath(wire, path)) return;
      const colour = group === undefined ? undefined : group.children.map(colourOf).find((c) => c !== undefined);
      out.push({
        path,
        kind: 'screen',
        ...(colour === undefined ? {} : { colour }),
        name: colour === undefined ? (element.label ?? path) : `${titleCase(colour)} braid`,
        ...(element.label === undefined ? {} : { label: element.label }),
        shielded: false,
        ...(group === undefined ? {} : { group: group.id }),
      });
    }
  };
  for (const child of wire.structure.children) visit(child, '', undefined);
  return out;
}

function colourRank(colour: string | undefined): number {
  const index = colour === undefined ? -1 : COLOUR_ORDER.indexOf(colour.toLowerCase());
  return index < 0 ? COLOUR_ORDER.length : index;
}


/* ------------------------------------------------------------------ *
 * deriveBench
 * ------------------------------------------------------------------ */

interface RawLanding {
  segment: string;
  segEnd: EndSide;
  element: LandingElement;
  target: LandingTarget;
  face?: BoardFace;
  note?: string;
}

function instanceKind(design: CableDesign, id: string): 'segment' | 'pcba' | 'connector' | 'component' | 'mechanical' | undefined {
  if (design.instances.segments.some((s) => s.id === id)) return 'segment';
  if (design.instances.pcbas.some((s) => s.id === id)) return 'pcba';
  if (design.instances.connectors.some((s) => s.id === id)) return 'connector';
  if (design.instances.components.some((s) => s.id === id)) return 'component';
  if ((design.instances.mechanical ?? []).some((s) => s.id === id)) return 'mechanical';
  return undefined;
}

function defOf(design: CableDesign, id: string): string {
  const all = [
    ...design.instances.pcbas,
    ...design.instances.connectors,
    ...design.instances.components,
    ...design.instances.segments,
  ];
  return all.find((i) => i.id === id)?.def ?? '';
}

function targetOf(design: CableDesign, db: Db, ref: TerminalRef): LandingTarget | undefined {
  const kind = instanceKind(design, ref.instance);
  if (kind !== 'pcba' && kind !== 'connector' && kind !== 'component') return undefined;
  const def = defOf(design, ref.instance);
  if (kind === 'pcba') {
    const pcba = findPcba(db, def);
    const terminal = pcba?.terminals.find((t) => t.id === ref.terminal);
    const pads = (terminal?.pads ?? []).filter((p) => p.role !== 'shell');
    const pad = ref.pad === undefined ? pads[0] : (terminal?.pads ?? []).find((p) => p.ref === ref.pad);
    const label = terminal?.label ?? ref.terminal;
    return {
      instance: ref.instance,
      kind,
      def,
      terminal: ref.terminal,
      label,
      ...(pad === undefined ? (ref.pad === undefined ? {} : { pad: ref.pad }) : { pad: pad.ref }),
      ...(pad?.side === undefined ? {} : { copper: pad.side }),
      ...(ref.terminal.includes('.') ? { connectorSide: true } : {}),
    };
  }
  if (kind === 'connector') {
    const pin = findConnector(db, def)?.pins.find((p) => p.id === ref.terminal);
    return { instance: ref.instance, kind, def, terminal: ref.terminal, ...(pin?.label === undefined ? {} : { label: pin.label }) };
  }
  const component = findComponent(db, def);
  const terminal = component?.terminals.find((t) => t.id === ref.terminal);
  return { instance: ref.instance, kind, def, terminal: ref.terminal, ...(terminal?.label === undefined ? {} : { label: terminal.label }) };
}

/** Plain words for a pigtail's members: `R, G, B braids + drain`. */
export function pigtailName(wire: WireDefinition, members: readonly string[], mass: boolean): string {
  if (mass) return 'Shield mass';
  if (members.length === 1 && stockScreens(wire).drains.includes(members[0] as string)) return 'Drain';
  const elements = stockElements(wire);
  const braids: string[] = [];
  const others: string[] = [];
  for (const path of members) {
    const element = elements.find((e) => e.path === path);
    if (element === undefined) continue; // the foil: never named
    if (element.kind === 'screen' && element.colour !== undefined) braids.push(titleCase(element.colour));
    else others.push(element.kind === 'drain' ? 'drain' : element.name);
  }
  // colour initials keep a twist's label short: `R G B braids + drain`
  const initial = (c: string): string => ({ Black: 'Bk', Brown: 'Br', Blue: 'B' } as Record<string, string>)[c] ?? c.slice(0, 1);
  const parts: string[] = [];
  if (braids.length > 0) parts.push(`${braids.length === 1 ? braids[0] : braids.map(initial).join(' ')} braid${braids.length === 1 ? '' : 's'}`);
  parts.push(...others);
  return parts.join(' + ') || 'Screens';
}

function faceOf(target: LandingTarget): BoardFace | undefined {
  if (target.kind !== 'pcba') return undefined;
  return target.copper === 'bottom' ? 'bottom' : 'top';
}

/** Soldering order within one termination (see the file comment). */
function orderLandings(raw: RawLanding[], segmentOrder: readonly string[]): RawLanding[] {
  const isRgb = (l: RawLanding): boolean => l.element.kind === 'core' && ['red', 'green', 'blue'].includes((l.element.colour ?? '').toLowerCase());
  const faces: (BoardFace | undefined)[] = [];
  const rgbFace = raw.find(isRgb)?.face;
  if (rgbFace !== undefined) faces.push(rgbFace);
  for (const l of raw) if (!faces.includes(l.face)) faces.push(l.face);
  // anything not on a board face (a connector pin, a board's connector-side terminal) goes last
  const faceRank = (l: RawLanding): number => (l.target.kind !== 'pcba' || l.target.connectorSide === true ? faces.length + 1 : faces.indexOf(l.face));
  const elementRank = (l: RawLanding): number => {
    if (l.element.kind === 'core') return 10 + colourRank(l.element.colour);
    if (l.element.kind === 'screen') return 40 + colourRank(l.element.colour);
    return 60; // the face's ground twist after its cores
  };
  return [...raw].sort(
    (x, y) =>
      faceRank(x) - faceRank(y) ||
      segmentOrder.indexOf(x.segment) - segmentOrder.indexOf(y.segment) ||
      elementRank(x) - elementRank(y) ||
      compareStrings(x.target.terminal, y.target.terminal) ||
      compareStrings(x.segment, y.segment),
  );
}

export function deriveBench(design: CableDesign, db: Db): Bench {
  const places = benchPlaces(design, db);
  const sides = places.sides;
  const segmentIds = new Set(design.instances.segments.map((s) => s.id));

  // every wire landing, keyed by the target's side of the assembly
  const raw: RawLanding[] = [];
  for (const joint of design.joints) {
    for (const [near, far] of [
      [joint.a, joint.b],
      [joint.b, joint.a],
    ] as const) {
      if (!segmentIds.has(near.instance) || near.end === undefined) continue;
      if (segmentIds.has(far.instance)) continue;
      const segment = design.instances.segments.find((s) => s.id === near.instance);
      const wire = segment === undefined ? undefined : findWire(db, segment.def);
      const target = targetOf(design, db, far);
      if (segment === undefined || wire === undefined || target === undefined) continue;
      let element: LandingElement | undefined;
      if (near.terminal.startsWith('pigtail:')) {
        const id = near.terminal.slice('pigtail:'.length);
        const pigtail = (segment.pigtails ?? []).find((p) => p.id === id && p.end === near.end);
        if (pigtail === undefined) continue;
        const mass = stockScreens(wire).mass && pigtail.members === undefined;
        // the foil is trimmed and a drain the policy cuts here stays off the pad
        const members = pigtailLandedScreens(design, wire, segment.id, pigtail);
        if (members.length === 0) continue;
        element = { kind: 'pigtail', id, members, mass, name: pigtailName(wire, members, mass) };
      } else {
        const found = stockElements(wire).find((e) => e.path === near.terminal);
        if (found === undefined) {
          const resolved = resolveElementPath(wire.structure, near.terminal);
          if (resolved === undefined || isFoilPath(wire, near.terminal)) continue;
          element = { kind: 'core', path: near.terminal, name: near.terminal, shielded: false };
        } else if (found.kind === 'core') {
          element = {
            kind: 'core',
            path: found.path,
            name: found.name,
            ...(found.colour === undefined ? {} : { colour: found.colour }),
            ...(found.label === undefined ? {} : { label: found.label }),
            shielded: found.shielded,
          };
        } else {
          element = { kind: 'screen', path: found.path, name: found.name, ...(found.colour === undefined ? {} : { colour: found.colour }) };
        }
      }
      const face = faceOf(target);
      raw.push({
        segment: segment.id,
        segEnd: near.end,
        element,
        target,
        ...(face === undefined ? {} : { face }),
        ...(joint.note === undefined ? {} : { note: joint.note }),
      });
    }
  }

  const sideOfTarget = (l: RawLanding): EndSide => sides.get(l.target.instance) ?? l.segEnd;
  // the end a hand-made joint or pin bond is listed at: the instance's trunk side, else where its
  // first wire lands (an instance both trunk ends reach, a part off a side lead), else the source
  // end — never no end at all, which would drop the line from the sheet
  const landedAt = new Map<string, EndSide>();
  for (const l of raw) if (!landedAt.has(l.target.instance)) landedAt.set(l.target.instance, l.segEnd);
  const sideOfInstance = (instance: string): EndSide => sides.get(instance) ?? landedAt.get(instance) ?? 'a';
  // a place on the sheet: an end of the cable (`a`, `b`) or a branch off the main line
  const branchKey = (breakout: string): string => `branch:${breakout}`;
  const branchOf = (instance: string): string | undefined => {
    const breakout = places.branches.get(instance);
    return breakout === undefined ? undefined : branchKey(breakout);
  };
  const placeOfTarget = (l: RawLanding): string => branchOf(l.target.instance) ?? sideOfTarget(l);
  const placeOfInstance = (instance: string): string => branchOf(instance) ?? sideOfInstance(instance);
  const placed = new Map<string, string>(sides);
  for (const [instance, breakout] of places.branches) placed.set(instance, branchKey(breakout));
  // where a run's end is prepared: a main-line end by where the line is there, any other run with what it is reached from
  const placeOfRunEnd = (ref: { instance: string; end: EndSide }): string => {
    const onLine = places.lineEnds.get(`${ref.instance}@${ref.end}`);
    if (onLine !== undefined) return typeof onLine === 'string' ? onLine : branchKey(onLine.breakout);
    return placed.get(ref.instance) ?? ref.end;
  };

  // the trunk, along its main line, before whips and leads
  const segmentOrder = [...places.line, ...design.instances.segments.map((s) => s.id).filter((id) => !places.line.includes(id))];
  const groupAt = (side: string): Omit<BenchEnd, 'side'> => {
    const here = raw.filter((l) => placeOfTarget(l) === side);
    // terminations in instance order: boards, then connectors, then parts
    const order = [
      ...design.instances.pcbas.map((i) => i.id),
      ...design.instances.connectors.map((i) => i.id),
      ...design.instances.components.map((i) => i.id),
    ];
    const byTarget = new Map<string, RawLanding[]>();
    for (const l of here) byTarget.set(l.target.instance, [...(byTarget.get(l.target.instance) ?? []), l]);
    const terminations: Termination[] = [];
    let n = 0;
    const numberOf = new Map<RawLanding, number>();
    for (const id of order) {
      const list = byTarget.get(id);
      if (list === undefined) continue;
      const kind = instanceKind(design, id) as Termination['kind'];
      const def = defOf(design, id);
      const landings: Landing[] = orderLandings(list, segmentOrder).map((l) => {
        n += 1;
        numberOf.set(l, n);
        return { n, ...l };
      });
      const pcba = kind === 'pcba' ? findPcba(db, def) : undefined;
      const connector = kind === 'connector' ? findConnector(db, def) : undefined;
      const component = kind === 'component' ? findComponent(db, def) : undefined;
      terminations.push({
        instance: id,
        kind,
        def,
        label: pcba?.label ?? connector?.label ?? component?.label ?? def,
        ...((pcba?.partNumber ?? connector?.partNumber ?? component?.partNumber) === undefined
          ? {}
          : { partNumber: (pcba?.partNumber ?? connector?.partNumber ?? component?.partNumber) as string }),
        landings,
        mounted: kind === 'pcba' ? mountedOn(design, db, id) : [],
      });
    }

    // the segment ends prepared here: every (segment, end) a landing on this side comes from
    const segEnds = new Map<string, { segment: string; end: EndSide }>();
    for (const l of here) segEnds.set(`${l.segment}@${l.segEnd}`, { segment: l.segment, end: l.segEnd });
    // …and every end spliced onto another run (a Y's mold: the stem's cores onto the legs'), which
    // lands on no part but is still stripped and prepared here
    for (const joint of design.joints) {
      for (const ref of [joint.a, joint.b]) {
        if (!segmentIds.has(joint.a.instance) || !segmentIds.has(joint.b.instance) || ref.end === undefined) continue;
        if (placeOfRunEnd({ instance: ref.instance, end: ref.end }) === side) segEnds.set(`${ref.instance}@${ref.end}`, { segment: ref.instance, end: ref.end });
      }
    }
    const segmentEnds: SegmentEnd[] = [];
    for (const segment of design.instances.segments) {
      for (const end of ['a', 'b'] as const) {
        if (!segEnds.has(`${segment.id}@${end}`)) continue;
        const wire = findWire(db, segment.def);
        if (wire === undefined) continue;
        segmentEnds.push(stripPlan(design, db, segment.id, end, wire, here, numberOf));
      }
    }

    // contacts pulled out of a connector at this end, before anything is soldered to it
    const removedPins = removedPinsOf(design, db)
      .filter((r) => placeOfInstance(r.instance) === side)
      .map((r) => ({ instance: r.instance, ...(r.prefix === undefined ? {} : { prefix: r.prefix }), pins: r.pins }));
    return { terminations, segmentEnds, bridges: bridgesAt(design, db, side, placed, placeOfInstance), ...(removedPins.length === 0 ? {} : { removedPins }) };
  };
  const ends: BenchEnd[] = (['a', 'b'] as const).map((side) => ({ side, ...groupAt(side) }));
  // the branches off the main line, where it reaches them; a breakout nothing branches at has no group
  const branches: BenchBranch[] = places.breakouts
    .map((breakout) => ({ side: 'b' as const, breakout, ...groupAt(branchKey(breakout)) }))
    .filter((branch) => branch.terminations.length > 0 || branch.segmentEnds.length > 0);
  return { designId: design.id, ends, ...(branches.length === 0 ? {} : { branches }) };
}

/**
 * Which end of the cable each instance belongs to: whatever is jointed to the
 * trunk's end a (or b), and everything reached from there through other
 * joints and through non-trunk segments. An instance reached from both sides
 * is left out.
 *
 * Where a breakout continues the trunk (`BreakoutLeg.continues`), the two ends
 * are those of the main line (`mainLineOf`): `a` its first free end, `b` its
 * last. What hangs off a breakout the line runs through is at neither end; it
 * is a branch (`branchSides`).
 */
export function trunkSides(design: CableDesign, db: Db): Map<string, EndSide> {
  return benchPlaces(design, db).sides;
}

/**
 * The parts and runs that branch off the main line, each with the breakout it
 * leaves the line at. Empty unless a breakout continues the trunk.
 */
export function branchSides(design: CableDesign, db: Db): Map<string, string> {
  return benchPlaces(design, db).branches;
}

/** What a branch is called on the sheet: `Branch`, or `Branch bk2` when the main line has several. */
export function branchName(breakout: string, all: Iterable<string>): string {
  return new Set(all).size > 1 ? `Branch ${breakout}` : 'Branch';
}

interface BenchPlaces {
  sides: Map<string, EndSide>;
  branches: Map<string, string>;
  /** the main line's segments in reading order (the trunk alone when nothing continues it) */
  line: string[];
  /** the breakouts the main line runs through, in reading order */
  breakouts: string[];
  /** `w1@b` to where that main-line end is: an end of the cable, or the breakout it runs through */
  lineEnds: Map<string, EndSide | { breakout: string }>;
}

function benchPlaces(design: CableDesign, db: Db): BenchPlaces {
  const trunk = trunkSegment(design, db)?.id;
  const out = new Map<string, EndSide>();
  const branches = new Map<string, string>();
  const lineEnds = new Map<string, EndSide | { breakout: string }>();
  if (trunk === undefined) {
    for (const [id, side] of assemblySides(design)) if (side === 'a' || side === 'b') out.set(id, side);
    return { sides: out, branches, line: [], breakouts: [], lineEnds };
  }
  // the line's first free end is the cable's end a and its last the end b; every end between is in a breakout
  const steps = mainLineOf(design, trunk);
  const line = steps.map((step) => step.segment);
  const onLine = new Set(line);
  const breakouts: string[] = [];
  steps.forEach((step, i) => {
    const before = steps[i - 1]?.through;
    lineEnds.set(`${step.segment}@${step.from}`, before === undefined ? 'a' : { breakout: before });
    lineEnds.set(`${step.segment}@${step.from === 'a' ? 'b' : 'a'}`, step.through === undefined || i === steps.length - 1 ? 'b' : { breakout: step.through });
    if (step.through !== undefined && i < steps.length - 1) breakouts.push(step.through);
  });
  const adjacency = new Map<string, Set<string>>();
  const link = (x: string, y: string): void => {
    adjacency.set(x, (adjacency.get(x) ?? new Set()).add(y));
    adjacency.set(y, (adjacency.get(y) ?? new Set()).add(x));
  };
  const seeds: Record<EndSide, string[]> = { a: [], b: [] };
  const branchSeeds = new Map<string, string[]>(breakouts.map((id) => [id, []]));
  const seed = (ref: TerminalRef, other: string): void => {
    const at = lineEnds.get(`${ref.instance}@${ref.end}`);
    if (at === 'a' || at === 'b') seeds[at].push(other);
    else if (at !== undefined) branchSeeds.get(at.breakout)?.push(other);
  };
  for (const joint of design.joints) {
    const [x, y] = [joint.a, joint.b];
    if (onLine.has(x.instance) && onLine.has(y.instance)) continue;
    if (onLine.has(x.instance) && x.end !== undefined) seed(x, y.instance);
    else if (onLine.has(y.instance) && y.end !== undefined) seed(y, x.instance);
    else link(x.instance, y.instance);
  }
  // a leg that carries conductors out of the line uncut is jointed to nothing there, and branches all the same
  for (const breakout of design.instances.breakouts ?? []) {
    for (const leg of breakout.legs) if (!onLine.has(leg.segment)) branchSeeds.get(breakout.id)?.push(leg.segment);
  }
  for (const m of design.instances.mechanical ?? []) if (m.attachedTo !== undefined) link(m.id, m.attachedTo);
  const reach = (from: readonly string[]): Set<string> => {
    const seen = new Set<string>(from);
    const queue = [...from];
    while (queue.length > 0) {
      const next = queue.shift() as string;
      for (const n of adjacency.get(next) ?? []) {
        if (onLine.has(n) || seen.has(n)) continue;
        seen.add(n);
        queue.push(n);
      }
    }
    return seen;
  };
  const a = reach(seeds.a);
  const b = reach(seeds.b);
  for (const id of a) if (!b.has(id)) out.set(id, 'a');
  for (const id of b) if (!a.has(id)) out.set(id, 'b');
  // what only a branch reaches belongs to it; a part an end of the cable reaches too stays with that end
  for (const breakout of breakouts) {
    for (const id of reach(branchSeeds.get(breakout) ?? [])) if (!a.has(id) && !b.has(id) && !branches.has(id)) branches.set(id, breakout);
  }
  return { sides: out, branches, line, breakouts, lineEnds };
}

/** Connectors whose pins are jointed to this board's connector-side terminals. */
function mountedOn(design: CableDesign, db: Db, board: string): { instance: string; label: string }[] {
  const out = new Map<string, string>();
  for (const joint of design.joints) {
    for (const [near, far] of [
      [joint.a, joint.b],
      [joint.b, joint.a],
    ] as const) {
      if (near.instance !== board || instanceKind(design, far.instance) !== 'connector') continue;
      const def = defOf(design, far.instance);
      out.set(far.instance, findConnector(db, def)?.label ?? def);
    }
  }
  return [...out.entries()].sort((x, y) => compareStrings(x[0], y[0])).map(([instance, label]) => ({ instance, label }));
}

function stripPlan(
  design: CableDesign,
  db: Db,
  segmentId: string,
  end: EndSide,
  wire: WireDefinition,
  landings: readonly RawLanding[],
  numberOf: ReadonlyMap<RawLanding, number>,
): SegmentEnd {
  const segment = design.instances.segments.find((s) => s.id === segmentId);
  const mine = landings.filter((l) => l.segment === segmentId && l.segEnd === end);
  const screens = stockScreens(wire);
  // a foil + drain stock has no copper mass: its drain is its own row
  const bonded = screens.mass;
  const rows: StripRow[] = [];
  // a breakout run carries only its own core; a mold decides what each conductor does
  const elements = stockElements(wire).filter((e) => inScope(segment, e.path));
  const fates = breakoutFates(design, db);
  const twistOf = (path: string): { pigtail: string; n?: number } | undefined => {
    for (const l of mine) {
      if (l.element.kind === 'pigtail' && l.element.members.includes(path)) {
        const n = numberOf.get(l);
        return { pigtail: l.element.id, ...(n === undefined ? {} : { n }) };
      }
    }
    const declared = (segment?.pigtails ?? []).find((p) => p.end === end && pigtailLandedScreens(design, wire, segmentId, p).includes(path));
    return declared === undefined ? undefined : { pigtail: declared.id };
  };
  let massRow: StripRow | undefined;
  for (const element of elements) {
    if (bonded && element.kind !== 'core') {
      // one row for the whole copper mass, never one per braid — after the cores
      if (massRow !== undefined) continue;
      const twist = twistOf(element.path);
      const count = screens.copper.length;
      const landedMass = mine.find((l) => l.element.kind === 'pigtail' && l.element.mass);
      const words = massWords(wire, landedMass?.element.kind === 'pigtail' ? landedMass.element.members : screens.copper);
      massRow = {
        element: { path: 'mass', kind: 'screen', name: words.charAt(0).toUpperCase() + words.slice(1), shielded: false },
        mass: count,
        treatment: twist === undefined ? { kind: 'cut', why: 'not landed at this end' } : { kind: 'twist', ...twist },
      };
      continue;
    }
    const own = mine.find((l) => l.element.kind !== 'pigtail' && l.element.path === element.path);
    if (own !== undefined) {
      rows.push({ element, treatment: { kind: 'land', n: numberOf.get(own) ?? 0 } });
      continue;
    }
    const fate = fates.get(`${segmentId}:${element.path}@${end}`);
    if (fate?.fate === 'through' && fate.peer !== undefined) {
      rows.push({ element, treatment: { kind: 'through', to: fate.peer.instance } });
      continue;
    }
    // jointed onto another run's conductor (a splice in the mold): not landed here, and not cut either
    const spliced = spliceOf(design, db, segmentId, element.path, end);
    if (spliced !== undefined) {
      rows.push({ element, treatment: { kind: 'splice', to: spliced } });
      continue;
    }
    if (fate?.fate === 'nc' && fate.reason !== undefined && twistOf(element.path) === undefined) {
      rows.push({ element, treatment: { kind: 'cut', why: fate.reason } });
      continue;
    }
    if (element.kind !== 'core') {
      const twist = twistOf(element.path);
      if (twist !== undefined) {
        rows.push({ element, treatment: { kind: 'twist', ...twist } });
        continue;
      }
      rows.push({
        element,
        treatment: { kind: 'cut', why: element.kind === 'drain' ? 'drain lands at the source only' : 'not landed at this end' },
      });
      continue;
    }
    rows.push({ element, treatment: { kind: 'cut', why: 'not used' } });
  }
  if (massRow !== undefined) rows.push(massRow);
  return {
    segment: segmentId,
    end,
    def: wire.id,
    stock: stripMakerSuffix(wire.label, wire.manufacturer),
    ...(segment?.role === undefined ? {} : { role: segment.role }),
    ...(segment?.lengthMm === undefined ? {} : { lengthMm: segment.lengthMm }),
    bonded,
    rows,
  };
}

/**
 * The other runs' conductors this element end is jointed to (`w2 Red`, or `w2 + w3 Screen`),
 * when it is spliced onto them rather than landed on a part.
 */
function spliceOf(design: CableDesign, db: Db, segmentId: string, path: string, end: EndSide): string | undefined {
  // the other runs by conductor name: `w2 + w3 Spiral shield`
  const byName = new Map<string, string[]>();
  for (const joint of design.joints) {
    for (const [near, far] of [
      [joint.a, joint.b],
      [joint.b, joint.a],
    ] as const) {
      if (near.instance !== segmentId || near.terminal !== path || near.end !== end) continue;
      const other = design.instances.segments.find((s) => s.id === far.instance);
      if (other === undefined || far.instance === segmentId) continue;
      const wire = findWire(db, other.def);
      const name = wire === undefined ? far.terminal : (stockElements(wire).find((e) => e.path === far.terminal)?.name ?? far.terminal);
      const runs = byName.get(name) ?? [];
      if (!runs.includes(far.instance)) runs.push(far.instance);
      byName.set(name, runs);
    }
  }
  return byName.size === 0 ? undefined : [...byName].map(([name, runs]) => `${runs.join(' + ')} ${name}`).join(', ');
}

/** A terminal in words: `j1 pin 16`, `u2 R`. */
function terminalText(design: CableDesign, db: Db, ref: TerminalRef): string {
  const kind = instanceKind(design, ref.instance);
  if (kind === 'connector') return `${ref.instance} pin ${ref.terminal}`;
  if (kind === 'component') {
    const def = findComponent(db, defOf(design, ref.instance));
    return `${ref.instance}${def?.value === undefined ? '' : ` ${def.value}`}`;
  }
  return `${ref.instance} ${ref.terminal}${ref.pad === undefined ? '' : ` (${ref.pad})`}`;
}

/**
 * Non-wire joints at an end that the bench makes by hand: connector pin to
 * pin (the DB-23 ground bridge), a hand-fitted part's legs. A connector's pin
 * soldering onto its own board's footprint is the board's mating, not a bridge.
 */
function bridgesAt(design: CableDesign, db: Db, side: string, sides: ReadonlyMap<string, string>, sideOf: (instance: string) => string): Bridge[] {
  const out: Bridge[] = [];
  const components = new Map<string, TerminalRef[]>();
  for (const joint of design.joints) {
    const ka = instanceKind(design, joint.a.instance);
    const kb = instanceKind(design, joint.b.instance);
    if (ka === 'segment' || kb === 'segment') continue;
    const at = sides.get(joint.a.instance) ?? sides.get(joint.b.instance) ?? sideOf(joint.a.instance);
    if (at !== side) continue;
    if (ka === 'component' || kb === 'component') {
      const [part, other] = ka === 'component' ? [joint.a, joint.b] : [joint.b, joint.a];
      components.set(part.instance, [...(components.get(part.instance) ?? []), other]);
      continue;
    }
    // a connector onto its board's footprint: the board's own mating
    const boardMate =
      (ka === 'connector' && kb === 'pcba' && joint.b.terminal.includes('.')) ||
      (kb === 'connector' && ka === 'pcba' && joint.a.terminal.includes('.'));
    if (boardMate) continue;
    // a connector shell's legs through its board's GND pads: also the mating
    const shellMate = (ka === 'connector' && kb === 'pcba' && joint.a.terminal === 'shell') || (kb === 'connector' && ka === 'pcba' && joint.b.terminal === 'shell');
    if (shellMate) continue;
    out.push({
      from: terminalText(design, db, joint.a),
      to: terminalText(design, db, joint.b),
      ...(joint.note === undefined ? {} : { note: joint.note }),
    });
  }
  // each pin bond is one line: the pins in common, not a wiring order
  for (const ref of pinBondsOf(design)) {
    if (sideOf(ref.instance) !== side || !Array.isArray(ref.bond.pins)) continue;
    const pins = sortPins(ref.bond.pins);
    out.push({
      from: ref.instance,
      to: pins.join(', '),
      bond: { instance: ref.instance, pins, ...(ref.bond.label === undefined ? {} : { label: ref.bond.label }) },
      ...(ref.bond.note === undefined ? {} : { note: ref.bond.note }),
    });
  }
  for (const [instance, legs] of components) {
    const def = findComponent(db, defOf(design, instance));
    const [a, b] = legs;
    out.push({
      from: a === undefined ? '' : terminalText(design, db, a),
      to: b === undefined ? '' : terminalText(design, db, b),
      part: `${instance}${def?.value === undefined ? '' : ` ${def.value}`}`,
      ...(design.instances.components.find((c) => c.id === instance)?.note === undefined
        ? {}
        : { note: design.instances.components.find((c) => c.id === instance)?.note as string }),
    });
  }
  return out;
}

/** "Bond together (GND): 4, 5, 9, 13 — method at the builder's discretion", with the connector when the end has several. */
export function bondLine(b: Bridge): string {
  const bond = b.bond;
  if (bond === undefined) return `${b.from} ↔ ${b.to}`;
  const label = bond.label === undefined || bond.label.trim() === '' ? '' : ` (${bond.label})`;
  return `Bond together${label} on ${bond.instance}: ${bond.pins.join(', ')} — method at the builder's discretion`;
}

/** "Remove pins 6, 7, 10 from j1 before soldering" — one connector's pulled contacts. */
export function removedPinsLine(r: { instance: string; prefix?: string; pins: readonly string[] }): string {
  return `${removedPinsText(r.pins)} from ${r.prefix === undefined ? r.instance : `${r.instance} ${r.prefix}`} before soldering`;
}

/** Stable key for a landing (for tests and markers). */
export function landingKey(landing: Landing): string {
  return `${landing.segment}@${landing.segEnd}:${landing.element.kind === 'pigtail' ? `pigtail:${landing.element.id}` : landing.element.path}→${terminalKey({ instance: landing.target.instance, terminal: landing.target.terminal })}`;
}
