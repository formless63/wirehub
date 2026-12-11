/**
 * The BOM as a document: the cable's **product part number** in the header,
 * then its lines grouped the way purchasing and the bench think — boards,
 * connectors, wire, shells & hardware, discrete parts — with kits as an
 * informational note and every part without a part number flagged beside the
 * numbering scheme's proposal (never applied).
 *
 * The lines are `deriveBom`'s: this file only groups and annotates them, so
 * the printed BOM and the structured BOM can never disagree. A length family
 * (a PN ending in an `X` placeholder) fans the trunk out to one line per
 * variation PN; the family notation is a heading, never a part number.
 */

import {
  findPcba,
  findWire,
  foldParts,
  formatMassValue,
  kitsContaining,
  placedDesign,
  type CableDesign,
  type Db,
  type KnownPartNumber,
  type PartNumberScheme,
  type PnKind,
  type PnSuggestion,
} from '@wirehub/model';
import type { DepictionSource } from '@wirehub/layout';
import { catalogDepictions } from '@wirehub/layout';

import { costLineOf, deriveCost, formatMoney, type CostPricing, type CostSummary } from './cost.ts';
import { deriveBom, type BomCategory, type BomLine } from './bom.ts';
import { deriveMass, hasMassData, wireMassAt, type DesignMass, type LineMass } from './mass.ts';
import { footHtml, headerFrameCss, headerHtml, sheetHeader, type DocumentFacts, type SheetHeader } from './bench/header.ts';
import type { PaperId, TitleBlockLayoutId } from './frame/index.ts';
import { trunkSides } from './bench/model.ts';
import { trunkSegment, type DrawingMeta } from './drawing/model.ts';
import { brandSheetCss } from './drawing/brand-font.ts';
import { SHEET_STYLESHEET } from './styles.ts';
import { BENCH_STYLESHEET } from './bench/styles.ts';
import { compareStrings, escapeHtml, escapeMarkdownCell, facts } from './text.ts';
import { num } from './units.ts';
import { cutWithRuns, runsOfTrunk } from './runs.ts';
import { suppliedEnds } from './supplied.ts';

/** The design with its trunk at another length (a length family's variation). */
export function designAtTrunkLength(design: CableDesign, trunkId: string | undefined, mm: number): CableDesign {
  if (trunkId === undefined) return design;
  return { ...design, instances: { ...design.instances, segments: design.instances.segments.map((s) => (s.id === trunkId ? { ...s, lengthMm: mm } : s)) } };
}

/** What one line of a loose bundle (by its BOM key) totals with the trunk at `mm`. */
function looseTotalAt(design: CableDesign, db: Db, trunkId: string | undefined, mm: number, key: string): number | undefined {
  const at = designAtTrunkLength(design, trunkId, mm);
  return foldParts(at, db, { supplied: suppliedEnds(at, db) }).folds.find((f) => f.key === key)?.cutMm;
}

/* ------------------------------------------------------------------ *
 * Model
 * ------------------------------------------------------------------ */

export type BomSection = 'subassemblies' | 'boards' | 'connectors' | 'terminations' | 'wire' | 'shells' | 'discretes' | 'items';

export const BOM_SECTIONS: readonly { id: BomSection; title: string }[] = [
  { id: 'subassemblies', title: 'Sub-assemblies' },
  { id: 'boards', title: 'Boards' },
  { id: 'connectors', title: 'Connectors' },
  { id: 'terminations', title: 'Contacts, seals & plugs' },
  { id: 'wire', title: 'Wire' },
  { id: 'shells', title: 'Shells & hardware' },
  { id: 'discretes', title: 'Discrete parts' },
  // an assembly's other children (labels, packaging, documents, kits): a design's BOM never has one
  { id: 'items', title: 'Other items' },
];

const SECTION_OF: Readonly<Record<BomCategory, BomSection>> = {
  subassembly: 'subassemblies',
  pcba: 'boards',
  connector: 'connectors',
  termination: 'terminations',
  wire: 'wire',
  assembly: 'wire',
  shell: 'shells',
  hardware: 'shells',
  component: 'discretes',
};

const PN_KIND_OF: Readonly<Record<BomCategory, PnKind>> = {
  subassembly: 'design',
  pcba: 'pcba',
  connector: 'connector',
  termination: 'mechanical-other',
  wire: 'wire',
  assembly: 'mechanical-other',
  shell: 'shell',
  hardware: 'fastener',
  component: 'component',
};

/** A problem the sheet reports beside its lines. */
export interface BomSheetProblem {
  code: string;
  message: string;
}

/** One printed line: a BOM line (or, for a family's trunk, one per variation), annotated. */
export interface BomSheetLine {
  section: BomSection;
  /** the BOM line's `key` */
  sourceKey: string;
  category: BomCategory;
  /** the part number the definition carries */
  sku?: string;
  state: 'mapped' | 'unmapped';
  /** quantity as printed (a numeric string) */
  quantity: string;
  unit: 'each' | 'ft';
  /** a family's trunk: the variation PN this quantity is for */
  variationPn?: string;
  ref: string;
  label: string;
  /** where it goes: `Source end`, `trunk (6 ft)` */
  location: string;
  instances: string[];
  /** boards: the bare PCB behind a populated board, its revision and build */
  board?: { bare?: string; rev?: string; build?: string; jumpers?: string };
  /** wire: the stock's manufacturer and the length in mm */
  wire?: { manufacturer?: string; mm?: number };
  /** a loose bundle's line (`BomLine.loose`): one wire or the covering, its length the total pulled */
  loose?: NonNullable<BomLine['loose']>;
  /** a sub-assembly: the design it places and the pinned revision (absent: working copy) */
  subassembly?: { design: string; rev?: number };
  notes: string;
  /** an unmapped part: the numbering scheme's proposal (never applied) */
  proposal?: PnSuggestion;
  /** why it is unmapped */
  reason?: string;
  /** the line's derived mass (`mass.ts`); present when the sheet has a `mass` */
  mass?: LineMass;
}

export interface BomSheet {
  header: SheetHeader;
  /** the product PN (or each variation PN of a family) */
  products: string[];
  lines: BomSheetLine[];
  /** kits that ship any of these parts — information, never a BOM line */
  kits: { sku: string; label: string; parts: string[] }[];
  blockers: BomSheetProblem[];
  warnings: BomSheetProblem[];
  /** a design with no product PN: the scheme's proposal for one */
  productProposal?: PnSuggestion;
  /** the notes that change what you buy (`deriveBom`'s roll-up) */
  notes: string[];
  /** unit and extended cost and the total; absent when nothing is priced */
  cost?: CostSummary;
  /** derived mass per line and for one unit; absent when no part has a recorded mass */
  mass?: DesignMass;
  /** what the sheet is of, for its wording (`design` when absent; an item BOM says `item`) */
  subject?: string;
}

export interface BomSheetOptions {
  drawing?: DrawingMeta;
  /** a family's suffix to print one variation */
  variation?: string;
  /** the saved revision number */
  revision?: number;
  document?: { number?: string; revision?: string; status?: string };
  facts?: DocumentFacts;
  /** the numbering scheme and every number in use — given them, unmapped parts carry a proposal */
  partNumbers?: { scheme: PartNumberScheme; known: readonly KnownPartNumber[] };
  /** jumper settings for boards come from the artwork's population */
  depictions?: boolean | DepictionSource;
  generatedAt?: string;
  /** list each sub-assembly's parts instead of one line for it (`BomOptions.explode`) */
  explode?: boolean;
  /** cables in the build: quantity breaks in the cost roll-up are read at this (default 1) */
  buildQty?: number;
  /** planning prices for the cost roll-up (`CostPricing`): live sheets only, never a saved revision's */
  pricing?: CostPricing;
  /** the paper the sheet prints on, the title-block layout and the checker (the shared frame, `frame/`) */
  paper?: PaperId;
  titleBlock?: TitleBlockLayoutId;
  checked?: string;
  /** internal: the designs whose BOM is being costed above this one (a sub-assembly's roll-up), a cycle guard */
  assemblyStack?: readonly string[];
}

function vendorOf(specRef: string | undefined): string | undefined {
  const first = specRef?.trim().split(/\s+/)[0];
  return first === undefined || first === '' ? undefined : first;
}

function jumpersOf(source: DepictionSource | undefined, def: string): string | undefined {
  const parts = source?.meta(def)?.components?.parts ?? [];
  const jumpers = parts.filter((p) => p.kind === 'jumper' && (p.state === 'bridged' || p.state === 'open'));
  if (jumpers.length === 0) return undefined;
  return [...jumpers]
    .sort((a, b) => compareStrings(a.ref, b.ref))
    .map((p) => `${p.ref} ${p.state === 'bridged' ? 'closed' : 'open'}`)
    .join(' · ');
}

function depictionSourceOf(option: boolean | DepictionSource | undefined): DepictionSource | undefined {
  if (option === false || option === undefined) return undefined;
  if (option === true) {
    try {
      return catalogDepictions();
    } catch {
      return undefined;
    }
  }
  return option;
}

const MM_PER_FT = 304.8;

/** The title-block facts of a sheet printed from these options: the BOM's, the build sheet's and the continuity spec's header. */
export function sheetHeaderOf(design: CableDesign, db: Db, options: BomSheetOptions & { title?: string }, kind: string): SheetHeader {
  return sheetHeader(design, db, {
    kind,
    ...(options.title === undefined ? {} : { title: options.title }),
    ...(options.drawing === undefined ? {} : { drawing: options.drawing }),
    ...(options.variation === undefined ? {} : { variation: options.variation }),
    ...(options.document === undefined ? {} : { document: options.document }),
    ...(options.facts === undefined ? {} : { facts: options.facts }),
    ...(options.generatedAt === undefined ? {} : { generatedAt: options.generatedAt }),
    ...(options.paper === undefined ? {} : { paper: options.paper }),
    ...(options.titleBlock === undefined ? {} : { titleBlock: options.titleBlock }),
    ...(options.checked === undefined ? {} : { checked: options.checked }),
  });
}

export function deriveBomSheet(design: CableDesign, db: Db, options: BomSheetOptions = {}): BomSheet {
  const header = sheetHeaderOf(design, db, options, 'BILL OF MATERIALS');
  // identical parts share a line, as on the drawing sheet; a revision released before (its sidecar carries `rules`) keeps the fold it was released with
  const bom = deriveBom(design, db, { ...(options.explode === true ? { explode: true } : {}), ...(options.drawing?.rules === undefined || options.drawing.rules === 'bands-1' || options.drawing.rules === 'bands-2' || options.drawing.rules === 'bands-3' || options.drawing.rules === 'bands-4' || options.drawing.rules === 'bands-5' || options.drawing.rules === 'bands-6' || options.drawing.rules === 'bands-7' ? { groupParts: true } : {}) });
  const source = depictionSourceOf(options.depictions);
  const variations = header.variation !== undefined ? [header.variation] : header.variations.filter(() => header.family !== undefined);
  const products = header.productPn !== undefined ? [header.productPn] : variations.map((v) => v.pn);

  const propose = (category: BomCategory, ref: string, label: string): PnSuggestion | undefined => {
    if (options.partNumbers === undefined) return undefined;
    try {
      return options.partNumbers.scheme.suggest({ kind: PN_KIND_OF[category], label, id: ref }, options.partNumbers.known);
    } catch {
      return undefined;
    }
  };
  const productProposal =
    header.productPn === undefined && header.family === undefined && options.partNumbers !== undefined
      ? (() => {
          try {
            return options.partNumbers.scheme.suggest({ kind: 'design', label: design.label, id: design.id }, options.partNumbers.known);
          } catch {
            return undefined;
          }
        })()
      : undefined;

  // where a part goes, in bench words: the end it sits at (a shell's screws at their shell's end)
  const sides = trunkSides(design, db);
  const mech = design.instances.mechanical ?? [];
  const trunkRun = trunkSegment(design, db)?.id;
  const runIds = new Set(design.instances.segments.map((s) => s.id));
  const onSideRun = (instance: string): boolean =>
    trunkRun !== undefined &&
    design.joints.some((j) => (j.a.instance === instance && runIds.has(j.b.instance) && j.b.instance !== trunkRun) || (j.b.instance === instance && runIds.has(j.a.instance) && j.a.instance !== trunkRun));
  const whereOf = (line: BomLine): string => {
    if (line.category === 'wire' || line.category === 'subassembly') return line.location;
    // a contact's provenance is its cavity (`j2:1`): it sits where its connector does
    const placeOf = (instance: string): string => {
      let id = instance.split(':')[0] ?? '';
      for (let guard = 0; guard < 4; guard += 1) {
        const m = mech.find((x) => x.id === id);
        if (m?.attachedTo === undefined) break;
        id = m.attachedTo;
      }
      return id;
    };
    const id = placeOf(line.provenance[0] ?? '');
    // a board jointed to a run other than the trunk sits between runs, not at an end of the cable
    if (line.category === 'pcba' && line.provenance.some((p) => onSideRun(placeOf(p)))) return line.location;
    // a line folded from several places (two occurrences of one board) names an end only when they all sit there
    const placed = new Set(line.provenance.map((p) => sides.get(placeOf(p))));
    const side = placed.size === 1 ? sides.get(id) : undefined;
    // a grouped line of one part at both ends says so (its places are listed by instance)
    if (placed.size > 1 && line.grouped === true && [...placed].every((p) => p === 'a' || p === 'b')) return 'Both ends';
    if (placed.size > 1) return line.location;
    const end = side === 'a' ? 'Source end' : side === 'b' ? 'Destination end' : undefined;
    // a line of one part serving several roles (two identical plugs grouped) names the end alone
    const roles = [...new Set(line.provenance.map((p) => design.instances.connectors.find((c) => c.id === placeOf(p))?.role))];
    const role = roles.length === 1 ? roles[0] : undefined;
    return facts([end, line.category === 'connector' || line.category === 'termination' ? role : undefined]) || line.location;
  };

  const trunkId = trunkSegment(design, db)?.id;
  const trunkRuns = runsOfTrunk(design, db, trunkId ?? '');
  // a loose bundle's total at one variation: every cut summed again with the trunk at that length
  const looseAt = (key: string, mm: number): number | undefined => looseTotalAt(design, db, trunkId, mm, key);
  const annotate = (line: BomLine, variation?: { pn: string; mm: number }): BomSheetLine => {
    const isWire = line.category === 'wire';
    // a family's trunk at one variation: that length plus its longest pass-through run, as the BOM cuts it
    const mm = isWire ? (variation === undefined ? (line.totalMm ?? line.length?.mm) : line.loose !== undefined ? looseAt(line.key, variation.mm) : cutWithRuns(variation.mm, trunkRuns)) : undefined;
    // feet to the hundredth (500 mm is 1.64 ft, not 2): `num` alone rounds to whole units
    const quantity = isWire && mm !== undefined ? num(mm / MM_PER_FT, 2).replace(/\.?0+$/, '') : String(line.qty);
    const out: BomSheetLine = {
      section: SECTION_OF[line.category],
      sourceKey: line.key,
      category: line.category,
      ...(line.partNumber === undefined ? {} : { sku: line.partNumber }),
      state: line.partNumber === undefined ? 'unmapped' : 'mapped',
      quantity,
      unit: isWire && mm !== undefined ? 'ft' : 'each',
      ...(variation === undefined ? {} : { variationPn: variation.pn }),
      ref: line.ref,
      label: line.label,
      location: whereOf(line),
      instances: [...line.provenance].sort(compareStrings),
      // a run with no length is counted, not measured: say so where the quantity would be read
      notes: isWire && mm === undefined ? ['length not set: no cut length to order by', line.detail].filter((x) => x !== undefined && x !== '').join(' · ') : (line.detail ?? ''),
    };
    if (line.category === 'pcba') {
      const pcba = findPcba(db, line.ref);
      const jumpers = jumpersOf(source, line.ref);
      out.board = {
        ...(pcba?.partNumber === undefined ? {} : { bare: pcba.partNumber }),
        ...(pcba?.revision === undefined ? {} : { rev: pcba.revision }),
        ...(pcba?.build === undefined ? {} : { build: pcba.build }),
        ...(jumpers === undefined ? {} : { jumpers }),
      };
    }
    if (line.subassembly !== undefined) out.subassembly = line.subassembly;
    if (isWire) {
      const wire = findWire(db, line.ref);
      const manufacturer = wire?.manufacturer ?? vendorOf(wire?.specRef);
      out.wire = { ...(manufacturer === undefined ? {} : { manufacturer }), ...(mm === undefined ? {} : { mm }) };
    }
    if (line.loose !== undefined) out.loose = line.loose;
    if (out.state === 'unmapped' && line.loose?.named === false) {
      // nothing to number: the bundle has not said which wire this is
      out.reason = 'the bundle names no stock for it (cutFrom)';
    } else if (out.state === 'unmapped') {
      out.reason = 'the definition carries no part number';
      const proposal = propose(line.category, line.ref, line.label);
      if (proposal !== undefined) out.proposal = proposal;
    }
    return out;
  };

  const lines: BomSheetLine[] = [];
  for (const line of bom.lines) {
    const fansOut = line.category === 'wire' && header.family !== undefined && variations.length > 0 && trunkId !== undefined && line.provenance.includes(trunkId);
    if (fansOut) for (const v of variations) lines.push(annotate(line, v));
    else lines.push(annotate(line));
  }
  const order = BOM_SECTIONS.map((s) => s.id);
  lines.sort((a, b) => order.indexOf(a.section) - order.indexOf(b.section));

  // kits: which orderable kits carry any of these parts (information only)
  const kitMap = new Map<string, { sku: string; label: string; parts: Set<string> }>();
  const anchors = new Set(bom.lines.filter((l) => l.category === 'connector' || l.category === 'pcba' || l.category === 'shell').map((l) => l.ref));
  for (const line of bom.lines) {
    const kind = line.category === 'shell' || line.category === 'hardware' || line.category === 'termination' ? 'mechanical' : line.category;
    for (const kit of kitsContaining(db, { kind: kind as never, def: line.ref })) {
      // a kit that only shares a screw with this cable is not this cable's kit
      if (!kit.contents.some((c) => anchors.has(c.part.def))) continue;
      const entry = kitMap.get(kit.sku) ?? { sku: kit.sku, label: kit.label, parts: new Set<string>() };
      entry.parts.add(line.label);
      kitMap.set(kit.sku, entry);
    }
  }
  const kits = [...kitMap.values()]
    .map((k) => ({ sku: k.sku, label: k.label, parts: [...k.parts].sort(compareStrings) }))
    .sort((a, b) => compareStrings(a.sku, b.sku));

  const warnings: BomSheetProblem[] = lines
    .filter((l) => l.state === 'unmapped')
    .map((l) => ({ code: 'unmapped', message: `${l.label} (${l.ref}) has no part number` }));

  // a sub-assembly's cost is its own roll-up, at what this build takes of it
  const buildQty = options.buildQty !== undefined && Number.isFinite(options.buildQty) && options.buildQty >= 1 ? Math.floor(options.buildQty) : 1;
  const stack = options.assemblyStack ?? [design.id];
  const subassemblies = new Map<string, CostSummary | undefined>();
  for (const line of lines) {
    if (line.subassembly === undefined || subassemblies.has(line.sourceKey)) continue;
    const opened = placedDesign(db, { id: line.instances[0] ?? line.ref, def: line.subassembly.design, ...(line.subassembly.rev === undefined ? {} : { rev: line.subassembly.rev }) });
    if (opened === undefined || !opened.ok || stack.includes(opened.placed.design.id)) {
      subassemblies.set(line.sourceKey, undefined);
      continue;
    }
    const own = deriveBomSheet(opened.placed.design, opened.placed.db, {
      depictions: false,
      buildQty: buildQty * Number(line.quantity),
      assemblyStack: [...stack, opened.placed.design.id],
      ...(options.pricing === undefined ? {} : { pricing: options.pricing }),
    });
    subassemblies.set(line.sourceKey, own.cost);
  }
  const cost = deriveCost(design, db, lines, { ...(options.buildQty === undefined ? {} : { buildQty: options.buildQty }), ...(subassemblies.size === 0 ? {} : { subassemblies }), ...(options.pricing === undefined ? {} : { pricing: options.pricing }) });
  // mass: per line (a family's trunk at its variation's length) and the design's own total
  const derived = deriveMass(design, db, { bom, explode: options.explode === true, assemblyStack: stack });
  const mass = hasMassData(derived) ? derived : undefined;
  if (mass !== undefined) {
    const byKey = new Map(mass.lines.map((l) => [l.key, l]));
    for (const line of lines) {
      const own = byKey.get(line.sourceKey);
      if (own === undefined) continue;
      const { key: _k, category: _c, ref: _r, label: _l, partNumber: _p, qty: _q, instances: _i, ...lineMass } = own;
      line.mass = line.variationPn !== undefined && line.wire?.mm !== undefined ? wireMassAt(lineMass, line.wire.mm) : lineMass;
    }
  }
  return {
    header,
    products,
    lines,
    kits,
    blockers: [],
    warnings,
    ...(productProposal === undefined ? {} : { productProposal }),
    notes: bom.notes.map((n) => n.text),
    ...(cost === undefined ? {} : { cost }),
    ...(mass === undefined ? {} : { mass }),
  };
}

/* ------------------------------------------------------------------ *
 * HTML
 * ------------------------------------------------------------------ */

function qtyText(line: BomSheetLine): string {
  return line.unit === 'ft' ? `${line.quantity} ft` : line.quantity;
}

function partCell(line: BomSheetLine): string {
  if (line.sku !== undefined) return `<span class="cs-sku">${escapeHtml(line.sku)}</span>`;
  return `<span title="${escapeHtml(line.reason ?? 'No part number')}">—</span>${
    line.proposal === undefined
      ? ''
      : `<span class="cs-proposal" title="${escapeHtml(`${line.proposal.explanation}${line.proposal.fallback ? ' (next free number — no pattern applied)' : ''}`)}">proposed ${escapeHtml(line.proposal.pn)}</span>`
  }`;
}

function describe(line: BomSheetLine): string {
  const extra: string[] = [];
  if (line.subassembly !== undefined) extra.push(line.subassembly.rev === undefined ? 'working copy (not frozen)' : `Rev ${line.subassembly.rev}`, 'see its own build sheet');
  if (line.board !== undefined) {
    if (line.board.bare !== undefined) extra.push(`bare PCB ${line.board.bare}`);
    extra.push(...[line.board.rev, line.board.build].filter((s): s is string => s !== undefined));
  }
  // never the maker in the printed build sheet:
  // `line.wire.manufacturer` still carries it, for a caller that wants it
  return `<span class="cs-desc">${escapeHtml(line.label)}</span>${extra.length === 0 ? '' : `<span class="cs-meta"> ${escapeHtml(extra.join(' · '))}</span>`}${
    line.board?.jumpers === undefined ? '' : `<span class="cs-jumpers">${escapeHtml(line.board.jumpers)}</span>`
  }`;
}

function costCells(sheet: BomSheet, line: BomSheetLine): string {
  const priced = costLineOf(sheet.cost, line);
  // a planning price says where it came from on hover (absent on a record-price roll-up: its bytes stay as they were)
  const from = priced?.source === 'offer' ? ` title="${escapeHtml(`${priced.supplier ?? 'offer'}, ${priced.offeredOn ?? ''}${priced.bought === undefined ? '' : `; buys ${priced.bought}`}`)}"` : priced?.bought !== undefined ? ` title="${escapeHtml(`minimum order: buys ${priced.bought}`)}"` : '';
  return priced === undefined ? '<td class="cs-num">—</td><td class="cs-num">—</td>' : `<td class="cs-num"${from}>${escapeHtml(formatMoney(priced.unitPrice))}${priced.unit === 'm' ? '/m' : ''}</td><td class="cs-num">${escapeHtml(formatMoney(priced.extended, priced.currency))}</td>`;
}

/** A line's mass as printed: `16.4 g`, `≥ 39 g`, or a dash. */
function massCellText(mass: LineMass | undefined): string {
  return mass === undefined ? '—' : (formatMassValue({ g: mass.g, bound: mass.bound }) ?? '—');
}

/** What the summary names as without a mass (or, `floors`, only at least): the line's label and its instances. */
function massGapsText(mass: DesignMass, floors = false): string {
  const label = new Map(mass.lines.map((l) => [l.key, l.label]));
  const out: string[] = [];
  for (const m of mass.missing.filter((x) => (x.reason === 'lower-bound') === floors)) {
    const what = m.line === undefined ? m.record : (label.get(m.line) ?? m.record);
    const why = m.reason === 'no-length' ? 'no length' : m.reason === 'no-definition' ? 'not in the library' : m.reason === 'subassembly' ? (m.detail ?? 'sub-assembly') : undefined;
    const text = `${what} (${[m.instances.join(' '), why].filter((x) => x !== undefined && x !== '').join(', ')})`;
    if (!out.includes(text)) out.push(text);
  }
  return out.join('; ');
}

/** `Mass, one unit: ≥ 182.4 g — without a mass: …` */
export function massSummaryText(mass: DesignMass): string {
  const total = formatMassValue(mass.total) ?? 'unknown';
  const gaps = massGapsText(mass);
  const floors = massGapsText(mass, true);
  return `Mass, one unit: ${total}${gaps === '' ? '' : ` — without a mass: ${gaps}`}${floors === '' ? '' : ` — at least (a lower bound per metre): ${floors}`}`;
}

function sectionHtml(sheet: BomSheet, section: BomSection, title: string): string {
  const rows = sheet.lines.filter((l) => l.section === section);
  if (rows.length === 0) return '';
  const body = rows
    .map(
      (line) =>
        `<tr class="${line.state === 'unmapped' ? 'cs-is-unmapped' : ''}" data-key="${escapeHtml(line.sourceKey)}"><td class="cs-num">${line.category === 'wire' && line.unit !== 'ft' ? `<span class="cs-flag" title="This run has no length: set it on the design to order and cut it">NO LENGTH</span>` : escapeHtml(qtyText(line))}</td><td>${partCell(line)}</td><td>${describe(
          line,
        )}</td><td>${escapeHtml(line.variationPn ?? line.location)}<span class="cs-refs">${escapeHtml(line.instances.join(' '))}</span></td>${sheet.cost === undefined ? '' : costCells(sheet, line)}${sheet.mass === undefined ? '' : `<td class="cs-num">${escapeHtml(massCellText(line.mass))}</td>`}</tr>`,
    )
    .join('');
  const head = `<th class="cs-num">Qty</th><th>Part</th><th>Description</th><th>${section === 'wire' ? 'For' : 'Where'}</th>${sheet.cost === undefined ? '' : '<th class="cs-num">Unit</th><th class="cs-num">Extended</th>'}${sheet.mass === undefined ? '' : '<th class="cs-num">Mass</th>'}`;
  return `<section class="cs-section cs-bom-sec" data-section="${section}"><h2 class="cs-section__h">${escapeHtml(title)}</h2><table class="cs-table cs-bomtable"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></section>`;
}

function costHtml(cost: CostSummary): string {
  const row = (what: string, amount: string): string => `<tr><td>${escapeHtml(what)}</td><td class="cs-num">${escapeHtml(amount)}</td></tr>`;
  const rows = [row('Materials', formatMoney(cost.materials, cost.currency))];
  if (cost.labour !== undefined) rows.push(row(`Labour (${cost.labour.minutes} min${cost.labour.ratePerHour === undefined ? '' : ` at ${formatMoney(cost.labour.ratePerHour)}/h`})`, cost.labour.cost === undefined ? 'not priced' : formatMoney(cost.labour.cost, cost.currency)));
  rows.push(row('Total, one unit', formatMoney(cost.total, cost.currency)));
  if (cost.buildQty > 1) rows.push(row(`Total, ${cost.buildQty} units (prices at ${cost.buildQty}-off quantities)`, formatMoney(cost.buildTotal, cost.currency)));
  return `<section class="cs-section cs-cost" data-section="cost"><h2 class="cs-section__h">Cost</h2><table class="cs-table cs-costtable"><tbody>${rows.join('')}</tbody></table>${
    cost.notes.length === 0 ? '' : `<ul class="cs-notes">${cost.notes.map((n) => `<li>${escapeHtml(n)}</li>`).join('')}</ul>`
  }</section>`;
}

export function bomSheetBody(sheet: BomSheet): string {
  const parts: string[] = ['<div class="cs-root cs-sheet cs-bench wh-sheet-col">', `<style>${SHEET_STYLESHEET}${BENCH_STYLESHEET}${headerFrameCss(sheet.header)}${brandSheetCss()}</style>`, headerHtml(sheet.header)];
  if (sheet.header.productPn === undefined && sheet.header.family === undefined) {
    parts.push(
      `<p class="cs-callout">No part number for this ${escapeHtml(sheet.subject ?? 'design')}.${
        sheet.productProposal === undefined ? '' : ` Proposed: <strong>${escapeHtml(sheet.productProposal.pn)}</strong> <span class="cs-meta">${escapeHtml(sheet.productProposal.explanation)}</span>`
      }</p>`,
    );
  }
  if (sheet.header.family !== undefined && sheet.header.variation === undefined && sheet.header.variations.length > 0) {
    parts.push(
      `<table class="cs-table cs-variations"><thead><tr><th>Part number</th><th>Length</th></tr></thead><tbody>${sheet.header.variations
        .map((v) => `<tr><td class="cs-sku">${escapeHtml(v.pn)}</td><td>${escapeHtml(`${v.mm} mm · ${v.feet}${v.overallMm === undefined ? '' : ` (${v.overallMm} mm overall)`}`)}</td></tr>`)
        .join('')}</tbody></table>`,
    );
  }
  for (const { id, title } of BOM_SECTIONS) parts.push(sectionHtml(sheet, id, title));
  if (sheet.cost !== undefined) parts.push(costHtml(sheet.cost));
  if (sheet.mass !== undefined) parts.push(`<section class="cs-section cs-mass" data-section="mass"><p class="cs-meta">${escapeHtml(massSummaryText(sheet.mass))}</p></section>`);
  if (sheet.kits.length > 0) {
    parts.push(
      `<section class="cs-section"><h2 class="cs-section__h">Kits</h2><p class="cs-meta">Information only — kits are never BOM lines.</p><ul class="cs-notes">${sheet.kits
        .map((k) => `<li><span class="cs-sku">${escapeHtml(k.sku)}</span> <span>${escapeHtml(k.label)} — ${escapeHtml(k.parts.join(', '))}</span></li>`)
        .join('')}</ul></section>`,
    );
  }
  const problems = [...sheet.blockers, ...sheet.warnings.filter((w) => w.code !== 'unmapped')];
  if (problems.length > 0) {
    parts.push(`<section class="cs-section"><h2 class="cs-section__h">Problems</h2><ul class="cs-notes">${problems.map((p) => `<li><span class="cs-tag">${escapeHtml(p.code)}</span> <span>${escapeHtml(p.message)}</span></li>`).join('')}</ul></section>`);
  }
  parts.push(footHtml(sheet.header), '</div>');
  return parts.join('');
}

/* ------------------------------------------------------------------ *
 * Markdown (Documents › Copy)
 * ------------------------------------------------------------------ */

function costMarkdown(cost: CostSummary, line: BomSheetLine): string {
  const priced = costLineOf(cost, line);
  return priced === undefined ? '— | —' : `${formatMoney(priced.unitPrice)}${priced.unit === 'm' ? '/m' : ''} | ${formatMoney(priced.extended, priced.currency)}`;
}

export function bomSheetMarkdown(sheet: BomSheet): string {
  const h = sheet.header;
  const pn = h.productPn ?? (h.family !== undefined ? `${h.family} family: ${h.variations.map((v) => v.pn).join(', ')}` : 'no part number');
  const out: string[] = [
    `# Bill of materials — ${h.title}`,
    '',
    `**${pn}** · Rev ${h.revision ?? '—'}${h.release === undefined ? '' : ` · ${h.release}`} · ${h.designId} · ${h.status}`,
    '',
  ];
  if (sheet.productProposal !== undefined && h.productPn === undefined && h.family === undefined) out.push(`Proposed part number: ${sheet.productProposal.pn} (${sheet.productProposal.explanation})`, '');
  for (const { id, title } of BOM_SECTIONS) {
    const rows = sheet.lines.filter((l) => l.section === id);
    if (rows.length === 0) continue;
    out.push(`## ${title}`, '', `| Qty | Part | Description | Where | Refs |${sheet.cost === undefined ? '' : ' Unit | Extended |'}${sheet.mass === undefined ? '' : ' Mass |'}`, `| ---: | :--- | :--- | :--- | :--- |${sheet.cost === undefined ? '' : ' ---: | ---: |'}${sheet.mass === undefined ? '' : ' ---: |'}`);
    for (const line of rows) {
      const part = line.sku ?? `—${line.proposal === undefined ? '' : ` (proposed ${line.proposal.pn})`}`;
      // never the maker in the printed description:
      // `line.wire.manufacturer` still carries it, for a caller that wants it
      const desc = facts([
        line.label,
        line.subassembly === undefined ? undefined : line.subassembly.rev === undefined ? 'working copy (not frozen)' : `Rev ${line.subassembly.rev}`,
        line.board?.bare === undefined ? undefined : `bare PCB ${line.board.bare}`,
        line.board?.build,
        line.board?.jumpers,
      ]);
      const where = line.variationPn ?? line.location;
      out.push(`| ${escapeMarkdownCell(qtyText(line))} | ${escapeMarkdownCell(part)} | ${escapeMarkdownCell(desc)} | ${escapeMarkdownCell(where)} | ${escapeMarkdownCell(line.instances.join(' '))} |${sheet.cost === undefined ? '' : ` ${costMarkdown(sheet.cost, line)} |`}${sheet.mass === undefined ? '' : ` ${escapeMarkdownCell(massCellText(line.mass))} |`}`);
    }
    out.push('');
  }
  if (sheet.cost !== undefined) {
    const c = sheet.cost;
    out.push('## Cost', '', `- Materials: ${formatMoney(c.materials, c.currency)}`);
    if (c.labour !== undefined) out.push(`- Labour: ${c.labour.minutes} min${c.labour.cost === undefined ? ' (no rate set)' : `, ${formatMoney(c.labour.cost, c.currency)}`}`);
    out.push(`- Total, one cable: ${formatMoney(c.total, c.currency)}`);
    if (c.buildQty > 1) out.push(`- Total, ${c.buildQty} units: ${formatMoney(c.buildTotal, c.currency)}`);
    for (const n of c.notes) out.push(`- ${n}`);
    out.push('');
  }
  if (sheet.mass !== undefined) out.push(massSummaryText(sheet.mass), '');
  if (sheet.kits.length > 0) {
    out.push('## Kits (information only)', '');
    for (const k of sheet.kits) out.push(`- ${k.sku} ${k.label}: ${k.parts.join(', ')}`);
    out.push('');
  }
  return `${out.join('\n').trimEnd()}\n`;
}
