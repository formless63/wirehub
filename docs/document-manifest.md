# Released document manifest

A locked saved revision's whole document package as one JSON answer: every document and export
it comes with, the URL that downloads each one, and the exact SHA-256 of the bytes that URL
returns. A receiver (an ERP, a PLM, a document control system) checks one hash, `packageHash`,
to decide whether anything changed, and downloads only what it needs. Code:
`apps/studio/server/document-manifest.ts` and `document-cache.ts`.

```
GET /api/designs/:id/versions/:rev/documents
```

`:rev` is a revision number, `latest`, or `released` (the latest released revision: released with
Release, or approved when release approvals are on; a version saved before release was recorded
counts as released on save with approvals off — `isReleased`, `specs/design-versions.md` §5). The answer and every URL in it use the number. There
is no query. Viewers and `read` API tokens may call it. A revision that does not exist is a 404;
one that is unlocked for an edit is a 409 (its documents can still change: lock it first).

```json
{
  "format": "wirehub.document-manifest", "version": 1,
  "design": { "id": "lead-a", "label": "Synthetic lead A", "productRef": "EXAMPLE-0001" },
  "rev": 3, "label": "Rev 2", "locked": true, "released": true,
  "approval": { "state": "approved", "at": "2026-10-05T14:03:11.000Z", "by": "Olive Owner" },
  "release": { "at": "2026-10-05T14:03:11.000Z", "by": "Olive Owner", "label": "Rev 2" },
  "savedAt": "2026-10-05T12:00:00.000Z", "versionEtag": "\"9f2c…\"",
  "packageHash": "sha256:5b1e…",
  "documents": [
    { "name": "documents/drawing.pdf", "source": "document", "kind": "drawing", "format": "pdf",
      "url": "https://hub.example/api/designs/lead-a/documents/drawing?format=pdf&rev=3",
      "mediaType": "application/pdf", "fileName": "lead-a-rev3-drawing.pdf", "size": 120334,
      "sha256": "<64 hex>", "renderKey": "<64 hex>", "renderer": "browser" },
    { "name": "exports/bom.csv", "source": "export", "kind": "bom.csv", "format": "csv",
      "url": "https://hub.example/api/designs/lead-a/exports/bom.csv?rev=3", "mediaType": "text/csv; charset=utf-8",
      "fileName": "lead-a-rev3-bom.csv", "size": 2211, "sha256": "…", "renderKey": "…" }
  ],
  "unavailable": [{ "name": "exports/wire-list.csv", "reason": "…" }],
  "links": { "version": "…/versions/3", "inputs": "…/versions/3/inputs", "package": "…/api/repro/designs/lead-a/3/package" }
}
```

- **Entries.** Every document kind in every format it comes in (`docs/exports.md`, "API"),
  except `csv` (the same data as the exports) and the label sheet's `png` and `lbx` (prints for
  one printer); then every base export (`GET /api/exports`). Module exporters are not listed.
  Order: the document kinds in their usual order, each in its format order, then the exports.
  Something that cannot be made for this design (no wires, no labels …) is in `unavailable`
  with the reason instead.
- `label` is the revision's label (`revisionLabels`: `Rev 2`, `Rev 3-PT1` …; its sheets print it
  in REV, or beside the drawing's own revision when the drawing has one; a revision released
  before that rule keeps its label in REV and its render keys). `release` is present when the release was recorded. `approval` is present when the
  revision has been through a release approval step; `released` says whether this is the revision
  `released` resolves to. `productRef` is present when the
  design has one. `renderer` is present on PDFs (`browser`, `text-layout`, `raster`, `vector`).
- **Drawing caveats.** The `documents/drawing.*` entries carry `caveats`: what the sheet's CHECK
  block prints (the design's own connectivity errors and warnings first, then what the sheet could
  not show), as a list of strings, `[]` when there are none. They are stored with the render, so
  they always describe the bytes `url` returns, frozen with the revision like its hashes. A
  render stored before caveats were kept has no `caveats` field (not an empty list); since
  `document-cache-2` (below) there are none left. Every drawing response also says how many there
  are in `X-WireHub-Drawing-Caveats`, and `GET /api/designs/:id/documents/drawing/caveats[?rev=…]`
  answers the text as JSON (`{ design, rev, drawingDetails?, renderKey?, caveats }`): for a saved
  revision the stored default render's list (the manifest's), for the working copy (no `rev`) the
  design as it is now. MCP `generate_document` with `kind: drawing` returns the same `caveats`.
- **URLs** are absolute when the hub knows its public address (`WIREHUB_PUBLIC_URL`), else paths.
  `fileName` is the name the download carries (`Content-Disposition`).

## Hashes

- `sha256` is the hex SHA-256 of the exact bytes the entry's `url` returns.
- `packageHash` is `sha256:` + the SHA-256 of the stable JSON (keys sorted, no spaces) of the
  `[name, sha256]` pairs sorted by name. URLs and render keys are left out, so the same files
  under another address hash the same. Use it as an idempotency key: an unchanged hash means
  nothing to fetch.
- `versionEtag` is the content tag of the saved version file, approval included.
- `drawingDetails` is `frozen` when the drawing details (title block, lengths, remarks, test
  values, photo) were saved with the revision, so a later edit of the design's drawing details
  never reaches it. `live` marks a revision saved before revisions kept them: its documents print
  the design's current drawing details, and `drawingNote` says so. Nothing is back-filled: the
  hub cannot know which details such a revision went out with.

## Saved manufacturing inputs

New Studio saves keep two optional fields in the version file.

- `definitions.drawingArt` holds the resolved catalog faces, plugs, side profiles and cutaways
  associated with the design's parts, including body and mating-face alternatives. These are
  separate from the depiction files listed in `depictions`. An empty object records a save
  with no matching art. An absent field identifies an older snapshot, which continues to
  render without catalog drawing art. Editing an unlocked revision preserves the art of
  existing parts and captures available art for newly referenced parts.
- `testCriteria` holds the effective test limits. Drawing overrides take precedence over
  organization and built-in defaults. A change to a hub default can change the working
  design's limits and enable a new save. The previous save still renders with the original
  limits. Older snapshots without this field continue to use current defaults beneath any
  saved drawing overrides.

Reading a historical version never backfills these fields. Saving a version does not
approve or release it. The document criteria describe what to test. They do not establish
that a particular unit was tested under those limits.

## Stable renders: first render wins

A revision's documents do not move once made. Each one is stored under a **render key** the first
time it is rendered, and served from the store afterwards:

```
renderKey = sha256(stableJson({ key: 'wirehub.render-key/1', cache: DOCUMENT_CACHE_VERSION,
  design, rev, version: <the version file's tag, approval and release included>, name,
  label: <its label, only when it is not the plain `Rev <rev>`>,
  drawing: <the frozen drawing details' tag; for a `live` revision the sidecar's tag, without its
    revision field, with the photo's hash>,
  branding: <the branding and documents settings' tag>, engineering: <saved test criteria tag, or current defaults tag on older revisions>,
  approvalsOn, pdfEngine: 'browser' | 'none', modules: ['<id>@<version>', …] }))
```

So releasing or approving a revision, a label change (marking a later working target relabels the
plain saves after it), changing the title block or branding, turning release approvals on, or
configuring a PDF engine renders it again (new keys, new hashes where the bytes differ); saving a
newer revision, editing the working copy or the live library, and upgrading the hub do not. The
hub's own version and the live library are left out on purpose: a revision renders from its
frozen definitions and copied artwork, and the first render is the one a receiver may already
have. `DOCUMENT_CACHE_VERSION` (`document-cache.ts`) is bumped on purpose when a change to the
renderers should reach saved revisions.

| `DOCUMENT_CACHE_VERSION` | Why |
| --- | --- |
| `document-cache-1` | First stable renders. Drawing renders stored before caveats were kept carry none in the manifest. |
| `document-cache-2` | Every stored render (released revisions included) is rendered once more, so each drawing entry lists its `caveats`. A revision with frozen drawing details renders from them as before. A revision saved before revisions kept drawing details (`drawingDetails: 'live'`) renders with the design's drawing details as they are on the day of that re-render, so its title block, lengths or remarks can differ from the copy first sent out; its manifest says so in `drawingNote`. The new bytes have new hashes and render keys; old rows expire through the blob GC (Postgres) or are left unread (files). |

### Mold, not mould (2026-11)

Documents, the app and the API spell it **mold** (molded, overmold, molding). A revision released
before that (its release has no `spelling: 'mold'`) keeps its documents byte for byte: while its
sheets and exports are drawn, the renderers' own words read "mould" again (`withMouldSpelling`,
`packages/model/src/spelling.ts`), and its render keys are those it had. Every other saved
revision's key gains `spelling: 'mold'`, so its documents are drawn with the new spelling. Words
that are data (a record's label, a note, an id) print as they were written.

Stored and wire names:

| Name | Where | Now |
| --- | --- | --- |
| `instances.breakouts[].mould` | design JSON: working copies, saved revisions, exports, packs, webhook payloads | **kept** as stored; a design sent with `mold` there is stored as `mould` |
| `mould` (the mold block) | mechanical records | **kept** as stored; a record sent with `mold` is stored as `mould` (both at once is refused) |
| `item.kind` `mould` | CAD publish manifest (`POST /api/imports/cad`, MCP `publish_cad`) | **changed** to `mold`; `mould` still read, and the answer names the kind as sent |
| `item.mould` | CAD publish manifest | **changed** to `item.mold`; `item.mould` still read (both at once is refused) |
| issue codes `record-mould`, `mould-pair-missing`, `breakout-mould-unknown` | findings, rule subjects, `issues[].code` | **kept** (rules and clients match on them); their messages say mold |
| construction id `moulded` | vocabulary `connector-constructions`, connector records | **kept**; its label is Molded, and a name reads `molded` the same |
| release `spelling: 'mold'` | saved version files | **new**; absent on a release made before |
| SVG `class="mould…"`, `data-mould`, `data-caption="mould:…"` | rendered documents | `mold…` in new renders; kept in revisions released before |
| record ids, part numbers, instance ids | data | unchanged (a new breakout's mold instance is `m-mold-N`) |

Revision renders print the release date in a date stamp (the approval's or release's date when
released, else when the version was saved), never today's, and leave out part-number proposals for unnumbered
parts (those read today's numbering).

## The document routes

`GET /api/designs/:id/documents/:kind?rev=…&format=…` and `GET /api/designs/:id/exports/:id?rev=…`
with nothing else in the query (the manifest's URLs; `titleBlock=default` counts as nothing) are
served through the same store. A request in another title block (`titleBlock=studio|ansi|iso`)
is a preview: rendered per request, never read from or written to the store, and marked
`X-WireHub-Preview`. The stored renders are served with:

| Header | Value |
| --- | --- |
| `ETag` | `"sha256:<hex>"` |
| `X-WireHub-Content-SHA256` | `<hex>` |
| `X-WireHub-Render-Key` | `<hex>` |
| `X-WireHub-PDF-Renderer`, `X-WireHub-PDF-Fallback` | as stored with the render |
| `X-WireHub-Drawing-Details` | `frozen` or `live` (as `drawingDetails` above) |

`If-None-Match` with the ETag answers `304 Not Modified`. Any other option (`paper=`, `page=`,
`variation=` …) renders per request as before, without these headers. A missing render is made
when it is asked for (there is no warm-up job on release).

## Where renders are kept

- **Files:** `packages/catalog/data/.document-cache/<aa>/<key>.json` (media type, file name,
  renderer, when) and `<key>.bin` (the bytes); gitignored, never part of the catalog.
- **Postgres:** a derived blob: `derived_blob` with `cache = 'document'`, `key` = the render key,
  `part = ''`, `builder_version = DOCUMENT_CACHE_VERSION`, and `inputs`
  `[{kind:'design-revision', ref:'<id>@<rev>'}, {kind:'meta', mediaType, fileName, renderer?, fallback?, caveats?, renderedAt}]`;
  the bytes are a `derived` blob (not backed up; they can always be rendered again, though a
  re-render may differ in bytes, which is why the first one is kept). The blob GC keeps these
  rows until `DOCUMENT_CACHE_VERSION` changes. Without a blob store the file cache is used.

Renders are derived data: never in `GET /api/export`.

## Webhooks

`version.*` events that name a revision carry `fetch.documents`, this manifest's URL
(`docs/webhooks.md`). The design-version package (`GET /api/repro/designs/:id/:rev/package`,
linked as `links.package`) holds the version file, its effective inputs and the text exports.

For versions with captured manufacturing inputs, the portable package also includes
`inputs/drawing-art.json` and `inputs/test-criteria.json` when captured, available
content-addressed depiction files under `inputs/depictions/`, a referenced photo under
`inputs/photos/` and the SVG drawing under `documents/drawing.svg`. The package manifest's
`missing` list records unavailable or mismatched supporting files and failed document renders.
The version file maps logical depiction names to their hashes.

## Issued ZIPs and regenerated packages

For a new release, open the version and select **Issued ZIP**. A direct release,
an approval that releases a revision, and a change-order release all capture the same
portable package. A preview, a working target or a refused order leaves no issued link.
The package includes the following offline documents when available.

- Drawing and labels in SVG, with label text in CSV
- Build sheet, bill of materials and test specification in HTML
- Parts, wire and cut lists in CSV
- Continuity plan and criteria, mass and processes in JSON

The archive captures the release record before adding its own hash, so the record
inside the ZIP has no self-reference. The ZIP includes the effective inputs, saved
artwork and available saved tool outputs. Older saves with no test limits retain the
criteria in effect when issued. Check `manifest.json` for missing outputs and reasons.
Run `python3 verify.py` in the extracted folder to check the individual files.

For a quick check, open **Inputs** on the saved version or find the design under
**Items** on a change order. **Regenerated sheets** links to **Build sheet**, **Cut list**,
**Test plan** and **Labels** for that revision. Use **Issued ZIP** on the version for the
exact files captured at release.

The existing package URL serves the same bytes after a rename, a settings change or
a working edit. Its response includes `X-WireHub-Package: issued` and
`X-WireHub-SHA256`. Compare the hash of the entire ZIP with `archive.sha256`
on the document manifest. `archive.size` is in bytes and `archive.missing` counts
the unavailable entries. A missing or damaged issued ZIP returns 503. Restore the
matching content-addressed file from backup. File backups must include each design's
`_versions/<id>/artwork/` directory. PostgreSQL stores these ZIPs as record blobs,
covered by catalog references and blob backups.

Saved drafts and releases made before archiving still download on demand with
`X-WireHub-Package: regenerated`. The version view labels older releases
**Regenerated ZIP**. The separately available document URLs, including PDF renders,
can reflect later branding, fonts or renderer changes. Their manifest's
`packageHash` covers those current renders. It is independent of the issued ZIP hash.

New drawing bills also list fitted non-mold hardware, including backshells and
fasteners. Already released drawings keep their prior hardware rows. For purchasing,
use the BOM, which accounts for items supplied preassembled.
