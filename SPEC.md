# WireHub — Master Spec

Single source of truth for everyone building on this repository. Read this fully before
writing code or data. When this spec and another doc disagree, this spec wins; flag the
conflict rather than silently choosing.

## Mission

An **engineering workshop built on cable assemblies**: capture the cables a shop actually builds as
canonical, machine-readable definitions, from which wiring schematics, build sheets, BOMs,
continuity/test specifications and drawings derive. Extend these working workflows with source-based
visuals, reusable assemblies, native PCB and mechanical tooling, solution exploration, firmware,
workshop records, reproducible jobs and external-agent access. These are incremental extensions;
they retain the current application, storage seams and ordinary draft editing. Saved versions
capture effective inputs; deliberate release may impose stronger criteria than draft work.
The model is hierarchical (cables contain
coax which contain conductors and shields), connectors are reusable library assets composed
of a physical body and a pinout, and PCBAs are first-class black boxes with declared internal
continuity.

This repository is the **open base**. What one shop needs and no other does — its ERP link,
importers for its own file layout, its branding — is a **module** (`docs/modules.md`); what one
shop knows (its devices, its numbering, its rules) is **data** a private pack or Settings supplies. Public catalog data is distributed as **catalog packs**
(`docs/catalog-store.md`). What was deliberately left out of the base is recorded in
`docs/boundaries.md`.

There is currently no 3D renderer for whole cable assemblies; cable documents are 2D. Parts in the
Library may show 3D models (KiCad's library, uploads), and wire stocks render parametrically
in 3D from their definitions.

## The one architectural rule

**The model owns truth.** `@wirehub/model` knows nothing about SVG, React Flow,
coordinates, databases or modules. Every downstream artifact (schematic, build sheet, BOM,
continuity spec, drawing, editor state) derives from the same serialized definition.
Renderers and editors may carry their own presentation metadata, but never inside the
electrical model. Module-owned data rides in `CableDesign.extensions` under the module's id;
the base never interprets it.

## Ground rules

- Library code is local and deterministic — no network calls, no `Date.now()`/randomness.
  Pure functions; loaders take data in and return typed results.
- Every catalog data record carries `"src"`: a short citation for where its values came from
  (a public standard, a datasheet, a measurement, or "synthetic example"). Inferred values
  are flagged in the src text. A working record or design may be saved without one yet (a
  `missing-src` finding); a published pack is where the citation is insisted on.
- **Saving preserves work; it does not certify it** (`save-policy.ts`, `docs/saving-and-findings.md`).
  Findings fall in three classes: (a) representation integrity — two records or parts under one
  id, a sub-assembly placing itself, a malformed field — refuses the save; (b) design findings —
  unknown definitions, missing pins or ports, incompatible or open connections, shop rules,
  missing provenance — are saved with the work and shown compactly; (c) a deliberate release or
  publication names the errors and goes ahead only when they are explicitly acknowledged. An editor gesture is refused only when it introduces (a)
  or names something that is not there (a pin the part lacks); findings already present never
  freeze editing. Authorization, stale-write (`If-Match`) and path/upload safety are unchanged.
- TypeScript strict everywhere; ESM (`"type": "module"`); packages export TS source
  (`main: ./src/index.ts`, `build` = `tsc --noEmit`). IDs are kebab-case strings.
- Zero runtime dependencies in `model`, `catalog` and `modules`. Dev deps pinned:
  typescript 7.0.2, vitest 4.1.11, @types/node 26.1.2. Node ≥ 24. pnpm workspaces.
- Part numbers go through a `PartNumberScheme` (below); no code hard-codes a numbering
  pattern.

## Repository layout

```
SPEC.md                         this file
packages/model/                 @wirehub/model — the canonical model: types, path
                                addressing, validation, nets, trace, bonds, breakouts,
                                part-number schemes, design edits, versions. Zero deps.
packages/catalog/               @wirehub/catalog — the file-backed catalog: loaders over a
  data/                         CatalogSource (filesystem or in-memory), the starter catalog,
  fixtures/v1/                  its frozen copy for snapshot tests, signal-tag builder,
  src/                          artwork (depiction) loading and import
packages/modules/               @wirehub/modules — the module registry (built-in and runtime)
packages/layout/                ELK layout of a design into a drawable graph
packages/render-svg/            deterministic SVG schematics and cross-sections
packages/docs/                  build sheet, BOM, continuity spec, drawing sheet, wire spec
packages/editor-react/          the React editor: canvas, library, wizard, inspectors
modules/                        bundled optional domain modules (pc-serial, networking,
                                pro-audio, av-video, automotive):
                                catalog packs + module objects, offered at first-run setup
apps/studio/                    the app: Vite SPA + Hono server (file store, auth, locks,
                                change history and restore, optional git export, module routes)
specs/                          per-epic build specs (storage seam, Postgres backend)
docs/                           boundaries, module system, catalog store, self-hosting
docker/, compose.yaml           the self-hosted stack in one file (app, PostgreSQL, Garage,
                                the bootstrap/migrate one-shots; profile `backup`:
                                restic through Backrest) — docs/self-hosting.md
site/                           the config generator, published to GitHub Pages
```

---

## Domain model (`packages/model`)

### Wire structure — hierarchical elements

A wire stock is a tree of **elements**. No special-casing of coax: a coax is simply a group
containing a conductor, a dielectric, a shield and a sheath.

```ts
type Element =
  | { kind: 'conductor'; id: string; label?: string; color?: string;
      material?: string; formation?: string;      // e.g. "OFC 7x0.12 mm"
      areaMm2?: number; bare?: boolean;           // bare=true for drain wires
      src?: string }
  | { kind: 'shield'; id: string; label?: string;
      construction: 'braid' | 'spiral' | 'foil' | 'tape';
      material?: string; coveragePct?: string; src?: string }
  | { kind: 'insulation'; id: string; label?: string;   // dielectric / sheath / jacket
      material?: string; odMm?: number; color?: string; src?: string }
  | { kind: 'group'; id: string; label?: string;
      role: 'coax' | 'shielded-core' | 'twisted-pair' | 'bundle' | 'cable';
      children: Element[]; src?: string }
```

- **Electrical elements** (things with terminals): `conductor` and `shield`. Insulation and
  groups have no terminals of their own.
- **Element paths** address elements within a wire definition: `pair-1.white`,
  `overall-shield`, `drain` — dot-joined child ids from the root group's children. Paths must
  resolve uniquely; ids must be unique among siblings.
- A **WireDefinition** is `{ id, label, partNumber?, structure: Element (root group), odMm?,
  bonded?, jacketMarking?, src }`. Lengths live on instances, not definitions.
- **Jacket marking** (`jacketMarking?: { text; method?: 'printed' | 'pressed'; spacingMm?; font? }`):
  the legend on the jacket, printed on the drawing's cutaway. `font` is the id of a font the hub
  holds (`GET /api/settings/branding/fonts`); saving a stock that sets or changes it to one the hub
  does not hold is refused. The marking prints in that face, sized by its widths; a font the hub no
  longer holds leaves the sheet's own face.
- **Bonded sets** (`bonded?: { members: string[]; src }[]`): screens — shields and bare
  conductors (drains) — that touch for the whole length of the stock, so they are one copper
  mass (a foil and the drain laid against it, for example). A screen is in at most one set.
  A stock whose screens are all in one set is **fully bonded**.
- A wire **segment instance** in a design has two ends, `a` and `b`. A wire terminal is
  `(segment, elementPath, end)`. Convention throughout: **end `a` = source side, end `b` =
  destination side**.

Wire stocks can also be composed from a library of parts (conductors, insulations, shields,
jackets) by a **wire recipe** (`wire-recipe.ts`) that compiles to a `WireDefinition`; the
wire builder in the editor writes these.

### Connectors — bodies and interfaces

A connector is the composition of a **body** (the physical part: shell, positions, gender,
family — no signal meaning) and an **interface** (a named pinout: a signal per body
position). The same DE-9 male body carries an RS-232 pinout on one connector and a
PROFIBUS DP pinout on another.

```ts
interface ConnectorBody { id; label; family; gender; positions: { id; label?; … }[];
                          mates?: string; partNumber?; construction?; drawing?;
                          housing?: HousingSpec; src }   // housing: crimp cavities
interface Interface     { id; label; short?; bodies: string[];
                          pins: Record<string, { signal: string; … }>;
                          modes?: { id; label; selectedBy; pins }[]; src }
interface ConnectorDefinition {
  id: string; label: string; family: string; gender?: 'male' | 'female';
  body?: string; interface?: string;           // the composition; pins derive from both
  pins: { id: string; label: string; aliases?: string[]; note?: string }[];
  partNumber?: string; construction?: string; sourcing?: string; src: string;
}
```

A connector may reuse its physical body’s part number, or carry its own stock number for
the body + pinout combination. Different pinouts sharing a body number identify the same
physical part; independently numbered connectors remain separate stock identities.
Existing numbers are never rewritten just to distinguish pinouts in the Library.

Pin ids are strings (`"1"`…`"15"`, `"shell"`, `"tip"`, `"sleeve"`). Signals are vocab ids
(`vocab/signals.json`, extended by domain packs), which is what lets tags, trace and the continuity spec reason about
"which pin is ground".

### Discrete components

```ts
interface ComponentDefinition {
  id: string; label: string;
  kind: string;                      // vocab component-kinds: resistor, capacitor, led, …
  value?: string;                    // "120 Ω", "100 nF"
  partNumber?: string;
  terminals: { id: string; label?: string; polarity?: '+' | '-' }[];
  src: string;
}
```

Two-terminal passives use terminal ids `a` and `b` (polarized parts: `a` = `+`). The same
record kind is the library of the parts placed *on* PCBAs (optional `category`, `package`,
`mpn`, `manufacturer`, `suppliers`, `footprint`, `usedOn`). A PCBA stays a black box in a
cable BOM: one line for the populated board, never lines for its parts.

### PCBAs — black boxes with declared continuity

```ts
interface PcbaDefinition {
  id: string; label: string;
  partNumber: string; revision: string; build?: string;
  // Reference designators this build leaves off (`["C7", "R12", "U3"]`): two builds of one
  // board revision share a board file, and this is what tells their 3D models apart — a model
  // built from the `.kicad_pcb` and the native 3D outputs leave those parts out (a STEP model
  // is shown as the file has it). Unique, natural order; absent = every footprint fitted.
  unfitted?: string[];
  terminals: { id: string; label?: string; note?: string;
               pads?: { ref: string; side?: 'top' | 'bottom' | 'both'; role?: 'shell' }[] }[];
  // A PCBA with a connector footprint exposes that connector's mating pins as terminals
  // with ids '<prefix>.<pin>' (e.g. 'de9.5'). `fitted` says who fits it: 'on-board' (absent)
  // = the board arrives with it, part of the populated board; 'separately' = the board
  // arrives without it, so the BOM, drawing and build sheet list it as its own part, one
  // per board occurrence ("P2 | Male DE9", "P2 PCBA | <board>"):
  integratedConnectors?: { connectorDefId: string; terminalPrefix: string;
                           fitted?: 'on-board' | 'separately' }[];
  // Declared internal continuity — enough for end-to-end tracing without modelling the
  // electronics:
  internalLinks: { from: string; to: string; via?: string; note?: string }[];
  // The board's own nets, when it was read from a board file (`traceConductor`):
  netlist?: { src: string; terminals: Record<string, string>; parts: PcbaNetPart[] };
  lifecycle?: 'draft' | 'released' | 'superseded' | 'obsolete';  // absent = from status, else released
  status?: 'active' | 'development' | 'legacy' | 'retired';   // the old shape, read forever
  src: string;
}
```

`via` is a human-readable annotation of what sits in the path (`"R1 120 Ω via JP1"`). A link
with no `via` is plain copper. Board **builds** (`builds.ts`) describe population variants and
jumper settings of one board revision.

### Mechanical parts and kits

A **mechanical** is a non-electrical physical part: a shell/housing/boot, a fastener, a mold,
heat-shrink, or a crimp termination part. `{ id, label, partNumber?, revision?, kind: 'shell' |
'fastener' | 'other' | 'contact' | 'seal' | 'plug' | 'tool', termination?, src }`.
It has **no terminals**, so it lives outside the joint/net/trace graph.

**Generated enclosures** (`enclosure.ts`). A shell may carry `enclosure: { boards, occurrences,
params?, openings? }`: the design inputs of a case around boards. Each board is `native` (outline,
holes and footprints read from its KiCad board file when the solid is generated) or `declared`
(width, length, holes for a black-box board). Board facts (`widthMm`, `heightAboveMm`, port sizes …)
are `{ value | null, basis: measured | declared | estimated | unknown }` — unknown is never zero.
Design parameters (wall, clearance, standoff height, lid flat/split, vents …) have editable
defaults. Occurrences place one board any number of times. The `enclosure` tool pack
(`tools/enclosure/`, build123d/Open CASCADE) turns them into STEP/STL solids, a GLB linked as the
shell's 3D model and a preview image; collisions and unknown heights are warnings, never a reason
to refuse a save. The run's exact inputs, tool identity and findings are kept beside the record
(`data/enclosures/<id>.json`), not in it.

**Devices** (`device.ts`). A design may also say where its parts sit: `device: { enclosure?, placements,
routes? }`, millimetres, z up, in the frame of its generated shell (a `mechanical` instance carrying an
`enclosure`). A board occurrence (`pcbas` instance) names the enclosure occurrence that places it and takes
the generator's matrix from the last generation (`result.json`), never a re-derived one; hardware (a
`mechanical` instance with `qty`) goes to an anchor of the enclosure (`board-mounts`, `board-supports`,
`lid-screws`, `feet`), one copy per point (`screws#3`), and a count that differs from `qty` is a finding;
anything else may sit `at` a position with `rotDeg`. A placed design (`subassemblies`) that is itself a
device is composed in its own frame, every node re-identified by path (`upper/board-1`), so two copies keep
distinct identities; a placed design or segment that is a cable is drawn as a schematic route between two
openings (an estimate, beside its declared length; a declared length shorter than the route warns). External
ports are derived: each opening the generator cut for a board port, the board terminals behind it (by the
port's id or footprint reference) and the cable that plugs in (by route or by joint). `deviceScene` is pure
and never refuses: what it cannot place it reports as findings. The BOM is the design's own (an assembled
board and a placed design are one line each). Exploded and section views are presentation over the scene and
never change the layout. Simple hardware is parametric (`screw`, `standoff`, `foot` shapes; a model link may be
written as `{ parametric, src }`).

**Crimp terminations** (`crimp.ts`). A crimp housing — a body's or connector's `housing`
(`{ systems?, sealing?: 'none' | 'per-wire' | 'mat', plugUnused?, cavities?, src? }`; the
connector's wins) — has cavities (its pins, the shell excepted). Each takes a loose `contact`,
in a `per-wire` sealed housing a `seal`, and when unused in a housing that plugs them a
`plug`; a contact is crimped with a `tool`. Those four are mechanicals whose `termination`
says what they fit (`systems`, `housings`) and take (`wireMinMm2`/`wireMaxMm2`,
`insulationMinMm`/`insulationMaxMm`, `gender`, `plating`, `stripMm`, `ratedCurrentA`, `crimpHeights`, `tool`,
and `tools?: { tool, crimpHeights?, stripMm?, note? }[]` — further applicators, each with its own
heights). A design records them per cavity on the connector instance:
`cavities?: { pin, contact?, seal?, plug?, tool?, crimpHeightMm?, note? }[]` (`tool` picks the
applicator when the contact lists more than one; without it the contact's `tool` and table apply). Everything is optional:
a solder-cup or PCB connector has no housing, and a design with no cavities validates as
before. Validation: an unknown pin or part, a part of the wrong kind, a duplicate cavity or a
contact and a plug together are errors; the wire's total cross-section outside the contact's
range, insulation Ø outside the contact's or seal's, a part that fits another system, a
landed cavity with no contact (or, sealed, no seal), an unused cavity unplugged, and cavities
on a non-crimp connector are warnings. The BOM counts contacts, seals and plugs per cavity
(section "Contacts, seals & plugs"; a tool is never a line); the build sheet prints contact,
seal, strip length, crimp height and tool per cavity and lists the tools; `crimp-list.csv`
exports the same rows. A **kit** is an
orderable bundle of parts (`{ id, label, sku, contents: { part: { kind, def }, qty }[], src }`) —
a backshell with its jackscrews, say.

Every definition record may carry an optional `cost` (`{ unit, currency?, per?, breaks?, moq?, src? }`,
`docs/interop.md`, "Costing"), and a design an optional `labourMinutes`: additive fields that feed the
BOM's cost roll-up and change nothing else. Live costs (the working copy's BOM, the lineup, the build
view's planning cost) resolve one planning price per part: the newest dated supplier offer, in whole
packs, else the record's `cost` at its break and minimum order (`planningPrice`); a saved revision's
documents keep the record-price roll-up they were rendered with.

A connector, connector body, component, PCBA or mechanical may carry an optional `mass: { g, src? }` and a
wire stock `massPerLength: { gPerM, src? }` (`docs/mass.md`): grams only, absent = unknown, 0 a value, the
wrong field for the kind a `record-mass` error; a connector's own mass wins over its body's. The design's mass
is derived per BOM line and for one unit (`deriveMass`, `mass.json`, a Mass column and row on the BOM when any
part has one): exact when everything is known, a floor naming every missing input otherwise, a sub-assembly at
its pinned revision's own total (or its parts, exploded; never both). Saved revisions freeze record masses
with the rest of the record; inventory shows a batch's measured unit mass beside the derived one, never in an export.

The electrical rules (`packages/model/src/electrical.ts`: conductor ampacity, contact rating, voltage
drop; warnings, silent without declared currents) read a pin's `currentA` or its signal's default
current. A design may state its own: `electrical: { currents: { "j1:3": 2.5 }, rules?: { ampacityDerate?,
contactDerate?, maxDropV?, maxDropPct?, enabled?, ampacity? } }`, keyed `instance:terminal`, which wins
over the library's figures for that net (so it can lower a load as well as raise it) and over the
organisation's thresholds. The built-in ampacity table is PowerStream's published "maximum amps for
chassis wiring" by AWG (a rule of thumb, not a standard; a stock's `ratedCurrentA` or a hub table replaces it).

### The design document

```ts
interface CableDesign {
  schemaVersion: 1 | 2 | 3 | 4 | 5 | 6;  // 2 = shield bonding (pigtails, pads); 4 = breakouts;
                                     // 5 = sub-assemblies; 6 = pin bonds; older versions still load unchanged
  id: string; label: string;         // label: "<source> → <destination>"
  productRef?: string;               // the product part number this design documents
  lifecycle?: 'draft' | 'released' | 'superseded' | 'obsolete';  // item lifecycle (below)
  status?: 'active' | 'development' | 'legacy' | 'retired';   // the old shape, read forever
  instances: {
    connectors: { id: string; def: string; role?: string; note?: string;
                  cavities?: CavityAssignment[];   // crimp contacts, seals, plugs
                  bonds?: PinBond[];               // common pins as one node (schema v6)
                  removedPins?: string[];          // pins pulled before building (schema v7)
                  ncPins?: string[];               // pins left in, marked not connected (X)
                  ringColor?: string }[];          // its ring, a `colours` vocab id (ring-color.ts)
    segments:   { id: string; def: string; lengthMm?: number; role?: string;
                  pigtails?: Pigtail[];
                  scope?: string[] }[];  // only these elements of the stock (a breakout run)
    components: { id: string; def: string; location?: string; note?: string }[];
    pcbas:      { id: string; def: string; note?: string }[];
    mechanical?: { id: string; def: string; qty: number; attachedTo?: string; note?: string;
                   ringColor?: string }[];         // a ring molded into it (ring-color.ts)
    breakouts?: Breakout[];          // schema v4
    subassemblies?: { id: string; def: string;   // another design, by id (schema v5)
                      rev?: number;              // pinned saved version; absent = working copy
                      role?: string; label?: string; note?: string }[];
  };
  joints: { a: TerminalRef; b: TerminalRef; note?: string }[];
  notes?: string[];                  // build-level annotations (drain policy etc.)
  extensions?: Record<string, unknown>;   // module-owned data, keyed by module id
  recipe?: CableRecipe;              // the devices it connects and the resolver's choices
  route?: 'make' | 'contract' | 'buy'; maker?: string; suppliers?: PartSupplier[];
  device?: DeviceLayout;             // where its parts sit in 3D (`device.ts`)
  src: string;
}

type TerminalRef = {
  instance: string;                  // instance id from `instances`
  terminal: string;                  // pin id | element path | 'pigtail:<id>' | component terminal
  end?: 'a' | 'b';                   // REQUIRED for segments, FORBIDDEN otherwise
  pad?: string;                      // physical pad of a multi-pad PCBA terminal;
}                                    //   NOT part of the terminal key — nets unchanged

// Pins of one connector that are simply common (its ground returns bonded in the hood).
type PinBond = {
  pins: string[];                    // two or more pin ids, each once, in natural order
  label?: string;                    // the node's name on the drawings and build sheet: "GND"
  note?: string;
}

// Screens of one segment, at one end, twisted together and landed once.
type Pigtail = {
  id: string;                        // kebab, unique per (segment, end)
  end: 'a' | 'b';
  members?: string[];                // screen paths; omitted = the whole mass of a fully bonded stock
  note?: string;
}
```

**Joints are physical solder/crimp facts, not nets.** A three-way joint (shield + drain
twisted onto one ground pad) is two joints sharing a terminal. Nets are derived.

**Shield bonding.** A pigtail is a terminal of its segment, `pigtail:<id>` at its end, and
its landing is an ordinary joint — joints stay the only solder facts. A PCBA terminal may
declare the physical pads behind it, and a landing may name its pad.

**Pin bonds** (`pin-bonds.ts`). Pins of one connector that are simply common — usually its
ground returns — are a bond on the connector instance, not a chain of pin-to-pin joints: one
electrical node with no order, and the method (a bus wire, solder bridges, a strap) is the
builder's. Every connectivity reader uses `connectionJoints(design)` — the joints plus, per bond,
a joint from its first pin to each other pin — so a bond and the equivalent joints make
identical nets, test spec, drawing and BOM. The build sheet lists one line per bond ("Bond
together (GND) on j1: 4, 5, 9, 13 — method at the builder's discretion", then its note); the
editor draws it as one labelled bus on the part. Checks: `invalid-bonds` (shape; refuses a save),
`bond-too-few-pins`, `bond-pin-unknown`, `bond-pin-duplicate`, `bond-pin-shared` (a pin in two
bonds of one connector: merge them) and `bond-duplicates-joint` (warning: a same-connector joint
inside a bond). `bondsFromJoints(design, db)` migrates: each connected group of one connector's
same-instance joints becomes one bond (notes merged, `GND` when every pin is a ground on the
interface) and the joints go, netlist unchanged; `scripts/migrate-bonds.mjs` runs it over a
hub's designs through the API (`--dry-run` first). A design with bonds is schema v6.

**Removed and not-connected pins** (`removed-pins.ts`). `removedPins` on a connector instance (or
`{ <prefix>: pins }` on a board instance) are contacts physically pulled before the plug is built:
the face crosses them out under "Remove pins 6, 7, 10", and the build sheet lists the step (schema
v7). `ncPins` are contacts left in the plug but used for nothing: crossed out the same way under
"X = Not connected: 1, 2, 3, 4, 10", with no build step (optional and additive: no schema
version). Nothing may be joined to either. Checks: `invalid-removed-pins` / `invalid-nc-pins`
(shape; refuse a save), `removed-pin-unknown`, `removed-pin-duplicate`, `removed-pin-joined`,
`nc-pin-unknown`, `nc-pin-duplicate`, `nc-pin-joined`, `nc-pin-removed` (a pin in both lists).

**Ring colours** (`ring-color.ts`). The coloured band that tells two identical plugs apart (the
white and the red RCA of a pair) belongs to the occurrence, not the part: `ringColor` on the
connector instance, or on a mold or hood attached to it, a `colours` vocabulary id. Two such plugs
are one connector record and one BOM line; the drawing paints each ring from it (else a colour word
in the connector's name, else the conductor on it). Check: `invalid-ring-color` /
`ring-color-unknown` (error). Optional and additive: no schema version.

**Breakouts** (`breakouts.ts`). A breakout is a point along the cable — a mold or overmold
— where one segment end (the trunk) meets the ends of its legs.

```ts
type Breakout = {
  id: string;
  mould?: string;                   // a `mechanical` instance id (stored name; `mold` is read too)
  trunk: { segment: string; end: 'a' | 'b' };
  legs: { segment: string; end: 'a' | 'b';
          continues?: boolean }[];   // the trunk carries on along this leg (one leg at most)
  housed?: string[];                 // instances inside the mold (a jack inset in it)
  conductors: { segment: string; path: string;
                fate: 'through' | 'terminated' | 'nc';
                leg?: string;        // through: the leg it continues on
                reason?: string }[]; // nc: why
};
```

Every conductor and screen (in scope) of the trunk end and of each leg end is accounted for
exactly once. **Through**: the same physical conductor continues uncut on a leg of the same
stock — continuous copper, no joint. **Terminated**: it ends in the mold, soldered there.
**NC**: cut back in the mold, with a reason. A design carrying breakouts is schema v4.

A leg marked `continues: true` is the next piece of the cable's **main line**: the trunk segment,
then every segment reached through a continuing leg, in order (`mainLineOf`; `mainLineRoot` finds
the trunk a continuing leg belongs to). The other legs of that breakout are branches off the line.
The trunk segment stays the trunk of every document, so the wire table still lists every conductor
of the cable; what changes is where the cable is drawn to end. The drawing sheet's cable, its
length and its two end views follow the main line, with each breakout drawn on the cable where it
falls and its branches to one side (`specs/assembly-art.md`). The formboard lays the line out
straight and turns only the branches (`specs/formboard.md`). The schematic counts the line as one
cable when it picks its trunk and draws the continuing leg level with the trunk band. The build
sheet takes its source and destination ends from the line's first and last free end, and builds
each branch as a group of its own between them (`specs/drawing-language.md` section 8); the wire
labels read the line as one run. More than
one continuing leg on a breakout is `breakout-continues-twice` (error). A continuing leg that
receives none of the trunk's `through` conductors is `breakout-continues-no-through` (warning).
The field is never inferred: with no leg marked, every leg is a branch and every document is
drawn as it was. Optional and additive: no schema version.

**Sub-assemblies** (`subassemblies.ts`). A design may place other designs: a harness made of
cables, a Y made of two leads. A sub-assembly instance names the design (`def`) and, optionally, a
saved version (`rev`); absent, it follows the working copy, and **saving a version pins every
unpinned sub-assembly to the saved version that captures its working copy** — the revision it equals,
or, when it equals none, a version of it saved automatically with the parent ("Captured with
<parent> Rev N"). A version always names the same parts; nobody has to freeze or release a child
first. Release is the deliberate boundary: releasing, submitting or approving a version whose pins name
unreleased revisions, or which was saved with unresolved errors, names them and needs an explicit
acknowledgement (kept with the release or approval comment). The placed design's unconnected ends are its **ports**: every connector pin
(including a board's integrated connector), each conductor and screen of a wire end nothing is
soldered to and that is in no breakout and twists no pigtail (a **flying lead**), and the free ports
of its own sub-assemblies. A port is a terminal of the instance named `<instance>:<terminal>` or
`<segment>@<end>:<path>` (`j1:3`, `w1@b:red`, nested `lead-1:j2:1`); the parent's joints land on
them like any terminal (no `end`). A design placing any is schema v5 (`schemaVersionFor`; a design
without stays at 4, so existing designs are unchanged).

The placed designs come from `Db.assemblies` (`{ working: CableDesign[]; versions?: { designId,
rev, released, design?, definitions? }[] }`), which the host fills for the design at hand; without
it references are not checked and ports resolve unverified (a frozen version validates against its
own definitions alone). `flattenSubassemblies` undoes the hierarchy: every placed part re-identified
`<sub>/<id>` (`lead-1/j1`), the parent's joints moved from the ports onto what they stand for, a
pinned version's frozen definition carried under `<id>@<design>.<rev>` where it differs from the
live one. Nets, trace (`port` edges tie each port to its flat terminal), the continuity spec and the
schematic run on it. Validation: an unknown design, an unknown or unparseable revision and a cycle
(a design placing itself, directly or not) are errors, and so is a joint to a port the placed design
does not expose (`subassembly-unknown-port`: it changed, or that end is connected inside it); a pin
to an unreleased revision, a newer released revision and a schema number below 5 are warnings. A
port profiles for the compatibility rules as the terminal it is inside the placed design.

The BOM lists each sub-assembly as **one line** (category `subassembly`, section
"Sub-assemblies") by the placed design's `productRef` and revision, its cost the placed design's own
roll-up; `explode` lists the placed parts instead. The build sheet references each sub-assembly's
own build sheet and lists what lands on its ports, never inlining it. "Where used" for a design
(`subassemblyParents`, `GET /api/designs/:id/used-in`) names the designs and saved versions placing
it; deleting or renaming such a design is refused, naming them; on Postgres each placing is a
`ref_edge` (role `subassembly`).

**Extensions.** `extensions` is an object keyed by module id; each value is that module's own
JSON. The base validates only its shape (`invalid-extensions`), keeps it through edits,
versions and serialization, and never reads it.

**Required processes.** `processes` (`[{ id, note? }]`, at most 100, unique ids) declares the
manufacturing processes a design needs beyond plain assembly; the ids name entries of the hub's
process vocabulary (`processes.json`, an array of records a pack may ship; Settings → Processes).
A vocabulary entry may also say when a design needs it without being told (`derive`: rule-language
selectors, `each` + `where`). `requiredProcesses(design, db)` joins both, each with its source
(`declared`, `derived`, `both`) and the matching subjects; a malformed declaration refuses a save
(`invalid-processes`), an unknown or switched-off id is a warning (`process-unknown`). A saved
version captures the entries it declared or matched (`FrozenDefinitions.processes`) and never reads
the live vocabulary; `processes.json` is the export ([docs/processes.md](docs/processes.md)).

### Derived views

- `resolveTerminal(design, db, ref)` — validates and resolves a TerminalRef; the foundation
  everything else uses.
- `validateDesign(design, db): Issue[]` — structural validation returning typed issues
  (`{ code, severity: 'error' | 'warning', message, where }`), never throwing on bad data.
  Errors: unknown def/instance refs, bad element paths, terminal refs to non-electrical
  elements, `end` present/absent wrongly, duplicate instance ids, self-joints, pigtail and
  breakout rule violations. Warnings: conductor ends connected at one end and floating at
  the other **unless** a design note references that terminal; screens likewise
  (`screen-floating`), where a screen counts as landed when it has a joint there, is in a
  landed pigtail there, or is bonded to a landed member. Modules may add rules
  (`docs/modules.md`); their codes are prefixed `<module>/`.
- `deriveNets(design, db): Net[]` — union-find over joints, bonds, conductors passing
  through a breakout, and PCBA internal links without `via`. Components and `via` links are
  net boundaries (a net is continuous copper). A design placing sub-assemblies is flattened
  first (`flattenSubassemblies`), its ports tied to what they are.
- `trace(design, db, from)` — walks outward through joints, plain links, two-terminal
  components (annotating each passage) and `via` links; returns reachable terminals with the
  ordered list of things passed through. The continuity spec derives from it.
- `traceConductor(design, db, from)` (`board-trace.ts`) — the same walk, continued into a board's
  **native nets** when its definition carries a `netlist` (terminal → net, parts with category, value,
  pins, `dnp`, a settled `state`, position; written by the board importer from the board file). Each
  hop is `copper` (joint, conductor, one net, a closed jumper), `passive` (resistor, capacitor,
  inductor/ferrite, with its value) or stops as `active` (IC, regulator, transistor, diode) or
  `unknown` (no net for a terminal, a board with neither nets nor a declared link, a do-not-populate
  part, a jumper/switch whose state neither the file nor the occurrence's `partStates` declares, a part
  of unknown kind). A supply net is copper to everything on it but leads off only through series parts.
  A declared plain link the board file splits, or a link declared through a DNP part, is a
  `contradiction` finding. Findings never block editing and never become continuity claims; two
  occurrences of one board trace independently. The continuity spec prints it as "Through board nets";
  the editor lights the route on each board view by hop kind (`--trace-*` tokens).
- `validateDb(db)`: duplicate ids, bad element trees, PCBA links or integrated-connector
  prefixes referencing unknown terminals/defs, bonded members that are not screens, missing
  `src` (warning).
- Serialization is plain JSON of the types above — no classes, no Maps in the model.

`Db` is the bundle `{ connectors, wires, components, pcbas, mechanicals?, bodies?,
interfaces?, kits?, vocab?, tags?, validationRules?, devices?, conditioningRecipes?, hazards?,
resolverPolicy?, products? }` the catalog loads, plus — given by the host,
for a design placing sub-assemblies — `assemblies?` (the designs those reach). A design may carry
free `tags?: string[]` that declarative validation rules select by.

### Part numbers — a pluggable scheme

```ts
interface PartNumberScheme {
  id: string; label: string;
  parse(text: string): string | undefined;          // canonical form, or not one of ours
  check(pn: string, kind?: PnKind): PnIssue[];      // warnings only
  suggest(subject: PnSubject, known: readonly KnownPartNumber[]): PnSuggestion | undefined;
  shape?: string;       // the layout in words, for messages and forms
  immutable?: boolean;  // existing numbers never change: a saved number cannot be edited into another
}
```

The built-in **prefix scheme** numbers each kind with a prefix and a zero-padded counter:
`CON-00001` connectors, `CMP-` components, `WIR-` wires, `PCA-` populated boards, `PCB-` bare
boards, `SHL-` shells, `HW-` fasteners, `MEC-` other mechanicals, `KIT-` kits, `CBL-` cable
designs; a drawing may name a length family `CBL-00010-XX` whose variations are
`CBL-00010-03`, `-05`, …. A catalog configures it with an optional `part-numbers.json`
(`{ id?, label?, prefixes, digits?, separator?, allowRevisionSuffix? }`) — or with a
**declarative scheme** (`"type": "declarative"`; `pn-declarative.ts`, `docs/part-numbers.md`): a
template of segments (`<Level><Type>-NNNNNN-VV`), allowed values per record kind, zero-padded
counters per combination of segments with ranges, a variant suffix, separators, a validation
regex and `immutable` ("existing numbers never change"), edited in Settings and offered by a data
pack's manifest (`partNumberScheme`; installing never switches it, an owner confirms). A module may
register a code scheme for what data cannot say. A suggestion is a proposal — nothing writes a
number without a person accepting it.

### Validation rules as data

`validateDesign` and `validateDb` also run the **declarative rules** in `Db.validationRules`
(`validation-rules.json`, an array of rule records a data pack may ship; `rules.ts`,
`docs/validation-rules.md`): a bounded JSON condition language (`all`, `any`, `not`, comparisons,
`contains`, `some`/`every`/`none` over lists, counts) over a design and its library records, with a
subject (`connector`, `conductor`, `signal-path`, `cable-end`, `connector-def` …), a severity and a message
template. No code runs: evaluation is bounded (depth, node count, a step budget). Their issues
carry the code `rule:<id>`. Code rules in a module remain for the complex cases. A rule's `error`
is a finding on a saved draft and refuses a release, never a save.

### Devices and the resolver

"Which cable do I need?" (`devices.ts`, `resolve.ts`, `derive-cable.ts`, `cable-recipe.ts`;
`docs/resolver.md`). **Device profiles** (`devices.json`) are what cables plug into: ports, each
an interface on the device's jack (a body, or a gender), with per-position facts laid over the
interface — signal, direction, level, what the cable must add (`needs`), confidence — and port
requirements (a termination across a pair). A variant `extends` its parent. A device with a
`board` is an **adapter**: one port mates a device, the other is its cable pads.
**Conditioning recipes** (`conditioning-recipes.json`) say what a conditioning takes: a level
conversion (`from` → `to`) or a requirement, as components in `series`, `shunt` or `across`.
**Hazards** (`hazards.json`, over built-in ones) are patterns over the two pins of a connection,
`reject` or `warning`. The **ranking policy** (`resolver-policy.json`) orders the criteria.
Signals pair through the vocabulary: `pairsWith` (transmit onto receive) and `diffPair`.

`resolve(db, { source, destination })` lists every option — wired by signal (direct, or
conditioned by recipes), straight pin for pin, or through adapter boards — ranked, each with
reasons, hazards, missing pieces and unconfirmed facts; options a reject hazard matches are
refused with why. `deriveCable` turns one into a design (plugs, a suggested stock, joints, the
recipes' parts, status `development`) that carries `recipe: { source, destination, option, stock,
lengthMm, ids?, overrides? }`. `validateDesign` checks a design against its recipe (`recipe-drift`
and kin, warnings); `inferCableRecipe` finds the recipe of a hand design; `rederive` rebuilds one.
When nothing is complete, `proposeBoards` drafts boards and adapters for the missing pieces;
people decline them (remembered in `proposals.json`) or start a development board from one.
All of it is data a pack ships; the engine knows no field's devices.

**Solution exploration** (`explore.ts`, `docs/explore.md`) widens the question: a requirement (connect
two ports carrying named signals, or a board in an enclosure with named ports reachable) enumerates
combinations of resolver options, fitting stocks, mating plugs, firmware projects and enclosure presets,
each **valid**, **invalid** (reasons) or **unknown** (the facts nobody stated). Manual decisions
(`exclude`, `prefer`, `include`, `assume`) are kept per requirement and re-applied; a stale one is
reported. A pick becomes a draft design or enclosure; nothing is saved before a decision or pick.

### Products, variants, the lineup and routes

`products.ts`, `docs/products.md`. A **product family** (`products.json`, `Db.products`) groups the
designs a shop sells: its number (one number, or a family pattern `CBL-00090-XX` its variants
fill), `aliases` (other names and numbers), option axes, and **variants** — each a design with its
own number, length and option values. `productIssues` checks them against the designs, the scheme
and the released revisions; `mergeProducts` and `splitProduct` regroup them (merged families
become aliases); `lineupRows` / `lineupCsv` list every variant with its released revision and label, the cost
roll-up at planning prices of that released revision's content (its design and frozen definitions; the working copy's,
marked `costBasis: 'working'`, when nothing is released) and route. Product and variant numbers count as taken for every suggestion and in the
duplicate report; a family's next variant number comes from the scheme (`variantOf`).
Every record (`RecordMeta`) and design may carry a **route** — `make`, `contract` (with its
`maker`) or `buy` (with `suppliers`) — checked as warnings (`route-buy-no-supplier`,
`route-contract-no-maker`) and shown as a badge. A product change raises `product.changed`.

### Release and revision labels

Release is always an explicit, recorded step on a saved version (`specs/design-versions.md` §5,
format `wirehub/design-version@3`): with release approvals off an owner or editor releases it
(`POST /api/designs/:id/versions/:rev/release`; unresolved errors need `acknowledge`), with them on
approving releases it; the submitter does not approve their own submission unless the hub allows it
(`approvals.selfApproval`; unset: only on a hub without sign-in). Only an owner changes these release
rules (approvals, approver roles, self-approval, change orders required): `PUT /api/settings/engineering`
answers 403 to anyone else who changes them. `isReleased` (`@wirehub/model`) is
the one definition documents, the document manifest, the lineup, adopt, sub-assembly pins and
`version.released` read; versions saved before (format 1/2) keep their old meaning (released on save
with approvals off, when approved with them on). A released version never changes: it cannot be
unlocked, nor can a revision a released parent pins (no forced unlock). Labels are derived by
`revisionLabels` from the design's version list under the hub's scheme (Settings › Engineering,
`revisionLabels.scheme`): `rev` — a release is `Rev N`, a version a person marks as a working target
`Rev N+1-PT1`, `-PT2` …, the saves between `Rev N+1-PT1.1` …; `semver` — a release raises major,
minor or patch. A release keeps its label; older versions are `Rev <rev>`. The integer `rev`, the
storage layout and URLs are unchanged; API summaries, the manifest and the lineup carry `label`, and
documents print it. A drawing's own `revision` is never changed by a save, and when the drawing
has one the title block's REV prints it, with the design revision label beside it (the build sheet
and BOM header's *Version* fact; the drawing's revision table); without one, REV is the design
revision label (`revisionCell`, @wirehub/docs). A revision released before this rule (its release
has no `revCell: 'drawing'`) keeps printing its design label in REV: its renders, render keys and
package hash are unchanged. Documents spell it mold; a revision released before that (no
`spelling: 'mold'` on its release) keeps "mould" in its documents, byte for byte. Stored names that
say mould stay as stored and are also read as mold (`docs/document-manifest.md`, "Mold, not mould").

### Change orders and deviations

`specs/change-orders.md`, `docs/change-orders.md`. A **change order** (`CO-00001`, numbered by the
scheme's kind `change-order` or that fallback) names affected items (`design:<id>`,
`definition:<kind>:<id>`), each from a released revision to a saved one, with a disposition of the
from-revision's stock; it goes Draft → In review → Approved → Released (or Rejected / Cancelled).
Review follows the release-approval rules (approver roles, four eyes). Releasing it runs every
to-revision's own release step in one unit of work (all or none) and records
`release.changeOrder`; with approvals on, the approved order stands for each revision's approval.
Settings › Engineering `changeControl.required` refuses direct releases. A **deviation** permits
departing from one item revision for a scope (quantity, batches, serials, a date) until it expires.
Both are Postgres rows (0043), not catalog data. Home lists what waits for the person; personal
email / URL notifications are per-person preferences; events `change.*`, `deviation.approved`.

### Item types and the lifecycle

`specs/item-backbone.md` §2–§4.1. `item-types.ts` is the registry of item types: each built-in
type (`connector`, `component`, `wire` "Stock", `pcba` "Board", `mechanical` "Hardware", `kit`,
`body`, `interface` "Pinout", `cable`, `subassembly`, `device`, `product`) names its list, editor,
part-number kinds and whether placements pin it. `REVISION_KINDS`, `UsageKind`, `ADOPT_KINDS`,
`PN_KINDS`, `LIBRARY_RULE_SUBJECTS` and the importer's definition lists are computed from it.
`Db.itemTypes` (the catalog's `item-types.json`) overlays a built-in's label, attributes and
lifecycle states and adds custom types (`itemTypes(db)`).

**Custom types and generic items** (`docs/item-types.md`, backbone P3). An owner defines a type in
Settings › Item types without code: name, the part-number kind it is numbered as (a built-in kind
such as `mechanical-other`, or its own kind given a prefix in Settings › Part numbering), the file
role new files get, the allowed lifecycle states and typed attributes (text, number, quantity with
a dimension and unit from `units.ts`, yes/no, choice, date, item). Its records are `Db.items`
(`items.json`, one list for every custom type, each naming its `type`; definition kind `items`,
Library › Items) and are edited by the generic editor inside the shared record page. Values are
stored as typed (`{ value: 2.5, unit: 'mm' }`); a type change never rewrites records — a value
that no longer fits, a missing required one or an unknown type is a warning finding
(`validateItems`). A new item starts as Draft. Files are attached on the Files tab (`files`,
by content address). A kit line may name an item (`KitPartKind` `item`); custom items are not
placeable in a cable design (Q5). Fresh hubs get two starter types, `document` and `firmware`,
which the owner may edit or delete. Packs carry `item-types.json` and `items.json` as record
files. Postgres keeps them as entity kinds `item-type` and `item` (migration 0039, with
`entity.item_type`); routes `/api/item-types`, `/api/items` (`server/items-api.ts`).

Every record carries the optional envelope fields of `RecordMeta`: `lifecycle`, `supersededBy`,
`attributes`, `files`, `makers`, `customerNumbers` (shape-checked by `recordMetaIssues`). The
lifecycle is one stored state per item, set by a person, never by a save: **Draft**, **Released**,
**Superseded** (still built while stock lasts), **Obsolete** (kept for reference). It is read by
`lifecycleOf(record)` = `lifecycle`, else the old `status` mapped one to one (`development` →
Draft, `active`/absent → Released, `legacy` → Superseded, `retired` → Obsolete; the mapping lives
only in `items.ts`). Editors write `lifecycle` and drop `status` (`withLifecycle`); records saved
before read the same, nothing is rewritten, and `designStatus` still answers in the old words for
code and documents not yet moved (the build sheet, the lineup CSV, rule scopes' `status`). A person
A record a person creates in the editor (a library part, a connector made with New connector, a
wire stock from the builder, a board, a kit, a custom item) starts **Draft**; records without a stored
lifecycle keep reading Released, and records that come in through packs, imports, CSV or the API keep
that default. A design may use Draft parts while it is unreleased; releasing a version whose parts
are still Draft names them in the release acknowledgement (`uses-draft-part`, a warning, never a
refusal). A person
moves an item forward only; back from Superseded or Obsolete to Released takes the owner
(`lifecycleMoves`; the editor and the API enforce it). Moving a library record to Superseded in the
editor asks, optionally, for the item that supersedes it (`supersededBy`); the record head then
reads *Superseded by <part number> <name>*, and so do pickers. Pickers (the design's parts palette
and Add part, an assembly's line search, kit lines) hide **Obsolete** items unless *Show obsolete*
is ticked (one preference for every picker) and show Superseded ones with their chip. A design or
assembly whose working copy uses an Obsolete item gets a `uses-obsolete` warning (saved versions
keep what they froze). `itemFiles` reads `files` plus the
old `vendorDocs`; `makersOf` reads `makers` plus the old `manufacturer` + `mpn`; `itemSummary` is
what a list row and the lifecycle chip read. One `LifecycleChip` (and `LifecycleMenu` to change the
state) shows it everywhere: the design list and its Lifecycle filter (old `?status=retired` links
still work), the design header, the library's board list, adopt rows; a design's lifecycle is set
in its Notes tab. A part's **Makers** and **Other numbers** panels (library Overview; connectors,
wires, components, boards, hardware) edit `makers` (manufacturer, maker part number, status:
Preferred, Approved, Alternate, Not for new use, Obsolete) and `customerNumbers` (customer, their
number, their revision). `withMakers` keeps an old `manufacturer` + `mpn` that the list still names
and otherwise sets it to the preferred maker, so old readers and documents see the same maker as
before. The command palette finds a part by any maker part number or customer number, and the
Part numbers page lists "Likely duplicate items" (the same maker + maker part number, or the same
customer number, on two records; `validateDb` warns `maker-duplicate` / `customer-number-duplicate`;
Obsolete and Not-for-new-use makers do not count). The BOM and drawings are unchanged.

### Saved versions capture their effective inputs

Saving a version is not approving it. The save records, automatically, the exact effective inputs
(`DesignVersionFile.inputs`, `wirehub/effective-inputs@1`): every referenced connector, body,
pinout, stock, component, board, hardware record, required-process vocabulary entry (kind `processes`) and placed design, each with its own revision
text, the saved library-record revision it equalled, a content hash of the record as used, a hash
of its artwork files and, for a board, the shared cover choice in force. The version also keeps the
design findings it was saved with (`findings`); only what cannot be captured at all (a placed design
that is missing or places itself) refuses the save. `GET /api/designs/:id/versions/:rev/inputs` lists
the inputs against today (same, changed — record, artwork, cover, newer version — or gone; a process is gone when the vocabulary no longer has it in force, switched off included), and the
version view's **Inputs** panel shows "Changed since this version" with a compare link where a saved
record revision exists. A version renders with its own frozen definitions and copied artwork,
never silently with newer geometry. Versions saved before capture existed derive the same list from
what they froze (no covers). A job whose request names a design (`design`: an id or `{ id, rev }`)
records the same capture on its request as `effectiveInputs`. Both backends store it inside the
version file / job request; no schema change.

A locked revision's document package is listed by `GET /api/designs/:id/versions/:rev/documents`
(`:rev` a number, `latest` or `released`; `docs/document-manifest.md`): every document kind in each
format (but `csv` and the label `png`/`lbx`) and every base export, each with its URL, size and the
SHA-256 of the exact bytes that URL returns, and a `packageHash` over the `[name, sha256]` pairs.
Revision renders with default options are kept by a **render key** (the version file with its
approval and release, its label when that is not the plain `Rev <rev>`, the drawing sidecar but its revision, branding, test defaults, approvals on, PDF engine,
modules, `DOCUMENT_CACHE_VERSION`), first render wins: a newer revision, live edits or a hub
upgrade never move a released revision's hashes; releasing or approving does. They are dated with the release
date and carry no part-number proposals. Kept in `data/.document-cache/` (files) or as `derived_blob`
rows with cache `document` (Postgres), never exported or backed up; `version.*` webhooks link the
manifest as `fetch.documents`.

### Structure, the indented BOM and compare

`model/structure.ts`, `docs/structure.md` (`specs/item-backbone.md` §5). One **structure line**
(parent → child item, quantity in a unit of measure, reference designators, alternates) is emitted
by designs (`designStructure`: the BOM's own fold, `foldParts`, so the BOM document and the structure
never disagree), kits (contents), boards (connectors they arrive with) and device profiles (their
board). Units (`model/uom.ts`): `ea`, `set`, `mm`, `m`, `g`, `kg`, `ml`, `l`, `cm2`; a quantity converts
within its dimension only. A stock line is a length in metres; the printed BOM keeps counting pieces
(`unit: 'ea'`, length beside it), so released documents keep their bytes. Parts delivered inside
another line (a supplied end's contents, a board's own connector) are lines with `within`: not
bought on their own, still "used". On Postgres the commit keeps `studio.structure_line` (0041) for
every working copy and once per saved version; **where used** reads it (identical to the model's
answer, held by the gate's `structure-vs-usage`). The **Structure** view of a design and tab of a
kit or board shows the indented multi-level BOM (CSV) and, for a design, the compare of two
versions (added, removed, changed quantity, revision and designators).

**Generic assembly** (`docs/item-types.md` Assemblies, backbone P9). The built-in type `assembly`
(kept in `items.json`, `structure: 'authored'`; a custom type may ask for lines too) holds lines a
person writes, to any item: a design, a board, a kit, stock, a custom item, another assembly
(`model/authored-structure.ts`). A saved revision freezes the lines with each child pinned to its
newest released (else newest saved) revision (`ItemRevisionFile.structure`); a release is refused
while a child that keeps revisions has none. Indented BOM, compare, where used, a cost and mass
roll-up from the children's own roll-ups, and a BOM document printed by the BOM sheet's renderer
(new section "Other items"; a design's BOM is unchanged). A product variant may name an assembly
in place of a design (`ProductVariant.assembly`). Records' custom attributes are indexed on
Postgres (`item_attr`, 0042) for `/api/items` filters (`attr.<key>=…`) and sorts (backbone P4).

### Revisions of library records, and compare

`item-revisions.ts` (the one revision engine design versions share), `record-revisions.ts`,
`docs/revisions.md`. Every library record kind keeps numbered **revisions**
(`data/revisions/<kind>/<id>/<rev>.json`; Postgres `item_revision`, append-only, frozen once
released): a snapshot of the record, a note, who and when, its part number, its drawn 2D art and its
model's content address. They are labelled, released (**Release**, or approval) and marked as working
targets exactly as design versions are; an outside name is kept as `sourceLabel`. Histories saved
before (`data/revisions/<kind>/<id>.json`) are read and converted with the same numbers. Saving one may first give the record the scheme's
next **variant** number (`suggest` with `variantOf`; the prefix scheme's two-digit suffix, a
declarative scheme's variant segment). **Where used** per revision reads the saved design versions'
frozen definitions. The base **compare view** takes two records, a record and a revision, or two
revisions: fields, 2D (side by side or a difference overlay) and 3D (side by side or a two-colour
overlay). Revisions kept elsewhere come in through a module's **`revisionSources`** (module API
1.2) or `POST /api/revisions/:kind/:id/import` (append-only: saved revisions cannot be changed or removed).

**Boards as one item with revisions** (`docs/board-items.md`, backbone P10, `model/board-regroup.ts`,
`server/pinned-items.ts`). An owner regroups the board records (and mechanical parts carrying a
revision) into items: one per part number, revisions in revision order, one **variant** per build
(each old record slug stays the placement key and the record stays where it was, so designs, saved
versions, art, models and stock are untouched). Which revisions are released comes from a **release
mapping** (part number → labels) the owner supplies, else from a proposal read off status that
applying confirms; dry run first, re-runnable, undoable until an owner confirms it. A revision that
is released, marked **sent for fabrication**, frozen by a released design version or stocked is in
use: its records are not edited in place (409 `revision-in-use`), and a **correction** is a new
revision `Rev6.1` copied from it; a revision never used may be fixed in place. A board revision is
released under the hub's one release rule (`server/releases.ts`), like every other item: directly
when approvals are off, by submit and approve when they are on, and only through a change order
that carries one of its records when change orders are required. Once the regroup is confirmed, a
board record added later joins its item by part number (a new working revision, or a build of the
revision it names); a new part number starts a new Draft item.

### Event webhooks

Integrations are configuration, not code: owners subscribe URLs to events (design saved, version
submitted / approved / released, part number assigned, product changed, pack installed, job
finished, catalog changed) in Settings; each delivery is a `webhook` job carrying a versioned JSON payload
(`wirehub.event/1`: ids, links, the actor, a diff summary, fetch URLs) signed with HMAC-SHA256
under the subscription's secret (kept encrypted in the settings secrets store), retried with
backoff, logged and redeliverable. The receiver pulls full data through the API with a token
(`docs/webhooks.md`).

Item events (`item.released`, `item.superseded`, `item.obsolete`, any item type) and
`structure.changed` (a released revision whose lines differ from the previous release's) name the
item by `type`, id, part number and revision label; fetch links use the stable prefix `/api/v1`.

### The integration API

`/api/v1/…` is `/api/…` (the same handlers), the prefix integrators use. One route table
(`server/api-routes.ts`, from the router's index) gives each route its summary, token scope,
dry-run class, idempotency and paging; `GET /api/openapi.json` answers it as OpenAPI 3.1 (Help ›
API reference). `GET /api/search` ranks every item on Postgres; list endpoints take
`?limit=&cursor=`; a POST with `Idempotency-Key` runs once in 24 h (`studio.idempotency_key`).
`docs/integration.md` is the guide.

---

### Linked knowledge and projects

Notes, decisions (a note with a status), photos and files link to any number of records by their
record key (`design:<id>`, `definition:<kind>:<id>`, `project:<id>` …). A project groups references
to existing records and keeps its own notes and files. Both are catalog documents
(`data/knowledge/…`) written through the ordinary document change set on files and PostgreSQL, with
attachments in the shared asset store. They never copy or change the records they point at. A
board's note photos are cover candidates, never geometry. `specs/knowledge.md`.

## Modules (`packages/modules`)

A module is a plain object contributing to fixed extension points — catalog packs,
importers, exporters / document types, a part-number scheme, validation rules, integrations
(server routes under `/api/modules/<id>/…`), UI panels and routes, auth providers, an editor
commit hook, and — for an optional **domain module** — a setup entry that first-run setup
(`/setup`) offers. The image's built-in modules are listed in `apps/studio/modules.config.ts`;
on top of them an owner installs **runtime code modules** from a store or a signed upload in the
UI (owner decision 2026-10-05: one public image for everyone), loaded into a live registry without
a rebuild. Module API 1.3 also allows signed SQL migrations: a Postgres runtime module
waits before any code import until an administrator applies its pinned SQL with the owner-run
`db:migrate --migration-key <publisher public key or file> [--org <slug>]` command. The command
re-verifies the original signed manifest against these separately supplied public roots; it never
imports runtime code. The app and worker retain `studio_app` privileges. Runtime SQL modules
are refused on the file backend. Settings can restart WireHub when a change needs a fresh process
(`specs/runtime-modules.md`). `@wirehub/modules` is
MIT; modules that use only the module API may take any licence (`MODULE-EXCEPTION.md`).
Full design: `docs/modules.md`.

## The starter catalog (`packages/catalog/data`)

A small, generic catalog so a fresh install has something real to open. Every record cites
a public standard or says "synthetic example"; no value comes from any private source.
The data is **CC0-1.0** (`data/LICENSE`), like the bundled packs; the catalog's code is
AGPL-3.0-only with the module exception.

| Kind | Records |
| --- | --- |
| bodies (4) | DE-9 M/F, JST XH 2-pin, 4-way terminal block |
| interfaces (2) | DE-9 pins by number (no signals), DC 2-pin |
| connectors (4) | `de9-female` / `de9-male` (`CON-00012`, `CON-00013`, pins by number), `jst-xh-2-dc` (`CON-00010`), `terminal-block-4` (`CON-00011`) |
| wires (4) | Cat 5e U/UTP, 2-pair shielded 24 AWG (foil + drain), DC 2 × 24 AWG, a neutral multicore of 3 × mini-coax + 4 cores (foil + drain) |
| components (4) | 150 Ω and 120 Ω resistors, 100 nF capacitor, red 5 mm LED |
| mechanicals (6), kits (1) | DE-9 backshell, 4-40 jackscrews, molded Y body, heat-shrink, an XH-series crimp socket contact and its hand crimp tool; a backshell kit |
| PCBAs (1) | `pair-terminal-board`: cable pads to a 4-way terminal block with a jumper-selected 120 Ω termination across one pair |
| designs (6) | `de9-crossover` (2 ↔ 3 crossed, loopbacks, a pigtail), `de9-terminal-board` (board + termination), `dc-led-lead` (inline resistor; crimp contacts in the JST XH housing), `dc-y-splitter` (breakout), `dc-pigtail-lead` (a JST XH lead with flying leads, made to be placed) and `dc-y-from-leads` (a Y built from two of them as sub-assemblies, schema v5) |
| vocab (19 lists) | signals (power, ground and the none kinds only — **no domain**), levels, lanes, colour codes, pad roles, families, genders, locations, materials, constructions, core kinds, colours, component kinds, conditioning, sources, manufacturers, connector constructions / mountings / sourcing |

**Domain modules** (`modules/`, `docs/modules.md`) bring the vocabulary and records of one
field as catalog packs laid over the starter, installed at first-run setup when a person
picks them: `pc-serial` (RS-232, RS-485 and USB signals and pinouts, a null modem, an RS-485
board cable, a USB LED lead), `networking` (Ethernet MDI signals, RJ45 plugs wired T568A and
T568B, a patch cable and a crossover), `pro-audio` (audio signals, XLR, RCA and TRS, audio
stocks, a microphone cable and a Y lead) — these three suggested at setup — and
`av-video` (video signals, VGA and SCART, a VGA cable) and `automotive` (bus signals, the
OBD-II plug, a generic sealed 3-way connector family with its crimp contacts, seals, cavity
plug and crimp tool, and a sealed sensor lead). `pc-serial`, `pro-audio` and `automotive` also
ship device profiles and conditioning recipes for the resolver (a PC port to an RS-485 device
through a converter board, a line output into a microphone input through a pad, a control unit
to sensors of two pinouts). Pack data is CC0-1.0 and every record keeps its `src`; pack records carry no
part numbers. The base code knows no domain's signals: label reading goes through the
vocabulary (`signal-words.ts`), and signal kinds are open strings.

`fixtures/v1/data` is a frozen copy the snapshot tests render from; refresh it deliberately
(`cp -rf data/. fixtures/v1/data/`) and regenerate goldens when the starter catalog changes.
The signal-tag tables (`data/tags/`) are generated from the catalog by the tag builder and
checked by a test.

Only `connectors.json`, `wires.json` and `components.json` are required; every other file is
optional, so an empty catalog is three `[]` files.

## Tests

vitest per package; `pnpm test` runs each workspace in turn. Every design in the starter
catalog validates with zero errors; nets, trace, bonds, breakouts, part numbers, the module
registry, layouts, SVG goldens, documents and the app's API and browser paths are covered.
Tests that need data use the starter or fixture catalog, never a private one; a domain's
cases live in its module's tests, over the starter plus that module's pack.

## Verification bar

- `pnpm -r build` green (tsc --noEmit, strict), `pnpm test` green.
- `bash scripts/privacy-check.sh --tree` clean (with the local private-terms file where one exists).
- Every catalog value traceable to its cited source; anything inferred is flagged in `src`.

## Phase plan

1. **Done in the base**: the model, the file-backed catalog, layout and SVG, documents, the
   editor and the app with login, edit locks, versions and the optional git export; the
   module registry skeleton; the pluggable part-number scheme; the starter catalog. Since
   the rename to WireHub: vocabulary-driven signal reading, the pc-serial, networking,
   pro-audio, av-video and automotive domain modules (the starter now generic), first-run
   setup (`/setup`), pack layering and install in the file backend, the compose stack with
   Garage blob storage and the backup add-on.
2. **Postgres backend** (`specs/postgres-backend.md`, `specs/storage-seam.md`): a database
   and blob store behind the storage seam, a write path with batch / dry-run API tokens and a
   worker, and a clean self-hosted install (`docker compose up`, first-run setup).
3. **Module system, wired through**: module panels, routes, importers and exporters
   mounted in the editor and server; a first example module.
4. **Catalog store** (`docs/catalog-store.md`): pack format, install/update, provenance and
   licence per record, signing.
5. **More generic coverage**: connector art for the families that draw as generic
   rectangles today (RJ45, XLR, USB, JST, terminal block), re-covered tests for what the
   private suite tested on private data, generic specs for the drawing language.
6. **Generic engines once left private** (owner 2026-10-05: only proprietary data stays
   private): the device resolver and recipes (`docs/resolver.md`), products and variants, part
   revisions and compare — engines in the base, the data in packs.
