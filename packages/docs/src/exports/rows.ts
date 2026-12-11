/**
 * The production tables: BOM, wire list and cut list.
 *
 * Every row is a fold of the same derivations the printed sheets use
 * (`deriveBomSheet`, `deriveBench`, the trunk's length variations), so a CSV
 * can never disagree with the sheet it sits beside. Column order is fixed and
 * documented in `docs/exports.md`; nothing here is shop-specific (a module
 * exporter adds columns of its own).
 */

import { designCavities, findConnector, findWire, inScope, isLooseStock, type CableDesign, type Db } from '@wirehub/model';

import { deriveBench, stockElements, type Landing } from '../bench/model.ts';
import { benchOptions, type BuildSheetOptions } from '../build-sheet.ts';
import { deriveBomSheet, designAtTrunkLength, BOM_SECTIONS } from '../bom-sheet.ts';
import { looseCoveringRows, looseCutRows } from '../loose.ts';
import { costLineOf } from '../cost.ts';
import { massGapCount, type LineMass } from '../mass.ts';
import { sheetHeader } from '../bench/header.ts';
import { trunkSegment } from '../drawing/model.ts';
import { suppliedEnds } from '../supplied.ts';
import { cutWithRuns, runSegmentIds, runsOfTrunk } from '../runs.ts';
import { compareStrings } from '../text.ts';
import { num } from '../units.ts';
import type { Table } from './table.ts';

export type ExportOptions = BuildSheetOptions;

/* ------------------------------------------------------------------ *
 * BOM
 * ------------------------------------------------------------------ */

export const BOM_HEADERS = ['section', 'part_number', 'description', 'quantity', 'unit', 'location', 'instances', 'variation_pn', 'notes'] as const;

/** Appended to the BOM columns only when some part is priced (`docs/exports.md`, costing). */
export const BOM_COST_HEADERS = ['unit_cost', 'extended_cost', 'currency'] as const;

/** Appended after the cost columns only when some part has a recorded mass (`docs/mass.md`). */
export const BOM_MASS_HEADERS = ['mass_each_g', 'mass_per_m_g', 'mass_g', 'mass_bound'] as const;

const massCells = (mass: LineMass | undefined): (string | number)[] => {
  const rate = mass?.rate ?? null;
  return [rate !== null && 'gEach' in rate ? rate.gEach : '', rate !== null && 'gPerM' in rate ? rate.gPerM : '', mass?.g ?? '', mass?.bound ?? 'unknown'];
};

/** One row per printed BOM line (a length family's trunk: one per variation). */
export function bomTable(design: CableDesign, db: Db, options: ExportOptions = {}): Table {
  const sheet = deriveBomSheet(design, db, benchOptions(options));
  const title = new Map(BOM_SECTIONS.map((s) => [s.id, s.title]));
  const cost = sheet.cost;
  const mass = sheet.mass;
  const rows: (string | number)[][] = sheet.lines.map((line) => {
    const row = bomRow(line);
    return mass === undefined ? row : [...row, ...massCells(line.mass)];
  });
  const headers = [...BOM_HEADERS, ...(cost === undefined ? [] : BOM_COST_HEADERS), ...(mass === undefined ? [] : BOM_MASS_HEADERS)];
  const noMass = mass === undefined ? [] : ['', '', '', ''];
  if (cost !== undefined) {
    // the summary rows: a total is a row of its own, never folded into a part's
    const summary = (what: string, amount: number | '', note: string): (string | number)[] => [what, '', note, '', '', '', '', '', '', '', amount, cost.currency ?? '', ...noMass];
    if (cost.labour !== undefined) rows.push(summary('Labour', cost.labour.cost ?? '', `${cost.labour.minutes} min${cost.labour.ratePerHour === undefined ? ', no rate set' : ` at ${cost.labour.ratePerHour} per hour`}`));
    rows.push(summary('Total', cost.total, `one unit${cost.unpriced.length === 0 ? '' : `; ${cost.unpriced.length} unpriced line(s) not included`}`));
    if (cost.buildQty > 1) rows.push(summary(`Total x ${cost.buildQty}`, cost.buildTotal, `${cost.buildQty} units`));
  }
  if (mass !== undefined) {
    const gaps = massGapCount(mass);
    rows.push(['Mass', '', `one unit${gaps === 0 ? '' : `; ${gaps} line(s) without a mass`}`, '', '', '', '', '', '', ...(cost === undefined ? [] : ['', '', '']), '', '', mass.total.g ?? '', mass.total.bound]);
  }
  return { name: 'BOM', headers, rows };

  function bomRow(line: (typeof sheet.lines)[number]): (string | number)[] {
    const base: (string | number)[] = [
      title.get(line.section) ?? line.section,
      line.sku ?? '',
      line.label,
      Number(line.quantity),
      line.unit === 'ft' ? 'ft' : 'ea',
      line.location,
      line.instances.join(' '),
      line.variationPn ?? '',
      line.notes,
    ];
    if (cost === undefined) return base;
    const priced = costLineOf(cost, line);
    return [...base, priced === undefined ? '' : priced.unitPrice, priced === undefined ? '' : priced.extended, priced?.currency ?? ''];
  }
}

/* ------------------------------------------------------------------ *
 * Wire list
 * ------------------------------------------------------------------ */

export const WIRE_LIST_HEADERS = [
  'segment',
  'stock_part_number',
  'stock',
  'element',
  'kind',
  'colour',
  'a_landing',
  'a_pad',
  'b_landing',
  'b_pad',
  'length_mm',
  'notes',
] as const;

function landingText(landing: Landing | undefined): [string, string] {
  if (landing === undefined) return ['', ''];
  return [`${landing.target.instance}.${landing.target.terminal}`, landing.target.pad ?? ''];
}

/**
 * One row per conductor, screen and drain of every wire segment, plus one per
 * pigtail: which terminal each end lands on (blank = not landed: cut back).
 */
export function wireListTable(design: CableDesign, db: Db): Table {
  const bench = deriveBench(design, db);
  const landings = new Map<string, Landing>();
  for (const end of bench.ends) {
    for (const termination of end.terminations) {
      for (const landing of termination.landings) {
        const key = landing.element.kind === 'pigtail' ? `pigtail:${landing.element.id}` : landing.element.path;
        landings.set(`${landing.segment}|${landing.segEnd}|${key}`, landing);
      }
    }
  }
  const rows: (string | number)[][] = [];
  for (const segment of design.instances.segments) {
    const wire = findWire(db, segment.def);
    if (wire === undefined) continue;
    const row = (element: string, kind: string, colour: string, notes: string): (string | number)[] => {
      const a = landingText(landings.get(`${segment.id}|a|${element}`));
      const b = landingText(landings.get(`${segment.id}|b|${element}`));
      // a loose bundle's conductor is a wire of its own: the stock it is cut from, when the bundle names one
      const cutFrom = isLooseStock(wire) ? wire.cutFrom?.[element] : undefined;
      const stock = cutFrom === undefined ? wire : (findWire(db, cutFrom) ?? wire);
      return [segment.id, isLooseStock(wire) && stock === wire ? '' : (stock.partNumber ?? ''), stock.label, element, kind, colour, a[0], a[1], b[0], b[1], segment.lengthMm ?? '', notes];
    };
    for (const element of stockElements(wire)) {
      if (!inScope(segment, element.path)) continue;
      rows.push(row(element.path, element.kind, element.colour ?? '', element.label ?? ''));
    }
    for (const pigtail of segment.pigtails ?? []) {
      const key = `pigtail:${pigtail.id}`;
      const end = pigtail.end;
      const landing = landings.get(`${segment.id}|${end}|${key}`);
      const [text, pad] = landingText(landing);
      rows.push([
        segment.id, wire.partNumber ?? '', wire.label, key, 'pigtail', '',
        end === 'a' ? text : '', end === 'a' ? pad : '', end === 'b' ? text : '', end === 'b' ? pad : '',
        segment.lengthMm ?? '',
        landing?.element.kind === 'pigtail' ? landing.element.name : '',
      ]);
    }
  }
  return { name: 'Wire list', headers: WIRE_LIST_HEADERS, rows };
}

/* ------------------------------------------------------------------ *
 * Cut list
 * ------------------------------------------------------------------ */

export const CUT_LIST_HEADERS = ['stock_part_number', 'stock', 'piece', 'length_mm', 'length_in', 'quantity', 'variation_pn', 'segments'] as const;
/**
 * A last column the cut list gains when the design has a pair twisted by hand in a loose bundle:
 * the element path of the pair's group on its two wires, empty on every other row. A design
 * without one keeps the columns above, so its file is the bytes it always was.
 */
export const CUT_LIST_PAIR_HEADER = 'pair';

const MM_PER_INCH = 25.4;

/**
 * One row per stock, piece and length: the trunk once per orderable length
 * variation, every other piece at its own length, equal pieces folded into a
 * quantity. A segment the contract manufacturer supplies is not cut here. A run that passes
 * through a breakout uncut is no piece of its own: its trunk is cut longer by the longest run, and
 * the row names the runs among its segments.
 */
export function cutListTable(design: CableDesign, db: Db, options: ExportOptions = {}): Table {
  const header = sheetHeader(design, db, {
    kind: 'CUT LIST',
    ...(options.drawing === undefined ? {} : { drawing: options.drawing }),
    ...(options.variation === undefined ? {} : { variation: options.variation }),
    ...(options.document === undefined ? {} : { document: options.document }),
    ...(options.facts === undefined ? {} : { facts: options.facts }),
  });
  const trunk = trunkSegment(design, db);
  const covered = new Set(suppliedEnds(design, db).flatMap((s) => [...s.covers]));
  interface Fold { key: string; cells: (string | number)[]; quantity: number; segments: string[]; pair?: string }
  const folds = new Map<string, Fold>();
  const runIds = runSegmentIds(design, db);
  // a loose bundle: a row for each wire, cut from end to end, and for each run's covering; equal pieces fold
  const variants =
    trunk !== undefined && header.variation !== undefined
      ? [{ pn: header.variation.pn, at: designAtTrunkLength(design, trunk.id, header.variation.mm) }]
      : trunk !== undefined && isLooseStock(findWire(db, trunk.def)) && header.variations.length > 0
        ? header.variations.map((v) => ({ pn: v.pn, at: designAtTrunkLength(design, trunk.id, v.mm) }))
        : [{ pn: '', at: design }];
  for (const variant of variants) {
    const pieces = [
      ...looseCutRows(variant.at, db, covered).map((row) => ({ ...row, piece: `${row.name}: ${row.from} to ${row.to}` })),
      ...looseCoveringRows(variant.at, db, covered).map((row) => {
        const segment = design.instances.segments.find((s) => s.id === row.segment);
        return { ...row, piece: `${row.name.toLowerCase()}, ${segment?.id === trunk?.id ? 'trunk' : (segment?.role ?? row.segment).replace(/\s*\(.*$/, '')}` };
      }),
    ];
    for (const row of pieces) {
      const mm = row.cut.lengthMm;
      const key = [row.cut.stock ?? `${row.cut.bundle}/${row.cut.element}`, row.piece, mm ?? '', variant.pn].join('|');
      const found = folds.get(key);
      if (found !== undefined) {
        found.quantity += 1;
        found.segments.push(...row.cut.segments);
        continue;
      }
      folds.set(key, {
        key,
        quantity: 1,
        ...(row.cut.pair === undefined ? {} : { pair: row.cut.pair }),
        segments: [...row.cut.segments],
        cells: [row.stockPartNumber ?? '', row.stock, row.piece, mm === undefined ? '' : Math.round(mm * 10) / 10, mm === undefined ? '' : Number(num(mm / MM_PER_INCH, 1))],
      });
    }
  }
  for (const segment of design.instances.segments) {
    if (covered.has(segment.id) || runIds.has(segment.id)) continue;
    const wire = findWire(db, segment.def);
    if (isLooseStock(wire)) continue;
    const isTrunk = segment.id === trunk?.id;
    const runs = runsOfTrunk(design, db, segment.id);
    const piece = isTrunk ? 'trunk' : (segment.role ?? segment.id).replace(/\s*\(.*$/, '');
    const lengths =
      isTrunk && header.variation !== undefined
        ? [{ pn: header.variation.pn, mm: header.variation.mm as number | undefined }]
        : isTrunk && header.variations.length > 0
          ? header.variations.map((v) => ({ pn: v.pn, mm: v.mm as number | undefined }))
          : [{ pn: '', mm: segment.lengthMm }];
    for (const each of lengths) {
      const length = { pn: each.pn, mm: cutWithRuns(each.mm, runs) };
      const key = [wire?.id ?? segment.def, piece, length.mm ?? '', length.pn].join('|');
      const found = folds.get(key);
      if (found !== undefined) {
        found.quantity += 1;
        found.segments.push(segment.id, ...runs.ids);
        continue;
      }
      folds.set(key, {
        key,
        quantity: 1,
        segments: [segment.id, ...runs.ids],
        cells: [
          wire?.partNumber ?? '',
          wire?.label ?? segment.def,
          piece,
          length.mm === undefined ? '' : Math.round(length.mm * 10) / 10,
          length.mm === undefined ? '' : Number(num(length.mm / MM_PER_INCH, 1)),
        ],
      });
    }
  }
  const sorted = [...folds.values()].sort((a, b) => compareStrings(a.key, b.key));
  const paired = sorted.some((f) => f.pair !== undefined);
  return {
    name: 'Cut list',
    headers: paired ? [...CUT_LIST_HEADERS, CUT_LIST_PAIR_HEADER] : CUT_LIST_HEADERS,
    rows: sorted.map((f) => [...f.cells, f.quantity, f.key.split('|')[3] as string, f.segments.join(' '), ...(paired ? [f.pair ?? ''] : [])]),
  };
}

/* ------------------------------------------------------------------ *
 * Crimp list
 * ------------------------------------------------------------------ */

export const CRIMP_LIST_HEADERS = [
  'connector',
  'connector_part_number',
  'cavity',
  'wires',
  'wire_mm2',
  'contact_part_number',
  'contact',
  'seal_part_number',
  'seal',
  'plug_part_number',
  'plug',
  'strip_mm',
  'crimp_height_mm',
  'tool_part_number',
  'tool',
  'notes',
] as const;

/**
 * One row per cavity of every crimp housing in the design (`cavityRows`):
 * the wires in it, its contact, seal or plug, the strip length and crimp
 * height, and the tool. Empty (headers only) for a design with no crimp
 * housings on record.
 */
export function crimpListTable(design: CableDesign, db: Db): Table {
  const rows = designCavities(design, db).map((r) => {
    const connector = findConnector(db, design.instances.connectors.find((c) => c.id === r.instance)?.def ?? '');
    const area = r.wires.every((w) => w.areaMm2 !== undefined) && r.wires.length > 0 ? Math.round(r.wires.reduce((s, w) => s + (w.areaMm2 ?? 0), 0) * 1000) / 1000 : '';
    return [
      r.instance,
      connector?.partNumber ?? '',
      r.pin,
      r.wires.map((w) => `${w.segment}.${w.path}@${w.end}`).join(' '),
      area,
      r.contact?.partNumber ?? '',
      r.contact?.label ?? '',
      r.seal?.partNumber ?? '',
      r.seal?.label ?? '',
      r.plug?.partNumber ?? '',
      r.plug?.label ?? '',
      r.stripMm ?? '',
      r.crimpHeightMm ?? '',
      r.tool?.partNumber ?? '',
      r.tool?.label ?? '',
      r.note ?? '',
    ];
  });
  return { name: 'Crimp list', headers: CRIMP_LIST_HEADERS, rows };
}
