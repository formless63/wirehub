/**
 * A loose bundle's pieces in the words the documents print (`@wirehub/model` `loose.ts` has the
 * cuts themselves): each wire with its colour, gauge, the stock it is cut from and what its two
 * ends land on, and each run's covering.
 */

import {
  awgOfMm2,
  endName,
  findWire,
  looseCuts,
  resolveElementPath,
  terminalKey,
  terminalName,
  wireDisplayName,
  type CableDesign,
  type Db,
  type LooseCut,
  type TerminalRef,
} from '@wirehub/model';

import { looseElementText } from './bom.ts';
import { lengthFromMm, type Length } from './units.ts';

/** One row of the wire cut table. */
export interface LooseCutRow {
  cut: LooseCut;
  /** the wire's name in the bundle: its colour in title case, else its label or path */
  name: string;
  /** the conductor's colour, for a swatch */
  colour?: string;
  /** `20 AWG`, from the conductor's area (the bundle's, else the stock's); absent when neither gives one */
  gauge?: string;
  /** the stock it is cut from: its part number and its name; a wire with no stock named reads by its own description */
  stockPartNumber?: string;
  stock: string;
  length?: Length;
  /** what each end lands on: `J1 pin 2 · RXD`, `splice to W3 red (source end)`, `not connected` */
  from: string;
  to: string;
  /** the wire is twisted with another before it goes into the covering (`LooseCut.pair`) */
  pair?: LoosePair;
}

/** One wire's part in a twisted pair. */
export interface LoosePair {
  /** the element path of the bundle's `twisted-pair` group */
  group: string;
  /** the group's own name, when the record gives one: `Data pair` */
  label?: string;
  /** the other wire's name, as the cut table names it: `Green` */
  partner: string;
  /** `Twist with Green (Data pair)` */
  text: string;
}

/** One piece of covering: the run it is cut for. */
export interface LooseCoveringRow {
  cut: LooseCut;
  /** the element's own name: `Loom` */
  name: string;
  segment: string;
  stockPartNumber?: string;
  stock: string;
  length?: Length;
}

const titleCase = (value: string): string => (value.length === 0 ? value : `${value[0]?.toUpperCase()}${value.slice(1)}`);

/** What a wire end lands on, from the design's joints. */
export function looseEndText(design: CableDesign, db: Db, ref: TerminalRef): string {
  const own = terminalKey(ref);
  const peers: TerminalRef[] = [];
  for (const joint of design.joints) {
    if (terminalKey(joint.a) === own) peers.push(joint.b);
    else if (terminalKey(joint.b) === own) peers.push(joint.a);
  }
  if (peers.length === 0) return 'not connected';
  return peers
    .map((peer) => {
      const segment = design.instances.segments.find((s) => s.id === peer.instance);
      if (segment === undefined) return terminalName(design, db, peer);
      // another run's conductor: a splice, named as the cut table names its wires (by colour)
      const wire = findWire(db, segment.def);
      const element = wire === undefined ? undefined : resolveElementPath(wire.structure, peer.terminal);
      const name = element?.kind === 'conductor' ? (element.color ?? element.label ?? peer.terminal) : peer.terminal;
      return `splice to ${peer.instance.toUpperCase()} ${name}${peer.end === undefined ? '' : ` (${endName(peer.end)})`}`;
    })
    .join('; ');
}

function stockOf(db: Db, cut: LooseCut): { stockPartNumber?: string; stock: string } {
  const bundle = findWire(db, cut.bundle);
  const element = bundle === undefined ? undefined : resolveElementPath(bundle.structure, cut.element);
  if (cut.stock === undefined) return { stock: looseElementText(element, cut.element, cut.kind) };
  const record = findWire(db, cut.stock);
  return { ...(record?.partNumber === undefined ? {} : { stockPartNumber: record.partNumber }), stock: record === undefined ? cut.stock : wireDisplayName(db, cut.stock) };
}

/** The wires a design cuts for its loose bundles, in `looseCuts` order. */
export function looseCutRows(design: CableDesign, db: Db, skip: ReadonlySet<string> = new Set()): LooseCutRow[] {
  const out: LooseCutRow[] = [];
  for (const cut of looseCuts(design, db, skip)) {
    if (cut.kind !== 'wire' || cut.from === undefined || cut.to === undefined) continue;
    const bundle = findWire(db, cut.bundle);
    const element = bundle === undefined ? undefined : resolveElementPath(bundle.structure, cut.element);
    const conductor = element?.kind === 'conductor' ? element : undefined;
    const stock = cut.stock === undefined ? undefined : findWire(db, cut.stock);
    const stockConductor = stock?.structure.children.find((child) => child.kind === 'conductor');
    const area = conductor?.areaMm2 ?? (stockConductor?.kind === 'conductor' ? stockConductor.areaMm2 : undefined);
    out.push({
      cut,
      name: conductor?.color !== undefined ? titleCase(conductor.color) : (conductor?.label ?? cut.element),
      ...(conductor?.color === undefined ? {} : { colour: conductor.color }),
      ...(area === undefined ? {} : { gauge: `${awgOfMm2(area)} AWG` }),
      ...stockOf(db, cut),
      ...(cut.lengthMm === undefined ? {} : { length: lengthFromMm(cut.lengthMm) }),
      from: looseEndText(design, db, cut.from),
      to: looseEndText(design, db, cut.to),
    });
  }
  // the two wires of a pair name each other
  for (const row of out) {
    const group = row.cut.pair;
    if (group === undefined) continue;
    const partner = out.find((peer) => peer !== row && peer.cut.bundle === row.cut.bundle && peer.cut.pair === group && peer.cut.segments.join('\u0000') === row.cut.segments.join('\u0000'));
    if (partner === undefined) continue;
    const bundle = findWire(db, row.cut.bundle);
    const label = bundle === undefined ? undefined : resolveElementPath(bundle.structure, group)?.label;
    row.pair = { group, ...(label === undefined ? {} : { label }), partner: partner.name, text: `Twist with ${partner.name}${label === undefined ? '' : ` (${label})`}` };
  }
  return out;
}

/**
 * The pairs twisted by hand among a design's loose wires, each once, in cut order: `White with
 * Green (Data pair)`. `bundle` keeps to the wires of one bundle record.
 */
export function looseTwistNames(rows: readonly LooseCutRow[], bundle?: string): string[] {
  const out: string[] = [];
  const told = new Set<LooseCutRow>();
  for (const row of rows) {
    if (row.pair === undefined || told.has(row) || (bundle !== undefined && row.cut.bundle !== bundle)) continue;
    const partner = rows.find((peer) => peer !== row && !told.has(peer) && peer.cut.bundle === row.cut.bundle && peer.cut.pair === row.cut.pair && peer.cut.segments.join('\u0000') === row.cut.segments.join('\u0000'));
    told.add(row);
    if (partner !== undefined) told.add(partner);
    const name = `${row.name} with ${row.pair.partner}${row.pair.label === undefined ? '' : ` (${row.pair.label})`}`;
    if (!out.includes(name)) out.push(name);
  }
  return out;
}

/** The pieces of covering a design cuts for its loose bundles, one per run, in segment order. */
export function looseCoveringRows(design: CableDesign, db: Db, skip: ReadonlySet<string> = new Set()): LooseCoveringRow[] {
  const out: LooseCoveringRow[] = [];
  for (const cut of looseCuts(design, db, skip)) {
    if (cut.kind !== 'covering') continue;
    const bundle = findWire(db, cut.bundle);
    const element = bundle === undefined ? undefined : resolveElementPath(bundle.structure, cut.element);
    out.push({
      cut,
      name: element?.label ?? 'Covering',
      segment: cut.segments[0] as string,
      ...stockOf(db, cut),
      ...(cut.lengthMm === undefined ? {} : { length: lengthFromMm(cut.lengthMm) }),
    });
  }
  return out;
}
