/**
 * The glossary: the one place WireHub's own words are explained. The `?` sheet lists every entry,
 * the command palette finds them, and a label that uses a term shows its entry on hover
 * (`ui/Term.tsx`, `glossaryTip`). One short sentence or two each; no entry repeats another.
 */

export interface GlossaryEntry {
  id: string;
  term: string;
  /** what it is, for a person who has not met the word */
  text: string;
  /** other words people search with */
  aka?: readonly string[];
}

export const GLOSSARY: readonly GlossaryEntry[] = [
  { id: 'design', term: 'Design', text: 'One assembly as data: the parts placed, the wire segments between them and the joints that connect them. Everything else (nets, BOM, build sheet, drawing) is derived from it.', aka: ['cable', 'assembly'] },
  { id: 'working-copy', term: 'Working copy', text: 'The editable current state of a design. Saving keeps your work; saving a version freezes a copy of it, which a release then makes the one documents and builds use.', aka: ['draft'] },
  { id: 'version', term: 'Version', text: 'A saved, locked copy of a design with the inputs it was made from. Its label (Rev 3, Rev 4-PT1 …) comes from the hub\'s label scheme.', aka: ['revision', 'rev'] },
  { id: 'release', term: 'Release', text: 'The explicit step that makes a saved version the one documents, the lineup and builds use; a released version never changes. Saving a version does not release it.', aka: ['released', 'approve'] },
  { id: 'item', term: 'Item', text: 'One thing the hub numbers and keeps a record of: a part, a board, a design, an assembly or a record of your own type. Every item has a part number, a lifecycle and revisions.', aka: ['record', 'part'] },
  { id: 'item-type', term: 'Item type', text: 'What kind of item a record is and which fields it records. The built-in types have their own editors; an owner adds types of their own under Settings › Item types.', aka: ['custom type', 'kind'] },
  { id: 'lifecycle', term: 'Lifecycle', text: 'Where an item stands: Draft, Released, Superseded (still built while stock lasts) or Obsolete. Set by a person, forward only; only an owner moves it back to Released.', aka: ['status', 'obsolete', 'superseded'] },
  { id: 'working-target', term: 'Working target', text: 'A saved revision marked as the state a sample batch was made from, before the next release: Rev 3-PT1, then PT2 for the next batch of changes.', aka: ['target', 'PT1', 'prototype'] },
  { id: 'structure', term: 'Structure', text: 'What an item is made of, as lines: a child item, a quantity in a unit, designators and alternates. Shown as an indented BOM; derived for designs, written by a person for assemblies.', aka: ['BOM', 'lines'] },
  { id: 'where-used', term: 'Where used', text: 'Every design, kit and assembly that uses an item, and which of their saved revisions froze it.', aka: ['usage', 'parents'] },
  { id: 'adopt', term: 'Adopt', text: 'Move a design from an older revision of a placed board, hardware part or design to a newer one; what it changes is listed first.', aka: ['newer revision', 'upgrade'] },
  { id: 'correction', term: 'Correction', text: 'A new board revision copied from one already in use (Rev6 → Rev6.1), so the used revision never changes in place.', aka: ['Rev6.1'] },
  { id: 'change-order', term: 'Change order', text: 'A numbered record of revisions that change together, with a reason, reviewers and what happens to stock. Releasing it releases all of them at once.', aka: ['CO', 'ECO', 'ECN'] },
  { id: 'deviation', term: 'Deviation', text: 'A permission to build one released revision differently for a quantity, batches, serials or until a date. It never changes the revision.', aka: ['waiver', 'concession'] },
  { id: 'approved-maker', term: 'Approved maker', text: 'Who makes a part and their part number, marked preferred, approved, alternate, not for new use or obsolete. It can change without a new revision.', aka: ['AML', 'manufacturer', 'MPN'] },
  { id: 'customer-number', term: 'Customer number', text: 'A customer\'s own part number for an item, with their revision. One customer\'s number belongs to one item only.', aka: ['other number', 'customer part number'] },
  { id: 'segment', term: 'Segment', text: 'One run of a wire stock in a design, with a source end (a) and a destination end (b). A stock can be used for several segments.', aka: ['run', 'wire run'] },
  { id: 'joint', term: 'Joint', text: 'A connection between two terminals: a conductor end and a pin or pad. Joints are the only stored connection facts; nets are derived from them.', aka: ['connection', 'solder'] },
  { id: 'net', term: 'Net', text: 'Everything electrically connected, derived from the joints, bonds and the boards’ internal links. Never edited directly.' },
  { id: 'bond', term: 'Bond', text: 'Pins of one connector that are simply common (often its grounds), kept as one node. How they are joined (a bus wire, solder bridges, a strap) is the builder’s choice.', aka: ['pin bond', 'common'] },
  { id: 'bridge', term: 'Bridge', text: 'A joint between two pins of the same part, drawn as a short bus. Several bridges on one connector can become a bond.', aka: ['jumper'] },
  { id: 'pigtail', term: 'Pigtail', text: 'A short lead from a shield or drain, landed on a pin like any conductor end.', aka: ['drain', 'shield'] },
  { id: 'sub-assembly', term: 'Sub-assembly', text: 'A design placed inside another design, pinned to one of its versions or following its working copy.', aka: ['subassembly', 'partial'] },
  { id: 'occurrence', term: 'Occurrence', text: 'One placement of a board in a design. The same board can occur several times; each occurrence can carry its own firmware settings.', aka: ['placement', 'instance'] },
  { id: 'build', term: 'Build', text: 'One population of a board: which parts are fitted, bridged or left off. A board revision can have several builds.', aka: ['board build', 'population', 'variant'] },
  { id: 'interface', term: 'Pinout', text: 'What each position of a connector carries (signals and roles), kept apart from the physical body so one body serves many pinouts.', aka: ['interface'] },
  { id: 'recipe', term: 'Recipe', text: 'How a design was derived from devices in Find a design. A design remembers its recipe, so a later library change can re-derive it; a hand edit shows as drift.', aka: ['derived', 'drift'] },
  { id: 'combination', term: 'Combination', text: 'A set of existing library parts that could meet a requirement, checked as valid, invalid or unknown.', aka: ['explore', 'alternative'] },
  { id: 'product', term: 'Product', text: 'A family of builds sold under one name, with variants that differ in length, colour or an option. Each variant is documented by a design.', aka: ['family'] },
  { id: 'lineup', term: 'Lineup', text: 'Every variant of every product in one table, with its number, design and status, for a shop or ERP to read.', aka: ['catalogue', 'catalog'] },
  { id: 'part-number', term: 'Part number', text: 'The number a part or design is ordered by. The hub’s numbering scheme checks numbers and suggests the next free one.', aka: ['pn'] },
  { id: 'pack', term: 'Pack', text: 'A versioned bundle of library records from a store. Its records are read-only until you fork one.', aka: ['catalog pack'] },
  { id: 'module', term: 'Module', text: 'Adds behaviour: a domain’s signals and connectors, an importer, rules or a numbering scheme.', aka: ['extension', 'domain'] },
  { id: 'lot', term: 'Lot', text: 'Stock of one item received together, at one location, with its own code, supplier and cost.' },
  { id: 'reservation', term: 'Reservation', text: 'Stock held for an open build of a design, line by line, until the units are made or the hold is released.', aka: ['hold', 'open build'] },
  { id: 'ledger', term: 'Ledger', text: 'Every stock movement in order: received, moved, adjusted, consumed, returned. Never edited.', aka: ['movements'] },
  { id: 'unit', term: 'Unit', text: 'One made item with its own serial, and the tests recorded against it.', aka: ['serial'] },
  { id: 'batch', term: 'Batch', text: 'A written record of units made: the good and failed count, optional serials and a batch code, against a design revision or a printed part. Never changed afterwards.', aka: ['made'] },
  { id: 'planning-price', term: 'Planning price', text: 'What a part is expected to cost when it must be bought: the newest dated supplier offer, else the record\'s catalog price. Distinct from the stock cost typed on a received lot.', aka: ['price'] },
  { id: 'agent-checkpoint', term: 'Token checkpoint', text: 'All the change sets one API token made, reviewed together in History and undoable together in one new change set.', aka: ['token'] },
  { id: 'job', term: 'Job', text: 'Work the hub runs in the background: an import, a 3D model build, a native tool run. System jobs are the hub’s own housekeeping.' },
  { id: 'change-set', term: 'Change set', text: 'One save: every record it changed, who made it and when. History lists change sets and can restore a record from one.', aka: ['history', 'commit'] },
];

const BY_ID = new Map(GLOSSARY.map((entry) => [entry.id, entry] as const));

export function glossaryEntry(id: string): GlossaryEntry | undefined {
  return BY_ID.get(id);
}

/** A term's hover text (`Term: what it is`), or `undefined` for an id the glossary does not have. */
export function glossaryTip(id: string): string | undefined {
  const entry = BY_ID.get(id);
  return entry === undefined ? undefined : `${entry.term}: ${entry.text}`;
}
