# Drawing language

How WireHub draws a cable today, and where a catalog pack or a module may supply its own
art. This is the generic spec: every example is from the starter catalog or a bundled
domain pack. It describes the code (`packages/layout`, `packages/render-svg`,
`packages/docs/src/drawing`, `packages/editor-react`); when SPEC.md disagrees, SPEC wins.

Three outputs share one vocabulary:

| Output | Package | What it is |
| --- | --- | --- |
| Schematic | `layout` (geometry) + `render-svg` (paint) | the whole cable as blocks, bands and wires, on screen and as SVG |
| Canvas | `editor-react` | the same geometry, interactive |
| Drawing sheet | `docs/src/drawing` | the ANSI A engineering sheet: title block, BOM, cutaway, faces, cable |

Everything is **presentation, not truth** (`model` owns truth): no drawing changes what a
cable is, and a part with no art draws as an abstract block. Nothing here reads a clock,
the network or a random number: identical input gives identical bytes.

## 1. Units and coordinates

- The schematic is in millimetres of page, +y down, one `Diagram` of positioned
  `blocks`, `bands`, `edges` (wires), `jointDots`, `cutEnds`, `notes` (`layout/src/model.ts`) which `render-svg` paints.
  Layout names colours, never paints; the renderer owns paint.
- Connector art is in its own pixel frame (the canvas's CSS px) and is placed at a block's
  art rect with one scale. Depictions are in artwork units; `mmPerUnit` converts.
- The drawing sheet is PostScript points (1/72 in) on 792 x 612 (ANSI A landscape).

## 2. Connector faces

A connector is drawn as itself in one of two views:

- **Mating face**: the face a builder sees when plugging the part in, long axis vertical on
  the canvas, with a handle on every pin (D-sub, mini-DIN, DIN, and any family a pack
  draws).
- **Side profile**: strain relief, grip and the business end, with solder lugs at the
  cable end carrying the handles (RCA, 3.5 mm TRS, BNC: drawn by `pro-audio` and
  `av-video`, section 7). A profile mirrors with the side the wire leaves from.

The drawing belongs to the **body** (the physical part, `ConnectorBody`), not the pinout:
every interface on one body draws the same, and the connector only relabels the pins. Art
is chosen in this order, first hit wins:

1. a **depiction** (section 7) filed under the connector id, its body id or the body's
   `drawing` name, with an anchor for every used pin;
2. **drawn art**: a registered connector drawing (section 7) matching the body, its
   `drawing` name or its family, then the base's built-in drawings (D-sub, HD15, mini-DIN,
   DIN) or, for a family drawn in profile that no pack draws, the base's generic plug
   (below);
3. the abstract block: a pin table.

A drawing that has no place for a pin the connector has returns nothing, so the block
keeps its table rather than showing a face that lies. Pin shapes (`pin`, `socket`,
`blade`, `finger`, `lug`, `shell`) and paint **tones** (`shell`, `insert`, `hole`, `metal`,
`boot`, `grip`, `knurl`, `band`, `copper`, `dark`, `key`, `flange`) are the shared
vocabulary; the canvas maps tones to theme tokens, the schematic to print paint. On the
schematic a pin a wire lands on prints solid, an unused pin hollow. Drawings that follow a
family's general shape rather than a mechanical drawing say `approximate` and the caption
says so.

Numbering follows the standards' convention (D-sub: long row 1..n left to right, short row
after it; a socket face is its plug mirrored). A solder-side view is the mating face
mirrored left to right; it is never hand-anchored (the tool reflects the one anchor set).

## 3. Cutaways and cross-sections

- **Cross-section** (`layout/src/cross-section.ts`): the cable end-on from the stock's
  element tree. Each element contributes one ring whose outer radius is its own diameter;
  ring cores sit on a pitch circle in the stock's catalogued `layOrder` (first at 12
  o'clock, direction as declared); a drain sits in the widest gap against the shield; a
  figure-8 draws two legs and a web. No wall thickness is invented.
- **End faces** (`end-face.ts`): the cut end as the builder reads it, ring read the other
  way round at the far end.
- **Cutaway** (drawing sheet, `docs/src/drawing/cutaway.ts`): one core pulled out of the
  bundle and stepped down layer by layer (conductor, insulation, shield, sheath), the cut
  face with cores in lay order, the overall foil, the jacket with its marking, each layer
  called out with a leader. It is a picture, not a dimensioned view: heights step evenly.
  A stock may have supplied art instead (section 6).
- Bonded screens (spiral shields, foil and drain on one copper mass) are called out once,
  as that mass; an overall foil is drawn but not called out when it is trimmed at every end.

## 4. Breakouts

A breakout (a mold or overmold where a trunk splits into legs; SPEC "Breakouts") draws
as a **mold** outline on the trunk's end with its legs running out to their plugs. A
connector the mold houses is drawn inside it as itself, its opening facing the way the legs
run. Legs reuse the connector art rules of section 2; the mold widens to fit the housed
connector's drawing.

## 5. Labels and sheet layout

- **Schematic**: sources in the left column, destinations in the right, the trunk as a
  band in the middle carrying its cross-section; branches as further bands. Wires run in
  lanes (`lanes.ts`, `tracks.ts`) with an order chosen to minimise crossings
  (`track-order.ts`); detours keep a wire clear of other blocks. Each block has a header
  (definition label, family and gender), ports (pin id, label), footnotes ("pins not
  used: ...") and numbered notes; edges name conductors by colour and role. Shield pigtails and
  bonds fold into one representative (`bond-fold.ts`).
- **Drawing sheet** (since 2026-12-07, three bands, `specs/assembly-art.md`; since 2026-12-08
  clearly spaced by three named distances, `GUTTER`, `BAND_SPACE` and `CLEARANCE`, and always one
  sheet, the faces drawn down to 0.8 of their size when two wide ones leave no room; and without
  the cable cutaway, which the wire spec sheet carries, unless a drawing turns it on): the cutaway with
  the numbered remarks under it and the BOM table at the top; the assembly view across the
  middle; at the bottom the pin map: a **solder-side face** at each end (the same face seen from
  behind), the wire table between them, and a small symbol beside the map for every plug that
  has no face (side view, ring band, grey ground, `GND: Sleeve`), so every row reaches a drawn
  end; then the title block (title, part number, revision, material, designer, date, size,
  scale, sheet), a little lower than on other sheets. A revision released before keeps the
  one-band sheet: the BOM table and cutaway, the cable between the faces with its length
  callouts, the wire table, the remarks; a secondary plug there is a side view on its lead
  pointing away from the cable. Where a face's geometry is approximate the sheet prints
  "Approx. outline" under it and lists a caveat. A connector nobody has drawn gets a
  numbered pin grid, never nothing.
- Pin colours on a face come from what lands on each pin; unused pins draw empty.
- Pins bonded on one connector (`bonds`) that are all ground are listed over the face as
  `GND: 5, 6, 7, 8` (their pins grey); any other bond is a short, drawn as a bar from pin to pin
  and listed as `Short: 4, 10`. A shell on the ground net draws the face's outline as a grey ring
  round the insert ("Gray indicates Ground"). Since 2026-12-08 (release `layout: 'bands-5'`) one
  rule for every face: a grounded shell is the face's outline drawn as a grey band (a grey stroke
  between two thin black lines along the perimeter, the male SCART's band of 2026-11), whether the
  art marks a hidden shell contact (SCART 21, the HD15 or Mini-DIN shell) or the face has none and
  the design grounds the connector's `shell` (a hidden shell contact is added); a face whose art
  paints its shell grey keeps that. No grey when the shell is not on the ground net. (The grey
  ring inside the outline, 2026-12-07 to 2026-12-08, was painted over by an outline that has its
  own white fill, so the male SCART lost its band; `bands-4` releases keep the ring.) A revision
  released before these rules keeps its faces as released.
- Pins pulled from a plug (`removedPins`) are crossed out with a red X and listed over the face as
  `Remove pins 6, 7, 10`; the build sheet carries the step. Pins left in but used for nothing
  (`ncPins`) get the same X, listed as `X = Not connected: 1, 2, 3, 4, 10`, and no build step. On the three-band sheet a short is also printed in the pin map, at its
  face's side: the pin numbers stacked, joined by a dashed bracket (`4 ┄ 10`, untagged since it
  stands beside its own face; the first bands tagged it `[P1] 4`); a face's GND list
  names a grounded shell (`GND: 5, 6, 7, 8, Shell`); a plug drawn as a symbol lists its grounded
  terminals under it (`GND: Sleeve`).
- **Title-block layouts** (`docs/src/frame/layout.ts` `TITLE_BLOCKS`, chosen in Settings ›
  Documents): ANSI (a full-width block, with a MATERIAL / NOTES / TOLERANCES row and the
  revision table over it on a drawing), ISO 7200 (a block at the bottom right, the notes
  beside it), or the **studio block** (`studio`), a switch that overrides the ANSI/ISO choice
  when on (`studioBlock` in the branding record). The studio block is a classic three-row block
  across the whole frame, laid out as proportions of the frame's width (`STUDIO_GRID`, taken
  from a hand-drawn US Letter sheet) and fixed row heights in mm, so it scales to every paper.
  Row 1: TITLE (≈43 %) | PART NUMBER (≈23 %) | REVISION (≈11 %) | MATERIAL. Under it the logo
  (or the organisation's name), the rights line upper-cased with the website under it (no
  captions), UNITS (the general note) and TOLERANCES (a two-column key/value list) each span
  rows 2 and 3; on the right DESIGNER | DATE | SIZE | SCALE sit over WEIGHT | FINISH | SHEET
  (SHEET spans SIZE and SCALE). SIZE is the drawing-size letter of the paper (`A` for Letter,
  `B` Tabloid, the ANSI letters, the A sizes by name); SCALE, WEIGHT and FINISH print `-` until
  a sheet supplies them. Captions are small upper-case at the top left; values are centred,
  about 12 pt (title and part number semibold), a long title shrinking to 80 % and then
  wrapping to two lines, never leaving its cell. On the drawing sheet since `bands-8` the title is
  fitted for the widest face its stack may print in (Plex, then Helvetica/Arial, measured as
  Liberation Sans) and each line carries `textLength` at its measured width, so a viewer that
  does not load the embedded face (and falls to a wider sans) still keeps it inside. The studio block has no notes row and no revision table:
  the revision is the REVISION cell alone. The release state stays visible two ways: the
  corner stamp over the border (UNRELEASED, UNAPPROVED, …) as on every layout, and the state's
  first word (RELEASED in green, UNRELEASED/UNAPPROVED in red) small on the REVISION caption's
  line. A sheet with no material, units or tolerances (build sheet, BOM, bench and wire-spec
  headers) carries STATE in the material's place and CHECKED in the units/tolerances' place;
  continuation pages, tiles and label sheets keep the one-row strip of every layout.

## 6. Sheet art and the title block

The sheet reads faces and cutaways in this order:

1. art registered with `registerDrawingArt` (`docs/src/drawing/assets.ts`) — a module's
   `art.drawing`, a data pack's `drawing-art.json`, this hub's own: traced faces and
   side-view plugs (`<id>-ra` for a 90 degree version), cutaway art by stock
   id, and the title block's **logo** and **fixed text** (the general note, the tolerance
   table, the size cell, the rights line and website, the layout choice). A face is found by the connector's id, then its body's id, then
   another connector on the same body; failing those, the same for its **mate of the other
   gender** (the id or body with `male`/`female` swapped), mirrored left to right — a socket's
   solder side is the plug's mating face (`suppliedFace`, `faces.ts`);
2. a **depiction** from the registered source: a connector's `solder-side` SVG becomes its
   face (`depiction-art.ts`), a stock's `illustration` becomes its cutaway;
3. geometry drawn from the definitions (`drawn-faces.ts`, `cutaway.ts`);
4. the family's **connector drawing** — a pack's connector art record or a built-in
   (`connectorArt`), the canvas's own geometry — turned long axis across, turned again by the
   record's `sheetTurn`, and mirrored to the solder side (`art-faces.ts`). A record drawn for
   one gender (`gender`, else the gender its `bodies` name, else male) is the other gender's
   solder side unmirrored. Each row of contacts is numbered at its ends outside the outline;
5. the generic pin grid.

The cutaway prints the stock's `jacketMarking` (`text`, `method` `printed` | `pressed`,
`spacingMm`) on the jacket, called out as "Pressed Jacket Marking / 305 mm Spacing"; a stock
with none shows no marking (never its part number). When the marking names a `font` (a font id
the hub holds) the words are set in that face, under its own alias (`CS Marking <id>`) carried
inline on the sheet, and sized by its advance widths to fit the jacket; the callouts stay in the
sheet's face. A font the hub does not hold, or supplied cutaway art, leaves the sheet's face. Callout leaders slide along their feature,
or take the other row, so none crosses a label.

The wire table gives each conductor one endpoint per plug per side: of the pins a walk reaches on
one plug, the one that is not ground (the lowest when several are); the rest are named in a remark
("Yellow also reaches P2 pins 4 and 5 (ground) through the “S” pad"). A ground pin reached only
through a part (a 75 Ω termination from the sync pad to ground) is a load, not a destination, and
is never named. The remarks take a column of
their own under the far face, widening leftward (the table's line shortens) before they are set
smaller. The BOM gives every connector instance and every board its own line ("P2 PCBA" for the
board behind one plug); only a connector that is the board's own footprint, with no instance, is
part of the board's line.

**Separate leads.** The sheet is drawn about one trunk (the segment with the most cores). A further
segment that continues a trunk conductor (a whip behind a board, a breakout leg) is drawn through
that conductor's row. A segment that none of the trunk's conductors reach, such as a 3.5 mm audio
lead `w2` from the source plug's audio pins to its own TRS `P3`, is a **separate lead**, and the sheet
adds it without changing anything it draws for the trunk:

- the wire table gets a small table of its own beside the trunk's rows (the trunk's line shortens
  to make room, the remarks column narrows), headed with the segment and its BOM words
  (`W2 · 2C LEAD, 500 MM`), with one row per lead conductor at the trunk's pitch: its end `a` on the
  left, its end `b` on the right, and every endpoint tagged with its plug (`[P1] 1`, `[P3] R`). The
  trunk's rows keep their full pitch: when the taller of the two tables needs more height, the
  cable group rises (the cutaway is drawn smaller to let it) and the table may run on to just above
  the title block; rows are never packed so tight that a name sits on the line above it;
- its plug is drawn in side view on the lead (`plugFor`, section 6) beside the face at the lead's
  other end, with the lead's cut length (the segment's `lengthMm`) beside it. A plug that only a
  separate lead reaches takes that side. Its contacts, and the pins the lead lands on at the other
  plug, take the lead's conductor colours, and the lead's own screen reads as ground;
- the BOM names the lead's line `LEAD W2` (a lead that continues the trunk stays `LEAD`), and a
  remark lists its conductors ("Lead W2 (P1 to P3): two conductors under an overall spiral shield;
  insulation colors: Red, White.").

A design with one run, or whose leads all continue the trunk, prints the same sheet as before.

**Assembly view.** A drawing with a cable shows it built, seen from above (`docs/src/drawing/assembly.ts`,
`specs/assembly-art.md`), in the cable's place between the faces when it fits at 0.4:1 or larger,
else on a second sheet of its own. Each end, breakout mold and lead plug is
drawn from its **profile** (side-view line art at true scale, section 7), all at one scale (at most
1.5:1); the cable between is a band of the stock's diameter with a break mark, not to scale. A
breakout's legs leave its mold as coloured coax lines in core order (a jacketed leg as a band) to a
column of plugs in the design's leg order; a separate lead hangs under its end with its plug pointing
inwards. A fill with role `ring` takes the colour word in the connector's name (`RCA male, red`),
else the colour landing on its signal contact. Callouts are the designators and balloons with the
first sheet's BOM line numbers (plug, mold with its part number, molded-in jack, cable, lead);
dimensions are the trunk's length variants (as sheet 1 words them) and each lead's and leg's length.
A part with no profile draws a dashed **generic outline**, captioned so. The sidecar's
`assembly` is absent (auto), `sheet` or `off`; a revision released before (its release has no
`assembly: 'sheet'`) is rendered with it off and a BOM line per mold, byte for byte as released. The
BOM gives identical molds one line with their count, as it does connectors.

With nothing registered the sheet is exactly what the base draws. A depiction face is
scaled so the two closest pins are about 13 pt apart. Pin elements are SVG shapes with a
`data-pin` attribute; anything in the SVG outside absolute `M L H V Z` paths, rects,
circles and text is ignored.

## 7. Extension points: where a pack or module supplies art

A pack is **data**; art is files in its directory, in three kinds. Nothing in the base
knows a domain's connectors: the SCART and JP21 faces live in `modules/av-video`.

| Kind | Where | Read by |
| --- | --- | --- |
| **Depiction** (SVG + anchors) | `depictions/<id>/meta.json` and `<view>.svg`, `<id>` a connector id, a body id or a wire stock id | layout (schematic), the drawing sheet, the Library |
| **Connector drawing** (shapes + pins as data) | `art/connectors/<id>.json` | the canvas, the schematic, the molds, the builder |
| **Body layout** | `art/body-layouts.json` | the connector builder's "new body" picker |
| Sheet art (logo, text, traced faces) | a module's `art.drawing` | the drawing sheet |
| **Profiles** (side views at true scale, `ProfileArt`) | `drawing-art.json` `profiles`, a module's `art.drawing.profiles`, a CAD publish's `profile` | the assembly sheet |
| Work instructions | `registerBenchSteps` (section 8) | the build sheet |

**Depictions** are the existing artwork mechanism (`packages/catalog/src/depictions`):
`views` (`mating-face`, its mirror `solder-side`, `illustration`, ...), one `pinAnchors`
set in the `anchorFrame`, mm-true with `mmPerUnit`, validated against the catalog
(`validateDepiction`: an anchor must name a pin or body position; a position with no anchor
is a warning because an instance that uses it falls back to the abstract block). A body's
art serves every connector built on it; anchors are the body's position ids. The base's own
tree is `packages/catalog/depictions/`; a pack's is `<pack>/depictions/`; sources layer
with `layeredDepictions(...)`, a catalog's own first.

**Connector drawings** (`ConnectorArtRecord`, `packages/catalog/src/art.ts`): `id`, which
`bodies`, `drawings` (a body's `drawing` name) and `families` it draws, `short` (caption),
frame `width`/`height`, `view` (`face`, the default, or `profile`), `gender` (draws only
connectors of that gender), `shapes` (`path`, `circle`, `rect`, each with a `tone`; a rect may
name a terminal as its colour `band`, with `bandFallback` terminals to take the colour from when
the connector lacks it; any shape may carry `ifDefined: <terminal>` to be drawn only when the connector has
that terminal), `pins`
(`terminal`, `form`, centre, size, `ifDefined` for a contact a pinout may omit), `labels`,
`approximate`, `sheetTurn` (0/90/180/270: how the drawing sheet turns the front view before
mirroring it, e.g. 180 to put a SCART's chamfer up), `src`, `license` and `provenance`. Host registers them with `registerConnectorArt`
(`layout/src/connector-art.ts`); a pack match wins over a built-in drawing, and nothing
registered means the base alone.

A **profile** record is facing-aware: it is authored once with the cable end on the left
(the lugs carrying the handles at the left edge) and the host reflects it left to right
(`registerConnectorArt`'s `artOfRecord`: rect x, circle cx, path numbers, pin x, label x and
anchor) when the node's wires leave from the right, so the lugs face the wire; the art
carries `facing`. Its paths may use only absolute `M L H V Z`, which the parser enforces.
A lug's tag (its shape) and its handle (its pin) are both `ifDefined`, so a connector that omits
a conductor draws neither: the tag of a conductor it does not have is not on the part. A colour band
that names a terminal the connector lacks takes the first of its `bandFallback` terminals that it
has (a tip-less plug's band takes its ring's, else its sleeve's), else it stays the plain band. A record that lacks a pin the
connector has draws nothing (the pin table), as for a face. RCA and 3.5 mm TRS ship in
`pro-audio` (`rca-plug`, `rca-jack`, `trs-3-5mm-plug`, `trs-3-5mm-jack`, split by `gender`
because a plug and a jack differ), BNC in `av-video` (`bnc`). Without them the base draws a
**generic plug** for the `rca`, `trs` and `bnc` drawings and families (boot, grip, bare
barrel, one lug per pin, up to six pins, marked `approximate` and captioned Plug or Jack), so
a design that uses an RCA connector is never left a bare pin table. HD15 stays in the base:
it is the same D-sub shell with a three-row insert and shares `DSUB_SHELLS` and the face
builder with DE-9..DC-37, so it would only duplicate those tables in a pack; the av-video pack
adds no HD15 drawing of its own beyond its depiction.

**Profiles** (`ProfileArt`, `docs/src/drawing/assets.ts`): `label`, `units: "mm"`, `view` (the one
the sheet draws: `top`, where a mold's logo shows, else `side`), `views` (`top`, `side`: each a
`box`, `fills` with a `role` each, `ring` painted, `edges`, `exit` with an optional `cableDir`,
`mating`, `legs` one point per leg), `src`, optional `approximate`. Absolute `M L H V Z` paths only.
Looked up for a placed connector by the mold, hood or shell attached to it (`<mold>.<connector>`,
then the mold), then the connector id, then its body id (not when a shell without art is attached);
for a breakout by its mold's definition id. A part pointing left is turned, never mirrored. Key a body only when every part on it looks the same: a
body also built in-house with a printed shell is better keyed by its mold record.
`apps/studio/scripts/import-profile-art.ts` converts a CAD system's side-view SVGs (mm, silhouettes
under `g#fills`, lines under `g#edges`, anchors as `data-anchor-*`) into records.

**Body layouts** (`BodyLayoutRecord`): family, picker label, id stem, the `drawing` name
the new body carries and its positions; the builder offers them after its built-ins
(`registerBodyLayouts`).

**Module contract.** A module sets `art: { connectors, bodyLayouts, drawing }` (all data,
typed opaque in `@wirehub/modules`); the host (`apps/studio/module-art.ts`) validates every
record, registers it at start in the browser and on the server, and refuses a bad record
with one sentence per problem. Art is keyed by body, drawing name or family, so it is inert
in a catalog that has none of them.

**Rules for shipped art.** Every file is CC0-1.0, says so in a `license` field (an SPDX expression), carries
`provenance` (`method` and `sources`, here the `src` as the one source title) and a `src` stating where its
numbers came from (a public standard, a datasheet, a measurement, or "inferred"). Nothing
is traced from a vendor drawing or from a private repository. Monochrome (`currentColor`),
mm-true, no scripts, no external references (`href` other than `#`/`data:` is dropped on
inlining), deterministic. The starter faces are generated by
`packages/catalog/scripts/face-art.ts`, which `test/face-art.test.ts` holds the committed
files to, including that every pin element sits on its anchor and every anchor is a position
of its body.

`license`, `provenance` and `derivedFrom` are the optional record fields of
`packages/model/src/provenance.ts`; on `art/connectors/*.json`, each body layout and each
depiction's `meta.json` they are checked with `recordMetaIssues`, like a catalog record's, and
a malformed value refuses the record. The generator writes them on the starter depictions.

**Installed packs.** `installPackLayer` copies a pack's JSON, its `depictions/` and `art/`
images. The flattened catalog (`readFlattenedCatalog`) holds a pack's depictions as
`depictions/<def>/…` files (the catalog's own win), so the file backend serves them by content
address and Postgres setup/install stores the images in the blob store as depiction files.
**Not yet.** The browser bundle reads the bundled modules' `pack/depictions/` at build time, and
an update or disable of an installed pack leaves its depictions in place on Postgres. Both are
tracked in beads.

## 8. Bench work instructions

`registerBenchSteps(provider)` (`docs/src/bench/standard-work.ts`) lets a deployment supply
its own written instructions per phase: `prep(wire, bonded)`, `end(end, db, other)`,
`assembly(design, db, end, shells, trunk)`, the `solder` step and the `qa` list. A hook
returns steps, or `undefined` to leave the generic ones (common cable-prep and soldering
practice, each step citing its source). The first provider with an answer wins; a provider
sees the stock, the end's terminations and the shells, so instructions can differ per
family or termination.

The generic steps are chosen by facts of the design, so a sheet says only what that build needs
(`bench/standard-work.ts`, `bench/model.ts`):

- **A stock with no jacket** (loose wires in a bundle, a bare twisted pair: no insulation over the
  whole structure) is cut and each conductor stripped. Nothing is said of an outer jacket, and
  its strip figures are labelled `wires`.
- **A loose bundle** (a stock with `build: 'loose'`, SPEC "Wire structure") is no piece of cable.
  The kit pulls each wire it is built from and its covering by total length. The Cut table cuts
  the covering to each run, and a **Cut wires** table cuts each conductor once, from end to end
  through every breakout it passes uncut: the wire's colour and gauge, the stock, the length, and
  what each end lands on (a pin, or a splice to another run's wire). The bundle has one Prep
  block, not one a run, and nothing is said of a jacket: the covering is pulled on, not stripped.
  A **pair twisted by hand** (two conductors of a `twisted-pair` group of the bundle that run
  together, `LooseCut.pair`) is always shown, with no option: its two wires are next to each
  other in the Cut wires table, which gains a **Twisted pair** column where each says which wire
  it is twisted with ("Twist with Green (Data pair)"), and the Prep block gains a step after the
  cut, "Twist the pair together along its whole length before it goes into the loom: White with
  Green (Data pair)." A bundle with no pair has neither. The cut list export of a design with
  such a pair has a last column `pair` (the group's element path on the pair's two rows); a
  design without one keeps its columns. The cut length is the run's: no
  allowance is added for the length a twist takes up.
  The drawing's BOM lists `WIRE` and `LOOM` rows with their totals in place of `CABLE`, and the
  cable's balloon points at the loom.
- **Solder steps** (pre-tinning, the Solder block on the kit page, sleeving each landing) print
  where something is soldered: a board pad, a part's leg, a bridge, or a connector pin whose
  `construction` is not `crimp`, `idc` or `screw-terminal`. A connector with no construction on
  record counts as soldered, and so does a sheet with no landing of its own. An all-crimp build
  prints none of them; a build soldered at one end keeps them, without the sleeve step at its
  crimp end.
- **The shell step** asks for the jacket to be clamped in the strain relief only where a stock at
  that end has a jacket.

The end pages group each part at the end of the assembly where it is built (`trunkSides`). A part
on the trunk's end belongs to that end. A part at the far end of a run that lands on parts at both
ends (a third housing on a run out of the first housing's own cavities) belongs to the end of the
run it is on, `a` the source and `b` the destination, as the parts list places it; one its runs do
not place on a single side stays where its run starts. A part on a lead jointed onto the cable
itself (a lead spliced onto another run's conductors, a leg out of a breakout) belongs to the end
where that lead meets the cable, with both of the lead's strip figures: the splice is made there
and the lead is built there. Each run end's strip figure is named by what it lands on: `board
end`, `plug end` (or the part itself, `j3 end`, when both ends of the run are on parts), or
`splice onto w1` for an end jointed onto another run.

A run with a spliced end (every joint at it lands on another run's end, outside a breakout) is
labelled for what each of its ends is, since "source end" and "destination end" do not tell the
two labels of such a lead apart (`deriveLabels`): `W4-A`, `Splice end, onto W1`, `Far end: J4` at
the splice and `W4-B`, `J4 end`, `Far end: splice onto W1` at the plug. The run it is spliced onto
is named by its own designation, the one printed on its labels. Every other run keeps `Source
end:` and `Destination end:`.

A module reaches the hook through its `bench` contribution (`docs/modules.md`): either a
`provider` with the signature above or declarative `rules` (`BenchStepRule`, in
`@wirehub/model` `bench-types.ts`) that match on connector, family, wire or stock family and
carry steps with text, images, tools and checks. The bench types are hoisted into the model so
`@wirehub/modules` can name them.
