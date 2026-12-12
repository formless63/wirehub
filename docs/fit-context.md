# Fit context

A CAD system that makes **one part of a cable** — the overmold at a breakout, the shell at a cable
end — needs to know what that part has to fit: the stocks entering it, their lay and diameter,
which conductors pass through or end inside, the parts housed in it and the connectors at its back,
with their 3D models. The hub serves that as a **fit context**, a read-only snapshot taken from a
saved revision of a design. The part comes back through the CAD publish (`docs/cad-publish.md`)
naming the context it was made against, and the hub binds it to the slot and says when it has gone
**stale**.

The hub owns the product and every fact about it; the CAD system owns the part's geometry. A fit
context never carries a guess: a fact the hub does not hold is `null`.

## The route

```
GET /api/designs/:id/fit-context?target=breakout:<breakout id>
GET /api/designs/:id/fit-context?target=end:<segment id>@<a|b>
GET /api/designs/:id/fit-context?target=shell:<mechanical instance id>
                                 &rev=latest | released | <n>      (default latest)
```

`rev` defaults to the design's **latest saved revision**. `released` selects the latest
released revision under the hub's release policy, and a number names one revision. There is no working-copy option: a
context is always read from a saved revision, so it can be read again.

Any personal API token with the **`read`** scope may call it. The answer is the context below, with
`ETag: "<sha256>"`. `404` when the design has no saved revision, no such revision or no such slot;
`400` for a target that is not one of the three forms, or a `rev` that is not one of the three.

### The slots

| `target` | The part | What the context is built around |
|---|---|---|
| `breakout:<id>` | the breakout's mold (`BreakoutInstance.mould`, its stored name) | its trunk and legs, every conductor's fate there, its housed instances |
| `end:<segment>@<a\|b>` | a shell at a cable end | the instances that segment end is soldered to; their connectors, and every segment end soldered to them (a shell holds every cable entering its connector) |
| `shell:<instance>` | a shell or other part already on the design | what it is attached to (`MechanicalInstance.attachedTo`) and the segment ends soldered there |

Segment ends are named `<segment>@<a|b>` throughout, as everywhere in the hub: `a` the source side,
`b` the destination side.

## Read-only CAD handoff

For a CAD reader that checks the digest of the entire document, request the CAD profile.
The default endpoint retains its original shape, ETag and seven-section hash. Both profiles
use `wirehub.fit-context/1` for the cable and require only read access.

```http
GET /api/designs/dc-pigtail-lead/fit-context?target=end:w1@a&profile=cad&rev=1
GET /api/designs/dc-pigtail-lead/fit-context?target=end:w1@a&profile=cad&against=<handoff.fitSha256>
```

The first call names a saved revision. The second checks its fit against the latest save.
On success the body includes `handoff.schema = "wirehub.fit-handoff/1"` and
`handoff.slot.state = "present"`. A reader should check both schema versions before using it.

| Field under `handoff` | Meaning |
|---|---|
| `slot.id` | Design ID plus target, e.g. `dc-pigtail-lead/end:w1@a`. Stable across saves and label edits. |
| `interfaces[].id` | Slot ID plus `/end:<segment>@<side>` or `/<kind>:<instance>`. For example, `dc-pigtail-lead/end:w1@a/connector:j1`. Identify interfaces by ID even when their order changes. Renaming an instance changes its identity. |
| `slot.frame`, `interfaces[].frame` | The CAD part owns the slot's local XYZ frame. Each interface names its own frame. Mating face normals and envelope dimensions use the local model axes. A board can instead identify its native `board-file` frame. A cable exit is placed by CAD. A null transform leaves placement unknown. Never treat it as an identity matrix. |
| `units` | Length in millimetres, angles in degrees and linear mass in grams per metre. These units describe context fields. Decode external models using their file format's units. |
| `interfaces[].geometrySha256` | Digest of the interface's `geometry` object, including the available dimensional inputs. Its `modelSha256` and `sourceSha256` separately identify model and source bytes. `parametricSha256` hashes a parametric specification. Null means unavailable. A descriptor digest alone proves no physical dimensions or file availability. |
| `interfaces[].requirements` | Cable bend limits with basis and source, or mating face and clearance when known. The envelope includes the backshell allowance. Missing values stay unknown. |
| `requirements.processes` | Design-wide manufacturing requirements with declaration notes, matching subjects when derived, and the frozen definition's description and source when known. These apply at design scope. The CAD author decides which operations affect the part. |
| `provenance`, `interfaces[].provenance` | Design citation, saved revision and time, record citations and whether the definition was frozen. Model links are live. Replacing a linked model can change fit even when the saved revision number stays the same. |

### Comparing and verifying

Use UTF-8 SHA-256 over canonical JSON (`stableJson`, described below) for each digest.

1. Verify the **document** against the top-level `sha256` or quoted ETag. Hash the whole response object with only the top-level `sha256` removed. This covers the saved revision, notes and provenance.
2. Save **`handoff.fitSha256`** for the next read. Hash the handoff object with its own `fitSha256` and its top-level `provenance` removed. Keep the interface citations, geometry, units, frames, requirements and `legacyFitSha256`. This fingerprint survives a notes-only save.
3. The **`handoff.legacyFitSha256`** field equals the original seven-section hash. It lets existing clients compare the original fit inputs. It does not cover the extended requirements.

Supply `against` as 64 lowercase hex characters from step 2. A mismatch returns HTTP 409
with `slot.state = "changed"`, `slot.id`, `revision`, `expected` and `current`. Read again
without `against` and review changed interfaces by ID. HTTP 404 with `slot.state = "missing"`
means the named slot is absent. State `incomplete` indicates that the slot refers to a missing
segment or stock. Missing designs and revisions have their own 404 errors. Invalid profiles
or comparison syntax return 400. The GET performs no acceptance, placement, publish or release.

For a subsequent CAD item's `fitContext`, send the design ID, target, revision and
`profile: "cad"`. Its `sha256` may be the verified document digest or the fit fingerprint.
The hub normalizes either to the fit fingerprint and stores the profile on the binding.
It also recognizes these digests without an explicit profile for existing readers.
An explicit CAD profile excludes the legacy digest. A whole-document digest requires the
hub to be able to reconstruct the exact document, including the hub URL and live links.
Prefer the fit fingerprint for a portable comparison. A stale CAD binding can list
`interfaces` and `requirements` alongside the original changed sections.

### Offline contract

[The synthetic fixture](../apps/studio/test/fixtures/cad/fit-context.json) is one complete
CAD-profile response. It needs no external model files, server or credentials. A consumer can
copy this single file, verify the three digests and check the two stable interface IDs. The
connector mates on `-z` with 0.5 mm clearance. The cable's static and dynamic bend limits are
21 and 52.5 mm. Both placements remain unknown.

From the repository root, compare the in-memory GET against the fixture and exercise changes,
removal and compatibility independently of any CAD installation.

```sh
pnpm --filter studio exec vitest run --maxWorkers=2 test/fit-context-handoff.server.test.ts
```

## Original `wirehub.fit-context/1` representation

```json
{
  "schema": "wirehub.fit-context/1",
  "sha256": "<64 hex>",
  "hub": "https://hub.example.com",
  "design": { "id": "dc-y-splitter", "label": "Terminal block → molded Y → 2× JST XH", "revision": 3, "savedAt": "2026-11-05T12:00:00.000Z" },
  "target": { "kind": "breakout", "id": "bk1", "role": "Y split", "note": null,
    "currentPart": { "instance": "m1", "kind": "mechanical", "def": "overmold-y", "label": "Molded Y", "partNumber": null, "revision": null } },
  "stocks": [
    { "id": "shielded-2pair-24awg", "label": "…", "partNumber": null, "odMm": 5.2, "profile": null,
      "minBendRadiusMm": 31, "bendRadius": { "staticMm": 31, "dynamicMm": 78, "basis": "default", "src": "6 × Ø, 15 × Ø" },
      "layOrder": null, "layPitch": { "lengthMm": 60, "hand": "right", "src": "…" },
      "structure": { "kind": "group", "id": "cable", "role": "cable", "children": [] },
      "bonded": null, "colourCode": null, "jacketMarking": null, "massPerLength": { "gPerM": 34.1, "basis": "lower-bound" }, "model": null }
  ],
  "ends": [
    { "segment": "w1", "end": "b", "stock": "shielded-2pair-24awg", "role": "trunk", "segmentRole": "stem", "lengthMm": 1500, "scope": null, "exit": null },
    { "segment": "w2", "end": "a", "stock": "dc-2core-24awg", "role": "leg", "segmentRole": "channel 1 leg", "lengthMm": 300, "scope": null, "exit": null }
  ],
  "conductors": [
    { "end": "w1@b", "path": "pair-1.a", "fate": "terminated", "to": ["w2:red@a"] },
    { "end": "w1@b", "path": "drain", "fate": "nc", "reason": "cut back with the foil in the mold" },
    { "end": "w1@b", "path": "core-red", "fate": "through", "leg": "w3@a" }
  ],
  "housed": [
    { "instance": "j3", "kind": "connector", "def": "…", "label": "3.5 mm jack", "partNumber": "…", "revision": null,
      "model": { "url": "/api/assets/<sha256>", "asset": "<sha256>", "sha256": "<sha256>", "format": "glb", "sourceKind": "vendor",
                 "source": { "url": "/api/blobs/<sha256>", "sha256": "<sha256>", "format": "step" } } }
  ],
  "connectors": [
    { "instance": "j2", "kind": "connector", "def": "jst-xh-2-dc", "label": "…", "partNumber": null, "revision": null, "model": null,
      "family": "JST XH", "gender": "female", "body": null, "role": "channel 1 plug",
      "mating": { "face": "-z", "clearanceMm": 0.5, "src": "…" },
      "envelope": { "bodyMm": [12, 6, 9], "backshellZoneMm": 14, "src": "…" } }
  ],
  "processes": ["overmold"],
  "notes": ["w1:foil@a and w1:drain@a are cut back at the terminal block — the screen is not used."]
}
```

| Field | |
|---|---|
| `hub` | the hub's public address (`WIREHUB_PUBLIC_URL`), or `null`; every `url` is relative to it |
| `design` | the design and the **saved revision** (a number) the context is read from |
| `target.currentPart` | the part the slot holds in that revision, or `null`. Without its model, so publishing a new part never changes the context |
| `stocks[]` | each stock entering the part, as the revision froze it: the element tree (`structure`, fillers, binders and tapes included as `insulation` with a `role`), `odMm` (for a non-round stock the larger dimension, see `profile`), `layOrder`, `layPitch` (twist pitch: `lengthMm`, `hand`, `src`), `bonded` screens, `colourCode`, `jacketMarking` (`text`, `method`, `spacingMm`), `massPerLength` (`gPerM`, `basis`: `lower-bound` reads as `≥ gPerM`, `null` not said) and the stock's 3D model |
| `stocks[].minBendRadiusMm` | the stock's static bend radius (`bendRadius.staticMm`), `null` when it has none; `bendRadius` is the whole record (`staticMm`, `dynamicMm`, `basis` `rated` or `default`, `src`) |
| `ends[]` | each segment end in the part: its stock, `role` (`trunk` / `leg` at a breakout, `end` at a connector or board), the segment's own role, length and `scope` (the elements a leg carries when not all of them) |
| `ends[].exit` | always `null`: how a cable leaves a part is a design parameter of the CAD system, not a hub fact |
| `conductors[]` | at a breakout, each stated fate (`through`, `terminated`, `nc`), as the design states it — a group path stands for its conductors and screens; `leg` is the end a pass-through continues on; `to` the terminals it is soldered to at that end. At a cable end, every conductor, screen and pigtail (`pigtail:<id>`) of the end, `terminated` with `to` when something is soldered to it, else `fate: null` |
| `to` | terminal keys, as the hub writes them: `j2:1` (a pin), `w2:red@a` (a conductor at a segment end) |
| `housed[]` | parts inside the part: a breakout's housed instances; at a cable end, the boards and components the end is soldered to |
| `connectors[]` | connectors at the back of the part (cable ends and shells) |
| `connectors[].envelope` | the connector definition's `envelope`: `bodyMm` `[w, h, d]` (the body's extent along x, y, z), `backshellZoneMm` (how far behind the body a backshell or mold reaches) and `src`; `null` when the definition has none |
| `connectors[].mating` | the definition's `mating`: `face` (`+x`, `-x`, `+y`, `-y`, `+z` or `-z`, the outward normal of the face that mates), `clearanceMm` (optional) and `src`; `null` when the definition has none |

`envelope` and `mating` are in the **frame of the connector's own 3D model** (its `model`), in mm:
a CAD system places the model and reads them with it. They are edited in the Library (a connector's
**Fit** section) and checked by `validateDb` and the definition save
(`packages/model/src/connector-geometry.ts`). A saved revision freezes them with the connector.
| `processes` | the revision's required processes, by id (`docs/processes.md`) |
| `notes` | the design's notes |

**Models** are the library's 3D model links **now** (a model is a view of a part, kept beside the
record, not frozen in a revision), referenced by content:

- `url` / `asset` — the viewable model (`GET /api/assets/:asset`, a GLB);
- `sha256` — the sha256 of those bytes: an uploaded or published model is stored under it; a model the
  hub builds from source files (a board's GLB from its `.kicad_pcb`) is hashed as the model cache
  serves it (the derived blob's sha256 on Postgres; the cached file, hashed once per build, on
  files). Builds are reproducible, so it is stable for the same sources. It is `null` only while such a
  model is not built yet on this hub (after a restore, before the model-cache job has run), when
  `url` has no bytes to serve either; the context's sha256 moves when it lands;
- `source` — the exact source file when the hub keeps it: a published part's STEP (or STL/GLB), an
  uploaded shell's STL, served by `GET /api/blobs/<sha256>`;
- `format: "parametric"` with `parametric` (and `url: null`) for a model drawn from its dimensions.

A record without a model has `model: null`.

### The sha256

`sha256` covers **only what a part fits against**: the sections `target`, `stocks`, `ends`,
`conductors`, `housed`, `connectors` and `processes`. It is the hex SHA-256 of their **canonical
JSON**: one object of those seven sections, object keys sorted by UTF-16 code units before
`JSON.stringify` (array-index keys serialize first in numeric order), no whitespace (`stableJson`), encoded as UTF-8. Arrays keep their order.
`schema`, `hub`, `design` (the revision and save time) and `notes` are in the body but not in the
hash. Either side can recompute it, so two contexts with the same sha256 fit the same part.

So a new saved revision that changes none of those facts (a note, a length elsewhere on the design,
another slot) gives the **same** sha256, and a part bound to the slot stays current. The sha256
moves when a stock, an end, a conductor's fate or landing, a housed part, a connector, a required
process or the part already in the slot changes, including a 3D model the context names being
re-linked in the library (its `asset` and `sha256` are in the sections).

## Binding a published part

A CAD publish item may name the context it was made against (`docs/cad-publish.md`):

```json
"fitContext": { "design": "dc-y-splitter", "target": "breakout:bk1", "sha256": "<the context's sha256>", "revision": 3 }
```

For the original representation, use the seven-section hash as above. For the CAD profile,
use the handoff instructions above. The slot must exist in the design's **latest** saved revision, or the item is refused. The hub
looks for the saved revision whose context hashes to `sha256` (`revision` first when sent, then the
newest 50) and keeps the binding on the record's `cadSource`:

```json
"cadSource": { "…": "…", "fitContext": { "design": "dc-y-splitter", "target": "breakout:bk1", "sha256": "…", "revision": 3 } }
```

The publish answer's `binding` says how it stands: `current` when the latest saved revision's
context hashes to `sha256` (whichever revision the part was read from); `stale` (with a note) when
only an older revision gives it, or no revision does (the `revision` is then left out).

**Publishing never places a part.** The design is not edited: putting the part in its slot (the
breakout's `mould` instance, a shell at the cable end) stays a person's edit in the design. The
binding identifies the slot the part was made for and whether it still fits.

## Stale, and accepting

```
GET  /api/designs/:id/fit-bindings
POST /api/designs/:id/fit-bindings/accept   { "record": "mechanicals/<id>", "sha256": "<the current context's sha256>" }
```

`fit-bindings` (scope `read`) lists every published part bound to a slot of the design, against its
latest saved revision:

```json
{
  "design": "dc-y-splitter",
  "revision": 4,
  "bindings": [
    { "record": { "kind": "mechanicals", "id": "y-outer-mold", "label": "Y outer mold", "url": "/library/hardware/y-outer-mold" },
      "target": "breakout:bk1", "state": "stale", "sha256": "…", "current": "…", "revision": 4, "madeAgainst": 3,
      "changed": ["ends"], "cadSource": { "system": "synthetic-cad", "project": "y-mold", "item": "outer", "revision": "7f3c2a1e", "revisionLabel": "Rev3" } }
  ]
}
```

- `current` — the latest revision's context hashes to the one the part was made against (or a
  person accepted);
- `stale` — it does not: what the part fits has changed since it was made. `changed` lists the
  hashed sections that differ (`target`, `stocks`, `ends`, `conductors`, `housed`, `connectors`,
  `processes`) when the hub can still rebuild the context of `madeAgainst`. No `changed`: the hub
  cannot say (the revision is not known, or its context no longer hashes the same because a model
  it names was re-linked);
- `missing` — the latest revision has no such slot any more (`current: null`).

A part stays stale until a new revision of it is published against the current context, or a
person **accepts** it: `accept` (a catalog write, scope `catalog:write`; an `imports:write` token
cannot) records `accepted: { sha256, revision, by, at }` on the binding, for the sha256 the person
looked at. A sha256 that is not the current one answers `409`. The record's edit lock and pack
ownership apply as to any edit. A new publish of the part replaces the binding, and with it an
acceptance.

## MCP

`get_fit_context` (`docs/mcp.md`) reads a context; `publish_cad` publishes the part with
`fitContext`.

## In the code

`@wirehub/model` `fit-context.ts` builds the context from a design and its definitions
(`buildFitContext`, pure) and gives its canonical form (`fitContextCanonical`) and the sections two
contexts differ in (`fitContextChanges`); the studio's `server/fit-context.ts` serves the routes,
resolves models and keeps bindings.
