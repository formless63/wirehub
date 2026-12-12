---
title: Workshop procedures
summary: Stock, builds, test results, bench documents, firmware, native tools and costing, step by step.
---

# Workshop procedures

The **Workshop** group in the left rail holds **Inventory**, **Firmware** and **Jobs**. Everything here is optional: design work never waits for stock, and no cost is ever required. WireHub records what a person did; it does not order parts, run a printer or flash a device.

Terms used on this page: a **lot** is stock of one item in one place; a **reservation** holds stock for a build; a **batch** records units made; a **unit** is one good finished item of a batch. The glossary (press `?`) has the rest.

## Receive stock {#receive-stock}

Put parts, wire reels, spools or finished units on a shelf, so builds can see them.

**When to use it.** Parts arrived, you finished a reel of wire, or you want to count what is on the shelf before planning a build.

**Steps**

1. Open **Workshop** in the left rail, then **Inventory** in the top bar. If you have no place to put stock yet, choose **New location…**, give it a **Name** (for example `Shelf B`) and **Add**. Once a location exists, **Inside** nests the next one in it. Locations form a tree: a room, a shelf, a bin.
2. Choose **Receive…**. (From a library record, its Stock section has **Receive…** and fixes the item.)
3. Pick the **Item** (type to search the library). For a filament spool or resin bottle that is not in the library yet, pick **+ New spool…** at the top of the list and name it under **New spool**: it makes the part and receives its first lot together.
4. Set **Counted by** (**Count**, **Length**, **Mass** or **Volume**), the quantity and its unit. Wire defaults to length, everything else to count.
5. Pick the **Location**. Optionally fill **Lot / reel code**, **Supplier**, **Supplier ref** and **Unit cost** (per the unit chosen, for example per m) with its currency in the box beside it (the hub currency unless you type another ISO code).
6. Choose **Receive**. The lot appears under **Stock** and the receipt as a line on the **Ledger** tab.

**Offers, planning price and stock cost.** A library record can carry dated **supplier offers** (its **Offers** section, or **Supplier offer…** in its Add menu): supplier, their number, price, currency, the pack size and the date. An offer is never edited: a newer price is a newer offer. Two different prices exist, on purpose:

- The **planning price** is what a part is expected to cost when you must buy it. It is the newest offer dated today or earlier (in whole packs when the offer names a pack), otherwise the record's catalog price at its quantity break, buying at least its minimum order. BOMs, the product lineup and the build view's planning cost all use it.
- The **stock cost** is what you actually paid: the **Unit cost** typed on a lot when it was received. A build prices what it takes from stock at those lot costs, oldest received first, and what it must buy at the planning price.

**What the system checks**

- Quantity must be above zero and a location chosen. Locations with lots or sub-locations cannot be removed.
- A lot's quantity can only change through a movement: **Move…**, **Adjust…** (with a reason) or a build. **Details…** corrects the code, supplier, reference, cost and note, never the quantity.
- Owners and editors write; viewers read.

**What happens to other records.** Every change adds a line to the **Ledger** tab (append-only; nothing is rewritten). Open pages refresh when someone else receives or builds. An `inventory.changed` webhook event is raised.

**Related.** [Costing](#costing), [Plan and run a build](#plan-and-run-a-build). Reference: [Inventory](../reference/inventory/).

## Plan and run a build {#plan-and-run-a-build}

Work out what a quantity of a design needs, hold the stock, then record what was made.

**When to use it.** You are about to build N of a design, or a contract maker built some and you want them on record.

**Steps (build it yourself)**

1. Open the design. The **Build** strip sits above the canvas; choose **Build** on it to unfold it. Once the design has a saved version, **Rev** picks the saved revision to build to (the latest save by default, or the working copy). Set **Qty**.
2. Optionally set **+ per cut** (extra length cut on each wire piece) and **scrap** (a percentage on cut or weighed stock). Both default to none. Tick **sub-assembly parts** to list a placed sub-assembly's parts instead of the built sub-assembly.
3. Read the table: per item, **Per unit**, **Needed**, **Free**, **Held here**, **Used** and **Short**, with a make or buy **Hint**. A wire with no length yet is unknown, not zero; it shows a floor such as `≥ 1.2 m`.
4. Choose **Reserve**; the confirmation names the revision built to by its label (*Rev 1-dev.1*). Counted and weighed stock is held oldest first. Wire is held cut by cut, each cut from one reel (best fit), never spanning two reels. Whatever cannot be held stays short on the reservation.
5. As you build, choose **Finish units…** on the reservation. Enter **Good units**, **Failed**, **Time taken**, an optional **Batch code**, **Serials** (one per good unit, separated by spaces, commas or lines) and a **Note**. Tick **Put the finished units in stock** and pick a location to receive the good units as a counted lot of the design. Choose **Record**. The batch is listed under **Made** in the strip, its units under **Units**.
6. Use **Return…** to put a cut-off back on its reel, **Release** to free what is still held. After the last unit, **Return leftover…** stays available on the finished batch (Inventory › **Made**).

**Steps (a contract maker built it)**

1. In the Build strip choose **Receive batch…**.
2. Pick **Built to** (a saved revision; the latest by default), **Units**, an optional **Batch code** and **Serials**, optionally **Put the units in stock** and a **Note**, then **Receive**.
3. Nothing is taken from stock. The batch and every unit carry the revision.

**What the system checks**

- A design that was never saved as a version cannot be received as a batch: **Built to** reads *No saved revision yet* and the hub refuses it.
- Quantities cannot go below zero, and on hand never drops below what is held.
- A serial is unique per item: reusing one is refused (*Serial SN1 is already recorded for this item.*).
- Two people consuming the same reel take turns. A rare lock clash answers "try again"; nothing is half-written.
- A shortage never blocks a reservation. A failed unit on top of the plan is recorded even if it exhausts free stock.

**What happens to other records.** Reserved stock shows as **Held** and cannot be reserved twice. Finishing units consumes the reservation's share per unit. A reservation closes when every unit is recorded or you **Release** everything. A design with any inventory record cannot be deleted (set it to Retired); renaming it carries the records along.

**Related.** [Receive stock](#receive-stock), [Test and record units](#test-and-record-units). Reference: [Inventory](../reference/inventory/).

## Test and record units {#test-and-record-units}

Keep a pass or fail result against each finished unit, and see when a later design change makes it out of date.

**When to use it.** After a bench test, or after a contract maker returns units.

**Steps**

1. Find the unit: the **Units** list in the design's Build strip, or **Inventory › Units** (select the row to open the unit). A unit is named by its serial, or by batch code and place (`B-12 #3`).
2. Choose **Result…**. Pick the **Test** (**Continuity** or **Bench**), the **Result** (**Pass** or **Fail**) and an optional **Note**, then **Record**.
3. A re-test is a new record. Results are never edited or deleted.

**What the system checks and shows**

- Nothing requires a result; nothing is blocked by a missing or failed one.
- A result remembers what it covered at the revision the unit was built to. **Continuity** covers the derived continuity spec as a meter sees it (nets, paths, isolation, deliberate opens), so renaming a label does not touch it and moving a wire does. **Bench** covers the whole design.
- It is compared with the design's latest saved revision: it applies, is **carried** onto a newer revision that covers the same, or is **stale** with a few words on what changed (`2 checks added`). Stale is information only: the result shows a **stale** chip, and the Units list in the design's Build strip counts stale units.

**Commissioning records** (firmware) are separate; see [Firmware for a board](#firmware-for-a-board). A commissioning record links to a unit when the unit reference is a unit id or a serial exactly one unit carries.

**Related.** [Bench and maker documents](#bench-and-maker-documents).

## Bench and maker documents {#bench-and-maker-documents}

Produce the sheets the bench follows, and the set you hand a contract maker.

**When to use it.** Before building, and when you issue a released revision.

**Steps**

1. Open the design and its **Documents** tab. Pick the document: **Build sheet** (the bench flow), **BOM**, **Continuity spec**, **Drawing sheet**, **Formboard** or **Wire labels**.
2. Pick the **Revision to print** and, for the BOM, the **Build quantity**. For labels, pick **Label stock** and **QR code** (default **Hub default**). **Title block for this sheet** previews a different frame for this view only.
3. **Print**, or choose **Export…** for files: BOM, wire, cut and crimp lists (CSV each, or all four in one XLSX), mass and required processes (JSON), continuity (CSV and JSON), wire labels (CSV), the label sheet (SVG) and P-touch labels (`.lbx`). The **Tools** menu beside it holds what modules add: **WireViz (YAML)**, procurement requirements (CSV), the FX cost report and the operation time estimate.
4. For a package a maker or auditor can check without the hub, open a saved version and choose **Package** in its top bar. It is a zip with the version, its inputs, text exports, documents and tool outputs, `manifest.json` (every file with its SHA-256), `SHA256SUMS` and `verify.py`. Run `python3 verify.py <folder or zip>`: it prints MISSING, FAILED or EXTRA and exits 1 on any problem.

**What the system checks**

- A saved revision's documents are rendered once and then stored. They carry the revision's label and release date, so their bytes (and SHA-256 hashes) do not change under that revision. A new supplier offer or part price never alters a released document.
- The title block's **REV** prints the drawing's own revision when it has one, with the version label beside it as *Version*; without one, REV is the version label. A version released before 0.9.0 keeps its label in REV, so its stored sheets stay byte for byte.
- The **Drawing sheet** shows the cable built, seen from above, in place of the plain cable outline: each plug and mold as line art at one scale with its logo showing, breakout lines in their colours, ring colours on RCA and BNC plugs, balloons for the BOM lines, and the lengths. When it does not fit at 0.4:1 it moves to a second sheet. A part with no line art draws as a dashed *Generic outline*. Per drawing, **Assembly view** is Auto, Own sheet or Off. Identical molds share one BOM line. A version released before keeps its drawing byte for byte.
- The drawing no longer shows the **cable cutaway** (the wire spec sheet has it); turn it back on per drawing with **Cable cutaway: On**. SCART hoods at both ends are drawn alike, both over the cable; a cable's audio whips may stand over it where the sheet has room.
- The sheet always fits **one page**, its bands clearly spaced; two wide faces are drawn a little smaller (down to 0.8) rather than give the view its own sheet (that is now only the **Own sheet** setting).
- The sheet is laid out in **three bands**: cutaway, remarks and BOM at the top; the assembly view across the middle, as large as the room allows; the pin map at the bottom with both faces, and a small symbol for every plug that has no face (an RCA on a whip, a BNC off a breakout) with its ring colour and `GND: Sleeve`. A jumper between two pins also shows in the pin map as a dashed bracket. Identical plugs and identical leads share a BOM line, in the BOM document too. To tell two identical plugs apart by their ring, set `ringColor` (a colour such as `red`) on the plug or on its mold in the design; the ring is no part of the BOM text.
- A breakout's legs are drawn in the order the design lists them (top to bottom). Pins left in a plug but used for nothing can be marked **not connected** (Inspector › *not connected (X)*, or `ncPins` on the connector): the face crosses them out under `X = Not connected: …`, with no build step, while **removed pins** still print `Remove pins …` and go on the build sheet.
- The first request after an upgrade may re-render a revision's documents (new hashes where the bytes differ). A package already sent out is not changed.
- A re-run of a tool run (below) uses the recorded inputs and the exact tool image; if the image is gone from the worker, the re-run fails and says so.

**Document hashes for software.** `GET /api/v1/designs/<id>/versions/<rev>/documents` lists every document of a locked revision with its URL, size, SHA-256 and a `packageHash`. See [Pair a business system](../integrations/#pair-a-business-system).

**Related.** [Create, save and release a design](../revisions-and-releases/#create-save-and-release-a-design), [Native tools and jobs](#native-tools-and-jobs).

## Firmware for a board {#firmware-for-a-board}

Keep a board's firmware source, compile it with a pinned toolchain and keep the results.

**When to use it.** A board you build runs code you maintain.

**Steps**

1. Open **Workshop › Firmware** and choose **New firmware project**. In the form that opens on the page give it a **Name**, pick the **Board** (optional while drafting) and the **Target** (the firmware targets the hub knows: Arduino Uno, ESP32, Raspberry Pi Pico, ESPHome …), say where the source comes from under **Source from**, and **Create**. The project page opens.
2. Upload the source in its **Source** section: drop or choose `platformio.ini` and `src/…` files, or one `.zip` or `.tar.gz`. For ESPHome targets upload `config.yaml`. Under **Configuration**, **Add value** adds `NAME = value` pairs; they are passed as C macros (or ESPHome substitutions).
3. Optionally **Link a placement** (pick the **Design / board instance…**, then **Link**): the board as placed in a design, each with its own overrides (pins, addresses, names).
4. Choose **Compile** (project defaults) or **Compile for this occurrence**. Tick **Allow this compile to download project dependencies** only if you need to; it starts off and compiles run with no network otherwise.
5. Watch the build go from waiting to compiling. **Cancel** stops it. When done the build lists its binaries (`.bin`, `.hex`, `.uf2`, `.elf`), size report, log and toolchain identity.
6. To put it on a device (**Record commissioning** stays greyed until the project has a build): download the build's **Flash bundle** (firmware files, `SHA256SUMS`, `manifest.json`, a `README.txt` with the flashing command), flash at the bench, then **Record commissioning**: choose the **Build**, **Firmware file**, **Unit** (a unit, asset tag or serial), **Method**, **Result**, and optionally **Observed**, **Operator** and **Performed**.

**Where things live.** Project records are catalog documents. Source files and binaries are content-addressed blobs in the hub's blob store (or beside the catalog on a small file-backed hub). Builds keep the exact configuration and source hashes they were given.

**What the system checks**

- A compile needs source and a tool runner (the worker with `WIREHUB_TOOL_RUNNER=docker`). Without one, **Compile** is refused with *Compiles cannot run on this hub right now.* and a hint naming the pack image to build or download.
- WireHub never flashes or monitors a device. Commissioning records are append-only; a correction is a new record naming the one it corrects.
- Owners may record commissioning. Editors only when an owner lists them under **Settings › People › Commissioning operators**. Viewers and API tokens cannot.
- An occurrence whose design or board instance is missing is shown as a finding; it does not block saving.

**Related.** [Native tools and jobs](#native-tools-and-jobs), [Test and record units](#test-and-record-units). Reference: [Firmware](../reference/firmware/).

## Native tools and jobs {#native-tools-and-jobs}

Run KiCad, enclosure generation and slicers on the hub, and follow them on the Jobs page.

**When to use it.** You want renders, fabrication files, a 3D model, an enclosure or G-code from a record.

**Steps**

1. **Board outputs.** Open a board in the Library and choose **Generate outputs** (**Use another file** runs from a different `.kicad_pcb`). Outputs: top and bottom SVG and PNG, STEP and GLB, a fabrication zip (Gerbers, drill, position file, footprint BOM). **Use generated Gerbers as art** adopts the Gerbers as the board's drawing art.
2. **Enclosure.** Open a shell record, set its parameters and choose **Generate** (**Save & generate** if edits are pending).
3. **Slicing.** On a mechanical record open **Prepare print**, tick the parts, pick orientation, printer, material, process, supports and brim, then **Slice**. **Save as variant** keeps the run's settings as a manufacturing variant. **Record a print** (good and failed parts, time, mass, filament or resin used) records what a person did; nothing is sent to a printer.
4. Open **Workshop › Jobs**. Filter by **Kind** and **State** (**Queued or running**, **Done**, **Failed**, **Cancelled**). Each row has its action: **Open** for the detail, **Cancel** on a running job, **Run again** on a failed one, **Review…** on an import waiting to be published.
5. On a finished tool run use **Re-run**: it repeats the run from the recorded inputs and image and shows whether the outputs are identical.

**What the system checks**

- The tool runs in a throwaway container with no network, from a pinned image. If the image is missing the hub downloads it from the configured registry (an administrator's choice) or says it cannot run.
- Source files are pinned by SHA-256. A run for an older revision reads as stale, never as current geometry.
- A worker restart leaves an interrupted job marked as such; run it again.
- Jobs nobody asked for (webhook deliveries, model conversions and other background work) are *system jobs*, hidden until you turn on **Show system jobs**. The webhook delivery log is under Settings › **Webhooks & alerts**.

**Related.** [Firmware for a board](#firmware-for-a-board). Reference: [Jobs and tool packs](../reference/jobs-and-tool-packs/).

## Costing {#costing}

Put a price on a design or assembly, and a time on the labour.

**When to use it.** You want a cost per unit or per build, or a labour figure for a quote made elsewhere. WireHub does not hold selling prices.

**Steps**

1. In **Settings › Engineering › Costing** set the hub **Currency** (ISO code) and the **Labour rate (per hour)**.
2. Put prices on library records (the **Cost** section: unit, breaks, minimum order) or record **Supplier offer…**s. Wire is priced per metre.
3. A design's labour is **Build labour (min)**, one figure for one unit, at the foot of the inspector's **Notes** tab. For a measured figure use the built-in **standard work** panel in the design's inspector: add operations with minutes, a quantity, a timing basis and a source (per-unit rows and per-batch setup rows). **Adopt labour estimate** writes the allocated minutes (per-unit minutes plus batch minutes divided by units) into Build labour (min); save the design as usual. It is never adopted silently.
4. Open the **BOM** document: set **Build quantity** to see the build total with quantity breaks. It shows unit and extended cost per line and a **Cost** section with materials, labour and the total.
5. For an **assembly**, open its **Structure** tab; the **Roll-up** under the table shows cost and mass summed through its children's own roll-ups, with counts of unpriced, other-currency and unweighed lines.
6. For another currency, check that **FX rates** is **On** (Extensions › Installed › Built-in modules; it is on by default but does nothing until used), retrieve the reference snapshot in the inspector, pick the report currency and download the FX costing CSV.

**What the system checks**

- A line with no price, or whose prices mix currencies, is left out and counted as unpriced: the total is a floor, never a guess. Labour without a rate is shown but not priced.
- Prices in a currency other than the hub's are shown but not added to the total unless a conversion is applied. Rates are fetched only when a person asks, and are labelled a reference estimate.
- Saved revisions' documents are priced without offers and minimum orders, so released bytes never move with a new offer.

**Related.** [Receive stock](#receive-stock). Reference: [Interop and costing](../reference/interop/), [Costing modules](../reference/costing-modules/).
