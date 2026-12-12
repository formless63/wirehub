# CAD publish

A CAD system — a board, case or overmold editor — sends the hub the **manifest
of a saved, reviewed revision**, and the hub creates or updates the library records it names and
attaches their files, in one request. The hub stays generic: any source system that speaks this
contract can publish.

A publish updates **only the working library** and keeps the files. Every new board, wire stock,
mechanical part, shell and mold starts in Draft (`lifecycle: 'draft'`). Neither the manifest nor a
board importer can set its release state. A person saves and releases revisions separately in
the hub ([Revisions](revisions.md)). Placement, reservations and purchasing are separate actions.

An update or adoption preserves the record's lifecycle and any saved or released revisions.
Older records with neither `lifecycle` nor legacy `status` still display Released by the catalog's
historical default. That label alone does not prove a revision was released. Check the record's
revision history. Publishing again does not reclassify it.

## The route

```
POST /api/imports/cad            publish
POST /api/imports/cad?dryRun=1   preview, nothing written
GET  /api/imports/cad/receipts/:id   accepted source revision and file manifest
```

The body is one JSON manifest (below) of at most **34 MiB** (the hub's model-upload limit),
files included. A publish that is larger is sent as several requests of fewer items: each item is
independent.

### Who may call it

A signed-in editor or owner, or a personal API token with the scope **`imports:write`** (Settings ›
Tokens, "CAD publish"). That scope reaches this route and the read routes only: every other write
answers `403 The token lacks scope catalog:write.` A `catalog:write` token may publish too. A
viewer's token cannot. A token lives at most 90 days; the source system keeps it with its own
encrypted credentials and never prints it.

## Guarded publishing

New clients can use the existing `wirehub.cad-publish/1` schema with `guarded: true` on the
manifest. The [synthetic manifest](../apps/studio/test/fixtures/cad/publish.json) includes a
shell, its millimetre profile and a mold drawing. The source system is responsible for exporting
one saved selection. The hub cannot inspect variants that the source did not send.

1. Set each item's `variant` to its stable saved variant id (same character set as `key`).
   Keep the same project and item key when updating it. Use a different key for another variant.
   If the source has a monotonic revision counter, send it as `source.sequence` (nonnegative
   safe integer). The stable snapshot identifier belongs in `source.revision`. Two successive
   snapshots can both display `revisionLabel: "A"`.
2. POST the manifest with `?dryRun=1`. Review each item's `source` (including the saved revision,
   variant and file hashes), `record.url`, `previous`, `changes`, `binding`, `impact`, `notes` and
   `needs`. The file list omits inline data. A preview can request missing bytes. Their geometry
   can only be checked once the bytes arrive. Preview skips model conversion.
3. For each planned write, copy the response item's `expected` into the **same** request item.
   Add any needed file data and POST without the query. The token binds the selected payload,
   resolved destination and pair, working definition, linked model and any profile being replaced.
   A changed selection or destination needs a fresh preview. A stale fit is refused. Fetch the
   latest fit context, check the part and save the corrected variant. With `?profile=cad` use
   `fitContext.profile: "cad"` and the context's `handoff.fitSha256` (see [fit context](fit-context.md)).
4. Inspect `status` and every item, even for HTTP 200. `planned` is a successful preview,
   `done` includes at least one write, `unchanged` means only replays, `partial` means some items
   were refused and `refused` means all were refused. Fix the named items and preview again.
   Keep both halves of a mold pair in the request. An accepted half can be replayed safely.
5. Store `receipt.url` from each accepted item. GET that relative URL with read scope for its
   `wirehub.cad-receipt/1` document, which includes `source.publishedAt`, the accepted project,
   item, variant, revision, file names, roles, lengths and SHA-256 hashes, and the working record
   link. The receipt stays the same after later publishes. The working Library page may change.
   An unknown receipt returns 404. A preview of a new write creates no receipt.

Repeating an accepted payload returns `unchanged` and its original receipt without replacing
manual edits. `workingChanged: true` flags a difference from the accepted working state.
Changing file transfer order, omitting bytes already held or interchanging the two mold
spellings preserves identity. A guarded edit of the same snapshot needs a new revision id.
Once an item has a sequence, updates must supply a greater one. Without a counter, the hub can
recognize a superseded snapshot it previously accepted. It cannot order two unseen opaque ids
and never sorts display labels to guess. These checks apply independently to each item.

Guarded item errors include missing variants, duplicate keys or destinations, unsupported
kinds, a mismatched model, and both `mold` and `mould` blocks on the same item. Pick `modelRole`
(`step`, `stl`, `glb`) when supplying multiple models. A profile accompanying a model requires
`profileModelSha256` equal to that selected file's SHA-256. The hub checks path extents, anchors
and units, and rejects a projected span larger than the STL's diagonal. The source still owns
the projection and its accuracy. Format checks cannot certify fit or manufacturability.

Clients omitting `guarded` can continue to publish without a preview, variant or sequence.
They keep the original manifest-level validation and stale-fit warning. A receipt identifies a
working Library update only. It never places the part, releases a revision, reserves stock or
creates a purchase.

### Example client exchange

Start with the [offline fit document](../apps/studio/test/fixtures/cad/fit-context.json)
and [publish fixture](../apps/studio/test/fixtures/cad/publish.json). The fit fixture describes
a cable end, so use the shell item for that target. For a breakout mold, request a fresh
`breakout:<id>` context from the intended saved design. A client adopting guarded publishing
needs to preserve the selected variant and saved snapshot across preview and send, attach
the matching file hashes and fit fingerprint, and retain each receipt URL. A source with
multiple candidates must ask the operator to select one before exporting. The existing
one-step client can continue using the original manifest while it adds these fields.

Here is a shortened preview for the fixture's mold. Angle brackets stand for full SHA-256 values.

```json
{
  "dryRun": true, "status": "planned",
  "items": [{
    "key": "outer", "action": "created", "expected": "<preview-token>",
    "changes": ["create record", "file:drawing", "mold"],
    "record": { "kind": "mechanicals", "id": "synthetic-outer", "url": "/library/hardware/synthetic-outer" }
  }]
}
```

Copy `expected` into the original `outer` item. A successful send returns
`items[0].receipt.url`. GET that path to read the original acceptance, shown here in part.

```json
{
  "schema": "wirehub.cad-receipt/1", "action": "created",
  "receipt": { "id": "<receipt-id>", "url": "/api/imports/cad/receipts/<receipt-id>" },
  "source": {
    "system": "synthetic-cad", "project": "fixture", "item": "outer", "variant": "round",
    "revision": "snapshot-z", "revisionLabel": "A", "sequence": 7,
    "files": [{ "role": "drawing", "name": "outer.pdf", "bytes": 35, "sha256": "2bcd87dc871dd0d393fae89611a1b048b0a5dde55b1e809a84e5cb47a216522d" }]
  }
}
```

## The manifest, `wirehub.cad-publish/1`

```json
{
  "schema": "wirehub.cad-publish/1",
  "source": {
    "system": "cad",
    "project": "pair-adapter",
    "revision": "7f3c2a1e",
    "revisionLabel": "Rev3",
    "url": "https://cad.example.com/projects/pair-adapter/revisions/7f3c2a1e",
    "reviewedBy": "A. Reviewer"
  },
  "items": [
    {
      "key": "main-board",
      "kind": "pcba",
      "label": "Pair adapter",
      "partNumber": "PCA-00012",
      "revision": "3",
      "files": [
        { "role": "kicad_pcb", "name": "pair-adapter.kicad_pcb", "sha256": "<64 hex>", "bytes": 182311, "data": "<base64>" },
        { "role": "gerbers", "name": "pair-adapter-fab.zip", "sha256": "<64 hex>", "bytes": 40211, "data": "<base64>" }
      ]
    },
    {
      "key": "case",
      "kind": "shell",
      "label": "Pair adapter case",
      "files": [{ "role": "step", "name": "case.step", "sha256": "<64 hex>", "bytes": 912004, "data": "<base64>" }]
    }
  ]
}
```

| Field | |
|---|---|
| `source.system`, `source.project` | short names (letters, digits, `. _ : -`, at most 100); stable |
| `source.revision` | the saved revision's id in the source system |
| `source.revisionLabel` | how people name it (`Rev3`); shown on the record |
| `source.url` | optional `http(s)` link back to the revision; shown on the record |
| `source.reviewedBy` | optional; who approved the revision |
| `items[]` | 1 to 50 items |
| `item.key` | stable within the project (same rule as `system`) |
| `item.kind` | `pcba`, `shell`, `mechanical`, `mold` or `wire` (`mould`, the spelling before 2026-11, is read as `mold`) |
| `item.label` | the part's name, used when the record is created |
| `item.partNumber` | optional; used when the record is created. Absent: the record has no number until a person gives one (Suggest in the Library) |
| `item.revision` | optional; the part's own revision as printed. A board otherwise reads it from its title block on create |
| `item.mechanicalKind` | for `mechanical` only: `other` (default), `boot`, `fastener` or `shell` |
| `item.id` | optional record id to create under; else one is made from the label |
| `item.adopt` | with `id`: take over that existing record, which no CAD publish owns yet |
| `item.stock` | for `wire` only, and required: the stock's definition (below) |
| `item.mold` | for `mold` only, optional: the molded body's facts (below); `item.mould` is read the same |
| `item.fitContext` | optional, any kind: `{ design, target, sha256, revision? }`, the fit context the part was made against (below) |
| `item.profile` | optional, for `shell`, `mechanical` and `mold`: the part's side view at true scale (below) |
| `item.files[]` | at most 20: `{ role, name, sha256, bytes, data? }`, one file per role |

### Kinds and roles

| `kind` | Library record | Roles it takes | Needs |
|---|---|---|---|
| `pcba` | a board (`pcbas`) | `kicad_pcb`, `kicad_sch`, `kicad_pro`, `gerbers`, `step`, `drawing` | `kicad_pcb` |
| `shell` | a mechanical part, kind `shell` | `step`, `stl`, `glb`, `3mf`, `drawing` | `step`, `stl` or `glb` |
| `mechanical` | a mechanical part, kind `other` (or `mechanicalKind`) | as `shell` | `step`, `stl` or `glb` |
| `mold` | a mechanical part, kind `other` — the part a breakout's `mould` field names | as `shell` | `drawing`, or `step`/`stl`/`glb` |
| `wire` | a wire stock (`wires`) | `step`, `glb`, `drawing`, `datasheet` | `stock` |

What each role does:

- `kicad_pcb` — read by the hub's board importer (a module that reads `.board-set.json`, such as
  `board-import`): terminals, internal links, integrated connectors, netlist and art; then linked
  as the board's 3D model source (built by the model-cache job).
- `gerbers` — a Gerber `.zip`: the board's art on create (an update keeps the art the hub has).
- `step`, `stl`, `glb` — the part's 3D model, the first of `step`, `stl`, `glb` sent (a STEP needs
  the hub's model conversion). A board's model comes from its `kicad_pcb`.
- `drawing`, `datasheet` — a PDF, attached to the record as a document (`vendorDocs`); a later
  publish's drawing and datasheet replace the earlier publish's, a person's own documents stay.
  The record's Library page lists them under **Vendor documents** (name, source note), each
  opening in the browser from `GET /api/assets/<sha256>` (signed in, `read` scope).
- `kicad_sch`, `kicad_pro`, `3mf` — kept with the record's files.

Every file is kept as sent in the hub's asset library, by its sha256 (`GET /api/blobs/<sha256>`).

### A side view: `profile`

A `shell`, `mechanical` or `mold` item may send its side view, which the drawing's **assembly
sheet** draws in proportion with the other parts (`specs/assembly-art.md`). It is kept as the hub's
own drawing art under the record's id (`profiles[<id>]`, a document of its own named from `data/drawing-art.json`, Settings ›
Documents), its `src` the publish's citation, and a later publish replaces it. A publish the hub
already has is skipped, profile and all. Send a profile change with a new revision.

```json
"profile": {
  "label": "Y-splitter overmold",
  "units": "mm",
  "view": "top",
  "views": {
    "top": {
      "box": [0, -6.3, 18.4, 6.3],
      "fills": [{ "d": "M0 -6.3L18.4 -6.3L18.4 6.3L0 6.3Z", "role": "overmold" }],
      "edges": "M0 -6.3L18.4 -6.3L18.4 6.3L0 6.3Z",
      "exit": [0, 0],
      "legs": [[18.4, -3], [18.4, 3]]
    }
  }
}
```

| Field | |
|---|---|
| `units` | `mm`: 1 unit = 1 mm, y down |
| `view` | the view the sheet draws: `top` (the face the logo or key mark is on) where there is one, else `side` |
| `views.top`, `views.side` | each view: |
| `box` | the extent `[minX, minY, maxX, maxY]` |
| `fills` | the silhouette of each solid, far to near, with a `role` (`overmold`, `plug-metal`, …); `ring` is painted the plug's colour |
| `edges` | the visible lines (hidden lines removed) as one path |
| `exit` | where the cable leaves |
| `cableDir` | the way it leaves, a unit vector; absent: towards -x |
| `mating` | the centre of the mating face (a plug or an end) |
| `legs` | where each leg of a breakout or splitter leaves, in order; on an end, where a whip leaves |

Paths are absolute `M L H V Z` only, at most 128 KiB in all; anything else refuses the item with one
sentence. No text and no dimensions belong in it. `apps/studio/scripts/import-profile-art.ts` makes
these records from side-view SVG exports.

### A wire stock: `stock`

A `wire` item carries the stock's definition, the fields of a `WireDefinition` a CAD system works
out (`packages/model/src/model.ts`), and nothing else:

```json
{
  "key": "coax-6-2", "kind": "wire", "label": "6+2C coax", "partNumber": "WS-00012",
  "stock": {
    "structure": { "kind": "group", "id": "cable", "role": "cable", "children": [ "…" ] },
    "odMm": 7.2,
    "layOrder": { "arrangement": "6-around-2", "direction": "cw", "ring": ["…"], "inner": ["…", "…"], "src": "…" },
    "bonded": [{ "members": ["…"], "src": "…" }],
    "colourCode": "…",
    "jacketMarking": { "text": "EXAMPLE CABLE", "method": "pressed", "spacingMm": 305 },
    "massPerLength": { "gPerM": 58.4, "basis": "calculated", "src": "calculated from the stack-up" },
    "layPitch": { "lengthMm": 80, "hand": "right", "src": "…" },
    "bendRadius": { "staticMm": 43, "dynamicMm": 108, "basis": "default", "src": "6 × Ø static, 15 × Ø flexing" }
  },
  "files": [{ "role": "datasheet", "name": "coax-6-2.pdf", "…": "…" }]
}
```

`structure` is required; `odMm`, `profile`, `layOrder`, `layPitch`, `bendRadius`, `bonded`,
`colourCode`, `jacketMarking` and `massPerLength` are optional, in the hub's own shapes
(`layOrder.center`, not `centre`), checked by the same library checks as a stock saved in the app
(`packages/model/src/stock-facts.ts`, `mass.ts`):

| Field | |
|---|---|
| `layOrder` | where each core sits on the cut face (arrangement, ring, centre, direction) |
| `layPitch` | the **twist pitch** of the lay-up: `{ lengthMm, hand: right \| left, src }`. Named apart from `layOrder` (and from the wire builder's own lay, which is the arrangement); a stock sent with a bare `lay` is refused with that hint |
| `bendRadius` | `{ staticMm, dynamicMm, basis: rated \| default, src }`, `dynamicMm ≥ staticMm`; `default` for a multiple of Ø that is not the maker's rating. The fit context's `minBendRadiusMm` is `staticMm` |
| `massPerLength` | `{ gPerM, basis?: measured \| calculated \| lower-bound, src? }`. A lower bound may be published: the hub shows it as `≥` and a mass worked out from it is a floor (`docs/mass.md`) |
| fillers, binders, tapes | an `insulation` element in `structure` with `role: filler \| binder \| tape` and its `odMm`, so the stack-up closes against a maker's sheet (a binder at Ø 8.0 under a foil at Ø 8.1 over cores that lay up at Ø 7.14). It has no terminals; drawings ring it under the overall shield and never take it for the jacket | A new revision **replaces those fields** and
keeps the rest of the record (its name, number, manufacturer, documents); the jacket marking's
typeface (`font`, chosen in the hub) is kept while the words stay the same. The answer's `notes`
name the designs that use the stock, and the conductors or screens a revision took away. A stock
built from a recipe in the wire builder is refused (the recipe would be left behind). A stock keeps
no `revision` field: the publish's revision is on its `cadSource`.

### A mold: `mold`

```json
"mold": {
  "body": "outer",
  "pairWith": "inner-mold",
  "material": "TPE 70 Shore A",
  "shotMassG": 6.4,
  "exits": [{ "end": "w1@b", "positionMm": [0, 0, -18], "direction": [0, 0, -1] }]
}
```

| Field | |
|---|---|
| `body` | `inner` (the low-pressure mold over joints and boards) or `outer` (the cosmetic body) |
| `pairWith` | optional: the other body's **item key in this same publish** (another `mold` item). A key not in the publish, or one naming the item itself, refuses the manifest (`400`). The hub stores the **record id** that item publishes to (`mechanicals/<id>`), so the pair survives a later publish of one body alone; the answer says when the paired item was refused |
| `material` | optional text |
| `shotMassG` | optional: grams per shot. Kept as the record's mass (`mass.g`), not in the block |
| `exits[]` | optional, at most 20: where each cable leaves. `end` a fit context end (`<segment>@<a\|b>`); `positionMm` `[x, y, z]` and `direction` `[x, y, z]`, both in the **mold part's own STEP frame** (the model the item publishes), in mm. `direction` points out of the part along the cable; the hub scales it to a unit vector (nine decimals) and refuses a zero or non-finite one. The earlier `directionDeg` is refused with a hint |

The record keeps the block as `mould`, its stored name (`packages/model/src/mold.ts`; `docs/document-manifest.md`, "Mold, not mould"), with `pairWith` as a record
id and every `direction` a unit vector. A new revision without a block removes the earlier one.

### The fit context: `fitContext`

A part made for one slot of a design — a breakout's mold, the shell at a cable end — names the
fit context it was made against (`docs/fit-context.md`):

```json
"fitContext": { "design": "dc-y-splitter", "target": "breakout:bk1", "sha256": "<64 hex>", "revision": 3 }
```

`design` and `target` say which slot (`breakout:<id>`, `end:<segment>@<a|b>` or `shell:<instance>`),
`sha256` is the context's, `revision` (optional) the design revision it was read from. The slot must
be in the design's latest saved revision, or the item is refused. The record keeps the binding on
`cadSource.fitContext`, and the answer says how it stands (`binding`, below).

**Publishing never places a part.** The design itself is not edited: putting the part in its slot
(a breakout's `mould` instance, a shell at a cable end) stays a person's edit in the design. A
"Design in CAD" action on the slot will do that later; until then the binding says which slot
the part was made for and whether it still fits, and nothing more.

### File transfer

Files travel **in the manifest**, base64 in `data`. The hub hashes every file it receives and
refuses the item when the bytes do not hash to `sha256` or are not `bytes` long. A file the hub
already holds — the same sha256 in its asset library, from an earlier publish — may be sent
**without `data`**. So a source system can:

1. send the manifest without any `data` as a dry run; the answer's `needs` lists the sha256 of
   every file the hub does not hold;
2. send the publish with `data` for those files only.

## Identity and revisions

`(source.system, source.project, item.key)` names **one** record. The record keeps it as
`cadSource`, with the revision, its label and link, who reviewed it, the publish time and every
file's role, name, sha256 and size:

```json
"cadSource": {
  "system": "cad", "project": "pair-adapter", "item": "main-board",
  "revision": "7f3c2a1e", "revisionLabel": "Rev3", "url": "https://…", "reviewedBy": "A. Reviewer",
  "publishedAt": "2026-11-02T10:00:00.000Z",
  "files": [{ "role": "kicad_pcb", "name": "pair-adapter.kicad_pcb", "sha256": "…", "bytes": 182311 }]
}
```

- **An exact replay** is `unchanged`. Nothing is written and the hub reuses the bytes it holds.
  Earlier records without a receipt retain the legacy comparison by revision, files and binding.
- **A new revision** updates the record through the paths a person's update takes. A board goes
  through its importer's *update from a new file*: its terminals, links and netlist are replaced
  from the file; its name, part number, status and each kept terminal's role, signal and label stay.
  The answer's `impact` lists the terminals added and removed and the designs that place the
  board. A mechanical part keeps its name and part number and takes the new `revision` (when sent),
  model and drawing. Both re-link the 3D model.
- A record someone is editing (an edit lock) is refused for that item.
- A record an installed pack owns is refused (the definition save refuses it).
- An item published before as one kind stays that kind.

Each item is its own change set, in the hub's history as "CAD publish: …". A refused item writes
nothing; the others still go in.

## The answer

`200` for any well-formed manifest; `400` (nothing written) when the manifest itself is wrong.

```json
{
  "schema": "wirehub.cad-publish/1",
  "dryRun": false,
  "source": { "system": "cad", "project": "pair-adapter", "revision": "7f3c2a1e", "revisionLabel": "Rev3" },
  "items": [
    { "key": "main-board", "kind": "pcba", "action": "updated",
      "record": { "kind": "pcbas", "id": "pair-adapter", "url": "/library/boards/pair-adapter" },
      "impact": { "terminalsAdded": ["SHIELD"], "terminalsRemoved": [], "designs": ["pair-lead-2m"] } },
    { "key": "case", "kind": "shell", "action": "created",
      "record": { "kind": "mechanicals", "id": "pair-adapter-case", "url": "/library/hardware/pair-adapter-case" } }
  ]
}
```

Per item: `action` is `created`, `updated`, `unchanged` or `refused`; `record` the record's kind,
id and page (relative to the hub); `reason` a sentence when refused; `needs` the sha256 of files the
hub does not hold; `impact` for a board update; `binding` for an item sent with `fitContext`:
`{ design, target, state, revision? }`, `state` `current` (the latest saved revision's context
hashes to the one sent) or `stale` (only an older revision gives it, or none does: `revision` left
out, and a note);
`notes` what a person should check. A dry run
answers the same actions (`dryRun: true`) and writes nothing; it does not convert models.

Refusals include: a hash or size mismatch, a missing required file, a fit context naming a design
without a saved revision or a slot its latest revision does not have, a stock built from a recipe, a file not sent that the hub
does not hold, a role the kind does not take, a drawing that is not a PDF, an id taken by a record
another source (or nobody, without `adopt`) owns, a record being edited or owned by a pack, a board
file or model the hub cannot read.

## On the record

A published record's page says **Published from &lt;system&gt; &lt;revisionLabel&gt;**, linked to
`source.url`, under its name. Editing the record in the Library keeps `cadSource`.

## Contract checks

Run from the repository root with installed dependencies. The file tests use a disposable copy
of the starter catalog. The database test needs `WIREHUB_TEST_PG_URL` pointing to the disposable
test service described in [Contributing](../CONTRIBUTING.md). It creates its own isolated database.

```sh
pnpm --filter studio exec vitest run --maxWorkers=2 test/cad-publish.server.test.ts test/cad-geometry.server.test.ts test/mold-spelling.server.test.ts test/fit-context.server.test.ts
pnpm --filter studio exec vitest run --maxWorkers=2 test/pg/cad-publish.server.test.ts
```

To run only the saved-fit round trip from `apps/studio`, use

```sh
node_modules/.bin/vitest run --maxWorkers=2 test/cad-publish.server.test.ts -t 'round-trips a CAD fit fingerprint'
```

It reads a new CAD fit context, previews and publishes a mold, reads back the accepted fit,
then changes a cable leg and saves again. The pending update must be refused and the original
receipt must still be readable.

The shared example is `apps/studio/test/fixtures/cad/publish.json`. Both stores commit the
receipt and the working definition in the same item change set. No live publish is required.
