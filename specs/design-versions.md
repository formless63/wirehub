# Design versions

How WireHub saves, locks, releases and replays a design. This is the generic spec of what
the code does today (`packages/model/src/versions.ts`, `apps/studio/server/versions.ts`,
`apps/studio/src/versions/`); every example is from the starter catalog. When SPEC.md
disagrees, SPEC wins.

A design has one **working copy** (`data/designs/<id>.json`, what the editor edits) and any
number of **saved versions**: numbered, locked snapshots that each carry a frozen copy of
every definition they use. A version is what a bench or a purchaser is handed: it renders
the same bytes whatever the Library does afterwards.

## 1. The snapshot

A version is one file (`wirehub/design-version@3`):

| Field | Meaning |
| --- | --- |
| `designId`, `rev` | the design and its revision number |
| `savedAt`, `savedBy`, `note` | when, by whom, and the release note (required) |
| `basedOnRev` | the revision the working copy descended from when this was saved |
| `design` | the `CableDesign`, deep-copied |
| `definitions` | `FrozenDefinitions`: the connectors, bodies, interfaces, wire stocks, components, boards and mechanical parts the design references, each a deep copy, plus the signal-tag rows for those ids and the drawing art those parts drew with (section 3) |
| `depictions` | per definition id, its artwork files as `name -> sha256:<hex>` (section 3) |
| `unlocked` | present only while an unlock is open: `{ at, by, reason }` |
| `approval` | the latest approval step (section 6); absent means draft |
| `release` | the recorded release (section 5): `{ at, by, comment?, label, bump? }`; absent means not released |
| `target` | marked as a named working target of the next release: `{ at, by, bump? }` |
| `history` | an append-only list of `{ action, at, by, note?, changes? }` |

Only what the design references is frozen (`referencedDefinitionIds`): a version of
`dc-led-lead` carries its terminal block, JST XH housing, resistor, wire stock and
heat-shrink, and nothing else. Kits and vocabulary lists are not frozen; `versionDb` takes
them from the live library, because a version never pins them.

Files are canonical (`canonicalVersionFile`): keys in one fixed order, definitions sorted by id,
two-space JSON, trailing newline. The same inputs always give the same bytes, so a write that
says nothing new leaves the file untouched.

`DESIGN_VERSION_FORMAT_V1` files, which held one hash per definition and no artwork, are still
read and rendered against today's artwork. They are never written.

Format 3 makes release a recorded step. A format 1 or 2 file keeps the meaning it was saved
under (it is never rewritten to format 3): with release approvals off it counts as released, with
them on it counts as released once approved (`isReleased`, section 5). Its label is `Rev <rev>`,
as its documents always printed.

## 2. Numbering and saving

`POST /api/designs/:id/versions` with `{ note }` saves the working copy as the next revision.

- The number is `latest + 1`. A design's first version takes the numeric revision on its drawing
  sidecar when it has one (the paper already says that number), else `0` (`nextRevision`).
- The note is required. The working copy must validate against the live library with no
  errors (warnings do not block); a failing design answers `422` with the issues and writes
  nothing.
- A working copy identical to the revision it descends from answers `409` ("nothing new to
  release"). "Identical" is `designsDiffer`: a structural comparison of the design bodies.
- A version also validates against its own frozen definitions (`validateVersion`) before it is
  written, so what is stored is always self-consistent.
- After a save the working state records `basedOnRev` (`working.json`). The drawing sidecar's
  `revision` is the drawing's own (a vendor sheet's, say): saving never rewrites it, and the
  version freezes it as it is. Documents print the version's label (section 5) as REV.
- Saving is not releasing: a save raises `version.saved` only.

The editor reads **unreleased changes** from `workingStatus`: the working copy differs from
`basedOnRev`'s design, or nothing is saved yet. The Versions drawer and the version page show
each version by its label (section 5), its number in the tooltip.

The header's revision chip is the one door to a design's **Versions and changes** drawer: the
Versions section (the working copy and Save version; **Compare … with …** over any two of the
working copy and the saved versions; each saved version with its label and its state —
released, target, not released or, with approvals on, its approval — and Open, where Release and
Mark target are; New version from it; its own history; kept drafts) and the Changes section (the
design's change history and restore). The design's views follow what it holds: **Device** shows
when it places a board or an enclosure (or has a device layout), the **Recipe** tab when it has a
recipe; otherwise the ⋮ menu offers *Add device view* and *Add recipe*.

## 3. Frozen definitions and artwork

A saved version is rendered, validated and diffed against its own definitions: `versionDb`
overlays the frozen records over the live library, so a definition that has since been
edited, renamed or deleted does not change the revision. The live library only supplies what
the version never referenced.

Artwork is part of the snapshot. At save time the host copies each referenced definition's
depiction files (`meta.json`, the `.svg` views, raster images) into the version's artwork
store, content-addressed as `<hex>.<ext>` and written once per hash. A later revision that
repeats the same artwork costs nothing. A blob is written before the file that names it, so
a version never points at a missing blob. `GET .../versions/:rev/artwork` serves the copy in
the shape the depiction modules use; a definition whose copy cannot be read back is listed as
`missing` and falls back to the abstract block. `GET .../versions/:rev` also returns
`artworkChanged`: which definitions' artwork differs today from the copy the revision keeps.
The revision still draws its own copy; the list only says the Library has moved on.

Drawing art is part of the snapshot too. The library holds traced faces, plugs, side-view
profiles and wire cutaways by key (`Db.drawingArt`, `specs/assembly-art.md`). At save time the
host reads the library's art under every key the sheets look up for the design's parts
(`usedDrawingArt`, `@wirehub/docs`) and the version keeps it as `definitions.drawingArt`
(`FrozenDrawingArt`): the entry where there was one, `null` where there was none. `versionDb`
puts those entries over today's art, so the revision draws what it drew when it was saved: a
face retraced or removed later does not change it, and a key that had no art keeps having
none. Keys the version did not freeze (the parts of a design it places as a sub-assembly) and
tape label templates read today's art. A version saved before art was kept has no
`drawingArt` and draws today's throughout.

## 4. Locking

A saved version is **locked**: it is never overwritten except by a recorded unlock, edit and
re-lock, and a **released** one never is: changing it means a new version.

1. `POST .../:rev/unlock` with `{ reason }` (required) opens an unreleased version for an edit.
   It records `unlocked` and an `unlock` history line; unlocking an unlocked version, a released
   one, or one a released revision of another design pins is `409`.
2. `PUT .../:rev` with `{ design }` saves the edit. A locked version answers `409`
   ("unlock it with a reason first"); a design of another id answers `400`. The edited design
   must validate against the version's definitions plus the live library, or `422`.
3. `editVersion` re-freezes: definitions the version already had stay frozen, a part new to it
   is frozen from the live library, artwork and drawing art already kept stay the version's own
   and a new part's are taken as they are today. The change is written to history as an `edit`
   line carrying `diffLines`, under the unlock's reason. The version is locked again.
4. `POST .../:rev/lock` re-locks without an edit and records a `relock` line.

An edit that changes content takes a submitted or rejected version back to draft (section 6). The
trail stays in `history`.

### Diffs

`diffVersions(before, after)` reports instances added, removed and changed, joints added,
removed and moved, definitions added, removed and changed, and top-level fields. A removed
joint and an added one that share exactly one landing, and are not the same terminal twice,
are one **move** (a re-pin), reported once: `moved w1:core-purple.center@b from j1:15 to j1:4`.
`diffLines` writes the result as short lines: `+` added, `−` removed, `~` changed. The same
function prints the history, the backup commit message, and the Versions panel.

## 5. Releasing, branching, drafts

- **Release is a recorded step.** With approvals off, an owner or editor releases a saved version
  with `POST .../:rev/release` (`{ comment?, bump?, acknowledge? }`, If-Match the version's tag):
  it records `release` with the label it gets and a `release` history line, and raises
  `version.released`. Errors the version was saved with, and placed designs pinned to unreleased
  revisions, need `acknowledge: true` (kept in the history note). With approvals on, approving
  releases it (section 6) and `release` answers 409. A release never goes behind a newer release.
- **Which revisions are released.** `isReleased` is the one definition the version routes,
  documents, the document manifest, the lineup, adopt, sub-assembly pins and webhooks read: a
  recorded `release` or an approval; a format 1/2 file by its old rule (section 1).
  `releasedRevision` is the latest released one. Documents are asked for it with
  `?rev=released`, for a number with `?rev=2`, for the latest with `?rev=latest`, and for the
  working copy by leaving `rev` out (`docs/exports.md`).
- **Labels.** `revisionLabels(summaries, scheme, approvalsOn)` maps a design's version list to
  labels; the integer `rev` stays the storage key and URL. The scheme is a hub setting
  (`revisionLabels.scheme` in the engineering settings): `rev` (default) labels a release `Rev N`
  (one more than the release before it), a version marked as a working target
  (`POST .../:rev/target`, newest-first only) `Rev N+1-PT1`, `-PT2` …, and a plain save between them
  `Rev N+1-PT1.1`, `.2` … (before any target `Rev N+1-dev.1`); `semver` labels a release by its
  `bump` (`major` for the first, else `minor` by default: `1.0.0`, `1.1.0`) and targets and saves
  the same way (`1.1.0-PT1`). A release keeps the label it was released under (`release.label`), so
  a scheme change never renames it. Format 1/2 versions are `Rev <rev>`; the next release counts on
  from the highest of them. Every summary in the API carries `label` and `released`; the working
  status carries `releasedRev` and `releasedLabel`.
- **The working copy is marked.** A document rendered from the working copy prints UNRELEASED
  (a diagonal mark on the HTML sheets, the sheet status on the drawing). A saved revision prints
  its label (`Rev 3` → `3` in the REV cell) and SAVED VERSION; a released one RELEASED with who
  and when; with approvals on, only an approved one is RELEASED, naming its approver, and anything
  else prints UNAPPROVED.
- **New version from this.** `POST .../:rev/branch` with `{ confirm: <rev> }` makes an old
  revision the working copy. The working copy it displaces, if it differs, is kept as a
  **draft** (`drafts/<n>.json`, with who, when and why) so nothing is lost. The old design
  must still validate against the *current* library, or the branch is refused with the
  problems listed. `POST .../drafts/:n/restore` with `{ confirm: <n> }` brings a draft back
  the same way.
- **Rename.** A design rename moves its version directory with it and rewrites each snapshot's
  `designId` and `design.id`.

## 6. Approval

When the hub turns release approvals on (Settings, Release approvals) a saved version is a
draft until someone approves it:

| Step | Who | Needs | Effect |
| --- | --- | --- | --- |
| `submit` | an editor or above | a comment | `approval.state = submitted`; a rejected version may be submitted again |
| `approve`, `reject` | a role listed in the hub's approver roles | a comment | records `by`, `at`, `comment`, and the submitter |

`approvalStepProblem` refuses a step that does not fit: an unlocked version, a version already
awaiting approval, approved or released, a decision on one that was not submitted. A viewer
can do none of them (`403`). Every step is a `history` line, so the trail is complete even
after `approval` shows only the latest step. With approvals off the endpoints answer `409`.

Approving releases the version: a format 3 file records `release` with its label (and `bump`,
semver) next to the approval. Whoever submitted a version cannot approve it (`403`) unless the
hub allows it (`approvals.selfApproval: true`, Settings › Engineering, Release approvals); left
unset, self-approval is allowed only on a hub without sign-in, where there is one person.

## 7. Storage

The file backend keeps `data/designs/_versions/<id>/<rev>.json`, `working.json`
(`{ basedOnRev }`), `drafts/<n>.json` and `artwork/<hex>.<ext>`. The Postgres backend keeps
the same paths in its document tree (`specs/postgres-backend.md`); both sit behind one
`VersionStore` interface, so the routes do not know which they have. `memoryVersionStore` serves tests and
read-only hosts.

## 8. Edit locks are a different thing

A version's lock is about **released content**. An **edit lock** (`apps/studio/server/locks`)
is a short lease on a *record* (a design's working copy, a definition) so two people do not
edit it at once: acquired when the first change is made, renewed by heartbeat every 15 s, and
lapsing 60 s after the last one. A write to a leased record must present the lease's token or
it is refused (`423`, naming the holder); a record nobody holds is written as before, and the
`If-Match` check stays as the backstop. The two never interact: unlocking a version does not
take an edit lock.

## 9. API

```
GET    /api/designs/:id/versions                     list, working status, drafts
GET    /api/designs/:id/versions/:rev                one version (with artworkChanged, versionTag; ETag = versionTag)
GET    /api/designs/:id/versions/:rev/artwork        the copied artwork
POST   /api/designs/:id/versions                     { note }      If-Match: the working copy's ETag (required)
PUT    /api/designs/:id/versions/:rev                { design }   an unlocked version's edit   If-Match: the version's tag (required)
POST   /api/designs/:id/versions/:rev/unlock         { reason }   unreleased versions only     If-Match: the version's tag (required)
POST   /api/designs/:id/versions/:rev/lock                                                      If-Match: the version's tag (required)
POST   /api/designs/:id/versions/:rev/release        { comment?, bump?, acknowledge? }  approvals off   If-Match: the version's tag (required)
POST   /api/designs/:id/versions/:rev/target         { bump? }    mark a working target of the next release
POST   /api/designs/:id/versions/:rev/submit|approve|reject   { comment, bump? }   If-Match: the version's tag (required to approve)
POST   /api/designs/:id/versions/:rev/branch         { confirm: rev }
POST   /api/designs/:id/versions/drafts/:n/restore   { confirm: n }
```

- **Save quotes the working copy, approve quotes the version.** A save without `If-Match` answers
  428, one quoting an older working copy 409: a version captures only content the person saving it
  saw. An approval quotes the `versionTag` of the revision it shows, so a revision unlocked and edited,
  or rejected and re-submitted, after the approver looked is not approved unseen. An unlock, an
  unlocked edit and a re-lock quote it too (428 without, 409 stale), and answer the revision's new tag
  (`ETag`, `versionTag`) for the next step. `If-Match: *` is a
  script's explicit "whatever is stored" (a batch that edits the working copy and then saves a version
  in one change set has to use it: the tag of the edited copy is not known before the batch runs).
- **Unlocking a revision released parents pin** answers 409 naming them (`issues[].code`
  `pinned-by-released-parent`): an edit of it would change what those releases contain. There is no
  forced unlock; save a new version of it and adopt that. Released is `isReleased` (section 5).
  On Postgres the revision guard (migration 0038) refuses an unlock of a recorded release or an
  approved revision as well.
- **A placed design someone else is editing** (a live edit lock this request does not quote) is not
  saved behind their back by a parent's Save version: its last saved revision is pinned instead, and
  the answer's `captured[]` names it with `lockedBy`; with no saved revision to pin the save answers 423.
- **Vocabulary** entries a design and its frozen records name are frozen with the version
  (`definitions.vocab`, `usedVocab`); the rest of each list reads today's. A version saved before
  this reads today's lists, and its first render keeps them (the document cache).

Every refusal is `{ error, hint? , issues? }` in sentences (`specs/workbench-ux.md`).
