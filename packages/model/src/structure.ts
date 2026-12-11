/**
 * Structure (`specs/item-backbone.md` §5): one generic structure line — parent → child item with a
 * quantity in a unit of measure, reference designators and alternates — that designs, kits, boards
 * and devices emit, and the views over it: the indented multi-level BOM (`explode`) and the
 * comparison of two structures (`compareStructure`).
 *
 * A design's lines come from `foldParts`, the same fold the BOM document prints (`deriveBom` in
 * `@wirehub/docs` formats its lines from it), so the structure and the BOM cannot disagree about
 * what a cable consumes. A stock line is a length of stock (`qty` in metres), not a number of
 * pieces.
 *
 * Pure: no IO.
 */

import { passThroughRuns } from './breakouts.ts';
import { integratedConnectorDuplicates } from './connector-mounting.ts';
import { cavityRows } from './crimp.ts';
import type { DeviceProfile } from './devices.ts';
import { authoredLines } from './authored-structure.ts';
import type { GenericItem } from './generic-items.ts';
import type { ItemRef } from './items.ts';
import type { KitDefinition } from './kits.ts';
import { isLooseStock, looseTotals } from './loose.ts';
import { findMechanical, findPcba, findWire, fittedSeparately, type CableDesign, type Db, type PcbaDefinition } from './model.ts';
import { convertQty, uomDimension, type Uom } from './uom.ts';

/* ------------------------------------------------------------------ *
 * The fold of a design's parts
 * ------------------------------------------------------------------ */

/** What a line of a design's BOM is, in print order (`BOM_CATEGORY_ORDER` in `@wirehub/docs`). */
export type PartCategory = 'wire' | 'subassembly' | 'assembly' | 'pcba' | 'connector' | 'termination' | 'shell' | 'hardware' | 'component';

/** The library list a folded part's definition lives in. */
export type PartList = 'connectors' | 'wires' | 'components' | 'pcbas' | 'mechanicals' | 'designs';

/** One line of the fold: the instances of one definition that are bought as one line. */
export interface PartFold {
  /** deterministic identity of the fold (`connector|de9-male|source plug`); stable across runs */
  key: string;
  category: PartCategory;
  list: PartList;
  /** the definition id (a sub-assembly: the placed design) */
  def: string;
  /**
   * the instances that made the line, in the order the fold met them; a contact, seal or plug
   * line names its cavities (`j2:1`), a board connector fitted separately the board occurrences
   */
  instances: string[];
  /** `instances` plus what rides on the line (a trunk's pass-through runs, the parts inside a supplied end), sorted */
  provenance: string[];
  /** pieces: one per instance, a mechanical instance's own `qty`, one per trunk cut */
  pieces: number;
  /** a wire line: the length each piece is cut to (its longest pass-through run included) */
  cutMm?: number;
  /** a sub-assembly line: the revision it places (absent: the working copy) */
  rev?: number;
  /**
   * A line of a loose bundle (`loose.ts`): one wire, or the covering, pulled for it. One piece
   * whose `cutMm` is the sum of every cut from that stock; `instances` are the segments the cuts
   * run along. `def` is the stock bought, or the bundle itself when it names none for `element`.
   */
  loose?: { kind: 'wire' | 'covering'; bundle: string; element: string; cuts: number; named: boolean };
}

/** An instance whose part is on no line of its own: it is delivered inside another line. */
export interface InsideUse {
  list: PartList;
  def: string;
  /** the instance (a cavity part: `j2:1`) */
  instance: string;
  /** the fold it is delivered inside (a supplied end, the board it is soldered to, a trunk's cut) */
  within?: string;
}

export interface PartsFold {
  folds: PartFold[];
  inside: InsideUse[];
}

/** An end the contract manufacturer supplies terminated (`suppliedEnds` in `@wirehub/docs`). */
export interface SuppliedCover {
  instance: string;
  covers: ReadonlySet<string>;
}

export interface FoldOptions {
  /** the supplied ends of the design; absent: none (the BOM and the structure pass `suppliedEnds`) */
  supplied?: readonly SuppliedCover[];
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Every physical part a design consumes, folded into lines: four connector instances of one
 * definition with one role are one line of four. Lines are in fold order (the BOM sorts them for
 * print). Parts that ride inside another line (a supplied end's contents, a connector that is a
 * board's own) are listed in `inside`, so "where used" still finds them.
 */
export function foldParts(design: CableDesign, db: Db, options: FoldOptions = {}): PartsFold {
  const folds = new Map<string, PartFold>();
  const add = (key: string, base: Omit<PartFold, 'key' | 'instances' | 'provenance' | 'pieces'>, instance: string, rides: readonly string[] = [], pieces?: number): void => {
    let fold = folds.get(key);
    if (fold === undefined) folds.set(key, (fold = { key, ...base, instances: [], provenance: [], pieces: 0 }));
    fold.instances.push(instance);
    fold.provenance.push(instance, ...rides);
    if (pieces !== undefined) fold.pieces += pieces;
  };
  const explicitPieces = new Set<string>();

  const runs = passThroughRuns(design, db);
  const runIds = new Set(runs.map((r) => r.segment));
  const supplied = options.supplied ?? [];
  const covered = new Set(supplied.flatMap((s) => [...s.covers]));

  /* --- wire stock: a run through a breakout is cut with its trunk --- */
  for (const instance of design.instances.segments) {
    if (runIds.has(instance.id) || covered.has(instance.id)) continue;
    // a loose bundle is no part: its wires and its covering are the lines (below)
    if (isLooseStock(findWire(db, instance.def))) continue;
    const own = runs.filter((r) => r.trunk === instance.id);
    let cutMm = instance.lengthMm;
    // the longest run out of the breakout is cut with the trunk (a run of unknown length leaves the cut as recorded)
    const lengths = own.map((r) => r.lengthMm);
    if (own.length > 0 && cutMm !== undefined && lengths.every((l): l is number => l !== undefined)) cutMm += Math.max(...lengths);
    const role = instance.role ?? 'wire run';
    const key = `wire|${instance.def}|${role}|${cutMm ?? 'unspecified'}`;
    add(key, { category: 'wire', list: 'wires', def: instance.def, ...(cutMm === undefined ? {} : { cutMm }) }, instance.id, own.map((r) => r.segment), 1);
    explicitPieces.add(key);
  }

  /* --- loose bundles: each wire and the covering, by total length --- */
  for (const total of looseTotals(design, db, covered)) {
    const key = total.stock === undefined ? `wire|${total.bundle}|loose|${total.element}` : `wire|${total.stock}|loose`;
    const [first, ...rest] = total.segments;
    add(
      key,
      {
        category: 'wire',
        list: 'wires',
        def: total.stock ?? total.bundle,
        ...(total.lengthMm === undefined ? {} : { cutMm: total.lengthMm }),
        loose: { kind: total.kind, bundle: total.bundle, element: total.element, cuts: total.cuts.length, named: total.stock !== undefined },
      },
      first as string,
      [],
      1,
    );
    const fold = folds.get(key) as PartFold;
    fold.instances.push(...rest);
    fold.provenance.push(...rest);
    explicitPieces.add(key);
  }

  /* --- boards, and the board connectors fitted separately -------- */
  const duplicates = integratedConnectorDuplicates(db, design);
  const separatelyFitted = (board: string, connectorDef: string): boolean => {
    const def = design.instances.pcbas.find((i) => i.id === board)?.def;
    const pcba = def === undefined ? undefined : findPcba(db, def);
    return (pcba?.integratedConnectors ?? []).some((entry) => entry.connectorDefId === connectorDef && fittedSeparately(entry));
  };
  const defOfConnector = new Map(design.instances.connectors.map((c) => [c.id, c.def] as const));
  const onBoard = new Map([...duplicates].filter(([connector, board]) => !separatelyFitted(board, defOfConnector.get(connector) ?? '')));
  const standIns = [...duplicates].filter(([connector]) => !onBoard.has(connector));
  for (const instance of design.instances.pcbas) {
    if (covered.has(instance.id)) continue;
    add(`pcba|${instance.def}`, { category: 'pcba', list: 'pcbas', def: instance.def }, instance.id);
    const pcba = findPcba(db, instance.def);
    for (const entry of (pcba?.integratedConnectors ?? []).filter(fittedSeparately)) {
      if (standIns.some(([connector, board]) => board === instance.id && defOfConnector.get(connector) === entry.connectorDefId)) continue;
      add(`connector|${entry.connectorDefId}|fitted to ${instance.def}`, { category: 'connector', list: 'connectors', def: entry.connectorDefId }, instance.id);
    }
  }

  /* --- connectors ------------------------------------------------- */
  for (const instance of design.instances.connectors) {
    if (covered.has(instance.id) || onBoard.has(instance.id)) continue;
    add(`connector|${instance.def}|${instance.role ?? 'unspecified'}`, { category: 'connector', list: 'connectors', def: instance.def }, instance.id);
  }

  /* --- crimp contacts, seals and plugs, counted per cavity (a tool is not consumed) --- */
  for (const instance of design.instances.connectors) {
    if (covered.has(instance.id) || onBoard.has(instance.id)) continue;
    const role = instance.role ?? 'unspecified';
    for (const row of cavityRows(design, db, instance.id)) {
      for (const part of [row.contact, row.seal, row.plug]) {
        if (part === undefined) continue;
        add(`termination|${part.id}|${role}`, { category: 'termination', list: 'mechanicals', def: part.id }, `${instance.id}:${row.pin}`);
      }
    }
  }

  /* --- discrete components ---------------------------------------- */
  for (const instance of design.instances.components) {
    if (covered.has(instance.id)) continue;
    add(`component|${instance.def}|${instance.location ?? 'inline'}`, { category: 'component', list: 'components', def: instance.def }, instance.id);
  }

  /* --- mechanical: shells, hardware, and the supplied ends -------- */
  for (const instance of design.instances.mechanical ?? []) {
    if (covered.has(instance.id)) continue;
    const bought = supplied.find((s) => s.instance === instance.id);
    const category: PartCategory = bought !== undefined ? 'assembly' : findMechanical(db, instance.def)?.kind === 'shell' ? 'shell' : 'hardware';
    const key = `mechanical|${instance.def}|${instance.attachedTo ?? 'unspecified'}`;
    add(key, { category, list: 'mechanicals', def: instance.def }, instance.id, bought === undefined ? [] : [...bought.covers].sort(compare), instance.qty);
    explicitPieces.add(key);
  }

  /* --- sub-assemblies: one line each, by the placed design -------- */
  for (const instance of design.instances.subassemblies ?? []) {
    const rev = instance.rev;
    add(
      `subassembly|${instance.def}|${rev ?? 'working'}|${instance.role ?? 'sub-assembly'}`,
      { category: 'subassembly', list: 'designs', def: instance.def, ...(rev === undefined ? {} : { rev }) },
      instance.id,
    );
  }

  const out = [...folds.values()].map((fold) => {
    const provenance = [...fold.provenance].sort(compare);
    return { ...fold, provenance, pieces: explicitPieces.has(fold.key) ? fold.pieces : provenance.length };
  });

  /* --- what rides inside a line ----------------------------------- */
  const hostOf = new Map<string, string>();
  for (const fold of out) for (const id of fold.provenance) if (!hostOf.has(id)) hostOf.set(id, fold.key);
  const primary = new Set(out.flatMap((f) => (f.category === 'connector' && f.key.includes('|fitted to ') ? [] : f.instances)));
  const inside: InsideUse[] = [];
  const within = (id: string): string | undefined => {
    const board = onBoard.get(id);
    if (board !== undefined) {
      const def = design.instances.pcbas.find((p) => p.id === board)?.def;
      if (def !== undefined && folds.has(`pcba|${def}`)) return `pcba|${def}`;
    }
    return hostOf.get(id);
  };
  const note = (list: PartList, def: string, instance: string): void => {
    const w = within(instance);
    inside.push({ list, def, instance, ...(w === undefined ? {} : { within: w }) });
  };
  for (const s of design.instances.segments) if (!primary.has(s.id)) note('wires', s.def, s.id);
  for (const b of design.instances.pcbas) if (!primary.has(b.id)) note('pcbas', b.def, b.id);
  for (const c of design.instances.connectors) if (!primary.has(c.id)) note('connectors', c.def, c.id);
  for (const c of design.instances.components) if (!primary.has(c.id)) note('components', c.def, c.id);
  for (const m of design.instances.mechanical ?? []) if (!primary.has(m.id)) note('mechanicals', m.def, m.id);
  // a cavity part the fold did not count (inside a supplied end or a board, or on a pin the connector lacks)
  const counted = new Set(out.filter((f) => f.category === 'termination').flatMap((f) => f.instances.map((i) => `${i}\u0000${f.def}`)));
  for (const c of design.instances.connectors) {
    for (const a of c.cavities ?? []) {
      for (const part of [a.contact, a.seal, a.plug]) {
        if (part === undefined || counted.has(`${c.id}:${a.pin}\u0000${part}`)) continue;
        const w = within(c.id);
        inside.push({ list: 'mechanicals', def: part, instance: `${c.id}:${a.pin}`, ...(w === undefined ? {} : { within: w }) });
      }
    }
  }
  return { folds: out, inside };
}

/* ------------------------------------------------------------------ *
 * Structure lines
 * ------------------------------------------------------------------ */

export interface StructureLine {
  /** stable in the parent: a derived line's fold key */
  key: string;
  child: ItemRef;
  qty: number;
  uom: Uom;
  /** reference designators / instance names (`R1`, `J1`, `c1`) */
  refs?: string[];
  /** in preference order */
  alternates?: { child: ItemRef; note?: string }[];
  /** find number on a drawing */
  find?: string;
  note?: string;
  /** derived: the instance ids it folds (the BOM's provenance) */
  from?: string[];
  /**
   * delivered inside the parent's line with this key (a supplied end's contents, a connector that
   * is a board's own): not bought on its own, so totals skip it; where-used still finds it
   */
  within?: string;
}

/** The item type of a list's child (`item-types.ts`); a placed design reads its own kind when the library has it. */
function childType(list: PartList, def: string, db: Db): string {
  switch (list) {
    case 'connectors':
      return 'connector';
    case 'wires':
      return 'wire';
    case 'components':
      return 'component';
    case 'pcbas':
      return 'pcba';
    case 'mechanicals':
      return 'mechanical';
    case 'designs': {
      const placed = db.assemblies?.working?.find((d) => d.id === def);
      return placed?.kind ?? 'cable';
    }
  }
}

/** A design's structure: its folded parts, then what rides inside them. */
export function designStructure(design: CableDesign, db: Db, options: FoldOptions = {}): StructureLine[] {
  const { folds, inside } = foldParts(design, db, options);
  const lines: StructureLine[] = folds.map((fold) => {
    const child: ItemRef = { type: childType(fold.list, fold.def, db), id: fold.def, ...(fold.rev === undefined ? {} : { rev: fold.rev }) };
    // stock is a length: pieces × cut, in metres; a cut of unknown length stays a count of pieces
    const length = fold.category === 'wire' && fold.cutMm !== undefined;
    return {
      key: fold.key,
      child,
      qty: length ? (convertQty(fold.cutMm! * fold.pieces, 'mm', 'm') ?? 0) : fold.pieces,
      uom: length ? 'm' : 'ea',
      refs: fold.instances,
      from: fold.provenance,
      ...(fold.category === 'wire' && fold.cutMm === undefined ? { note: 'length not specified' } : {}),
    };
  });
  const grouped = new Map<string, StructureLine>();
  for (const use of inside) {
    const key = `inside|${use.list}|${use.def}|${use.within ?? ''}`;
    const line = grouped.get(key);
    if (line === undefined) {
      grouped.set(key, { key, child: { type: childType(use.list, use.def, db), id: use.def }, qty: 1, uom: 'ea', refs: [use.instance], from: [use.instance], ...(use.within === undefined ? {} : { within: use.within }) });
    } else {
      line.qty += 1;
      line.refs!.push(use.instance);
      line.from!.push(use.instance);
    }
  }
  return [...lines, ...grouped.values()];
}

/** A kit's structure: its contents (a line that applies to one stock only keeps that as its note). */
export function kitStructure(kit: KitDefinition): StructureLine[] {
  const lines = new Map<string, StructureLine>();
  kit.contents.forEach((line, index) => {
    const when = line.when?.stockFamily === undefined ? undefined : `${line.when.stockFamily} only`;
    const key = `${line.part.kind}|${line.part.def}|${when ?? ''}`;
    const seen = lines.get(key);
    if (seen !== undefined) {
      seen.qty += line.qty;
      return;
    }
    const note = [when, line.note].filter((t): t is string => t !== undefined && t !== '').join('; ');
    lines.set(key, { key, child: { type: line.part.kind, id: line.part.def }, qty: line.qty, uom: 'ea', find: String(index + 1), ...(note === '' ? {} : { note }) });
  });
  return [...lines.values()];
}

/** A board's structure: the connectors it arrives with fitted (one fitted separately is the cable's line). */
export function pcbaStructure(pcba: PcbaDefinition): StructureLine[] {
  const lines = new Map<string, StructureLine>();
  for (const entry of pcba.integratedConnectors ?? []) {
    if (fittedSeparately(entry)) continue;
    const key = `connector|${entry.connectorDefId}`;
    const seen = lines.get(key);
    if (seen === undefined) lines.set(key, { key, child: { type: 'connector', id: entry.connectorDefId }, qty: 1, uom: 'ea', refs: [entry.terminalPrefix] });
    else {
      seen.qty += 1;
      seen.refs!.push(entry.terminalPrefix);
    }
  }
  return [...lines.values()];
}

/** A device profile's structure: the adapter board it names. */
export function deviceStructure(device: DeviceProfile): StructureLine[] {
  return device.board === undefined ? [] : [{ key: `pcba|${device.board}`, child: { type: 'pcba', id: device.board }, qty: 1, uom: 'ea' }];
}

/** The parent kinds that emit structure. */
export type StructureParent =
  | { list: 'designs'; record: CableDesign }
  | { list: 'kits'; record: KitDefinition }
  | { list: 'pcbas'; record: PcbaDefinition }
  | { list: 'devices'; record: DeviceProfile }
  | { list: 'items'; record: GenericItem };

/** The structure lines a record emits; `[]` for a record whose type has no structure. */
export function structureOf(parent: StructureParent, db: Db, options: FoldOptions = {}): StructureLine[] {
  switch (parent.list) {
    case 'designs':
      return designStructure(parent.record, db, options);
    case 'kits':
      return kitStructure(parent.record);
    case 'pcbas':
      return pcbaStructure(parent.record);
    case 'devices':
      return deviceStructure(parent.record);
    case 'items':
      return authoredLines(parent.record);
  }
}

/** Whether a line counts toward what is bought (an inside line is delivered with its host). */
export function isBought(line: Pick<StructureLine, 'within'>): boolean {
  return line.within === undefined;
}

/* ------------------------------------------------------------------ *
 * The indented BOM
 * ------------------------------------------------------------------ */

export interface ExplodedRow {
  /** 1 = a line of the root */
  level: number;
  /** the line keys from the root down to this line */
  path: string[];
  /** the parent item of the line */
  parent: ItemRef;
  line: StructureLine;
  /** qty × every parent line's qty above it (an inside line: its host's) */
  extended: number;
  /** a line naming an item already on the path: shown, never followed */
  cycle?: true;
}

/** The lines of an item (at the revision its ref names), or undefined when it has no structure. */
export type StructureResolver = (ref: ItemRef) => readonly StructureLine[] | undefined;

const refKey = (ref: ItemRef): string => `${ref.type === 'subassembly' ? 'cable' : ref.type}\u0000${ref.id}\u0000${ref.rev ?? ''}\u0000${ref.variant ?? ''}`;

/**
 * The multi-level BOM under `root`: every line, then the lines of its child (at the revision the
 * line pins), depth first, to `levels` deep (default: all). An inside line is listed under the
 * line it rides on, unless that line's child has a structure of its own (a board's own connectors
 * come from the board). A child already on the path is reported as a cycle and not followed.
 */
export function explode(root: ItemRef, resolve: StructureResolver, options: { levels?: number } = {}): ExplodedRow[] {
  const max = options.levels ?? Number.POSITIVE_INFINITY;
  const out: ExplodedRow[] = [];
  const walk = (parent: ItemRef, level: number, path: string[], multiplier: number, onPath: Set<string>): void => {
    const lines = resolve(parent) ?? [];
    const own = new Map<string, readonly StructureLine[] | undefined>();
    const childLines = (line: StructureLine): readonly StructureLine[] | undefined => {
      if (!own.has(line.key)) own.set(line.key, resolve(line.child));
      return own.get(line.key);
    };
    const hosts = new Map(lines.map((l) => [l.key, l] as const));
    const emit = (line: StructureLine, depth: number, linePath: string[], factor: number): void => {
      const extended = Number((line.qty * factor).toPrecision(12));
      const cycle = onPath.has(refKey(line.child));
      out.push({ level: depth, path: linePath, parent, line, extended, ...(cycle ? { cycle: true as const } : {}) });
      // what rides inside this line: counted per piece of the host
      for (const inner of lines) {
        if (inner.within !== line.key) continue;
        if ((childLines(line)?.length ?? 0) > 0) continue;
        emit(inner, depth + 1, [...linePath, inner.key], factor);
      }
      if (cycle || depth >= max) return;
      const below = childLines(line);
      if (below === undefined || below.length === 0) return;
      const next = new Set(onPath).add(refKey(line.child));
      walk(line.child, depth + 1, linePath, extended, next);
    };
    for (const line of lines) {
      if (line.within !== undefined && hosts.has(line.within)) continue;
      emit(line, level, [...path, line.key], multiplier);
    }
  };
  walk(root, 1, [], 1, new Set([refKey(root)]));
  return out;
}

/* ------------------------------------------------------------------ *
 * Compare
 * ------------------------------------------------------------------ */

export interface StructureChange {
  /** the child item (and variant) the change is about */
  child: ItemRef;
  kind: 'added' | 'removed' | 'changed';
  /** old → new, in the old line's unit when they share a dimension */
  qty?: { from: number; to: number; uom: Uom; toUom?: Uom };
  /** the pinned revision moved */
  revision?: { from?: number; to?: number };
  refs?: { added: string[]; removed: string[] };
  alternates?: true;
  /** the line(s) on each side (keys), for display */
  from?: StructureLine[];
  to?: StructureLine[];
}

const childIdentity = (ref: ItemRef): string => `${ref.type === 'subassembly' ? 'cable' : ref.type}\u0000${ref.id}\u0000${ref.variant ?? ''}`;

interface Side {
  child: ItemRef;
  lines: StructureLine[];
  /** qty in the base of the first line's dimension, per unit; mixed dimensions keep the first */
  qty: number;
  uom: Uom;
  /** false when the lines carry quantities of different dimensions */
  comparable: boolean;
  refs: Set<string>;
  revs: Set<number | undefined>;
  alternates: string;
}

function sideOf(lines: readonly StructureLine[]): Map<string, Side> {
  const out = new Map<string, Side>();
  for (const line of lines) {
    if (!isBought(line)) continue;
    const id = childIdentity(line.child);
    let side = out.get(id);
    if (side === undefined) out.set(id, (side = { child: { ...line.child }, lines: [], qty: 0, uom: line.uom, comparable: true, refs: new Set(), revs: new Set(), alternates: '' }));
    side.lines.push(line);
    const q = convertQty(line.qty, line.uom, side.uom);
    if (q === undefined) side.comparable = false;
    else side.qty = Number((side.qty + q).toPrecision(12));
    for (const r of line.refs ?? []) side.refs.add(r);
    side.revs.add(line.child.rev);
    side.alternates = JSON.stringify([...(line.alternates ?? []).map((a) => childIdentity(a.child))].sort());
  }
  return out;
}

/**
 * What changed from structure `a` to structure `b`, per child item (+ variant): added, removed,
 * or changed (quantity normalised to the old line's unit, pinned revision, reference designators
 * added and removed, alternates). Lines match on the child, not on their keys, so reordered or
 * re-keyed lines give the same answer. Inside lines (delivered with another) are not compared.
 */
export function compareStructure(a: readonly StructureLine[], b: readonly StructureLine[]): StructureChange[] {
  const before = sideOf(a);
  const after = sideOf(b);
  const ids = [...new Set([...before.keys(), ...after.keys()])].sort(compare);
  const out: StructureChange[] = [];
  for (const id of ids) {
    const x = before.get(id);
    const y = after.get(id);
    if (x === undefined && y !== undefined) {
      out.push({ child: y.child, kind: 'added', qty: { from: 0, to: y.qty, uom: y.uom }, ...(y.refs.size === 0 ? {} : { refs: { added: [...y.refs].sort(compare), removed: [] } }), to: y.lines });
      continue;
    }
    if (y === undefined && x !== undefined) {
      out.push({ child: x.child, kind: 'removed', qty: { from: x.qty, to: 0, uom: x.uom }, ...(x.refs.size === 0 ? {} : { refs: { added: [], removed: [...x.refs].sort(compare) } }), from: x.lines });
      continue;
    }
    if (x === undefined || y === undefined) continue;
    const change: StructureChange = { child: y.child, kind: 'changed', from: x.lines, to: y.lines };
    const yQty = x.comparable && y.comparable ? convertQty(y.qty, y.uom, x.uom) : undefined;
    if (yQty === undefined) {
      if (x.qty !== y.qty || x.uom !== y.uom) change.qty = { from: x.qty, to: y.qty, uom: x.uom, toUom: y.uom };
    } else if (yQty !== x.qty) change.qty = { from: x.qty, to: yQty, uom: x.uom };
    const revA = [...x.revs][0];
    const revB = [...y.revs][0];
    if (x.revs.size !== y.revs.size || revA !== revB) change.revision = { ...(revA === undefined ? {} : { from: revA }), ...(revB === undefined ? {} : { to: revB }) };
    const added = [...y.refs].filter((r) => !x.refs.has(r)).sort(compare);
    const removed = [...x.refs].filter((r) => !y.refs.has(r)).sort(compare);
    if (added.length > 0 || removed.length > 0) change.refs = { added, removed };
    if (x.alternates !== y.alternates) change.alternates = true;
    if (change.qty !== undefined || change.revision !== undefined || change.refs !== undefined || change.alternates !== undefined) out.push(change);
  }
  return out;
}

/** Whether two units measure the same thing (for a display that converts). */
export function sameDimension(a: Uom, b: Uom): boolean {
  return uomDimension(a) === uomDimension(b);
}
