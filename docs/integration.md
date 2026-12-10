# Pairing a business system

WireHub is the engineering record: items, their revisions, structures and documents. Selling
prices, store content, purchasing and accounting live in another system (an ERP, a shop, a
spreadsheet robot). This page is how that system stays in step with the hub: it **subscribes** to
a few events, **pulls** what it needs through the API with a token, and **writes back** only what
belongs to it. The hub itself has no commerce features.

```
 WireHub                                         business system
   |  item released (Rev 3 of CBL-00001)
   |---- webhook: version.released ------------->|  verify, note the event id
   |---- webhook: structure.changed ------------>|  (when its lines moved)
   |<--- GET /api/v1/items/cable/de9-crossover ---|  the item
   |<--- GET /api/v1/structure/cable/de9-crossover?rev=3&levels=all
   |<--- GET /api/v1/designs/de9-crossover/versions/3/documents   (manifest + SHA-256)
   |<--- POST /api/v1/batch  Idempotency-Key: …  |  write back its own numbers, once
```

## The stable prefix and its promise

Call the API under **`/api/v1/…`**. It is the same API as `/api/…` (the same handlers, scopes and
answers); the version is the promise:

- Within `v1` a change only **adds**: new routes, new optional query parameters, new fields in an
  answer, new event types. Read answers tolerantly (ignore fields you do not know).
- A change that could break a caller (a field removed or renamed, a meaning changed, a route
  removed) goes to **`/api/v2`**. `/api/v1` keeps answering alongside it for at least **12 months**
  after `v2` ships, and the release notes name every difference.
- `/api/…` without a version follows the newest version; the app's own pages use it.
- The webhook payload has its own version (`schema: "wirehub.event/1"`, [Webhooks](webhooks.md)).

The whole surface, machine-readable: **`GET /api/v1/openapi.json`** (OpenAPI 3.1: every route with
its summary, the token scope it needs, its paging, dry-run and retry behaviour). The app shows it
under **Help › API reference**.

## Tokens and scopes

Make the token on the account page of a WireHub person whose role fits: a **viewer** for a system
that only reads, an **editor** for one that writes back. Send it as `Authorization: Bearer <token>`.

| Scope | Lets the token |
| --- | --- |
| `read` | read everything the person can read (every GET, search, exports, documents) |
| `catalog:write` | write what the person can write: records, designs, revisions, releases, batches |
| `imports` | write module documents (`/api/docs/…`) |
| `imports:write` | publish CAD output only (`POST /api/imports/cad`) |

Give a pulling system `read` only. Tokens expire (1 to 90 days); plan the renewal. Requests are
rate-limited per token: back off on `429` (its `retry-after` says how long).

## What to subscribe to

In Settings › Webhooks, add the system's receiver with these events (the payloads:
[Webhooks](webhooks.md)):

| Event | What the system does |
| --- | --- |
| `version.released` | a revision of an item was released (designs and library items alike): fetch the item, its structure and its documents at `subject.rev` |
| `structure.changed` | the released revision's lines differ from the previous release's (or it is the first release): update the BOM it holds; `fetch.compare` lists the differences |
| `item.released` / `item.superseded` / `item.obsolete` | an item's lifecycle moved: offer, keep or stop it; `summary.supersededBy` names the successor |
| `change.released` | a change order released every revision it lists together: one place to see what moved and why (`fetch.change`, `fetch.impact`) |
| `part-number.assigned` | a number was set or changed: re-key the record |

Every item event names the item as `subject.type` + `subject.id` (stable: the item is
`/api/v1/items/<type>/<id>`), with `subject.partNumber` and, for a revision, `subject.rev` (the
number URLs use) and `subject.revLabel` (`Rev 3`, `Rev 4-PT1`: what people read). Treat the event
`id` as the delivery's idempotency key: a redelivery carries the same one. A design renamed
raises `design.saved` with `summary.action: "renamed"` and `summary.previousId`; key your records by
`type/id` and follow renames, or by part number. On a Postgres hub every item event also carries
`subject.uuid`, the item's own id that a rename never changes (and `subject.revUuid` for a saved
revision): the safest key. A board (or revised mechanical part) regrouped into one item
([Boards as items](board-items.md)) adds `subject.boardItem`: the item id, part number, revision
label (`Rev6.1`), `released`, `fabricated` and the build. Releasing a board revision raises
`version.released` with `subject.revLabel` and `summary.keys` (the revision's records) and no
`subject.rev`.

## What to pull for a released item

All with the read token, starting from the event's `fetch` links:

1. **The item**: `GET /api/v1/items/<type>/<id>` (its working record: label, part number, makers,
   customer numbers, attributes, files). A design also has `GET /api/v1/designs/<id>/versions/<rev>`,
   a library item `GET /api/v1/revisions/<kind>/<id>/<rev>`: the frozen revision itself.
2. **Its structure**: `GET /api/v1/structure/<type>/<id>?rev=<rev>&levels=all` (indented rows, each
   child named by type, id, part number and revision; `&format=csv` for a spreadsheet), and
   `…/compare?a=<previous>&b=<rev>` for what changed. `…/where-used` lists the assemblies that use it.
3. **Its documents**: `GET /api/v1/designs/<id>/versions/<rev>/documents`, the released document
   manifest: every document's URL and SHA-256 and a `packageHash` over them. Keep the hash; next
   time download only what changed. Exports (`bom.csv`, `production.xlsx`, `continuity.json` …) are
   in the event's `fetch.exports`.

To catch up after downtime, or to start, read lists instead of waiting for events:
`GET /api/v1/items?type=&lifecycle=released&limit=200` pages every item; `GET /api/v1/search?q=`
finds one by part number, maker or customer number.

## Lists and pages

A list that answers everything (`/api/v1/designs`, `/api/v1/definitions/<kind>`, `/api/v1/changes`,
`/api/v1/products`, `/api/v1/lineup`, `/api/v1/drawings`, `/api/v1/assets`,
`/api/v1/knowledge/notes`) takes **`?limit=&cursor=`**: it then answers at most `limit` rows (1 to
1000), the `total`, and a `cursor` to send for the next page; the last page has none. Without
either it answers the whole list, as before. `/api/v1/items` and `/api/v1/search` always page
(200 and 50 rows by default). A cursor is a position: a list that changes between pages may shift
by the rows added or removed, so re-read from the start when a run must be exact.

## Search

`GET /api/v1/search?q=<text>&type=<type,…>&lifecycle=<state,…>&limit=&cursor=` (Postgres hubs)
finds items of every type, change orders and notes: by part number (a family `CBL-00012-3X` finds
its lengths), name, id, maker part number, customer number, alias, tag or attribute value. Results
come best first (the item's own part number exactly, then as a prefix, then the rest) and say which
field matched (`match`), with `api` and `ui` links, the stable `uuid`, and, for a board record
regrouped into an item, `boardItem` (item, revision label, released). `/api/v1/items` rows carry the
same two fields. A file-backend hub answers `501`; use `/api/v1/items?q=` there.

## Writing back, safely

Write only what is yours (an ERP item number as a customer number, a status attribute), and send
the version you read:

- **`If-Match`**: every `PUT` and `DELETE` takes the `ETag` you read, and so do the `POST`s that
  act on a version of something (the table below). Without the header the answer is `428`; with a
  stale one it is `409`. Nothing is written either way: read again, re-apply, retry. `If-Match: *`
  means "whatever is stored" and is for a script that intends to overwrite. The OpenAPI document
  marks the header required on those `POST`s.
- **`Idempotency-Key`**: send one on every `POST` (a UUID per intended action). If the connection
  drops and you retry with the same key and the same body within 24 hours, the hub answers the
  first answer again (`Idempotent-Replayed: true`) instead of creating a second design, item,
  revision, release, change order, import or batch. The same key with a different body answers
  `409`; so does a retry while the first is still running (wait and retry). Only accepted answers
  are kept: a refused request wrote nothing and simply runs again. Keys belong to the token that
  sent them. Postgres hubs keep them; a file-backend hub ignores the header.
- **`POST /api/v1/batch`**: several writes as one change set, all or nothing.
- **`?dryRun=1`**: run a write up to its commit and see what would change, with nothing written
  (the routes that can preview are marked in the OpenAPI document).

Three writes have a precondition that is easy to miss:

| Route | What it needs |
| --- | --- |
| `POST /api/v1/designs/<id>/versions` `{ note }` | `If-Match` with the working copy's `ETag` from `GET /api/v1/designs/<id>`. A revision captures the stored working copy, so the request says which one it saw. The other version steps (`unlock`, `lock`, `release`, `approve`) quote the revision's own tag, the `ETag` of `GET /api/v1/designs/<id>/versions/<rev>` (`specs/design-versions.md`, "API"). |
| `POST /api/v1/models/<kind>/<id>/upload` `{ name, data }` | `If-Match` with the model link's `ETag` from `GET /api/v1/models/<kind>/<id>`, as do `PUT` and `DELETE` on the same address. The `GET` answers an `ETag` even when the record has no model yet (`"link": null`), and a first upload sends that one. |
| `PUT /api/v1/drawings/<id>` | The drawing fields themselves as the body: `{ "title": "…", "revision": "B", "remarks": ["…"] }`. `GET` answers them wrapped (`{ "meta": { … }, "photo": "…" }`), but a `PUT` of that wrapper is refused with `422` (`'meta' is not a drawing field.`), as is any other key that is not a drawing field. The body replaces every field: one left out is removed, so send back what you read with your change applied. `If-Match` is the `ETag` of the `GET`; the photo has its own `PUT /api/v1/drawings/<id>/photo` under the same `ETag`. |

## Agents

Agents use the same API through MCP (`docs/mcp.md`): `search_library`, `list_items`, `get_structure`,
`compare_structure` and the other tools, under the token's scopes.
