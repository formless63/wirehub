# Revisions of library records, and compare

A design saves **versions** (`specs/design-versions.md`): numbered snapshots that are labelled by the
hub's revision-label scheme and released as a step of their own (below, "Design versions: release
and labels"). A library record — a connector, a board, a
shell, a component, a wire stock, a kit, a body, a pinout or a custom item — saves **revisions**: numbered
snapshots with a note, so a shop can say which revision of a part a cable was built with, give a
changed part the next variant number, and compare two revisions (or two parts) field by field, in
2D and in 3D.

Both run on one revision engine (`@wirehub/model` `item-revisions.ts`): the same derived labels,
the same released rule (`isReleased`) and the same explicit **Release** and **Mark target** steps.
Revisions from somewhere else (a file share where a board's revisions live, a PLM) come in through a
module (`revisionSources`) or the import route.

## A revision

`data/revisions/<kind>/<id>/<rev>.json` holds one saved revision of one record (on Postgres a
`studio.item_revision` row, migration 0040):

```json
{
  "format": "wirehub/item-revision@1", "type": "pcba", "id": "pair-terminal-board", "rev": 2,
  "savedAt": "2026-10-05T12:00:00.000Z", "savedBy": "Olive Owner", "note": "termination moved",
  "basedOnRev": 1, "sourceLabel": "Rev B", "partNumber": "PCA-00001-01",
  "record": { "id": "pair-terminal-board", "…": "…" },
  "art": { "view": "board-top", "svg": "<svg …>" }, "model": { "asset": "<sha256>" },
  "release": { "at": "…", "by": "Olive Owner", "label": "Rev B" },
  "history": [{ "action": "save", "at": "…", "by": "Olive Owner", "note": "termination moved" }, { "action": "release", "…": "…" }]
}
```

- `record` is the record as the library had it (a connector with its pins composed);
- `partNumber` is the record's number at that revision;
- `art` keeps the record's drawn 2D view (SVG text, at most 512 KB) and `model` the content
  address of its 3D model, so later changes do not lose what the revision looked like;
- `sourceLabel` is an outside system's name for it (a vendor's `Rev6`, a CAD revision): the
  revision is labelled by it, and what follows counts on from it in its spelling (`Rev7-dev.1`, `Rev7`);
- `release`, `target`, `approval` and `history` are the design versions' fields.

The integer `rev` is the storage key and the URL; on screen a revision has its **label**, derived
from the record's revision list under the hub's scheme (below): `Rev 1-dev.1` for a plain save
before any release, `Rev 1-PT1` for a marked target, `Rev 1` once released. A saved revision is
never removed. A **released revision never changes**; an unreleased one gains only a release, a
target mark, an approval step or a standing, each with a history line. The database guard and the
commit refuse anything else (`itemRevisionChangeProblem`).

`newItemRevision` adds the next one; `revisionOfRecord` finds the revision a record equals now
(none: it changed since).

### Histories saved before the engine

Before the engine a record's whole history was one document, `data/revisions/<kind>/<id>.json`
(`{ kind, id, revisions: [...] }`). On upgrade:

- nothing is lost or renumbered: each old revision becomes an item revision with the same `rev`,
  snapshot, note, time, author, part number, art and model; its `label` becomes `sourceLabel`; it
  is saved, not released (`itemRevisionsFromLegacy`);
- until it is converted, a record's old history is read through the same conversion in memory, so
  the Revisions tab, where used and a design version's captured inputs read the same revisions
  before and after;
- the conversion runs once when a Postgres hub starts, and on demand with
  `POST /api/admin/convert-revisions` (owners; `?dryRun=1` reports only): one change set,
  idempotent, an item already on the engine is left alone (and compared);
- the old document stays where it was, read-only (a commit that rewrites it is refused, and one
  that removes it is refused until every revision it holds is on the engine unchanged); removing the
  old documents is a later, separate step. Histories of records deleted from the library are not
  converted; they stay readable.

## Part numbers and variants

Saving a revision can first give the record the numbering scheme's **next variant** of its number
(`renumber`): the scheme's `suggest` with `variantOf` the current number. A declarative scheme with a
variant segment fills it (`1C-000012-00` → `-01`); the built-in prefix scheme, which allows a
revision suffix, gives the next free two-digit suffix (`CON-00012` → `CON-00012-01` → `-02`). The
record is saved with the new number through the definition's own checks (a number in use, an
immutable scheme), in the same change set as the revision. Each revision keeps the number it had,
so the history reads as the variants.

## Where used, per revision

`revisionsWhereUsed` reads the saved design versions: a version froze the definitions it used, so
the revision whose snapshot equals a version's frozen copy is the one that version was built with
(the released one is marked). Working copies use the record as it is now: under its revision when
it equals one, else listed as using a state no revision recorded. The record's page shows it per
revision.

## Release

A record's saved revision is released the way a design version is: **Release…** on the revision
(approvals off; an optional comment), or **Submit…** and **Approve…** / **Reject…** with release
approvals on (Settings › Engineering; the same approver roles and four-eyes rule). **Mark target**
names a saved revision a working target of the next release. A release or a target never goes
behind a newer release; a released revision cannot be released, marked or changed again. Release
records `release.label`, so a later scheme change never renames it. Releases send the same webhook
events as design versions (`version.released` …) with the record's kind as the subject.

A **change order** (`docs/change-orders.md`) releases several revisions — library records and
designs — together, through these same steps, and records its number on each release
(`release.changeOrder`). With *Require a change order to release* on (Settings › Engineering), Release
and Approve here answer 409.

## Compare

The Library's **Compare** (a record's head, the list's pick-two mode, and **Compare with now** on a
revision) opens the base compare view, or a module's for the kinds it declares
(`CompareViewContribution`; its sides may carry `rev`). The base view compares two records, a record
and one of its revisions, or two revisions:

- **Fields**: the field diff, changed fields by default.
- **2D**: each side's drawn art — a revision's as saved — side by side, or laid over each other in
  difference blending, where only what changed stays bright.
- **3D**, when both sides have a model: side by side in the 3D viewer, or laid over each other in two
  colours with a fade between A and B (`ModelOverlay3d`).

A revision's model is kept by content address: stored models stay with the hub's assets after they
are detached from the record, so an old revision still shows its model unless someone deletes that
stored model (the revision then lists it as missing).

## Design versions: release and labels

A design's saved version is released deliberately: **Release…** on its page (approvals off; an
optional comment; unresolved errors need an acknowledgement) or approving it (approvals on). A
released version never changes and cannot be unlocked; a change is a new version. **Mark target**
names a saved version a working target of the next release (what a sample batch was built from).

Labels are derived from the design's version list (`revisionLabels`, `@wirehub/model`) under the
scheme in Settings › Engineering, **Revision labels**:

| Saved versions in order | `rev` (default) | `semver` |
| --- | --- | --- |
| released | `Rev 1` | `1.0.0` |
| plain save | `Rev 2-dev.1` | `1.1.0-dev.1` |
| marked target | `Rev 2-PT1` | `1.1.0-PT1` |
| plain save | `Rev 2-PT1.1` | `1.1.0-PT1.1` |
| marked target | `Rev 2-PT2` | `1.1.0-PT2` |
| released (semver: minor) | `Rev 2` | `1.1.0` |

The integer behind each (`rev`) stays the storage key and the URL (`?rev=4`); the label is shown in
the Versions and changes drawer, on the version page, in the header chip, in the lineup, on the sheets (REV,
or beside it when the drawing has a revision of its own) and in the API (`label`). A release keeps the label it was released under. Versions saved
before releases were recorded are `Rev <rev>` and keep counting as they did (released on save with
approvals off). A drawing's own revision (a vendor sheet's) is its own: saving a version never
changes it. A library record's revisions (above) are labelled by the same scheme.

## Design versions: drawing art

A saved design version keeps the drawing art its parts drew with: the traced faces, plugs,
side-view profiles and wire cutaways the library held when it was saved
(`definitions.drawingArt`, `specs/design-versions.md` section 3). Its drawing, build sheet and
other documents draw that art, never today's, so a revision prints the same after a face is
retraced or its art is removed. A part that had no art when the version was saved keeps its
generic outline, and its CHECK line, in that revision.

The art is frozen with the version rather than read from the library when a sheet is printed.
Reading today's art would have been the smaller change, but a tracing added later would then
alter sheets that were already saved or released.

A version saved before art was kept has nothing frozen, so it draws today's art (it used to
draw none, and printed "no traced face yet" for parts that had one). While such a version is
not released its renders are stored under a key of their own, so a sheet stored without the
art is drawn again. A released one keeps its key, and with it the render it was released with.

Not frozen: tape label templates, a module's own art, and the art of parts that come from a
design placed as a sub-assembly. Those are read as they are today.

## Revisions from outside: `revisionSources`

A module may answer for revisions the hub does not keep (`docs/modules.md`, module API 1.2):

```ts
revisionSources: [{
  id: 'share', label: 'Board revisions on the share', kinds: ['pcbas'],
  list: async ({ kind, id, record }, db) => [{ rev: 'Rev6', note: 'released', partNumber: '…', record: { … }, src: 'the share, board folder' }],
}]
```

`list` runs on the server for every revision listing of a record of those kinds; what it returns is
shown beside the hub's revisions, read-only, with its `src` (a source that throws is shown as not
readable, the page stays up). A runtime code module can contribute one; it applies live.

The other way in is the API: `POST /api/revisions/:kind/:id/import` appends revisions built
elsewhere (checked first; numbered after the saved ones; each one's `label` kept as its
`sourceLabel`), so a script can import a file share's revision table. History is **append-only**: a
correction to a saved revision is a new revision with a note. `PUT /api/revisions/:kind/:id`, which
replaced a whole history, is retired (410).

## Adopt a newer revision

A board's revisions are usually records of their own: one part number, a `revision` each
(`PCA-00001 Rev1` beside `PCA-00001 Rev2`); a mechanical part with a part number and a revision is
treated the same way. A design places one of them by id, so a newer one changes nothing until the
design moves to it (`@wirehub/model` `revision-adopt.ts`). Records of other kinds keep their
revisions as snapshots of one record, and a working copy always uses the record as it is now.

The newest revision still built (not Superseded or Obsolete — `legacy` or `retired` in the old status words; revisions in natural order, `Rev9` <
`Rev10`) is the one designs move to. For each design that places an older one, `adoptImpact` says
what moving changes:

- terminals added, removed, and **renamed** (an older terminal whose label, else whose pads, match
  exactly one new terminal): landings on a renamed terminal follow it;
- landings that would **lose their terminal** (it is gone) or **their pad** (the new terminal does
  not declare it), and jumper states for a part the newer board no longer has;
- declared board links added and removed, and the bill-of-materials line.

**Adopt** switches the placements, moves landings onto renamed terminals, and removes what the newer
board cannot take — each listed beforehand; the validator then reports what is left open (a pigtail
with no landing). There is no review record: the change set's history entry (`adopt <id> in N
designs`) and the design's history restore it, and the design's next saved version captures it.

## In the app

The record's page in the Library has a **Revisions** section: what the record is now (revision N, or
changed since N), each revision with its note, number, date, author, whether it kept art and a
model, the versions built with it, **Compare with now**; the outside sources' revisions; and **Save a
revision…** with a note, an optional name and **give it the next variant number**.

A board (or mechanical part) with a newer revision shows **Newer revision** — the designs that place
it, each with a one-line summary of what moving changes and the details behind a chevron, **Adopt** per
design and **Adopt … in all**. The newest revision's page shows **Older revisions in use** with the
same rows. In a design, the inspector (Issues and Part tabs) shows **Newer revision** for each placed
part that has one; its Adopt is an ordinary edit (Undo takes it back, Save keeps it).

## The API

| Route | |
| --- | --- |
| `GET /api/revisions/:kind/:id` | the summaries (each with `label`, `labelKind`, `released`, `state`, `tag`, and on a submitted revision `blocked.approve` / `blocked.reject`: why the asking person may not take that step, so the app disables the button), the current state, `releasedRev`, `scheme`, `approvals`, where each is used, the outside sources' revisions, the ETag |
| `GET /api/revisions/:kind/:id/:rev` | one revision in full, labelled; its tag as `ETag` |
| `POST /api/revisions/:kind/:id` | `{ note, label?, art?, model?, renumber?, force? }`: save the record as the next revision (refused, 409, when nothing changed since the last unless `force`); `label` is kept as `sourceLabel` |
| `POST /api/revisions/:kind/:id/import` | `{ revisions: [{ label?, note, savedAt, savedBy?, partNumber?, record, art?, model? }] }`: append outside revisions |
| `POST /api/revisions/:kind/:id/:rev/release` | `{ comment?, bump? }` with If-Match: the revision's tag (approvals off) |
| `POST /api/revisions/:kind/:id/:rev/target` | `{ bump? }`: mark it a working target |
| `POST /api/revisions/:kind/:id/:rev/submit`, `/approve`, `/reject` | `{ comment }` (approvals on; approve quotes If-Match) |
| `PUT /api/revisions/:kind/:id` | retired: 410 |
| `GET /api/revisions/:kind/:id/next-number` | the scheme's next variant of the record's number |
| `POST /api/admin/convert-revisions[?dryRun=1]` | owners: old histories onto the engine (one change set) |
| `GET /api/adopt/:kind/:id` | `pcbas` or `mechanicals`: the part's revisions, the one to move to (`?to=` another), and per design on an older one its impact and ETag |
| `POST /api/adopt/:kind/:id` | `{ to, designs: [{ id, from, etag }] }`: switch those designs' working copies in one change set; a design refused (stale, a pack's) is listed in `refused` and the rest are adopted; one someone holds an edit lock on refuses the whole request (423) |

Each revision is a catalog document written through the unit of work, on files and on Postgres.

## What a private source supplies

Only its revisions: a module that reads where they live, or a script that imports them through the
API. The compare views, where used and numbering are the base's.

### Source models without definition snapshots

The Library also lists **Source model revisions** from model links keyed as
`revisions/<record-id>/<source-revision>` or `revisions/<part-number>/<source-revision>`.
An exact record-id link takes precedence over its part-number alias. **View 3D** opens
that source asset read-only, including its citation and build status. This works when
the pack provides no saved definition snapshots. It does not create hub revisions or
imply historical electrical definitions, where-used history or released cable designs.

Each Library model panel shows asset coverage: generated approximation, source model,
missing model or awaiting build; front/back (or board top/bottom) artwork; and the
material data declared in the file. Reflected anchors describe pin placement, not an
invented opposite-side image. Source kind, citation and material presence do not verify
the part match, dimensions, manufacturer accuracy or physical finish. Source bytes and
materials remain unchanged. Where the host has not queried artwork, including source
model previews without revision artwork, coverage says **artwork not inspected**.

Connector previews use the same artwork precedence as assembly drawings: the
connector's own manifest, then its shared body's manifest, then the body's drawing
alias. The first existing manifest supplies all views; missing views are not merged
from another manifest. Previews fetch pictures from that owner. Editing or uploading
artwork on a connector continues to target that connector, leaving shared body
artwork unchanged.

Boards regrouped into one item with revisions: `docs/board-items.md`.
