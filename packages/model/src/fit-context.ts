/**
 * Fit context (`docs/fit-context.md`): a read-only snapshot of everything one part has to fit —
 * a breakout's mold, the shell at a cable end — taken from a saved revision of a design.
 *
 * A CAD system designs the part against it and publishes the part back with the
 * context's `sha256` (`docs/cad-publish.md`, `fitContext`); the hub binds the part to the slot and
 * calls it **stale** when the design's context no longer hashes the same.
 *
 * Pure: the host resolves 3D models (`FitModelResolver`) and hashes the canonical JSON
 * (`fitContextCanonical`); nothing here reads a clock, a file or the network. Facts the hub does
 * not hold are `null` (a stock's bend radius or lay pitch when not recorded, a connector's mating face
 * and envelope when not recorded; how a cable leaves a part, a CAD design choice), never guessed.
 */

import { breakoutEndOf, breakoutEntryPaths, segmentElectricalPaths } from './breakouts.ts';
import {
  findMechanical,
  findWire,
  type BreakoutInstance,
  type CableDesign,
  type Db,
  type GroupElement,
  type Joint,
  type MechanicalInstance,
  type SegmentInstance,
  type TerminalRef,
  type WireBondedSet,
  type WireLayOrder,
  type WireProfile,
} from './model.ts';
import type { MassPerLengthBasis } from './mass.ts';
import type { ParametricSpec } from './parametric.ts';
import type { WireBendRadius, WireLayPitch } from './stock-facts.ts';
import type { ConnectorEnvelope, ConnectorMating } from './connector-geometry.ts';
import { requiredProcesses } from './processes.ts';
import { terminalKey } from './validate.ts';
import { stableJson } from './versions.ts';

export const FIT_CONTEXT_SCHEMA = 'wirehub.fit-context/1';

/** The slots a part can be made for. */
export const FIT_TARGET_KINDS = ['breakout', 'end', 'shell'] as const;
export type FitTargetKind = (typeof FIT_TARGET_KINDS)[number];

/**
 * A slot of a design: `breakout:<breakout id>` (its mold), `end:<segment id>@<a|b>` (the shell at
 * a cable end: around the connectors that end lands on) or `shell:<mechanical instance id>` (a
 * shell or other part already on the design, and what it is attached to).
 */
export interface FitTarget {
  kind: FitTargetKind;
  /** `bk1`, `w1@b`, `m2` */
  id: string;
}

const ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;

/** `breakout:bk1` → `{ kind: 'breakout', id: 'bk1' }`; `undefined` when it is not a target. */
export function parseFitTarget(text: unknown): FitTarget | undefined {
  if (typeof text !== 'string' || text.length > 200) return undefined;
  const colon = text.indexOf(':');
  if (colon < 0) return undefined;
  const kind = text.slice(0, colon);
  const id = text.slice(colon + 1);
  if (!(FIT_TARGET_KINDS as readonly string[]).includes(kind)) return undefined;
  if (kind === 'end') {
    const m = /^(.+)@(a|b)$/.exec(id);
    return m !== null && ID.test(m[1]!) ? { kind, id } : undefined;
  }
  return ID.test(id) ? { kind: kind as FitTargetKind, id } : undefined;
}

export function fitTargetText(target: FitTarget): string {
  return `${target.kind}:${target.id}`;
}

/** A 3D model the context points at, by content: the host fills it from its model links. */
export interface FitModel {
  /** where the viewable model is served (`/api/assets/<asset>`), relative to `hub`; null for a model drawn from its dimensions */
  url: string | null;
  /** the model's id in the hub (`GET /api/assets/:asset`) */
  asset: string;
  /**
   * the sha256 of the bytes `url` returns: an uploaded model's id, or (a model the hub builds from
   * source files) the sha256 of the built bytes; null only while such a model is not built yet, and
   * for a parametric model
   */
  sha256: string | null;
  /** `glb` (every stored model), or `parametric` (drawn from `parametric`) */
  format: 'glb' | 'parametric';
  /** how the model was made (`uploaded`, `vendor`, `kicad-board` …) */
  sourceKind: string;
  /** the model's exact source file when the hub keeps it (a published STEP, an uploaded STL) */
  source?: { url: string; sha256: string; format: string };
  parametric?: ParametricSpec;
}

/** The model of a library record, or null when it has none. */
export type FitModelResolver = (collection: 'connectors' | 'components' | 'pcbas' | 'mechanicals' | 'wires', id: string) => FitModel | null;

export interface FitPart {
  /** the instance on the design */
  instance: string;
  /** what kind of instance it is */
  kind: 'connector' | 'component' | 'pcba' | 'mechanical' | 'subassembly';
  /** the library record it places */
  def: string;
  label: string;
  partNumber: string | null;
  revision: string | null;
  model: FitModel | null;
}

export interface FitStock {
  id: string;
  label: string;
  partNumber: string | null;
  /** Ø over the jacket; for a non-round stock the larger dimension (`profile`) */
  odMm: number | null;
  profile: WireProfile | null;
  /** the smallest static bend radius, mm (`bendRadius.staticMm`); null when the stock has none */
  minBendRadiusMm: number | null;
  /** the stock's bend radius as recorded (static, dynamic, `rated` or `default`, src), or null */
  bendRadius: WireBendRadius | null;
  layOrder: WireLayOrder | null;
  /** the twist pitch of the lay-up (length, hand, src), or null */
  layPitch: WireLayPitch | null;
  structure: GroupElement;
  bonded: WireBondedSet[] | null;
  colourCode: string | null;
  jacketMarking: { text: string; method: 'printed' | 'pressed' | null; spacingMm: number | null } | null;
  /** grams per metre; `basis: 'lower-bound'` is a floor, read as `≥ gPerM` (null basis: not said) */
  massPerLength: { gPerM: number; basis: MassPerLengthBasis | null } | null;
  model: FitModel | null;
}

export interface FitEnd {
  segment: string;
  end: 'a' | 'b';
  /** the stock (`stocks[].id`) */
  stock: string;
  /** `trunk` / `leg` of a breakout; `end` at a connector or board */
  role: 'trunk' | 'leg' | 'end';
  /** the segment's own role on the design (`stem`), or null */
  segmentRole: string | null;
  lengthMm: number | null;
  /** the elements this run carries when not the whole stock (`SegmentInstance.scope`), else null */
  scope: string[] | null;
  /** how the cable leaves the part: a design parameter of the CAD system, not a hub fact (always null) */
  exit: null;
}

export interface FitConductor {
  /** `<segment>@<a|b>`: the end (`ends[]`) it belongs to */
  end: string;
  /** the element path (a group stands for its conductors and screens), or a pigtail terminal `pigtail:<id>` */
  path: string;
  /** `through` / `terminated` / `nc` as the design states it; null where the design says nothing */
  fate: 'through' | 'terminated' | 'nc' | null;
  /** `through`: the leg end it continues on (`w2@a`) */
  leg?: string;
  /** `nc`: why */
  reason?: string;
  /** the terminals it is soldered to at this end (`terminalKey`: `j1:3`, `w2:red@a`), sorted; absent when none */
  to?: string[];
}

export interface FitConnector extends FitPart {
  kind: 'connector';
  family: string | null;
  gender: string | null;
  body: string | null;
  /** the instance's role on the design (`supply terminal block`), or null */
  role: string | null;
  /** which face of the connector's model mates and the clearance it needs (`ConnectorDefinition.mating`); null when not recorded */
  mating: ConnectorMating | null;
  /** the body's extent and the backshell zone, in the connector model's frame (`ConnectorDefinition.envelope`); null when not recorded */
  envelope: ConnectorEnvelope | null;
}

export interface FitContextDesign {
  id: string;
  label: string;
  /** the saved revision the context is taken from */
  revision: number;
  savedAt: string;
}

export interface FitContextBody {
  schema: typeof FIT_CONTEXT_SCHEMA;
  /** the hub's public address (`WIREHUB_PUBLIC_URL`), or null when it has none */
  hub: string | null;
  design: FitContextDesign;
  target: {
    kind: FitTargetKind;
    id: string;
    role: string | null;
    note: string | null;
    /** the part the slot holds in this revision (its model is left out: publishing it must not change the context) */
    currentPart: Omit<FitPart, 'model'> | null;
  };
  stocks: FitStock[];
  ends: FitEnd[];
  conductors: FitConductor[];
  housed: FitPart[];
  connectors: FitConnector[];
  /** the required processes of the revision, by id */
  processes: string[];
  /** the design's notes */
  notes: string[];
}

/** The context as served: the body and `sha256`, the hex sha256 of `fitContextCanonical(body)`. */
export interface FitContext extends FitContextBody {
  sha256: string;
}

/** Why a target cannot give a context. */
export class FitTargetMissing extends Error {
  readonly state: 'missing' | 'incomplete';

  constructor(message: string, state: 'missing' | 'incomplete' = 'missing') {
    super(message);
    this.state = state;
  }
}

/**
 * The sections the `sha256` covers: what a part fits against. The design, its revision and save
 * time, the hub's address and the notes are in the body but not in the hash, so a new saved
 * revision that changes none of these facts leaves a bound part current.
 */
export const FIT_CONTEXT_HASHED = ['target', 'stocks', 'ends', 'conductors', 'housed', 'connectors', 'processes'] as const;
export type FitContextSection = (typeof FIT_CONTEXT_HASHED)[number];

/**
 * The canonical JSON the `sha256` is taken over: the hashed sections of the context
 * (`FIT_CONTEXT_HASHED`) as one object, object keys in code-point order, no whitespace
 * (`stableJson`), UTF-8. Everything else in the body (`schema`, `hub`, `design`, `notes`, `sha256`)
 * is left out.
 */
export function fitContextCanonical(context: FitContextBody | FitContext): string {
  return stableJson(Object.fromEntries(FIT_CONTEXT_HASHED.map((s) => [s, context[s]])));
}

/** The hashed sections of two contexts that differ (what a stale part has to look at). */
export function fitContextChanges(before: FitContextBody, after: FitContextBody): FitContextSection[] {
  return FIT_CONTEXT_HASHED.filter((s) => stableJson(before[s]) !== stableJson(after[s]));
}

const endKey = (segment: string, end: 'a' | 'b'): string => `${segment}@${end}`;
const nul = <T>(v: T | undefined): T | null => (v === undefined ? null : v);

/**
 * The fit context body of `target` on `design` (a saved revision's design, `db` its frozen
 * definitions over the live library). Throws `FitTargetMissing` when the design has no such slot.
 */
export function buildFitContext(
  design: CableDesign,
  db: Db,
  target: FitTarget,
  facts: { revision: number; savedAt: string; hub: string | null; modelOf: FitModelResolver },
): FitContextBody {
  const { modelOf } = facts;
  const segments = new Map(design.instances.segments.map((s) => [s.id, s]));
  const mechanicals = design.instances.mechanical ?? [];

  const partOf = (instance: string): FitPart | undefined => {
    const c = design.instances.connectors.find((i) => i.id === instance);
    if (c !== undefined) {
      const def = db.connectors.find((d) => d.id === c.def);
      return { instance, kind: 'connector', def: c.def, label: def?.label ?? c.def, partNumber: nul(def?.partNumber), revision: null, model: modelOf('connectors', c.def) };
    }
    const k = design.instances.components.find((i) => i.id === instance);
    if (k !== undefined) {
      const def = db.components.find((d) => d.id === k.def);
      return { instance, kind: 'component', def: k.def, label: def?.label ?? k.def, partNumber: nul(def?.partNumber), revision: null, model: modelOf('components', k.def) };
    }
    const p = design.instances.pcbas.find((i) => i.id === instance);
    if (p !== undefined) {
      const def = db.pcbas.find((d) => d.id === p.def);
      return { instance, kind: 'pcba', def: p.def, label: def?.label ?? p.def, partNumber: nul(def?.partNumber), revision: nul(def?.revision), model: modelOf('pcbas', p.def) };
    }
    const m = mechanicals.find((i) => i.id === instance);
    if (m !== undefined) {
      const def = findMechanical(db, m.def);
      return { instance, kind: 'mechanical', def: m.def, label: def?.label ?? m.def, partNumber: nul(def?.partNumber), revision: nul(def?.revision), model: modelOf('mechanicals', m.def) };
    }
    const s = (design.instances.subassemblies ?? []).find((i) => i.id === instance);
    if (s !== undefined) return { instance, kind: 'subassembly', def: s.def, label: s.label ?? s.def, partNumber: null, revision: s.rev === undefined ? null : String(s.rev), model: null };
    return undefined;
  };
  const connectorOf = (part: FitPart): FitConnector => {
    const inst = design.instances.connectors.find((i) => i.id === part.instance);
    const def = db.connectors.find((d) => d.id === part.def);
    return { ...part, kind: 'connector', family: nul(def?.family), gender: nul(def?.gender), body: nul(def?.body), role: nul(inst?.role), mating: def?.mating === undefined ? null : structuredClone(def.mating), envelope: def?.envelope === undefined ? null : structuredClone(def.envelope) };
  };
  const withoutModel = (part: FitPart): Omit<FitPart, 'model'> => {
    const { model: _model, ...rest } = part;
    return rest;
  };

  // the joints at one segment end, by the segment's terminal there
  const landings = (segment: string, end: 'a' | 'b'): Map<string, string[]> => {
    const out = new Map<string, string[]>();
    const add = (mine: TerminalRef, other: TerminalRef): void => {
      if (mine.instance !== segment || mine.end !== end) return;
      out.set(mine.terminal, [...(out.get(mine.terminal) ?? []), terminalKey(other)]);
    };
    for (const joint of design.joints as Joint[]) {
      add(joint.a, joint.b);
      add(joint.b, joint.a);
    }
    for (const [k, v] of out) out.set(k, [...new Set(v)].sort());
    return out;
  };

  const ends: FitEnd[] = [];
  const endOf = (segment: string, end: 'a' | 'b', role: FitEnd['role']): void => {
    if (ends.some((e) => e.segment === segment && e.end === end)) return;
    const s = segments.get(segment);
    if (s === undefined) throw new FitTargetMissing(`segment '${segment}' is not on the design`, 'incomplete');
    ends.push({ segment, end, stock: s.def, role, segmentRole: nul(s.role), lengthMm: nul(s.lengthMm), scope: s.scope === undefined ? null : [...s.scope], exit: null });
  };

  const conductors: FitConductor[] = [];
  const housed: FitPart[] = [];
  const connectors: FitConnector[] = [];
  let role: string | null = null;
  let note: string | null = null;
  let current: FitPart | undefined;

  /** Every element and pigtail of a segment end, with what it lands on (a cable end at a connector or board). */
  const endConductors = (segment: SegmentInstance, end: 'a' | 'b'): void => {
    const wire = findWire(db, segment.def);
    const landed = landings(segment.id, end);
    const paths = wire === undefined ? [] : segmentElectricalPaths(wire, segment);
    const pigtails = (segment.pigtails ?? []).filter((p) => p.end === end).map((p) => `pigtail:${p.id}`);
    for (const path of [...paths, ...pigtails]) {
      const to = landed.get(path);
      conductors.push({ end: endKey(segment.id, end), path, fate: to === undefined ? null : 'terminated', ...(to === undefined ? {} : { to }) });
    }
  };

  /** The instances (not segments) a set of segment ends is soldered to. */
  const anchorsOf = (list: readonly { segment: string; end: 'a' | 'b' }[]): string[] => {
    const out = new Set<string>();
    for (const joint of design.joints) {
      for (const [mine, other] of [[joint.a, joint.b], [joint.b, joint.a]] as const) {
        if (list.some((e) => e.segment === mine.instance && e.end === mine.end) && !segments.has(other.instance)) out.add(other.instance);
      }
    }
    return [...out].sort();
  };
  /** The segment ends soldered to any of `anchors`. */
  const endsAt = (anchors: readonly string[]): { segment: string; end: 'a' | 'b' }[] => {
    const out: { segment: string; end: 'a' | 'b' }[] = [];
    for (const joint of design.joints) {
      for (const [mine, other] of [[joint.a, joint.b], [joint.b, joint.a]] as const) {
        if (anchors.includes(other.instance) && segments.has(mine.instance) && mine.end !== undefined && !out.some((e) => e.segment === mine.instance && e.end === mine.end)) {
          out.push({ segment: mine.instance, end: mine.end });
        }
      }
    }
    return out.sort((x, y) => (endKey(x.segment, x.end) < endKey(y.segment, y.end) ? -1 : 1));
  };
  /** Anchors split into connectors and housed parts, and the ends at them. */
  const atAnchors = (anchors: readonly string[], first?: { segment: string; end: 'a' | 'b' }): void => {
    for (const id of anchors) {
      const part = partOf(id);
      if (part === undefined) continue;
      if (part.kind === 'connector') connectors.push(connectorOf(part));
      else if (part.kind !== 'mechanical') housed.push(part);
    }
    const list = endsAt(anchors);
    if (first !== undefined && !list.some((e) => e.segment === first.segment && e.end === first.end)) list.unshift(first);
    for (const e of list) {
      endOf(e.segment, e.end, 'end');
      endConductors(segments.get(e.segment)!, e.end);
    }
  };

  if (target.kind === 'breakout') {
    const breakout: BreakoutInstance | undefined = (design.instances.breakouts ?? []).find((b) => b.id === target.id);
    if (breakout === undefined) throw new FitTargetMissing(`'${design.id}' has no breakout '${target.id}'`);
    role = nul(breakout.role);
    note = nul(breakout.note);
    if (breakout.mould !== undefined) current = partOf(breakout.mould);
    endOf(breakout.trunk.segment, breakout.trunk.end, 'trunk');
    for (const leg of breakout.legs) endOf(leg.segment, leg.end, 'leg');
    for (const entry of breakout.conductors) {
      const end = breakoutEndOf(breakout, entry.segment);
      if (end === undefined) continue;
      const wire = findWire(db, segments.get(entry.segment)?.def ?? '');
      const landed = landings(entry.segment, end);
      const paths = wire === undefined ? [entry.path] : breakoutEntryPaths(wire, entry);
      const to = [...new Set(paths.flatMap((p) => landed.get(p) ?? []))].sort();
      const legEnd = entry.leg === undefined ? undefined : breakoutEndOf(breakout, entry.leg);
      conductors.push({
        end: endKey(entry.segment, end),
        path: entry.path,
        fate: entry.fate,
        ...(entry.leg === undefined ? {} : { leg: legEnd === undefined ? entry.leg : endKey(entry.leg, legEnd) }),
        ...(entry.reason === undefined ? {} : { reason: entry.reason }),
        ...(to.length === 0 ? {} : { to }),
      });
    }
    for (const id of breakout.housed ?? []) {
      const part = partOf(id);
      if (part !== undefined) housed.push(part);
    }
  } else if (target.kind === 'end') {
    const m = /^(.+)@(a|b)$/.exec(target.id)!;
    const segment = segments.get(m[1]!);
    if (segment === undefined) throw new FitTargetMissing(`'${design.id}' has no segment '${m[1]}'`);
    const end = m[2] as 'a' | 'b';
    role = nul(segment.role);
    const anchors = anchorsOf([{ segment: segment.id, end }]);
    // the shell already around one of those connectors
    current = mechanicals
      .filter((i) => i.attachedTo !== undefined && anchors.includes(i.attachedTo) && findMechanical(db, i.def)?.kind === 'shell')
      .map((i) => partOf(i.id)!)
      .sort((x, y) => (x.instance < y.instance ? -1 : 1))[0];
    atAnchors(anchors, { segment: segment.id, end });
  } else {
    const shell: MechanicalInstance | undefined = mechanicals.find((i) => i.id === target.id);
    if (shell === undefined) throw new FitTargetMissing(`'${design.id}' has no part '${target.id}' (a mechanical instance)`);
    note = nul(shell.note);
    current = partOf(shell.id);
    atAnchors(shell.attachedTo === undefined ? [] : [shell.attachedTo]);
  }

  const stockIds = [...new Set(ends.map((e) => e.stock))].sort();
  const stocks: FitStock[] = stockIds.map((id) => {
    const w = findWire(db, id);
    if (w === undefined) throw new FitTargetMissing(`stock '${id}' is not in the library`, 'incomplete');
    return {
      id,
      label: w.label,
      partNumber: nul(w.partNumber),
      odMm: nul(w.odMm),
      profile: nul(w.profile),
      minBendRadiusMm: w.bendRadius === undefined ? null : w.bendRadius.staticMm,
      bendRadius: w.bendRadius === undefined ? null : { ...w.bendRadius },
      layOrder: nul(w.layOrder),
      layPitch: w.layPitch === undefined ? null : { ...w.layPitch },
      structure: w.structure,
      bonded: nul(w.bonded),
      colourCode: nul(w.colourCode),
      jacketMarking: w.jacketMarking === undefined ? null : { text: w.jacketMarking.text, method: nul(w.jacketMarking.method), spacingMm: nul(w.jacketMarking.spacingMm) },
      massPerLength: w.massPerLength === undefined ? null : { gPerM: w.massPerLength.gPerM, basis: nul(w.massPerLength.basis) },
      model: modelOf('wires', id),
    };
  });

  const byInstance = <T extends { instance: string }>(list: T[]): T[] => {
    const seen = new Set<string>();
    return list.filter((p) => (seen.has(p.instance) ? false : (seen.add(p.instance), true))).sort((x, y) => (x.instance < y.instance ? -1 : x.instance > y.instance ? 1 : 0));
  };

  return {
    schema: FIT_CONTEXT_SCHEMA,
    hub: facts.hub,
    design: { id: design.id, label: design.label, revision: facts.revision, savedAt: facts.savedAt },
    target: { kind: target.kind, id: target.id, role, note, currentPart: current === undefined ? null : withoutModel(current) },
    stocks,
    ends,
    conductors,
    housed: byInstance(housed),
    connectors: byInstance(connectors),
    processes: requiredProcesses(design, db).processes.map((p) => p.id),
    notes: [...(design.notes ?? [])],
  };
}
