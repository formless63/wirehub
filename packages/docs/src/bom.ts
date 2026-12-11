/**
 * `deriveBom(design, db)` — every physical part the cable consumes, as a printed BOM.
 *
 * The fold (which instances are one line, how many) is `foldParts` in `@wirehub/model`, shared
 * with the design's structure lines (`designStructure`); this module formats the lines and
 * states the gaps.
 *
 * The BOM is not authored anywhere. It is a fold of the design's instances
 * against the definition library: four connector instances of the same def
 * with the same role are one line of quantity four; three 220 µF tantalums at
 * the SCART head are one line of quantity three at that location; a 1830 mm
 * trunk is one line whose length is printed in both millimetres (what the
 * spec says) and feet and inches (what the bench cuts to).
 *
 * Three rules the shape follows:
 *
 * 1. **Every line names the instances that produced it.** `provenance` is not
 *    decoration: a tech holding a sheet that says "3 × 220 µF" needs to know
 *    they are `c1`, `c2`, `c3` and which signal each couples, and a buyer
 *    reconciling a count needs to see the fold.
 * 2. **A PCBA is one part, not its contents.** The board's own capacitors are
 *    the board vendor's BOM. What this document must pin down is *which*
 *    board: part number, revision and build, because `PCA-00101 Rev6 CPL
 *    Basic` and `PCA-00101 Rev6 CPL Full` are the same PCB and different
 *    cables.
 * 3. **Missing identity is reported, never invented.** Where a definition
 *    carries no part number the line says so and the gap is listed, rather
 *    than a plausible number being folded out of a citation string.
 */

import {
  designInstances,
  wireRangeText,
  insulationRangeText,
  findComponent,
  findConnector,
  findInstance,
  findMechanical,
  findPcba,
  findWire,
  fittedSeparately,
  foldParts,
  flattenSubassemblies,
  hasSubassemblies,
  humanizeNote,
  kitsContaining,
  passThroughRuns,
  placedDesign,
  validateDesign,
  wireEndsOf,
  resolveElementPath,
  awgOfMm2,
  type CableDesign,
  type Db,
  type Element,
  type Issue,
  type PartFold,
  type Uom,
} from '@wirehub/model';

import { byKeys, compareStrings, facts } from './text.ts';
import { wireDisplayName } from '@wirehub/model';
import { lengthFromMm, type Length } from './units.ts';
import { suppliedEnds } from './supplied.ts';

/* ------------------------------------------------------------------ *
 * Types
 * ------------------------------------------------------------------ */

/**
 * `assembly` is an end the contract manufacturer supplies terminated (a
 * mechanical `supplies`); `subassembly` is another design placed in this one
 * (`instances.subassemblies`), bought or built as one part by its own number.
 */
export type BomCategory = 'wire' | 'subassembly' | 'assembly' | 'pcba' | 'connector' | 'termination' | 'shell' | 'hardware' | 'component';

/**
 * Print order: what you cut, what you populate, what you terminate with, what
 * houses it, what fastens the housing shut, what you solder in loose
 * (: shells and hardware sit between the connector they
 * enclose and the discretes, matching build order — house the plug, close the
 * shell, then the inline components).
 */
export const BOM_CATEGORY_ORDER: readonly BomCategory[] = [
  'subassembly',
  'wire',
  'assembly',
  'pcba',
  'connector',
  'termination',
  'shell',
  'hardware',
  'component',
];

const CATEGORY_LABEL: Readonly<Record<BomCategory, string>> = {
  subassembly: 'Sub-assembly',
  wire: 'Wire stock',
  assembly: 'Sub-assembly',
  pcba: 'PCBA',
  connector: 'Connector',
  termination: 'Contact, seal or plug',
  shell: 'Shell',
  hardware: 'Hardware',
  component: 'Component',
};

export interface BomLine {
  /** deterministic identity of this fold; stable across runs */
  key: string;
  category: BomCategory;
  /** pieces for `ea`; the same number of pieces for wire, whose length is separate */
  qty: number;
  /**
   * The unit `qty` counts in (`Uom`, `@wirehub/model`). Every line of this document counts pieces
   * (`ea`, a stock line's length is `length`/`totalMm`), so released documents keep their bytes;
   * the design's structure lines (`designStructure`) carry stock as a length in metres.
   */
  unit: Uom;
  /** definition id the line folds */
  ref: string;
  label: string;
  /** catalog / manufacturer part number, when the definition carries one */
  partNumber?: string;
  /** the value a buyer orders on: `220 µF`, `Rev6 · CPL Basic`, `1830 mm (6 ft 0 in)` */
  value?: string;
  /** where in the assembly it sits */
  location: string;
  /** secondary identity: family, gender, spec ref, per-instance notes */
  detail?: string;
  /** per-piece length, for wire lines */
  length?: Length;
  /** qty × per-piece length, for wire lines */
  totalMm?: number;
  /**
   * instance ids that produced this line, sorted; a contact, seal or plug
   * line names its cavities instead (`j2:1`, the connector instance and pin)
   */
  provenance: string[];
  /** the definition's own citation */
  src?: string;
  /** folded from lines of one part that serve different places (`groupParts`) */
  grouped?: true;
  /**
   * A sub-assembly line: the design it places and the revision (absent: the
   * working copy). Its build is that design's own build sheet; its cost, that
   * design's own roll-up.
   */
  subassembly?: { design: string; rev?: number };
  /**
   * A line of a loose bundle (`WireDefinition.build` `loose`): one wire, or the covering, pulled
   * for it. One piece whose length is the sum of every cut from that stock (`cuts` of them).
   * `named` is false when the bundle names no stock for the element: the line then describes the
   * element itself and carries no part number.
   */
  loose?: { kind: 'wire' | 'covering'; bundle: string; element: string; cuts: number; named: boolean };
}

/** How the BOM treats sub-assemblies, and whether identical parts share a line. */
export interface BomOptions {
  /**
   * One line per part: connectors, shells, hardware and components of one definition share a line
   * whatever role or plug they serve (two identical RCA plugs, a mold on each), their places and
   * instances listed — as the drawing sheet's BOM groups them. Off (the default) keeps the model's
   * fold (`foldParts`: per role, per attached plug), as a revision released before prints it.
   */
  groupParts?: boolean;
  /**
   * List each sub-assembly's parts instead of one line for it (the parts of
   * the placed designs, all the way down, folded with this design's own).
   * Needs the design library (`Db.assemblies`); without it the lines stay one each.
   */
  explode?: boolean;
}

/** A branch of the assembly — an audio whip, a light-gun leg, a TRS pigtail. */
export interface BomAssembly {
  key: string;
  kind: 'whip' | 'leg' | 'branch';
  label: string;
  segment?: {
    instance: string;
    ref: string;
    label: string;
    length?: Length;
  };
  terminations: {
    instance: string;
    ref: string;
    label: string;
    role?: string;
  }[];
  provenance: string[];
}

/** A build-or-buy topic a note touches. */
export type BomTopic =
  | 'drain-policy'
  | 'housing'
  | 'wire-stock'
  | 'component-value'
  | 'unwired'
  | 'build-option'
  | 'prep'
  | 'length';

export interface BomNote {
  /** `notes[0]`, `w1.role`, `u2.note` — where the sentence actually lives */
  source: string;
  /** 0-based index into `design.notes`, when it is a design note */
  noteIndex?: number;
  text: string;
  topics: BomTopic[];
}

export interface Bom {
  designId: string;
  designLabel: string;
  productRef?: string;
  lines: BomLine[];
  assemblies: BomAssembly[];
  /** the notes that change what you buy or how you build it */
  notes: BomNote[];
  /** identities the catalog cannot supply today, stated rather than invented */
  gaps: string[];
  /** the trunk stock line, when the design has wire in it */
  trunk?: BomLine;
  issues: Issue[];
}

/* ------------------------------------------------------------------ *
 * Where an instance sits
 * ------------------------------------------------------------------ */

/**
 * Which wire ends an instance is soldered to, derived from the joints.
 *
 * End `a` is the console side and end `b` the destination side by house
 * convention, so this is how a board or a plug learns which end of the cable
 * it lives on without anyone authoring it twice.
 */
function attachedEnds(design: CableDesign, instanceId: string): Set<string> {
  return new Set(wireEndsOf(design, instanceId).map((e) => `${e.segment}@${e.end}`));
}

function endSummary(ends: Set<string>): string {
  if (ends.size === 0) return 'no wire joint';
  return [...ends].sort(compareStrings).join(', ');
}

/** The wire ends an instance is soldered to, and the sub-assemblies it lands on. */
function attachesText(design: CableDesign, instanceId: string): string {
  const ends = attachedEnds(design, instanceId);
  const subIds = new Set((design.instances.subassemblies ?? []).map((s) => s.id));
  const subs = new Set<string>();
  for (const joint of design.joints) {
    if (joint.a.instance === instanceId && subIds.has(joint.b.instance)) subs.add(joint.b.instance);
    if (joint.b.instance === instanceId && subIds.has(joint.a.instance)) subs.add(joint.a.instance);
  }
  if (subs.size === 0) return endSummary(ends);
  const subText = `sub-assembl${subs.size === 1 ? 'y' : 'ies'} ${[...subs].sort(compareStrings).join(', ')}`;
  return ends.size === 0 ? subText : `${endSummary(ends)}, ${subText}`;
}

/**
 * Where a part sits: on a one-run design the end of the cable (`sideOf`); with
 * several runs an end of one run is not an end of the cable, so it names the
 * run ends it is joined to (`w1@b, w2@a`).
 */
function placeOf(design: CableDesign, ends: Set<string>): string {
  if (design.instances.segments.length <= 1 || ends.size === 0) return sideOf(ends);
  return endSummary(ends);
}

/** `source end (a)` / `destination end (b)` / `both ends`, from the wire ends. */
function sideOf(ends: Set<string>): string {
  const sides = new Set([...ends].map((entry) => entry.slice(-1)));
  if (sides.size === 0) return 'standalone (no wire)';
  if (sides.size > 1) return 'both ends';
  return sides.has('a') ? 'source end (a)' : 'destination end (b)';
}

/* ------------------------------------------------------------------ *
 * Notes roll-up
 * ------------------------------------------------------------------ */

const TOPIC_PATTERNS: readonly (readonly [BomTopic, RegExp])[] = [
  ['drain-policy', /\bdrain\b/i],
  ['housing', /\bhousing|hood|shell|strain relief|overmold/i],
  ['wire-stock', /\bmini[- ]?coax|\bcoax|wire stock|core-\w/i],
  ['component-value', /\d\s*(Ω|µF|nF|pF|ohms?)\b/i],
  [
    'unwired',
    /\bunwired|not connected|not populated|left unconnected|deliberately cut|unterminated|no use for it\b/i,
  ],
  ['build-option', /\bJP\d|jumper|build option|populated|CPL (Basic|Full)|bridged|SP3T\b/i],
  ['prep', /\btrim(?:med)?|twist(?:ed)?|strip(?:ping)?|splice[sd]?|crimp|solder/i],
  ['length', /\b\d+(?:\.\d+)?\s*(mm|in|ft)\b|\b\d+\s*(?:in|ft)\b/i],
];

function topicsOf(text: string): BomTopic[] {
  return TOPIC_PATTERNS.filter(([, pattern]) => pattern.test(text)).map(([topic]) => topic);
}

/**
 * Every sentence in the design that changes what you buy or how you build it.
 *
 * The catalog puts these in three places — `design.notes`, an instance `note`,
 * and a segment `role` (that is where "bonded multi-core-only housing (SHL-00101)"
 * actually lives) — and a buyer should not have to know which. Sentences that
 * touch no build-or-buy topic are dropped: a roll-up that reprints everything
 * is a roll-up nobody reads.
 */
function rollUpNotes(design: CableDesign, db: Db): BomNote[] {
  const candidates: { source: string; noteIndex?: number; text: string }[] = [];

  (design.notes ?? []).forEach((text, index) => {
    candidates.push({ source: `notes[${index}]`, noteIndex: index, text: humanizeNote(design, db, text) });
  });
  for (const instance of design.instances.connectors) {
    if (instance.role !== undefined) candidates.push({ source: `${instance.id}.role`, text: instance.role });
    if (instance.note !== undefined) candidates.push({ source: `${instance.id}.note`, text: instance.note });
  }
  for (const instance of design.instances.segments) {
    if (instance.role !== undefined) candidates.push({ source: `${instance.id}.role`, text: instance.role });
  }
  for (const instance of design.instances.components) {
    if (instance.note !== undefined) candidates.push({ source: `${instance.id}.note`, text: instance.note });
  }
  for (const instance of design.instances.pcbas) {
    if (instance.note !== undefined) candidates.push({ source: `${instance.id}.note`, text: instance.note });
  }
  for (const instance of design.instances.subassemblies ?? []) {
    if (instance.role !== undefined) candidates.push({ source: `${instance.id}.role`, text: instance.role });
    if (instance.note !== undefined) candidates.push({ source: `${instance.id}.note`, text: instance.note });
  }

  const out: BomNote[] = [];
  for (const candidate of candidates) {
    const topics = topicsOf(candidate.text);
    if (topics.length === 0) continue;
    // A `role` is already printed in the BOM's Location column, and every role
    // names a length ("trunk (6 ft)", "3.5 mm TRS whip"). Only promote one
    // into the roll-up when it says something a length does not — which is
    // how "bonded multi-core-only housing (SHL-00101)" earns its place and
    // "trunk (6 ft)" does not.
    if (candidate.source.endsWith('.role') && topics.every((topic) => topic === 'length')) {
      continue;
    }
    out.push({
      source: candidate.source,
      ...(candidate.noteIndex === undefined ? {} : { noteIndex: candidate.noteIndex }),
      text: candidate.text,
      topics,
    });
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * deriveBom
 * ------------------------------------------------------------------ */

/** `integrated: a, b` — a board's own connector definitions, sorted; undefined when there are none. */
function integratedText(lead: string, entries: { connectorDefId: string }[]): string | undefined {
  if (entries.length === 0) return undefined;
  return `${lead}: ${entries.map((entry) => entry.connectorDefId).sort(compareStrings).join(', ')}`;
}

const WHIP = /\bwhip|pigtail\b/i;
const LEG = /\bleg\b/i;
const TRUNK = /\btrunk\b/i;

/** The line one fold prints, from its first instance (a board line names every place it sits). */
type LineFields = Omit<BomLine, 'qty' | 'provenance'>;

export function deriveBom(design: CableDesign, db: Db, options: BomOptions = {}): Bom {
  if (options.explode === true && hasSubassemblies(design) && db.assemblies !== undefined) {
    // every placed design's parts, as if they were this design's own
    const flat = flattenSubassemblies(design, db);
    const bom = deriveBom(flat.design, flat.db, options.groupParts === true ? { groupParts: true } : {});
    return {
      ...bom,
      notes: rollUpNotes(design, db),
      gaps: [...bom.gaps, ...flat.issues.map((i) => `sub-assembly ${i.where ?? ''}: ${i.message}`)].sort(compareStrings),
      issues: validateDesign(design, db),
    };
  }
  // the fold itself — which instances are one line, and how many — is the model's (`foldParts`),
  // shared with the design's structure lines; this formats each line and states the gaps
  const supplied = suppliedEnds(design, db);
  const { folds } = foldParts(design, db, { supplied });
  const gaps: string[] = [];
  const gapOnce = (gap: string): void => {
    if (!gaps.includes(gap)) gaps.push(gap);
  };
  const runs = passThroughRuns(design, db);
  const componentNotes = new Map<string, string[]>();
  const segmentOf = (id: string) => design.instances.segments.find((s) => s.id === id)!;
  const connectorOf = (id: string) => design.instances.connectors.find((c) => c.id === id)!;
  const pcbaOf = (id: string) => design.instances.pcbas.find((c) => c.id === id)!;

  // a loose bundle's wire or covering: the stock it is cut from, or the element's own description
  const looseLine = (fold: PartFold, loose: NonNullable<PartFold['loose']>): LineFields => {
    const bundle = findWire(db, loose.bundle);
    const stock = loose.named ? findWire(db, fold.def) : undefined;
    const bundleName = bundle === undefined ? loose.bundle : wireDisplayName(db, loose.bundle);
    if (loose.named && stock === undefined) gaps.push(`wire '${bundleName}': '${loose.element}' is cut from '${fold.def}', which is not in the catalog`);
    else if (!loose.named) gaps.push(`wire '${bundleName}': no stock is named for '${loose.element}' (cutFrom), so it is listed without a part number`);
    else if (stock?.partNumber === undefined) gaps.push(`wire '${wireDisplayName(db, fold.def)}': the definition carries no part number`);
    const unlengthed = fold.instances.filter((id) => segmentOf(id)?.lengthMm === undefined);
    if (fold.cutMm === undefined) gaps.push(`${unlengthed.map((id) => `segment ${id}`).join(', ')}: no length recorded, so the ${loose.kind === 'wire' ? 'wire' : 'covering'} cut from ${loose.named ? wireDisplayName(db, fold.def) : bundleName} has no total`);
    const length = fold.cutMm === undefined ? undefined : lengthFromMm(fold.cutMm);
    const element = bundle === undefined ? undefined : resolveElementPath(bundle.structure, loose.element);
    const label = loose.named ? (stock === undefined ? fold.def : wireDisplayName(db, fold.def)) : looseElementText(element, loose.element, loose.kind);
    return {
      key: fold.key,
      category: 'wire',
      unit: 'ea',
      ref: fold.def,
      label,
      ...(stock?.partNumber === undefined ? {} : { partNumber: stock.partNumber }),
      value: length?.text ?? 'length not specified',
      location: bundleName,
      detail: facts([loose.kind === 'wire' ? `${fold.loose!.cuts} ${fold.loose!.cuts === 1 ? 'cut' : 'cuts'}` : `${fold.loose!.cuts} ${fold.loose!.cuts === 1 ? 'piece' : 'pieces'}, cut to each run`]),
      ...(length === undefined ? {} : { length }),
      ...(stock?.src === undefined ? {} : { src: stock.src }),
      loose,
    };
  };

  const lineOf = (fold: PartFold): LineFields => {
    const first = fold.instances[0]!;
    switch (fold.category) {
      case 'wire': {
        if (fold.loose !== undefined) return looseLine(fold, fold.loose);
        let runText: string | undefined;
        for (const id of fold.instances) {
          const instance = segmentOf(id);
          const wire = findWire(db, instance.def);
          const own = runs.filter((r) => r.trunk === instance.id);
          if (own.length > 0) {
            const lengths = own.map((r) => r.lengthMm);
            const ids = own.map((r) => r.segment).join(', ');
            let text: string;
            if (instance.lengthMm !== undefined && lengths.every((l): l is number => l !== undefined)) {
              text = `incl. ${Math.max(...lengths)} mm run out of the breakout (${ids})`;
            } else {
              text = `plus the runs out of the breakout (${ids}), length TBD`;
              gaps.push(`segment ${instance.id}: the runs out of breakout ${own[0]!.breakout} (${ids}) have no length — the ${wire === undefined ? instance.def : wireDisplayName(db, instance.def)} cut is ${instance.lengthMm ?? '?'} mm plus the longest run`);
            }
            if (id === first) runText = text;
          }
          if (wire === undefined) {
            gaps.push(`segment ${instance.id}: wire definition '${instance.def}' is not in the catalog`);
          } else if (wire.partNumber === undefined) {
            gaps.push(`wire '${wireDisplayName(db, wire.id)}': the definition carries no part number`);
          }
          if (instance.lengthMm === undefined) {
            gaps.push(`segment ${instance.id}: no length recorded — cut length must come from the SWI`);
          }
        }
        const instance = segmentOf(first);
        const wire = findWire(db, instance.def);
        const length = fold.cutMm === undefined ? undefined : lengthFromMm(fold.cutMm);
        return {
          key: fold.key,
          category: 'wire',
          unit: 'ea',
          ref: instance.def,
          // the neutral construction name, never the maker
          label: wire === undefined ? instance.def : wireDisplayName(db, instance.def),
          ...(wire?.partNumber === undefined ? {} : { partNumber: wire.partNumber }),
          value: length?.text ?? 'length not specified',
          location: instance.role ?? 'wire run',
          // never the maker here either (it stays in the wire's own detail view
          // and the wire spec sheet only); a figure-8 gives both dimensions
          detail: facts([
            wire?.profile !== undefined
              ? `${wire.profile.widthMm} × ${wire.profile.heightMm} mm figure-8`
              : wire?.odMm === undefined
                ? undefined
                : `Ø ${wire.odMm} mm`,
            runText,
          ]),
          ...(length === undefined ? {} : { length }),
          ...(wire?.src === undefined ? {} : { src: wire.src }),
        };
      }
      case 'pcba': {
        // every occurrence of one board is one line with its count; the places it sits are listed
        let location: string | undefined;
        for (const id of fold.instances) {
          const side = placeOf(design, attachedEnds(design, id));
          if (location === undefined) location = side;
          else if (!location.split('; ').includes(side)) location = `${location}; ${side}`;
          if (findPcba(db, fold.def) === undefined) gaps.push(`pcba ${id}: definition '${fold.def}' is not in the catalog`);
        }
        const pcba = findPcba(db, fold.def);
        return {
          key: fold.key,
          category: 'pcba',
          unit: 'ea',
          ref: fold.def,
          label: pcba?.label ?? fold.def,
          ...(pcba?.partNumber === undefined ? {} : { partNumber: pcba.partNumber }),
          value: facts([pcba?.revision, pcba?.build]),
          location: location!,
          detail: facts([
            pcba?.kicadProject,
            integratedText('integrated', (pcba?.integratedConnectors ?? []).filter((entry) => !fittedSeparately(entry))),
            integratedText('without (fitted separately)', (pcba?.integratedConnectors ?? []).filter(fittedSeparately)),
          ]),
          ...(pcba?.src === undefined ? {} : { src: pcba.src }),
        };
      }
      case 'connector': {
        const connector = findConnector(db, fold.def);
        if (fold.key.startsWith(`connector|${fold.def}|fitted to `)) {
          // a board's own connector fitted separately: bought and fitted with the cable, one per board occurrence
          for (const id of fold.instances) {
            if (connector === undefined) gaps.push(`pcba ${id}: connector definition '${fold.def}' is not in the catalog`);
            else if (connector.partNumber === undefined) gapOnce(`connector '${connector.label}': no part number in the catalog — order by description`);
          }
          const board = pcbaOf(first);
          const pcba = findPcba(db, board.def);
          const entry = (pcba?.integratedConnectors ?? []).find((e) => fittedSeparately(e) && e.connectorDefId === fold.def)!;
          return {
            key: fold.key,
            category: 'connector',
            unit: 'ea',
            ref: fold.def,
            label: connector?.label ?? fold.def,
            ...(connector?.partNumber === undefined ? {} : { partNumber: connector.partNumber }),
            value: facts([connector?.family, connector?.gender]),
            location: placeOf(design, attachedEnds(design, first)),
            detail: facts([
              connector === undefined ? undefined : `${connector.pins.length} pins`,
              `fitted to ${pcba?.label ?? board.def} (${entry.terminalPrefix}) when the cable is built`,
            ]),
            ...(connector?.src === undefined ? {} : { src: connector.src }),
          };
        }
        for (const id of fold.instances) {
          // A connector is orderable by its own part number. One with none keeps
          // the honest "order by description" gap — a kit is
          // a different stock item (data model v2 §7.1), never a stand-in for it.
          if (connector === undefined) gaps.push(`connector ${id}: definition '${fold.def}' is not in the catalog`);
          else if (connector.partNumber === undefined) gapOnce(`connector '${connector.label}': no part number in the catalog — order by description`);
        }
        const instance = connectorOf(first);
        const identity = connector?.partNumber;
        // the kits that ship this connector, as information beside the line
        const kits = connector === undefined
          ? []
          : kitsContaining(db, { kind: 'connector', def: connector.id }).map((kit) => kit.sku).sort(compareStrings);
        // pre-made-lead (e.g. RCA male/female, BNC male are usually bought as
        // finished whips) — the connector is the factory-terminated end of a
        // purchased lead, not a part the bench solders or crimps; the line
        // stays a 'connector' BOM line (still orderable, still shown at its
        // role) but flags that no termination step belongs to it.
        const preMadeLead = connector?.sourcing === 'pre-made-lead';
        return {
          key: fold.key,
          category: 'connector',
          unit: 'ea',
          ref: instance.def,
          label: connector?.label ?? instance.def,
          ...(identity === undefined ? {} : { partNumber: identity }),
          value: facts([connector?.family, connector?.gender]),
          location: instance.role ?? 'unspecified',
          detail: facts([
            preMadeLead ? 'purchased pre-made lead — not terminated on the bench' : undefined,
            connector === undefined ? undefined : `${connector.pins.length} pins`,
            kits.length === 0 ? undefined : `kit ${kits.join(', ')}`,
            `attaches: ${attachesText(design, instance.id)}`,
          ]),
          ...(connector?.src === undefined ? {} : { src: connector.src }),
        };
      }
      case 'termination': {
        // a contact, seal or plug, counted per cavity; a tool is not consumed (the build sheet lists it)
        const part = findMechanical(db, fold.def)!;
        if (part.partNumber === undefined) gapOnce(`${part.kind} '${part.label}': no part number in the catalog`);
        const instance = connectorOf(first.slice(0, first.lastIndexOf(':')));
        return {
          key: fold.key,
          category: 'termination',
          unit: 'ea',
          ref: part.id,
          label: part.label,
          ...(part.partNumber === undefined ? {} : { partNumber: part.partNumber }),
          value: facts([part.kind, part.termination?.plating]),
          location: instance.role ?? 'unspecified',
          detail: facts([
            part.kind === 'contact' ? wireRangeText(part.termination) : insulationRangeText(part.termination),
            `in ${instance.id}`,
          ]),
          ...(part.src === undefined ? {} : { src: part.src }),
        };
      }
      case 'component': {
        const component = findComponent(db, fold.def);
        for (const id of fold.instances) {
          const instance = design.instances.components.find((c) => c.id === id)!;
          if (component === undefined) {
            gaps.push(`component ${id}: definition '${fold.def}' is not in the catalog`);
          } else if (component.partNumber === undefined) {
            gapOnce(`component '${component.label}'${component.value === undefined ? '' : ` (${component.value})`}: no part number in the catalog`);
          }
          if (instance.note !== undefined) {
            const bucket = componentNotes.get(fold.key);
            const entry = `${id}: ${instance.note}`;
            if (bucket === undefined) componentNotes.set(fold.key, [entry]);
            else bucket.push(entry);
          }
        }
        const instance = design.instances.components.find((c) => c.id === first)!;
        return {
          key: fold.key,
          category: 'component',
          unit: 'ea',
          ref: instance.def,
          label: component?.label ?? instance.def,
          ...(component?.partNumber === undefined ? {} : { partNumber: component.partNumber }),
          ...(component?.value === undefined ? {} : { value: component.value }),
          location: instance.location ?? 'inline',
          ...(component?.src === undefined ? {} : { src: component.src }),
        };
      }
      case 'assembly':
      case 'shell':
      case 'hardware': {
        const def = findMechanical(db, fold.def);
        for (const id of fold.instances) {
          if (def === undefined) gaps.push(`mechanical instance ${id}: definition '${fold.def}' is not in the catalog`);
          else if (def.partNumber === undefined) gapOnce(`mechanical '${def.label}': no part number in the catalog`);
        }
        const instance = (design.instances.mechanical ?? []).find((m) => m.id === first)!;
        const bought = supplied.find((s) => s.instance === instance.id);
        const attached = instance.attachedTo === undefined ? undefined : findInstance(design, instance.attachedTo);
        const attachedConnector =
          attached?.kind === 'connector'
            ? design.instances.connectors.find((c) => c.id === attached.id)
            : undefined;
        const location =
          bought !== undefined
            ? `${bought.side === 'a' ? 'source' : 'destination'} end — supplied terminated by the contract manufacturer`
            : (attachedConnector?.role ?? (instance.attachedTo === undefined ? 'unspecified' : instance.attachedTo));
        return {
          key: fold.key,
          category: fold.category,
          unit: 'ea',
          ref: instance.def,
          label: def?.label ?? instance.def,
          ...(def?.partNumber === undefined ? {} : { partNumber: def.partNumber }),
          ...(def?.revision === undefined ? {} : { value: `Rev${def.revision}` }),
          location,
          ...(bought !== undefined
            ? { detail: `in it: ${[...bought.covers].sort(compareStrings).join(', ')}` }
            : instance.attachedTo === undefined
              ? {}
              : { detail: `attaches: ${instance.attachedTo}` }),
          ...(def?.src === undefined ? {} : { src: def.src }),
        };
      }
      case 'subassembly': {
        // one line each, by the placed design's number
        let placed: CableDesign | undefined;
        for (const id of fold.instances) {
          const instance = (design.instances.subassemblies ?? []).find((s) => s.id === id)!;
          const opened = placedDesign(db, instance);
          const p = opened?.ok === true ? opened.placed.design : undefined;
          if (id === first) placed = p;
          if (opened !== undefined && !opened.ok) {
            gaps.push(`sub-assembly ${id}: ${opened.issue.message}`);
          } else if (p?.productRef === undefined) {
            gapOnce(`design '${p?.label ?? 'Unavailable sub-assembly'}': no product part number — order or build it by name`);
          }
        }
        const instance = (design.instances.subassemblies ?? []).find((s) => s.id === first)!;
        const rev = instance.rev;
        return {
          key: fold.key,
          category: 'subassembly',
          unit: 'ea',
          ref: instance.def,
          label: placed?.label ?? instance.def,
          ...(placed?.productRef === undefined ? {} : { partNumber: placed.productRef }),
          value: rev === undefined ? 'working copy (not frozen)' : `Rev ${rev}`,
          location: instance.role ?? 'sub-assembly',
          detail: facts([`design ${instance.def}`, rev === undefined ? 'working copy (not frozen)' : `Rev ${rev}`, 'built to its own build sheet']),
          ...(placed?.src === undefined ? {} : { src: placed.src }),
          subassembly: { design: instance.def, ...(rev === undefined ? {} : { rev }) },
        };
      }
    }
  };

  /* --- finish the lines ------------------------------------------- */
  const lines: BomLine[] = folds.map((fold) => {
    const fields = lineOf(fold);
    const provenance = fold.provenance;
    const notes = componentNotes.get(fold.key);
    const detail =
      notes === undefined
        ? fields.detail
        : facts([fields.detail, [...notes].sort(compareStrings).join('; ')]);
    const line: BomLine = {
      ...fields,
      ...(detail === undefined || detail === '' ? {} : { detail }),
      qty: fold.pieces,
      provenance,
    };
    if (line.category === 'wire' && line.length !== undefined) {
      line.totalMm = line.length.mm * line.qty;
    }
    if (line.detail === '') delete line.detail;
    if (line.value === '') delete line.value;
    return line;
  });

  if (options.groupParts === true) lines.splice(0, lines.length, ...groupIdentical(lines));

  lines.sort(
    byKeys<BomLine>(
      (line) => String(BOM_CATEGORY_ORDER.indexOf(line.category)),
      (line) => line.partNumber ?? '~',
      (line) => line.ref,
      (line) => line.location,
    ),
  );

  const trunk =
    lines.find((line) => line.category === 'wire' && TRUNK.test(line.location)) ??
    lines.find((line) => line.category === 'wire');

  return {
    designId: design.id,
    designLabel: design.label,
    ...(design.productRef === undefined ? {} : { productRef: design.productRef }),
    lines,
    assemblies: deriveAssemblies(design, db),
    notes: rollUpNotes(design, db),
    gaps: [...gaps].sort(compareStrings),
    ...(trunk === undefined ? {} : { trunk }),
    issues: validateDesign(design, db),
  };
}

/** The categories whose lines are one part whatever it serves (a board, a contact per cavity, a supplied end keep theirs; stock, one cut length). */
const GROUPED: ReadonlySet<BomCategory> = new Set(['wire', 'connector', 'shell', 'hardware', 'component']);

/** What makes two lines one part: the definition, its number and value; for stock, its cut length too. */
function partIdentity(line: BomLine): string {
  // a loose bundle's line is a total, never merged with a cut of the same stock
  return [line.category, line.ref, line.partNumber ?? '', line.value ?? '', line.category === 'wire' ? String(line.length?.mm ?? '') : '', ...(line.loose === undefined ? [] : [line.key])].join('|');
}

/**
 * Lines of one part merged (`BomOptions.groupParts`): same category, definition, part number and
 * value. The first line's key and wording; quantities added; places and details joined, each once
 * ("attaches: j3, j4"); instances merged.
 */
function groupIdentical(lines: readonly BomLine[]): BomLine[] {
  const out: BomLine[] = [];
  const merged = new Map<string, BomLine[]>();
  for (const line of lines) {
    if (!GROUPED.has(line.category)) {
      out.push(line);
      continue;
    }
    const id = partIdentity(line);
    const list = merged.get(id);
    if (list === undefined) {
      merged.set(id, [line]);
      out.push(line);
    } else list.push(line);
  }
  return out.map((line) => {
    if (!GROUPED.has(line.category)) return line;
    const list = merged.get(partIdentity(line))!;
    if (list.length === 1) return line;
    const once = (values: (string | undefined)[]): string[] => [...new Set(values.filter((v): v is string => v !== undefined && v !== ''))];
    // details are "a · b · attaches: x" facts: each fact once, the attachments joined
    const attaches: string[] = [];
    const rest: string[] = [];
    for (const detail of list.map((l) => l.detail ?? '')) {
      for (const fact of detail.split(' · ').filter((f) => f !== '')) {
        if (fact.startsWith('attaches: ')) attaches.push(...fact.slice('attaches: '.length).split(', '));
        else rest.push(fact);
      }
    }
    const detail = facts([...once(rest), attaches.length === 0 ? undefined : `attaches: ${once(attaches).sort(compareStrings).join(', ')}`]);
    const { detail: _detail, totalMm: _total, ...first } = line;
    const qty = list.reduce((sum, l) => sum + l.qty, 0);
    return {
      ...first,
      qty,
      ...(line.category === 'wire' && line.length !== undefined ? { totalMm: line.length.mm * qty } : {}),
      location: once(list.map((l) => l.location)).join('; '),
      ...(detail === '' ? {} : { detail }),
      provenance: [...new Set(list.flatMap((l) => l.provenance))].sort(compareStrings),
      grouped: true as const,
    };
  });
}

/* ------------------------------------------------------------------ *
 * Whips and legs
 * ------------------------------------------------------------------ */

/**
 * The branches of the assembly, as things you build separately.
 *
 * A whip is usually a segment (a 450 mm 2-core audio lead) with its
 * own plugs on the far end — but not always: a TRS jack inset in a hood or a
 * board-mounted jack are legs with no wire stock of their own, and a build sheet that
 * only looked at segments would silently drop them.
 */
function deriveAssemblies(design: CableDesign, db: Db): BomAssembly[] {
  const out: BomAssembly[] = [];
  const claimed = new Set<string>();

  const connectorsOn = (segmentId: string): BomAssembly['terminations'] => {
    const ids = new Set<string>();
    for (const joint of design.joints) {
      for (const [near, far] of [
        [joint.a, joint.b],
        [joint.b, joint.a],
      ] as const) {
        if (near.instance !== segmentId) continue;
        if (design.instances.connectors.some((c) => c.id === far.instance)) ids.add(far.instance);
      }
    }
    return [...ids]
      .sort(compareStrings)
      .map((id) => {
        const instance = design.instances.connectors.find((c) => c.id === id);
        const def = instance?.def ?? '';
        const connector = findConnector(db, def);
        return {
          instance: id,
          ref: def,
          label: connector?.label ?? def,
          ...(instance?.role === undefined ? {} : { role: instance.role }),
        };
      });
  };

  for (const segment of design.instances.segments) {
    const role = segment.role ?? '';
    if (TRUNK.test(role)) continue;
    const wire = findWire(db, segment.def);
    const terminations = connectorsOn(segment.id);
    for (const termination of terminations) claimed.add(termination.instance);
    out.push({
      key: `assembly|${segment.id}`,
      kind: LEG.test(role) ? 'leg' : WHIP.test(role) ? 'whip' : 'branch',
      label: role === '' ? `branch ${segment.id}` : role,
      segment: {
        instance: segment.id,
        ref: segment.def,
        label: wire === undefined ? segment.def : wireDisplayName(db, segment.def),
        ...(segment.lengthMm === undefined ? {} : { length: lengthFromMm(segment.lengthMm) }),
      },
      terminations,
      provenance: [segment.id, ...terminations.map((t) => t.instance)].sort(compareStrings),
    });
  }

  for (const connector of design.instances.connectors) {
    const role = connector.role ?? '';
    if (claimed.has(connector.id)) continue;
    if (!WHIP.test(role) && !LEG.test(role)) continue;
    const definition = findConnector(db, connector.def);
    out.push({
      key: `assembly|${connector.id}`,
      kind: LEG.test(role) ? 'leg' : 'whip',
      label: role,
      terminations: [
        {
          instance: connector.id,
          ref: connector.def,
          label: definition?.label ?? connector.def,
          role,
        },
      ],
      provenance: [connector.id],
    });
  }

  out.sort(byKeys<BomAssembly>((assembly) => assembly.key));
  return out;
}

/**
 * A loose bundle's element in words, for a line with no stock named: `20 AWG wire, red`,
 * `Sleeve, PET braid, Ø 8 mm`. The gauge is the nearest AWG to the conductor's area.
 */
export function looseElementText(element: Element | undefined, path: string, kind: 'wire' | 'covering'): string {
  if (element?.kind === 'conductor') {
    return [element.areaMm2 === undefined ? 'Wire' : `${awgOfMm2(element.areaMm2)} AWG wire`, element.color ?? element.label ?? path].join(', ');
  }
  if (element?.kind === 'insulation') {
    return [element.label ?? 'Covering', element.material, element.odMm === undefined ? undefined : `Ø ${element.odMm} mm`].filter((part) => part !== undefined && part !== '').join(', ');
  }
  return kind === 'wire' ? `Wire ${path}` : `Covering ${path}`;
}

/** Human label for a category, for renderers that group by it. */
export function bomCategoryLabel(category: BomCategory): string {
  return CATEGORY_LABEL[category];
}

/** Total wire consumed per stock definition, in millimetres. */
export function wireConsumption(bom: Bom): { ref: string; label: string; mm: number }[] {
  const totals = new Map<string, { ref: string; label: string; mm: number }>();
  for (const line of bom.lines) {
    if (line.category !== 'wire' || line.totalMm === undefined) continue;
    const existing = totals.get(line.ref);
    if (existing === undefined) {
      totals.set(line.ref, { ref: line.ref, label: line.label, mm: line.totalMm });
    } else {
      existing.mm += line.totalMm;
    }
  }
  return [...totals.values()].sort(byKeys((entry) => entry.ref));
}

/** Every instance the design declares that produced no BOM line — a leak check. */
export function unaccountedInstances(design: CableDesign, bom: Bom): string[] {
  const accounted = new Set(bom.lines.flatMap((line) => line.provenance));
  return designInstances(design)
    .map((instance) => instance.id)
    .filter((id) => !accounted.has(id))
    .sort(compareStrings);
}
