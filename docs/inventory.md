# Workshop inventory

What a workshop has on its shelves, where, and what a build of a design takes from it. Inventory
is optional: nothing in design work waits for it, and costs are never required. Purchasing is a read-only plan.
WireHub sends no orders and handles no invoicing or accounting.

## Records

- **Locations** form a tree (a room, a shelf in it, a bin on the shelf). A location with lots or
  locations in it cannot be removed.
- A **lot** is stock of one library record (connector, wire, component, board, part) or of a
  design kept built (a lead used as a sub-assembly). It sits in one location and is counted in one
  dimension: **count** (`ea`), **length** (entered in `mm`, `cm`, `m`, `in` or `ft`, kept in mm) or
  **mass** (`g`, `kg`, `oz`, `lb`, kept in g) or **volume** (`ml`, `l`, kept in ml: resin). Wire
  defaults to length, everything else to count.
  A lot may carry a lot or reel code, a supplier and the supplier's reference, a unit cost with its currency (entered beside the cost; the hub currency by default) and a
  note. These details can be corrected after receipt (**Details…** on a lot); the quantity cannot,
  except through a movement.
- The **ledger** lists every movement: receive, move, split, adjust (with a reason), consume,
  return, and edit (a lot's details changed: quantity 0, the note says what each field was and is). It is append-only: on Postgres the app's role may insert into it and never change it.
  A lot's on-hand balance is the sum of its movements, kept materialised beside it in the same
  transaction; what is held for builds is materialised the same way. Neither can go below zero,
  and on hand never drops below what is held.
- A **reservation** holds stock for a build of a design: `qty` finished units of its working copy
  (or a saved revision). It counts the units finished against it so far.
- A **batch** records units made: finished units of a design build (against its reservation) or a
  print of a part (against one of its manufacturing variants). It holds the good and the failed
  count, optional serials (one per good unit, unique per item) and a batch code, and what was
  measured: the time it took and the mass of one good unit. Like the ledger it is written once and
  never changed; the stock it used and the lot it produced are ledger movements carrying its id.
  A measured unit mass is shown beside the one derived from the parts' recorded masses
  (`405.1 g measured · ≥ 398 g derived`, `docs/mass.md`); the derived one is an estimate only.

## A build of a design

What a build needs comes from the design's BOM (`deriveBom`): one line per library item. A board
is one item; a purchased assembled board never adds its own components. A placed sub-assembly is
one item (a built design from stock), or, with *sub-assembly parts*, its parts are listed instead.

Wire is planned as cut pieces. Two allowances are set per build and default to none: extra length
per cut (strip, trim, service) and a scrap percentage on cut or weighed stock (never on counted
parts). A wire line without a length is **unknown**, not zero: the line names each run that has
no length yet (on hover) and still shows a floor, `≥ 1.2 m`, from the runs that do; its shortage
is then `≥` too. A shortage is `≤` when lots counted another way might cover part of it.

The shortage view answers, per item: needed, free (on hand and not held), held by this design's
open builds, already issued to them, and short. A new reservation can draw only from free stock.
**Units feasible** shows how many complete units fit this plan. Open a stock's cut list to see
the unit and piece number, source reel, issued length, unfilled cuts and expected remnants. Lots counted another way (a reel weighed instead of
measured) are shown, never added in. A short item carries a make/buy hint from its record's
route; without a route, a design is assumed made and a part bought, and the hint says so.

Choose **Build** to open the planner or **Plan 10** to preview ten units. The planner starts
on the latest save. The current release appears separately. From a locked save, **Plan build**
opens that revision directly. Escape returns to the drawing. A link to a preview can include
`?view=build&planQty=10&planRev=2` or use `planRev=working` for the stored draft. Save local
draft changes before reserving against them.

From **Lineup**, plan the selected SKU. The planner shows the catalog length and trunk
length separately. When the drawing lists lengths, one row must match the SKU suffix
(a single unsuffixed row also works). Its `mm` sets the first segment on a copy, leaving
all other runs unchanged. A saved plan uses its own frozen drawing. Multi-segment builds
require that table. A one-segment cable without a table uses the catalog length directly.
The continuous cut, including runs at both ends, must match the catalog length and the
drawing's overall length when present. A mismatch or ambiguous row blocks planning.
Check the drawing and SKU before retrying. Option values identify the variant and never
scale runs or substitute components.

The preview link adds `planProduct` and `planVariant` together. The build API takes
`product` and `variant` IDs, never a length override. Send both IDs and the returned
`previewHash` to reserve. The reservation and batch keep the selected SKU, lengths and
options. A changed variant requires a new plan before repeating. Finish variant units
from their reservation. External batch receipt and shelving under the base design are
unavailable for variants. QA groups use the recorded variant and revision. A changed
or missing variant puts prior results in review. Linked test and build documents show
the base design. Verify the recorded variant dimensions separately at the bench.

**Parts** shows requirements and free stock. **Source** groups shortages by supplier before
you reserve anything. **Reservations** includes holds on other revisions of the same design.
Check the revision on the hold before issuing material. **Made & tests** shows recent batches
and units. **Test queue** opens the selected design and, for a saved build, that revision.

Pick **Repeat** for a saved batch in the last 20 to reuse its exact revision and good quantity.
You can adjust the new quantity and allowances. A draft batch has no frozen revision to repeat.
A save edited after the original reservation or external receipt cannot be repeated. Pick a
**Prototype** from an unreleased save or choose the working draft explicitly. A draft build stays
unpinned even if the working copy matches a save. Only **Reserve** or **Reserve partial** holds stock.

Reserving holds counted and weighed stock oldest-first. Length is held cut by cut, each cut from
one lot. Through consecutive breakouts the longest continuous branch counts toward the trunk cut.
An unknown continuation leaves the cut unresolved. The planner tries best fit, longest cut first.
If cuts remain unfilled, it also tries fitting a whole unit at a time and prefers the plan with
more complete units, then less missing length. A different manual arrangement may fit more.
**Reserve partial** keeps uncovered cuts visible. **Issue for 1** takes the next held pieces.
**Return** puts a cut-off back onto its reel. **Release** frees what is still held. A reservation with nothing left held closes once every unit is recorded; until then
it stays open, so **Finish units** can still record them. **Release** of everything closes it at once. After the last unit is finished,
**Return leftover…** remains available on the completed batch in the design's Build panel and
**Inventory → Made**; it returns material to the original named lot.

**Finish units** records part of a build (3 of 10 today) or the rest. Each unit takes its own
cuts from the assigned reels. Material issued in advance counts once. Returns reduce outstanding
issues, and any cut left short requires a reason. A leftover returned after finishing the batch
leaves its completed cuts intact. Older reservations have only lot totals, so the hub cannot
reconstruct their original cut assignments. Failed attempts draw from free stock, preserving
future units' holds. When material is missing or a cut length is unknown, enter **Other material
source or exception** to record the actual work. The reservation and batch note retain the
reason and unreconciled quantities. The batch keeps serials, code, time and note, and with *put in stock* the good units are received as a
counted lot of the design, coded with the batch. Once every unit is done, whatever is still held is
let go and the reservation closes; until then it stays open even if its holds ran out.

**Receive batch…** (the Build panel) records finished units made elsewhere, such as by a contract
maker whose parts the hub never holds: a batch of the design built to a saved revision (the latest
by default; a design never saved is refused), with a batch code and optional serials. It takes no
parts from stock; with *put in stock* the units are received as a counted lot of the design. The
batch and each of its units carry the revision, so their test results are checked against it.

## Offers, cost and wire waste (optional)

A library record may carry **dated supplier offers** (its *Offers* section, or *Supplier offer…*
in its Add menu): supplier, their number, price and currency per a unit, the pack it comes in, the
day. Every part but the supplier is optional, and an offer is never changed: a newer price is a
newer offer, and the newest one per supplier (on or before today) is the current one.

When anything is priced, the build view adds a **Stock cost** column and a footer with two figures.
**Stock cost**: what comes from stock is priced at its lots' own unit costs, using the planned reels for wire and oldest free lots for counted parts;
what must be bought, at the planning price. **Planning cost**: the BOM's own roll-up at the build
quantity, the figure the BOM and the product lineup show. The planning price is one resolution order
(`docs/interop.md`, "Costing"): the newest dated offer on or before today, in whole packs when it
names one, else the record's catalog `cost` at its break and at least its minimum order. A line with
no price, or whose prices mix currencies, is *unpriced* and left out of the total; totals are kept per
currency. A module's cost conversion (`fx-rates`: the design's saved reference rates) adds one
converted figure on hover. An open need is priced on its floor (`≥`).

For each wire whose cuts are known, the build also projects where the length goes (hover the
*Needed* cell): the cuts, the per-cut allowance and scrap, the cuts placed on free reels (the same plan as the reservation), the **drops** left on those reels shorter than any cut,
and what must be bought, as packs when a current offer names a pack size. The footer sums the wire
waste. None of it gates a reservation or a build.

## Prints

A part's **Prepare print** panel lists its manufacturing variants (`docs/jobs-and-tool-packs.md`) and,
under them, the prints made. **Record a print** takes the variant, good and failed parts, the
actual print time and part mass (shown beside the slicer's estimate), the filament used from a
weighed lot or the resin from a lot counted by volume (empty: the estimate times the prints), and
optionally a location for the good parts. Nothing is sent to a printer; it records what a person did.

**+ New spool…** (in *Filament from* / *Resin from*, and in Receive's item picker) makes a part for a
spool or bottle that is not in the library yet and receives its first lot in the same action (and a
"Workshop" location when the hub has none).

## Purchasing

**Inventory → Purchasing** shows demand from open reservations. Click a build to view its
reservation, including any material exceptions. Filter by part, supplier, build or reservation ID.
The plan groups by item and dimension, with the newest applicable supplier offer (including unpriced
offers) or the catalog's first supplier. Pack counts are estimates based on whole cuts. Check reel
lengths, missing suppliers and unknown quantities separately. Made parts appear in their own group.
Released lines and completed quantities leave demand. Exceptions from completed work stay visible
as history and never add to a purchase.

Use **Copy supplier** for one supplier or **Copy for spreadsheet** for the visible purchase
lines. Paste into a spreadsheet to review quantities in base units, supplier references, pack
sizes and counts, longest cuts and originating builds. Keep the status and check columns with
the quantities. The copy includes flagged reel lengths and missing suppliers. It excludes
exceptions, uncertain quantities, work made in house and unreserved material now in stock.

Free stock received since the holds is counted once across all builds. The preview fits the longest
cuts first, then uses shorter remnants where possible. Remaining stock can require a new reservation
to be held. Viewing the plan changes no stock, holds or orders.

## Units and test results

Each good unit of a design batch is a **built unit**, named by its serial (or by its batch code and
place, `B-12 #3`); its id is the batch id and its place (`bat-0123456789.3`). The design's Build
panel and the inventory's **Units** tab list them. A unit may carry test results — continuity or
bench, pass or fail, an optional note — recorded with **Result…**. Nothing asks for one, and a
re-test is a new record; a result is never changed.

In **Inventory → Units**, scan a unit ID or unique serial and press Enter to open it, even
outside the loaded page. Select **Continuity** or **Bench** for the operator queue. Pick a
design and save from **Plan group** to work through units sharing a plan. Use **Open next**
and **Next unit** to move through matches. Queue totals cover the full selection. The text
filter searches loaded rows. Test plans are optional and there is no fixture assignment.

**Pending** means no result of this kind. **Review** combines the latest failures, stale
passes and passes whose coverage could not be verified. A failure stays failed even if the
plan changes. A newer result replaces its queue status while the older result stays in history.

**Result** starts on the batch's saved revision or the current working copy for a draft.
To retest an older build against the latest save, explicitly choose **Test to Save** and
open its test plan or build sheet. Select the measured outcome. If the latest save or plan
has changed, reopen the dialog and check the plan again. The batch keeps its original revision.

A result keeps a fingerprint of the plan used. Continuity covers the derived continuity spec as a meter sees it — nets by their ports,
paths and whether DC reads through, isolation pairs, deliberate opens, pigtail landings — so a
renamed label does not touch it and a moved wire does. Bench covers the whole design. On read it is
compared with the design's latest saved version: unchanged, the result applies (`current`, or
`carried` onto a newer revision); changed, it is **stale**, with a few words on what changed
(`Rev 3: 2 checks added`). Staleness only informs; it blocks nothing.

Firmware commissioning (`docs/firmware.md`) links a record to a built unit when its unit reference
is a unit id or a serial exactly one built unit carries; the unit's panel lists its commissioning.

## Several people at once

Every write raises the `inventory` server event (`GET /api/events`; on Postgres a `NOTIFY
studio_inventory` at commit, so every process's browsers hear it), and open pages refetch their
inventory views: another person's receipt or build shows without a reload.

Lots are locked for a change in id order, so two people consuming the same reel serialise. Two
builds can still lock lots of different items in opposite orders (their BOMs list the same parts
differently); Postgres then breaks the deadlock by failing one transaction (`40P01`). The engine's
transactions are pure over the store, so the store runs the failed one again (twice at most); one
that keeps losing answers **409** "try again". Nothing is ever half-written, and a deadlock is never
a 500.

A serial is unique per item: a batch naming a serial an earlier batch of the same item carries is
refused (409). On Postgres a key on `inv_unit_serial` holds this even for two batches committed at
the same moment, and the same table finds a unit by serial without reading every batch.

## Designs renamed or deleted

The inventory names a design by id. When a design is **renamed**, its lots, ledger lines,
reservations (and the lines of builds placing it as a sub-assembly), batches, serials, unit test
results and supplier offers follow the new id: on the database backend in the catalog commit's own
transaction, on files once the catalog has committed (a crash in between leaves them on the old id,
and the rename's answer says so when the follow-up fails). A rename onto an id the
inventory still has records under is refused (409). A design the inventory has any record of
(stock, a reservation, a batch, stock history or a test result) cannot be **deleted** (409): set
its status to Retired instead.

## Where it is kept

The inventory has its own storage seam (`apps/studio/server/inventory/store.ts`): the file backend
keeps it under the data directory (`.inventory/state.json`, the append-only `ledger.jsonl` and `offers.json`,
never part of the catalog or its git export); the database backend keeps it in its own tables
(migrations `0028_inventory.sql`, `0032_inventory_batches.sql`, `0033_inventory_volume.sql`, `0034_unit_tests.sql`, `0035_inventory_offers.sql`, `0036_inventory_serials_rename.sql`, `0037_inventory_rename_offers.sql` and `0045_unit_index.sql`, row-level security per
organisation; the app may only insert into the ledger, the batches, their serials and the unit test results, which change only
when a design is renamed, through `studio.inv_rename_design`). Unit test results are
`.inventory/unit-tests.jsonl` on files. It is not catalog data:
no change set, history entry or catalog export carries it. Back it up with the data directory or
the database.

## API

`GET /api/inventory/purchasing` returns grouped `lines` with reservation `origins` and design `labels`.
A build preview includes `sources` for unreserved shortages and `previewHash`. If the offer
store cannot be read, `offersUnavailable` is true and catalog hints remain available. Send it to `POST /reservations` to reject changed inputs.
`repeatBatch` also requires the preview hash and the matching saved `rev`. Use `draft: true` without
a revision to keep a prototype unpinned.

`/api/inventory` (locations, lots, open reservations), `POST /api/inventory/locations`,
`PATCH|DELETE /api/inventory/locations/:id`, `POST /api/inventory/receive`,
`GET|PATCH /api/inventory/lots/:id`, `POST /api/inventory/lots/:id/move|adjust`,
`GET /api/inventory/items/:kind/:id`, `GET /api/inventory/movements`,
`GET /api/inventory/builds/:design?qty=&perCutMm=&pct=&explode=1&rev=` (answers the saved `revisions` too),
`POST /api/inventory/builds/:design/receive`,
`GET|POST /api/inventory/reservations`, `GET /api/inventory/reservations/:id`,
`POST /api/inventory/reservations/:id/consume|return|release|complete`,
`GET|POST /api/inventory/batches` (`?item=kind:id`, `?reservation=`),
`GET|POST /api/inventory/offers` (`?item=kind:id`), `DELETE /api/inventory/offers/:id`.
`GET /api/units?design=` (built units, latest result per kind with `applies`), `GET /api/units/:unit`,
`POST /api/units/:unit/tests` (`{ kind: continuity|bench, result: pass|fail, note?, target? }`).

`GET /api/units?design=&rev=&plan=continuity&queue=review&limit=500&offset=0` accepts a saved
revision number or `draft`, a plan of `continuity` or `bench`, and a queue of `pending` (default
with a plan), `review`, `failed`, `stale`, `unknown`, `passed` or `all`. Omit design and revision
for every build. `GET /api/units?scan=` resolves one exact unit ID or unique serial.
`GET /api/units/:unit?plan=continuity` returns the latest save number and available coverage.
For a retest send its `target` fields `{ rev, sha }` to the result endpoint. Stale targets return
409 without recording a result. Omit the target for the usual as-built check.

A build answers `sourcing` beside its lines: per line `cost` (`parts` from stock, an offer or the
catalog, `amount` and `currency` when whole, `atLeast`, `reason`) and, for cut stock, `waste`
(`cut`, `allowance`, `scrap`, `fromStock`, `drop`, `buy`, `packs`, `pack`, `leftover`); `totals` per
currency and the `unpriced` count; `planning` (`unit`, `build`, `currency`, `buildQty`, `unpriced`,
`foreign`), the BOM's planning cost at this quantity; `converted` when a module converts the totals.
An offer is `{ item, supplier, offeredOn?, price?, currency?,
unit, pack?, supplierRef?, note? }` (`offeredOn` defaults to today).

A build also answers `massEstimate: { g, bound, missing }`, one unit's derived mass (`docs/mass.md`);
`GET /batches` (and a build's `batches`) add `massEstimate: { g, bound }` beside each batch with a measured
`unitMassG`: a design build weighed at the batch's revision (else the working copy), a printed part by its
record's `mass`. `measured` is never changed, and neither figure goes into an export.

A build preview returns `feasible` and a `cutPlan` for each wire with known pieces. Each
reservation line carries its planned `cuts` with `id`, one-based `unit`, quantity `qty`, optional
`lot`, `issued`, optional pre-completion `returned` and the `batch` once recorded. A cut id is local
to that reservation line. `partial: false` rejects a shortage before any holds are committed.

`complete` takes `{ units, failed?, materialException?, serials?, batchCode?, measured?: { durationS?, unitMassG? },
into?, note? }` with the reservation's `If-Match`; `POST /batches` takes the same plus `item`,
`variant?`, `rev?` (a design's saved revision) and `consume: [{ lot, qty, unit }]`.
`POST /reservations` takes `{ design, qty?, rev?, label?, prefer?, partial?, explode?, perCutMm?, pct? }`
(`rev`: the saved revision built to; without it a working copy equal to the latest save is pinned to that save).
`POST /builds/:design/receive` takes the batch fields plus `rev?` (default: the latest saved; 409
when there is none) and consumes nothing. Any inventory write and `POST /api/units/:unit/tests` take
`?dryRun=1`: the rules run and are rolled back, the answer is `{ dryRun: true, status, body }` and
nothing is written (offers refuse a dry run with 400). Inventory and unit requests do not ride in
`POST /api/batch` (400): they are their own transactions and could not be rolled back with the
batch's one commit. `PATCH /lots/:id` takes any of `lotCode`,
`supplier`, `supplierRef`, `unitCost` (with `unit`, the unit the price is per), `currency`, `note`
(`null` clears) and needs `If-Match` (428 without it).

Viewers read; owners and editors write; an API token writes with `catalog:write`. Lots, locations
and reservations answer an `ETag` and refuse a stale `If-Match` (409); balances are guarded by the
transaction itself. Every write but an offer raises the `inventory.changed` webhook event (`docs/webhooks.md`; a batch's subject
kind is `batch`).
