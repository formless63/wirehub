# Depictions and anchors

How WireHub keeps artwork for a part, ties it to the part's pins, and decides whether to
draw it. The generic spec of `packages/catalog/src/depictions/` (the model, validation,
anchors, import), `packages/layout/src/depictions.ts` (resolution) and
`apps/studio/server/depictions.ts` (the upload API). What the art may look like, and how
packs and modules supply connector drawings, is `specs/drawing-language.md` section 7. Examples are the starter
catalog's.

A depiction is **presentation, not truth**. Nothing in `model` or in a catalog's electrical
records refers to one. Artwork is keyed by definition id and picked up opportunistically; a
definition with none draws as the abstract block, which is always correct.

## 1. What a depiction is

One directory per definition id, in the catalog's `depictions/` tree (the starter has
`de9-female`, `de9-male`, `jst-xh-2`, `terminal-block-4`, `multicore-3coax-4core`):

```
depictions/<def-id>/<view>.svg      the artwork, one file per view
depictions/<def-id>/meta.json       the manifest
```

`<def-id>` is a connector id, a connector **body** id, a board id or a wire stock id. A body's
art serves every connector built on it (one face, many pinouts): its anchors are the body's
position ids. Resolution looks at the connector's own id first, then its body and the body
its `drawing` name selects.

### Views

| View | Used for |
| --- | --- |
| `mating-face` | a connector as the builder plugs it in |
| `solder-side` | the same face seen from behind: always a mirror of `mating-face` |
| `board-top`, `board-bottom` | a board seen from either side; bottom mirrors top |
| `schematic-symbol` | a symbol for a block |
| `illustration` | a wire stock's picture, used as its cutaway on the drawing sheet |
| `render-wire-side`, `render-mating`, `render-iso` | supplied pictures of the real connector, made outside the hub (section 10) |

### The manifest

```json
{
  "defId": "de9-female",
  "views": {
    "mating-face": { "file": "mating-face.svg", "kind": "vector", "mmPerUnit": 1,
                     "sourceKind": "hand", "widthUnits": 32, "heightUnits": 13.5, "src": "..." },
    "solder-side": { "file": "solder-side.svg", "kind": "vector", "mmPerUnit": 1,
                     "sourceKind": "hand", "widthUnits": 32, "heightUnits": 13.5,
                     "mirrorOf": "mating-face", "mirrorAxis": "x", "src": "..." }
  },
  "anchorFrame": "mating-face",
  "pinAnchors": { "1": { "x": 21.54, "y": 5.33 }, "2": { "x": 18.77, "y": 5.33 } },
  "src": "..."
}
```

- `kind`: `vector` (inlined by the renderer) or `raster` (embedded as a data URI).
- `mmPerUnit` converts artwork units to millimetres; board art is drawn mm-true (1).
- `widthUnits`, `heightUnits` are the frame, needed for any view that is mirrored.
- `sourceKind` is the rung of the input ladder: `kicad`, `gerber`, `dxf`, `step`, `svg`,
  `pdf`, `photo` or `hand`. `src` states where the numbers came from.
- `anchors`, on a render view only: that picture's own pin positions (section 10).
- Optional: `sources` (the exact input files with their sha256, so a rerun can tell when the
  inputs moved), `components` (parts mounted for a build, board art), `color` (the board's
  mask and silk colour, baked into the SVG), `entryGuides` (section 5), `license`,
  `provenance`.

## 2. Anchors

An **anchor** is where one logical pin, pad or terminal sits in the artwork: `{ x, y }` in
`anchorFrame`'s coordinates (artwork units, origin top-left, +y down, SVG's own sense). A
depiction carries **one** anchor set. The renderer lands a block's port on the anchor, so a
wire arrives at the true pad.

Anchors may also carry:

- `side`: `top`, `bottom` or `both` (a plated through hole), for board art, authored in the
  `board-top` frame;
- `pads`: every physical pad that lands the terminal, primary first, for a collapsed terminal
  such as a ground on several pads;
- `approach`: the direction, in degrees, a wire physically comes in to the pad, and `size`:
  the pad's `[along, across]` extent, so a lead can be drawn at the real angle and clear of
  its neighbours (board art from production files, when the pad's orientation says something);
- `note`: anchoring provenance the electrical model has no room for.

### Mirrored views are derived, never anchored by hand

A view that declares `mirrorOf` (`solder-side`, `board-bottom`) has no anchors of its own.
`anchorsFor(meta, view)` reflects the one set across `mirrorAxis` (default `x`, the board
flipped about its vertical centre line, which is what looking at the other side does).
`anchorFrame` may never be a mirrored view. A human mirroring a pinout by eye is the classic
wiring error, so the tool owns the flip: an API write that anchors a mirrored view is
refused. `approach` angles and `pads` reflect with the points; `size` does not change.

## 3. Validation

`parseDepictionMeta` (structural: turns unknown JSON into a manifest or issues, never trusts
a field) and `validateDepiction` (referential) run on load. **Nothing throws on bad data**:
every problem is a typed issue and the renderer degrades to the abstract block.

- the manifest is an object with the required fields and known vocabularies;
- every asset file exists; `mirrorOf` and `anchorFrame` name real views, and a view does not
  mirror itself;
- every anchor names a real pin, pad or terminal of the definition it claims. This is an
  error, so a rename in the Library that orphans an anchor is visible;
- a pin or position with no anchor is a *warning*: an instance that uses it falls back to the
  abstract block;
- `src` is present; `license` and `provenance`, when given, are well-formed
  (`recordMetaIssues`);
- a render view is never mirrored and never mirrored from, carries its own `anchors` inside its
  own frame, each naming a real pin, and is the `anchorFrame` only of a depiction that has no
  drawn view (section 10).

## 4. Resolution: drawn or abstract

`resolveDepiction(source, kind, definitionId, requiredIds, alsoTry)` decides for one block,
where `requiredIds` are the terminals the drawing must land a wire on (the used ones). The
answer is one status:

| Status | Meaning |
| --- | --- |
| `drawn` | artwork found, readable, anchored for every used pin; the block draws as it |
| `no-depiction` | the definition (and its body) has none |
| `no-usable-view` | no view of the right class (connector: mating face; board: board top) with a frame and resolvable anchors |
| `unreadable-asset` | the manifest names a file that cannot be read |
| `unanchored-pin` | a used pin has no anchor (`missing` lists them) |
| `crowded-anchors` | two used pins sit closer than 1 mm down the (turned) face, so their wires would share a line |

Only `drawn` changes the block. Every other status is a fallback with a diagnostic, never an
exception. An unused pin without an anchor does not matter; a pin shown only because an
internal link mentions it may go unanchored (its row is dropped, not the whole picture).

A connector face whose used pins spread more across the face than down it is **turned** a
quarter clockwise so its long axis runs down the page (as the built-in faces are), and its
anchors are turned with it. A board that has a native-source (`kicad` or `gerber`) `board-top`, a matching-tier `board-bottom`
mirroring it and readable vector art for both draws **both faces**, stacked.

The depictions come from a `DepictionSource` (`meta(defId)`, `artwork(defId, view)`): the
catalog's own tree by default, the bundled modules' trees layered after it
(`layeredDepictions`, a catalog's own first), or a version's frozen copy. Layout carries the
identity of the asset and the renderer asks the same source for the bytes, so both must be
given the same one.

The Studio browser discovers live artwork through `GET /api/depictions`, then
loads each needed manifest and view lazily. This includes runtime-installed pack
art and uploaded depictions. Catalog changes refresh the index and cached artwork;
the live index takes precedence over the build's bundled artwork, including when a
pack is removed or disabled. Until the live index is reachable, bundled artwork is
an offline fallback.

## 5. Board art, entry guides and mounted parts

A board's art may be rendered from fabrication outputs rather than drawn: its real outline,
copper, mask, silk and drills, with anchors from the layout file. Two extras exist for it:

- **Mounted parts** (`components`): the parts fitted in a given build, in the anchor frame
  (`ref`, `kind`, `side`, `state`, outline, pin 1, package family, numbered pads). A solder
  jumper's `state` is `bridged`, `open` or `unset`. A part whose package is not recognised
  carries none and draws as the plain outlined box.
- **Entry guides** (`entryGuides`): for a board whose pad rows sit at an angle to the edge, a
  human-set line just outside the outline, parallel to the row, on which each wire reaches
  its slot off the board, then runs straight to the pad. They are authored by a person (the
  Library's guide editor) and survive a regeneration of the art.

The starter catalog ships connector faces and one wire illustration and no board art;
board art is whatever a deployment imports (`modules/board-import` derives it from fabrication
files).

## 6. Importing artwork

`prepareDepictionImport` is the one function both the CLI importer and the studio's upload
call, so a file dropped on the GUI and the same file passed to the CLI produce byte-identical
art and the same manifest merge.

- **Formats.** `.svg` is normalised in full; `.png` and `.jpg` are copied with a declared
  scale (width in millimetres). DXF, STEP/STL/IGES, PDF, WebP, GIF, BMP and TIFF are refused
  with a sentence saying what to convert them to. A refusal names the rung of the input ladder
  the file is on (vector CAD, solid model, datasheet page) and the one conversion that gets it
  onto a supported rung.
- **Normalisation.** `stripUnsafeSvg` removes scripts, event handlers and external references
  and reports what it removed; strokes are brought to a house width; units become artwork
  units with `mmPerUnit`.
- **A stored asset is named after its view.** The request never chooses a file name, and an id is a
  slug, never a path.

### The API

```
GET    /api/depictions                    every definition with art, and what each has
GET    /api/depictions/:defId             one manifest
GET    /api/depictions/:defId/:view       the artwork bytes
POST   /api/depictions/:defId/:view       upload (multipart), normalised by the importer
PUT    /api/depictions/:defId/anchors     { anchorFrame, pinAnchors }; a render view as the frame
                                          writes that picture's own anchors
PUT    /api/depictions/:defId/entry-guides
```

A candidate manifest is parsed and validated against the live library **before** anything is
written; a refusal returns the validator's own issue list and nothing touches disk. Writes
to a record someone else holds are refused by the edit lock (`specs/design-versions.md`
section 8).

## 7. In versions and in the Library

Boards with the journey strip open the depiction upload and anchor editor through
**Artwork & guides**. This is the same artwork editor used by the standalone
**Artwork** tab, including entry-guide editing.

- A saved version copies each referenced definition's artwork, content-addressed
  (`specs/design-versions.md` section 3), so an old revision draws the art it was released
  with.
- The Library's **Artwork** tab (a connector, a board, a wire stock) shows the views, lets a
  person drop a file in, then click its pins onto it (a checklist of the definition's real
  terminals arms the next unanchored pin; a slightly-off anchor is dragged, not retyped), and
  shows the importer's changes or refusal verbatim. The solder side sits beside the face,
  updating live from the anchors as they are placed and labelled as generated; it is never
  anchored. After a successful write the preview redraws from the fresh manifest. The record's flags show `Art` for a definition with a
  depiction (`specs/library.md`).
- A connector body's art is edited once and serves every pinout on the body.

## 8. Shared board covers

The board Library row and record header resolve the same persisted presentation choice through
`GET /api/representations/pcbas/:id`. The working board's candidates come from its existing
depiction manifest and assets: top, bottom, artwork/photo and schematic where available. Every
candidate names the record, declared revision/build, exact artwork hash, native source hashes,
source kind/citation, and frame/scale when declared. Artwork is served by content address.

`PUT` at the same address takes `{ choice: { view, lineage } }`, or `{ choice: null }` for automatic,
with the GET's `If-Match`. Choices live under `data/presentation/covers/pcbas/<id>.json`, through
the ordinary document change set on files and PostgreSQL. These are shared presentation settings;
choosing a cover does not modify pack-owned definitions, electrical facts, or physical geometry.
The existing role/token and definition-lock gates apply. A dry run stages and discards normally.

Automatic prefers board top, then bottom, then artwork and schematic. A choice survives output
regeneration from the same declared native inputs and revision/build. Changed input hashes or
revision/build mark it stale; missing bytes mark it unavailable. Both retain the original choice,
show a useful automatic fallback when possible, and require an explicit choice to adopt changed
inputs. Unversioned image uploads use their artwork hash as lineage. The working endpoint refuses
historical `rev` requests; saved revisions keep using their frozen depiction sources.

The physical cable editor and simplified document view continue to use the board's top/bottom
artwork and mirrored terminal anchors regardless of cover choice. Both accept matching KiCad or
Gerber tiers. Photos cannot replace geometry. Existing 3D/model views stay available separately.

## 9. One resolver for boards, wire stock and designs

The same endpoint serves `/api/representations/<kind>/<id>` for `pcbas`, `wires` and `designs`
(locks: a definition's record, or the design's). Candidates per kind, automatic order first:

- **Wire stock:** the layered cutaway (a preparation view, conductor → jacket) and the scaled
  cross-section, drawn from the stock's construction by the document renderers (`drawCutaway`,
  `renderCrossSection`).
- **Designs:** the schematic and the drawing sheet, rendered by the documents route.
- **Captures** (never picked automatically): a saved 3D camera (`camera`) — a board's attached
  model, or a wire stock's construction view — and a design editor view (`saved-view`, the Build
  canvas or the schematic, taken with "Use this view as cover" in the design editor).

Server-rendered candidates are rasterised on demand when an `<img>` asks for
`/api/representations/<kind>/<id>/images/<key>`; the key hashes record, view, source version and
renderer version (`DERIVED_COVER_RENDERER`), so a list never renders and a stale image is never
served. A design's key follows its saved version only: a library-only change shows after the
design's next save. Their lineage is the record and view, so regenerating after an edit keeps
the choice.

`POST …/captures` (`If-Match` of the GET) stores `{ view, source, renderer, image (base64 PNG,
JPEG or WebP ≤ 1.5 MB, type sniffed), camera?, editorView? }` and chooses it. `source` must equal
the current `captureSources[view]` (the model link's asset, the stock's or design's version) and
`renderer` the current `COVER_CAPTURE_RENDERERS` entry, else 409. Captures and their image bytes
are presentation documents (`data/presentation/captures/…`, `…/cover-images/…`) through the
same change set; replacing a capture removes its old image. A design capture is refused in the
editor while there are unsaved edits.

A capture's lineage is its record, view and (for 3D) camera. When its source or renderer changes
it is **stale**: the choice is kept, lists show the automatic fallback with the reason, and the
3D view offers **Refresh cover** (same camera, same lineage) while the design editor recaptures.
Galleries and lists only show these static images; no list mounts a WebGL view.

## 10. Renders: supplied pictures of the real part

A connector or a connector body can carry up to three pictures of the real part, each a view
of its depiction: `render-wire-side` (seen from where the wires enter), `render-mating` and
`render-iso`. They are made outside the hub, by a CAD tool from the part's own model; the hub
stores and places them and never renders a model itself. A render is a PNG or an SVG, kept as
it was drawn: it is not repainted into the house line style.

```json
"render-wire-side": {
  "file": "render-wire-side.png", "kind": "raster", "mmPerUnit": 1, "sourceKind": "step",
  "widthUnits": 800, "heightUnits": 600,
  "anchors": { "1": { "x": 212, "y": 304 }, "2": { "x": 398, "y": 304 } },
  "src": "..."
}
```

**Anchors.** A render carries its own `anchors`: `{ x, y }` per pin id (a body's position ids,
as for any body art) in the picture's own units, origin top-left, +y down. The units are pixels
for a raster and viewBox units for an SVG, the convention every other anchor in this document
follows; `widthUnits` and `heightUnits` are the picture's size in them. The depiction's one
`pinAnchors` set stays the drawn face's, so a render and a traced face each keep their own
positions. A depiction that holds nothing but renders names one of them as `anchorFrame` with
an empty `pinAnchors`; the first drawn view uploaded takes the frame over. A render is never
mirrored: the picture of the other side is another picture.

**Where a render is used.** The bench build sheet draws a connector's landing figure over its
`render-wire-side` picture (`specs/drawing-language.md`, the build sheet's figures) when every
pin the connector lands a wire on has an anchor in it. The other two views are kept with the
part and shown in the Library. A render never draws a schematic block and never stands in for
a face: `resolveDepiction` passes over a depiction that holds only renders, so the block is
the one the part had before the picture arrived. Art is looked up under the connector's own id
first, then its body and the body its `drawing` names.

**Upload.** `POST /api/depictions/:defId/render-wire-side` (or `render-mating`, `render-iso`),
the same route, sign-in, token scope (`catalog:write`), edit lock and dry run as any artwork
upload, as multipart form data or `{ fileName, data (base64), src? }`. It is offered for a
connector and a connector body, and refused (422) for anything else.

- The file is taken for what its bytes are, not for its name: a PNG signature, or text that
  opens an `<svg>` element. Anything else is refused (415), a JPEG with a line saying to export
  it as PNG.
- At most 4 MB (`MAX_RENDER_BYTES`) and 4096 pixels a side (`MAX_RENDER_SIDE`); larger is
  refused (413), since the picture is embedded whole in every sheet that shows it.
- A PNG is stored without its metadata (text chunks, EXIF, anything after the image),
  losslessly.
- An SVG goes through `stripUnsafeSvg`, the sanitiser every uploaded SVG goes through: only
  drawing elements are kept, and scripts, styles, foreign content, embedded images, animation,
  event handlers and outside references are removed. One that declares entities, or has neither
  a `viewBox` nor a size, is refused.
- The stored file is named after its view (`render-wire-side.png`); replacing a PNG with an SVG
  removes the PNG. A replacement of the same proportions keeps the anchors, scaled to the new
  size; one of another shape clears them and says so.
- `GET /api/depictions/:defId/render-wire-side` answers the stored bytes with a fixed content
  type for the stored kind, `X-Content-Type-Options: nosniff` and, for an SVG, a policy that
  loads nothing.

`PUT /api/depictions/:defId/anchors` with `{ "anchorFrame": "render-wire-side", "pinAnchors":
{ "1": { "x": 212, "y": 304 } } }` replaces that render's anchors and nothing else. An id that
is not a pin of the definition, or a position outside the picture, refuses the whole write.

**On the sheet.** The renderers stay pure: the picture reaches them through the depiction
source as a data URI and is drawn as an `<image>`; an SVG render is carried the same way and
is never inlined into the sheet's own markup. The HTML sheet and the browser-printed PDF show
it; the headless text PDF has no figures at all.

**In versions and packs.** A render is one more file of the depiction, so a saved revision
copies it with the rest of the artwork of each definition the revision fixes (connectors,
boards, wire stock, components, mechanical parts) and prints it for good. Art filed under a
body id is not copied, a render no more than a face: a revision draws a body's art as it is
today. A pack ships `depictions/<id>/render-*.png|svg` like any other depiction file.

**In the Library.** The **Artwork** tab of a connector or a body has an upload box per render
view beside the drawn views. With a render uploaded, the pin checklist offers a choice of the
picture to place pins on; pins are clicked onto a render exactly as onto a face, and saved to
that render.
