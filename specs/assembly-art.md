# Assembly illustration

A side-view line drawing of the built cable, added to the drawing sheet: each end's plug or
overmold as real line art, the cable between them, breakouts and whips with their plugs, the
coloured lines where they leave a mold, ring colours on single-signal plugs, balloons and the key
lengths. Contract-manufacturer sheets carry one; ours did not. It is an addition: the cutaway,
the solder-side faces, the wire table and the remarks stay exactly as they are.

## What the sheet has today

- Sheet 1 (`docs/src/drawing/render.ts`): BOM table, cutaway, the trunk with a **solder-side
  face** at each end, secondary plugs drawn in side view on their leads (`plugs` art), a
  breakout drawn as a box with its plugs beside it, the wire table, remarks, title block.
- Drawing art (`assets.ts` `DrawingArt`, a hub's `data/drawing-art.json`, a pack's
  `drawing-art.json`, a module's `art.drawing`): `faces`, `plugs` (side views of whip plugs, in
  points, fitted by the sheet), `cutaways`, label templates. Nothing draws a main end or a mold
  from the side, and nothing is kept at true scale.

## What a CAD system provides

A CAD system that models the parts can project them. The reference source projects each end's
STEP with hidden-line removal and writes, per part and per view (**top**: the face a mold's logo or
key mark is on, as the manufacturer's sheets show it; **side**: the profile), a line-art SVG: 1 unit = 1 mm, y down,
silhouette fills per solid with a role (`overmold`, `plug-metal`, `ring`, …), one group of edge
lines, the cable exit at the origin with the cable's direction (to the left, or a SCART hood's
angle), the mating face's centre and, for a breakout or splitter, the point where each leg leaves
(on an end, where a whip leaves). No text and no dimensions are in
the art. `scripts/import-profile-art.ts` turns such SVGs into the records below.

## Data model: `profiles`

One more section of the drawing art, beside `plugs`: **`profiles`**, keyed like the rest by a
definition id. The art is true scale, so the sheet can put parts next to each other in proportion.

```ts
interface ProfileArt {
  label: string;            // "HD15 male overmold"
  units: 'mm';
  view: 'top' | 'side';     // the view the sheet draws: top where there is one (the logo shows)
  views: { top?: ProfileView; side?: ProfileView };
  src: string;              // where the numbers came from
  approximate?: string;
}
interface ProfileView {
  box: [number, number, number, number]; // minX, minY, maxX, maxY
  fills: { d: string; role?: string }[]; // silhouettes, painted white; role 'ring' takes a colour
  edges: string;            // the lines, one path
  marks?: string;           // lettering kept apart from the edges (bands 8: read on a turned end)
  exit: [number, number];   // where the cable leaves (the origin by convention)
  cableDir?: [number, number]; // the way it leaves; absent: towards -x
  mating?: [number, number];// the mating face's centre (absent: a breakout's or splitter's body)
  legs?: [number, number][];// where each leg of a breakout or splitter leaves; on an end, a whip's exit
}
```

Paths use absolute `M L H V Z` only (the parser the faces use). A record is checked by
`drawingArtProblems` like a face. **Lookup** for a placed part, first hit wins:

1. a mechanical instance attached to the connector (its mold, hood or shell): `<mold>.<connector>`
   (one mold over plugs that differ), then the mold's id (`overmold-minidin9`). A connector with a
   shell or mold attached that has no profile draws the generic outline: the connector's own art
   would show another part;
2. the connector's definition id, then its body id;
3. for a breakout: its mold's definition id;
4. the **generic outline**: a plain plug (grip, body, bare mating stub) or a plain mold block,
   drawn dashed and labelled *Generic outline*, sized from the part's family. Never a blank.

A connector keyed by its body draws the same everywhere it is used, so a body that is also built
in-house with a printed shell is better keyed by its mold record. **CAD publish** carries the art:
an item of kind `mold`, `shell` or `mechanical` may send `profile` (the record above, without
`src`), stored as `profiles[<record id>]` in the hub's own drawing art (`docs/cad-publish.md`).

**Storage.** A hub's own profiles are not kept inside `drawing-art.json` any more (they are the bulk
of the art: a few dozen came to nearly 2 MB in one settings value): each is a catalog document of
its own, `data/drawing-art/profiles/<sha256>.json` (the sha256 of its canonical JSON), and
`drawing-art.json` names them in `profileRefs: { <id>: <sha256> }` (`apps/studio/server/drawing-art-store.ts`).
The catalog resolves the refs when it loads, so the sheets see one `drawingArt.profiles`. A file
saved before still loads with its profiles inline, and moves over on its next write, nothing lost;
`GET`/`PUT /api/settings/branding` show and take the art with every profile inline as before, and
`GET /api/settings/branding/profiles` (with `GET`/`PUT`/`DELETE …/profiles/:id`, If-Match the
profile's sha256, or `*`) reads and writes one profile alone, so an import is not bound by the
request size. Caps: 16 MiB a profile; 16 MiB for faces, plugs, cutaways and label templates together;
500 entries in all. The art routes take request bodies up to the model-upload limit (34 MiB). The caps
only stop a mistaken upload (a traced raster, an unjoined mesh) from being parsed and read on every
render; they are not a storage limit.

## Composition (sheet 2, `docs/src/drawing/assembly.ts`)

The illustration is derived from the same `Drawing` the first sheet draws (ports, plugs,
breakouts, BOM, lengths) plus the design's mechanical instances, so the two can never disagree.

- **Ends.** End A at the left with its mating face pointing left, end B at the right pointing
  right; every part at one scale (pt per mm, the largest that fits, at most 1.5:1), centred on the
  cable's axis. A part pointing left is **turned half a turn, never mirrored**, so its logo stays
  readable. Turning stands lettering that runs along the cable on its head; since `bands-8`
  (2026-12-09) the lettering a view keeps apart in `marks` is turned back about its own box on a
  turned part, so it reads as on the part, everything else staying turned (anchors unchanged).
  Split only lettering along the cable axis: lettering across it already reads from the right when
  turned. A view with no `marks` draws as before. A part whose cable leaves at an angle (a SCART hood) keeps its own orientation and the
  cable bends into it.
- **Cable.** A band of the trunk stock's diameter (at least 5 pt) between the cable exits,
  **schematic length** with a break mark in the middle: the cable is not to scale, the parts are.
- **Breakout.** The trunk runs into the mold's profile; the legs leave its leg points and fan out
  to a column of plug profiles, in the design's leg order (the breakout's `legs`, top to bottom;
  since `bands-6`, 2026-12-09: before, the most-landed plug came first). A leg that carries coax lines is drawn
  as those lines in their insulation colours, side by side in core order; a jacketed leg as a band.
- **Main line through a breakout.** Where a breakout says its trunk continues on a leg
  (`continues`, SPEC "Breakouts"), the sheet's ends are the ends of the main line (the trunk and
  every segment it continues on, `Drawing.mainLine`): the plug on the last segment is end B's
  part, on the cable's axis, and not a leg in a column. The breakout's mold is drawn on the cable
  where it falls along the line's length (575 mm of 875 mm: about two thirds of the way along,
  kept clear of the ends and of the next breakout), trunk side towards the end the trunk comes
  from, with the cable running on beyond it and a break mark in each stretch. Its other legs are
  branch leads: each hangs under the cable from the mold's leg side, pointing away from the trunk,
  and ends in its plug, as a lead from an end does, with its own length. A branch that runs into
  a splitter fans there. With no continuing leg the breakout is an end, as above.
- **Whips and separate leads.** A lead from an end leaves at the end's whip exit (else beside the
  cable), runs under the trunk and ends in its plug, pointing inwards; a lead into a splitter mold
  (an audio Y) draws the mold and fans its legs to their plugs the same way.
- **Molds along a leg.** A mechanical with a mold body (`mould`) whose `attachedTo` is a
  segment, not a connector (a wire retention mold holding a breakout's S-Video lines together), sits
  on that segment's lead (since `bands-7`, 2026-12-09): drawn from its own profile (the record's
  `view`, its box centred on the lead), turned along the lead (turned, never mirrored), the lines
  passing through it, at the centre of the drawn lead; several on one segment (or a quantity above
  one) spread evenly along it. The design records no position along a segment, so the centre is the
  rule. With no profile it is a small dashed block as wide as the lines, captioned "Generic
  outline". Its balloon stands over the column (an upper leg) or under it (a lower leg), with its
  part number beside it when it has one; on a separate lead, on the lead's far side from the cable.
  A mold on the trunk is listed but not drawn (the cable is not to scale).
- **Detail.** Where the lower half is free, a breakout is drawn again larger, each line leaving it
  in order, named by colour and plug ("Green to P2").
- **Rings.** A fill with role `ring` (RCA, BNC) is painted, in this order, with the ring colour set
  on the plug's connector instance or on a mold or hood attached to it (`ringColor`, a `colours`
  vocabulary id, `packages/model/src/ring-color.ts`), else the colour word in the connector's name
  (`RCA male, red`), else the colour of the conductor on its signal contact; anything else is line
  art (white fill, black lines). Two identical plugs that differ only by ring are one connector
  record, each instance (or its mold) carrying its own `ringColor`, and one BOM line.
- **Callouts.** Each plug gets its designator; each part a balloon with its BOM line number from
  sheet 1 (plug, mold, cable, lead), leaders to the part, balloons on one row above and one below
  the drawing, pushed apart so none overlap. A mold's balloon also prints its part number.
- **Dimensions.** The overall length above the whole assembly, tip to tip, one line per length
  variant (as sheet 1 prints them); each whip's and leg's length along it. Part sizes are not
  dimensioned: they come from the part's own drawing. On a main line through a breakout the
  overall length is the line's (the sum of its segments, unless the drawing gives its own
  lengths), each stretch between an end and a breakout has its own length on a line under the
  overall one, and each
  branch has its own along its lead. With length variants the trunk's stretch is the one that
  varies, so only the other stretches are dimensioned.

## Placement and the switch

**Today's sheet: hoods alike, leads where the room is** (since 2026-12-08, release
`layout: 'bands-4'`). As below (no cutaway), with two changes:

- **Two angled-entry parts** (a SCART hood at each end) are drawn alike, as the owner's sketch has
  them: the far one an identical copy of the near one (a half turn round, never mirrored or turned
  a quarter), both over the cable, mating face left, strain relief down-right; the run passes
  under the far one and curls up into its strain relief; its callout stands over it; the length
  runs from the near exit to under the far one. One angled end and one straight end keep the
  natural arrangement.
- **Leads over the cable** where the sheet has room: each end's leads (whips, a splitter's legs)
  are also tried standing over the cable, rising into the room under the remarks (the cable's
  length then goes under it); the arrangement that draws the view largest is kept (by 3 % or
  more). The view still keeps `BAND_SPACE` from the remarks, the BOM and the pin map, each by its
  own span.

**No cutaway, angled hoods on one side** (2026-12-08, release `layout: 'bands-3'`,
`rules: 'bands-3'`). As the spaced bands below, with two changes:

- **No cable cutaway** on the drawing: the top band is the remarks and the BOM. A drawing can put
  it back (`cutawayOnSheet: true`, "Cable cutaway: On" in the drawing form); the wire spec sheet
  and the cutaway download carry it always. The jacket marking stays a fact of the stock (its
  wire spec); the BOM's CABLE line names the stock. The freed height goes first to full-size
  faces: every arrangement at full size (symbols under a face, the map under the faces) is tried
  before any face is drawn smaller; then to the assembly view.
- **Angled parts on one side**: when both ends' parts leave their cable at an angle on opposite
  sides of it (a SCART hood at each end), one is turned a quarter (`quarter` in `assembly.ts`,
  rotated, never mirrored) so both stand on the same side, about half the height. The near end
  turns first: the far one turned onto the near one's side would stand its logo on its head.

**The spaced bands** (2026-12-08, release `layout: 'bands-2'`, `rules: 'bands-2'`; `sheetSpaced`
in `render.ts`). The bands are the ones below; what changed:

- **Spacing** is three named distances and nothing else: `GUTTER` (14 pt) between the blocks of a
  band (cutaway | BOM, remarks | BOM, the two remark columns, a face | its symbols | the pin map),
  `BAND_SPACE` (16 pt) between the bands, `CLEARANCE` (6 pt, `assembly.ts`) between the assembly
  view's own pieces. Whitespace only, no rules or boxes. The view keeps `BAND_SPACE` from every
  block over and under it, each across its own span widened by a `GUTTER`, so it never touches
  or slips in beside the BOM, the remarks, a face or the map. The BOM's rows are a little closer.
- **In the view**: leads hang `LEAD_DROP` (16 pt) under the cable, a splitter's upper leg and its
  legs' dimension clear under it too; the cable's break mark sits where no lead hangs; a
  splitter's callout stands just under it with a short leader; a whip plug's name, balloons and
  mold number stand beside its tip; more than three length variants stand two or three to a line.
- **Pin map**: a bond's pins print untagged beside their own face (`4 ┄ 10`); an endpoint wider
  than 170 pt (a row landing on two plugs) is set smaller to fit.
- **One sheet, always** ("Auto" never spills). When it does not fit at full size the sheet steps
  down a ladder, keeping the faces large longest: faces at 0.9, then 0.8 (`FACE_FLOOR`: 10 pt pin
  numbers print at 8 pt); a side's plug symbols under its face; the blocks standing on the band's
  foot; the map under the faces; then the cutaway smaller (0.62, 0.55, 0.5) and the remarks in two
  columns, or under the BOM, or begun under the cutaway and continued under the BOM, at 8.1 or
  7.5 pt; then angled hoods drawn straight; then the view below 0.4:1 (to 0.3, last 0.22) with the
  bands 10 pt apart. A smaller top band is taken only for a view a tenth larger. "Own sheet" still
  gives the view a sheet of its own. Every cable design of the reference hub (122, plus two with no
  cable) fits one sheet; the smallest view is 0.43:1.

**The first three bands** (2026-12-07, release `layout: 'bands'`, `rules: 'bands-1'`; `sheetBands`):

- **Top**: the cutaway at the top left (at most 0.72 of its size), the remarks under it, the BOM
  table at the top right. When the BOM is short the remarks may stand under it instead, if that
  draws the assembly view larger.
- **Middle**: the assembly view across the whole width (`assemblyInBand` with `own: true`), every
  part at the largest one scale between 0.4:1 and 1:1 that fits, centred in the room it has. The
  room is measured per span: it rises to the bottom of the remarks column on the left and of the
  BOM on the right, and comes down to the top of each face, symbol column and the pin map under
  it. Each end's leads hang in that end's half; a splitter's callout stands under its legs'
  dimension.
- **Bottom**: the pin map. The P1-side face at the left, the far face at the right, the wire
  table between them; beside the map on each side a small symbol for every plug with no face (an
  RCA on a whip, a BNC off a breakout: its side view, tip toward the map, ring band in its colour,
  grey ground, `GND: Sleeve` under it; a plug with no side view, such as a Mini-DIN 4 off a
  breakout, by its end view), the plugs on one splitter or breakout joined by a small splitter
  mark. When two wide faces leave the map too little room it goes under them, across the band.

The bottom band is as tall as its faces, map and symbols need at their own size; the top band as
tall as the BOM or the cutaway and remarks; the middle takes the rest. Only when the assembly view
then does not fit even with the cutaway at 0.55 and the remarks at 7.5 pt (each tried only if it
draws the view a tenth larger) does it go to a sheet of its own, and sheet 1 is the one-band sheet
below with the plain outline. The title block is a little lower (`compact`, rows × 0.86); a squat
sheet (A4, the ANSI block) scales the whole down rather than give the bands less than
US Letter's height.

**Before 2026-12-07: one band.** The illustration took the cable's place on the drawing: the band between the
two solder-side faces (or a face and the frame, at a breakout end), where the plain outline and its
length callouts were. It carries the same lengths, so nothing is lost. The faces, the cutaway, the
BOM, the wire table and the remarks keep their size. In that band (`assemblyInBand`):

- every part at one scale between 0.4:1 (a logo and a ring colour still read in print) and 1:1,
  the largest that fits; the cable run takes what is left (at least 90 pt) with its break mark;
- it may sit above or below the faces' axis, as near it as it can, clear of what is over the band
  (the BOM table, the cutaway, a photo, each across its own span) and under it (the wire table,
  which moves as low as its rows allow, and the remarks column);
- the illustration's own pieces (each end with its callouts, each lead, the dimensions, the
  cable's balloon) keep at least 3 pt apart; the cable's balloon takes the first free spot under
  the cable, drops its words, or is left out (the BOM names the cable);
- the breakout detail is drawn only on a sheet of its own.

If it does not fit at 0.4:1 it **spills** to a second sheet of its own (SHEET 1 of 2, 2 of 2) and the
first sheet keeps the plain outline. The drawing sidecar's `assembly` picks: absent (auto, as above),
`sheet` (always its own sheet), `off`. The SVG format renders sheet 1 (`?page=2` the second);
HTML and PDF carry every sheet. Drawn on the first sheet, every plug is drawn, so the CHECK note
that some are not goes.

**BOM.** Identical molds share a line, as connectors do: `P3, P4, P5 MOLD | 3P-… | 3`, and breakout
molds of one part number one `MOLD` line with their count. A mold placed along a segment is not its
plug's mold: its own line, `RETAINER | <part number, else its name> | <count>`, after the other
molds, identical ones sharing it (since `bands-7`, where it read `INLINE MOLD`, as a `bands-7`
release keeps; a `bands-6` release keeps it as `P2 MOLD`, the plug at the end of its leg). Plug lines group by their material text
with a trailing ring colour taken off (`Male RCA, Red` is a `Male RCA`; the text is the drawing
record's `materials[<instance>]`, else the plug or face art's material); identical leads share a
line (`LEAD | 2C SHIELDED LEAD, 120 MM | 2`). The BOM document (and `bom.csv`) groups the same way:
connectors, shells, hardware, components and stock cuts of one definition (and cut length) are one
line whatever role or plug they serve (`deriveBom` `groupParts`).

**Released revisions keep their bytes.** A release records the rules it was made under:
`assembly: 'sheet'` (since the assembly view) and `layout: 'bands'` / `'bands-2'` / `'bands-3'` /
`'bands-4'` / `'bands-5'` / `'bands-6'` / `'bands-7'` / `'bands-8'` (since the three bands, their spacing, the
sheet without the cutaway, the hoods alike, a grounded shell as the outline's grey band, a
breakout's legs in the design's order, molds along a leg drawn with a line of their own, and a
turned part's `marks` reading with the title fitted for any face of its stack), as
`revCell` and `spelling` do.
A `bands-2` … `bands-7` release renders with that rule. A revision released with neither
renders with the illustration off and a BOM line per mold (`rules: 'before-assembly'`); one with
`assembly` but no `layout` renders the one-band sheet with the BOM lines of then
(`rules: 'before-bands'`); one with `layout: 'bands'` renders the first three bands
(`rules: 'bands-1'`). Their document package hashes are unchanged.
The main line through a breakout needed no rule of its own: it is drawn only for a design that
marks a continuing leg, and no revision released before the field existed has one.

## Out of scope

Dimensioned part drawings (the CAD system's own sheets, attached as vendor documents); true-length
cable drawing; formboard; 3D; a per-drawing choice of view (the record carries both; the sheet draws
the record's `view`); right-angle parts in another orientation than the art's own; editing profiles in the browser beyond the JSON on Settings › Documents.
