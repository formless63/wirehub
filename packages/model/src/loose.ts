/**
 * Loose stock: a wire record that is no made cable (`WireDefinition.build` `loose`), but separate
 * hook-up wires pulled into a covering (braided loom) at assembly. Nobody buys or makes the
 * section on its own, so nothing here treats it as a part: what is bought is each conductor's own
 * wire and the covering, by length, and what is cut is each conductor from one end to the other.
 *
 * - `cutFrom` on the record names, by element path, the wire record each element is cut from: a
 *   conductor's hook-up wire, the covering's sleeving. A record of the `wires` list either way,
 *   since that is the list of stock that is cut to length.
 * - A conductor that passes through a breakout uncut (`throughPairs`) is one piece of wire, cut to
 *   the sum of the runs it follows. One that ends in a breakout is cut to its own run.
 * - The covering is cut per segment: a branch leaves the loom at a breakout.
 * - Two conductors in a `twisted-pair` group of the bundle are twisted together by hand before
 *   they go into the covering. Each of their cuts names the group (`pair`), when both are cut and
 *   run along the same segments from end to end.
 *
 * Pure: no IO.
 */

import { inScope, throughPairs } from './breakouts.ts';
import { findWire, type CableDesign, type Db, type GroupElement, type Issue, type TerminalRef, type WireDefinition } from './model.ts';
import { elementPaths, resolveElementPath } from './paths.ts';

/** The values `WireDefinition.build` takes. Absent: a made cable, bought or made as one part. */
export const WIRE_BUILDS = ['loose'] as const;
export type WireBuild = (typeof WIRE_BUILDS)[number];

/** The record is a bundle of separate wires pulled together at assembly, not a made cable. */
export function isLooseStock(wire: WireDefinition | undefined): boolean {
  return wire?.build === 'loose';
}

/** The conductors of a stock that are wires of their own in a loose bundle: every conductor, in tree order. */
export function looseWirePaths(wire: WireDefinition): string[] {
  return elementPaths(wire.structure)
    .filter((entry) => entry.element.kind === 'conductor')
    .map((entry) => entry.path);
}

/**
 * The twisted pairs of a loose bundle: for each conductor of a `twisted-pair` group that holds
 * exactly two insulated conductors, the group's element path. The same rule as `stockShape`.
 */
export function loosePairGroups(wire: WireDefinition): Map<string, string> {
  const out = new Map<string, string>();
  for (const entry of elementPaths(wire.structure)) {
    if (entry.element.kind !== 'group' || (entry.element as GroupElement).role !== 'twisted-pair') continue;
    const inner = elementPaths(entry.element as GroupElement).filter((e) => e.element.kind === 'conductor' && e.element.bare !== true);
    if (inner.length !== 2) continue;
    for (const member of inner) out.set(`${entry.path}.${member.path}`, entry.path);
  }
  return out;
}

/** The covering of a loose bundle: the layers over everything (not a filler, binder or tape), in tree order. */
export function looseCoveringPaths(wire: WireDefinition): string[] {
  return wire.structure.children.filter((child) => child.kind === 'insulation' && child.role === undefined).map((child) => child.id);
}

/** One piece cut for a loose bundle: a conductor's wire from end to end, or a run's covering. */
export interface LooseCut {
  kind: 'wire' | 'covering';
  /** the bundle's record, and the element of it this piece is */
  bundle: string;
  element: string;
  /** the wire record the piece is cut from (`cutFrom`); absent when the bundle names none for the element */
  stock?: string;
  /** the segments the piece runs along, from its first end to its last */
  segments: string[];
  /** the cut: the sum of `segments`; absent when one of them has no length */
  lengthMm?: number;
  /** a wire's two ends, as terminals of the first and the last segment */
  from?: TerminalRef;
  to?: TerminalRef;
  /**
   * A wire twisted with another before it goes into the covering: the element path of the
   * bundle's `twisted-pair` group both belong to. Set on both wires of a pair, and only when both
   * are cut and run along the same segments; the two are next to each other in `looseCuts`.
   */
  pair?: string;
}

type End = 'a' | 'b';
const other = (end: End): End => (end === 'a' ? 'b' : 'a');
const nodeKey = (segment: string, path: string, end: End): string => `${segment}\u0000${path}\u0000${end}`;

/**
 * Every piece a design cuts for its loose bundles: the wires first, in segment then element
 * order of the end each starts at, then the coverings in segment order. A segment in `skip`
 * (an end the contract manufacturer supplies) starts no piece.
 */
export function looseCuts(design: Pick<CableDesign, 'instances'>, db: Db, skip: ReadonlySet<string> = new Set()): LooseCut[] {
  const segments = design.instances.segments;
  const byId = new Map(segments.map((s) => [s.id, s]));
  const loose = segments.filter((s) => isLooseStock(findWire(db, s.def)));
  if (loose.length === 0) return [];

  // a pass-through joins a conductor's end at a breakout to the same conductor's end on the leg
  const link = new Map<string, { segment: string; end: End }>();
  for (const pair of throughPairs(design, db)) {
    if (pair.from.end === undefined || pair.to.end === undefined) continue;
    link.set(nodeKey(pair.from.instance, pair.from.terminal, pair.from.end), { segment: pair.to.instance, end: pair.to.end });
    link.set(nodeKey(pair.to.instance, pair.to.terminal, pair.to.end), { segment: pair.from.instance, end: pair.from.end });
  }

  const out: LooseCut[] = [];
  const seen = new Set<string>();
  for (const segment of loose) {
    const wire = findWire(db, segment.def) as WireDefinition;
    for (const path of looseWirePaths(wire)) {
      if (!inScope(segment, path) || seen.has(`${segment.id}\u0000${path}`)) continue;
      // back to the end the wire starts at: the end with no pass-through behind it
      let first = segment.id;
      let firstEnd: End = 'a';
      const back = new Set<string>([first]);
      for (let peer = link.get(nodeKey(first, path, firstEnd)); peer !== undefined && !back.has(peer.segment); peer = link.get(nodeKey(first, path, firstEnd))) {
        back.add(peer.segment);
        first = peer.segment;
        firstEnd = other(peer.end);
      }
      // then along it to the other
      const along: string[] = [first];
      let last = first;
      let lastEnd: End = other(firstEnd);
      for (let peer = link.get(nodeKey(last, path, lastEnd)); peer !== undefined && !along.includes(peer.segment); peer = link.get(nodeKey(last, path, lastEnd))) {
        along.push(peer.segment);
        last = peer.segment;
        lastEnd = other(peer.end);
      }
      for (const id of along) seen.add(`${id}\u0000${path}`);
      if (skip.has(first)) continue;
      const lengths = along.map((id) => byId.get(id)?.lengthMm);
      const stock = wire.cutFrom?.[path];
      const pair = loosePairGroups(wire).get(path);
      out.push({
        kind: 'wire',
        bundle: wire.id,
        element: path,
        ...(pair === undefined ? {} : { pair }),
        ...(stock === undefined ? {} : { stock }),
        segments: along,
        ...(lengths.every((l): l is number => l !== undefined) ? { lengthMm: lengths.reduce((sum, l) => sum + l, 0) } : {}),
        from: { instance: first, terminal: path, end: firstEnd },
        to: { instance: last, terminal: path, end: lastEnd },
      });
    }
  }
  // a pair is two wires that run together: a wire whose partner is not cut, or takes another way, is a wire of its own
  const together = (a: LooseCut, b: LooseCut): boolean => a.bundle === b.bundle && a.pair === b.pair && a.segments.join('\u0000') === b.segments.join('\u0000');
  out.forEach((cut, i) => {
    if (cut.pair === undefined) return;
    const partners = out.filter((peer, j) => j !== i && peer.pair !== undefined && together(cut, peer));
    if (partners.length !== 1) delete cut.pair;
  });
  for (const segment of loose) {
    if (skip.has(segment.id)) continue;
    const wire = findWire(db, segment.def) as WireDefinition;
    for (const path of looseCoveringPaths(wire)) {
      const stock = wire.cutFrom?.[path];
      out.push({
        kind: 'covering',
        bundle: wire.id,
        element: path,
        ...(stock === undefined ? {} : { stock }),
        segments: [segment.id],
        ...(segment.lengthMm === undefined ? {} : { lengthMm: segment.lengthMm }),
      });
    }
  }
  return out;
}

/** What a design pulls of one stock for its loose bundles: every piece cut from it, and their sum. */
export interface LooseTotal {
  /** stable: the stock's id, or the bundle and element when the bundle names no stock for it */
  key: string;
  kind: 'wire' | 'covering';
  /** the wire record bought (`cutFrom`); absent when the bundle names none */
  stock?: string;
  /** the bundle and element of the first piece (the only ones, when `stock` is absent) */
  bundle: string;
  element: string;
  cuts: LooseCut[];
  /** the sum of the cuts; absent when one of them has no length */
  lengthMm?: number;
  /** every segment a piece runs along, in the order met */
  segments: string[];
}

/** The pieces of `looseCuts` summed per stock, in the order each stock is first met. */
export function looseTotals(design: Pick<CableDesign, 'instances'>, db: Db, skip: ReadonlySet<string> = new Set()): LooseTotal[] {
  const totals = new Map<string, LooseTotal>();
  for (const cut of looseCuts(design, db, skip)) {
    const key = cut.stock === undefined ? `${cut.bundle}/${cut.element}` : cut.stock;
    let total = totals.get(key);
    if (total === undefined) {
      totals.set(key, (total = { key, kind: cut.kind, ...(cut.stock === undefined ? {} : { stock: cut.stock }), bundle: cut.bundle, element: cut.element, cuts: [], lengthMm: 0, segments: [] }));
    }
    total.cuts.push(cut);
    if (cut.lengthMm === undefined || total.lengthMm === undefined) delete total.lengthMm;
    else total.lengthMm += cut.lengthMm;
    for (const id of cut.segments) if (!total.segments.includes(id)) total.segments.push(id);
  }
  return [...totals.values()];
}

const issue = (code: string, message: string, where: string, severity: 'error' | 'warning' = 'error'): Issue => ({ code, severity, message, where });

/** What is wrong with a wire record's `build` and `cutFrom`, against the library it sits in. */
export function looseStockIssues(wire: WireDefinition, db: Pick<Db, 'wires'>, where = `wires/${wire.id}`): Issue[] {
  const out: Issue[] = [];
  const build: unknown = wire.build;
  if (build !== undefined && !(WIRE_BUILDS as readonly unknown[]).includes(build)) {
    out.push(issue('wire-build-unknown', `wire '${wire.id}' has build '${String(build)}': the only value is 'loose' (separate wires pulled together at assembly)`, where));
  }
  const cutFrom: unknown = wire.cutFrom;
  if (cutFrom === undefined) return out;
  if (typeof cutFrom !== 'object' || cutFrom === null || Array.isArray(cutFrom)) {
    out.push(issue('wire-cut-from-form', `wire '${wire.id}': cutFrom is a map from an element path to the id of the wire record it is cut from`, where));
    return out;
  }
  if (!isLooseStock(wire)) {
    out.push(issue('wire-cut-from-not-loose', `wire '${wire.id}' names stock to cut its elements from, but is not a loose bundle (build 'loose'): the entries are not read`, where, 'warning'));
  }
  const coverings = new Set(looseCoveringPaths(wire));
  for (const [path, id] of Object.entries(cutFrom as Record<string, unknown>)) {
    const element = resolveElementPath(wire.structure, path);
    if (element === undefined || !(element.kind === 'conductor' || coverings.has(path))) {
      out.push(issue('wire-cut-from-path', `wire '${wire.id}': cutFrom names '${path}', which is not a conductor or the covering of this stock`, where));
      continue;
    }
    const stock = typeof id === 'string' ? db.wires.find((w) => w.id === id) : undefined;
    if (stock === undefined) {
      out.push(issue('wire-cut-from-missing', `wire '${wire.id}': '${path}' is cut from '${String(id)}', which is not a wire record in the library`, where));
      continue;
    }
    if (stock.id === wire.id || isLooseStock(stock)) {
      out.push(issue('wire-cut-from-loose', `wire '${wire.id}': '${path}' is cut from '${stock.id}', which is a loose bundle itself: name the wire that is bought`, where));
      continue;
    }
    if (element.kind === 'conductor' && elementPaths(stock.structure).filter((e) => e.element.kind === 'conductor').length !== 1) {
      out.push(issue('wire-cut-from-not-single', `wire '${wire.id}': '${path}' is cut from '${stock.id}', which is not a single wire (it has more or fewer than one conductor)`, where, 'warning'));
    }
  }
  return out;
}
