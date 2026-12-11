# Exports and headless rendering

Everything the Documents tab shows can be had as a file, and without a browser: as downloads
from the toolbar, over the API with a token, and from a command line. All three call the same
functions in `@wirehub/docs` (`packages/docs/src/exports/`), so a file is the same file
wherever it was made. Nothing here is shop-specific: a module adds formats of its own
(below).

## From the Documents tab

**Export…** (beside Print) offers, for the design and revision shown:

| Export | File | What |
| --- | --- | --- |
| BOM (CSV) | `bom.csv` | the bill of materials, one row per printed line |
| Wire list (CSV) | `wire-list.csv` | every conductor, screen and drain, and where each end lands |
| Cut list (CSV) | `cut-list.csv` | pieces to cut per stock and length |
| Crimp list (CSV) | `crimp-list.csv` | every cavity of each crimp housing: wires, contact, seal or plug, strip, crimp height, tool |
| BOM, wire, cut and crimp lists (XLSX) | `production.xlsx` | the four above, one sheet each |
| Mass (JSON) | `mass.json` | derived mass per BOM line and for one unit, every missing input listed (`docs/mass.md`) |
| Continuity (CSV) | `continuity.csv` | net-to-pin pairs, expected connections, isolation pairs, with the test parameters |
| Continuity (JSON) | `continuity.json` | the same, structured |
| Required processes (JSON) | `processes.json` | the manufacturing processes the design needs, declared or derived, with where each came from ([processes.md](processes.md)) |
| Wire labels (CSV) | `labels.csv` | text and position of the marker at each wire end |
| Label sheet (SVG) | `labels.svg` | the labels laid out on a sheet of label stock |
| P-touch labels (.lbx) | `labels.lbx` | one Brother P-touch Editor file per wire label on TZe tape (a zip of them; `page=` picks one) |

Files are named `<design>-<what>.<ext>`, with `-rev<N>` after the design when a saved
revision was chosen. The XLSX is written by hand into an uncompressed zip, so there is no
spreadsheet dependency and the same rows are always the same bytes.

### Columns

All CSVs are RFC 4180 (CRLF line ends, quotes where needed), header row first, in a fixed
column order.

- **BOM:** `section, part_number, description, quantity, unit, location, instances,
  variation_pn, notes`. Quantity is a number; `unit` is `ea` or `ft` (wire). A length
  family's trunk has one row per orderable length, with its `variation_pn`. A sub-assembly
  (another design placed in this one, SPEC.md "Sub-assemblies") is one row in section
  `Sub-assemblies`, by the placed design's product part number, its notes naming the design and the
  pinned revision (or `working copy (not frozen)`); with prices its cost is that design's own
  roll-up. `?explode=1` (the API, on `bom.csv`, `production.xlsx` and the `bom` document) lists the
  placed designs' parts instead, folded with this design's own (`lead-1/j1 lead-2/j1`).
- **Sub-assemblies elsewhere:** the build sheet references each one's own build sheet and lists what
  lands on its ports; the wire, cut, crimp and label exports cover this design's own wire only; the
  continuity exports and the schematic cover the flattened assembly, the placed parts named
  `<sub>/<id>` (`lead-1/j1.1`).
- **BOM cost columns:** when some part has a price (`cost`, `docs/interop.md` "Costing"), `unit_cost,
  extended_cost, currency` follow the BOM columns, and `Labour`, `Total` and (for a build quantity above 1)
  `Total x N` rows close the file, with the amount in `extended_cost`. A BOM with no prices has none of this.
  The API takes `?quantity=N` for the build quantity quantity breaks are read at.
- **BOM mass columns:** when some part has a mass (`docs/mass.md`), `mass_each_g, mass_per_m_g, mass_g,
  mass_bound` follow the cost columns (or the BOM columns), `mass_bound` `exact`, `floor` or `unknown`, and one
  `Mass` row closes the file: description `one unit` (plus `; N line(s) without a mass`), the total in
  `mass_g`. A length family's trunk rows are weighed at their variation's length. A BOM with no mass has none of this.
- **Wire list:** `segment, stock_part_number, stock, element, kind, colour, a_landing,
  a_pad, b_landing, b_pad, length_mm, notes`. `element` is the element path in the stock
  (`pair-1.a`) or `pigtail:<id>`; `kind` is `core`, `screen`, `drain` or `pigtail`; a
  landing is `<instance>.<terminal>` and is blank where the end is cut back. A wire
  segment a breakout carries only part of lists only the elements it carries.
- **Cut list:** `stock_part_number, stock, piece, length_mm, length_in, quantity,
  variation_pn, segments`. Equal pieces fold into a quantity; a segment the contract
  manufacturer supplies terminated is not cut here.
- **Crimp list:** `connector, connector_part_number, cavity, wires, wire_mm2,
  contact_part_number, contact, seal_part_number, seal, plug_part_number, plug, strip_mm,
  crimp_height_mm, tool_part_number, tool, notes`. One row per cavity of every connector
  with a crimp housing or a cavity assignment (`ConnectorInstance.cavities`); `wires` lists
  `<segment>.<element>@<end>` and `wire_mm2` their total cross-section. A design with no
  crimp housing on record has the header row only. Contacts, seals and plugs are also BOM
  lines (section "Contacts, seals & plugs", counted per cavity); tools are not.
- **Labels:** `label_id, segment, end, designation, line_1, line_2, line_3, offset_mm,
  position, stock_part_number, length_mm`. When a label has a label stock of its own or a clear
  cover (below), three more: `label_stock, tube_mm, cover`.
- **Continuity:** below.

## Wire labels

A label is generated for each end of each wire run, never authored. The run's designation is
`W<n>`, counting the design's wire segments in order, the trunk first. An end is `W<n>-A`
(source) or `W<n>-B` (destination); the label also says what that end connects to (`at J1`,
`to U1`). Its position is 40 mm back from the end of the jacket (a quarter of the length on
a short run, never under 10 mm). The labels are listed on the build sheet's Assembly page,
exported as CSV, and printable as a sheet: `labels.svg` is one page in millimetres on a
3 × 7 grid of 63.5 × 38.1 mm labels (A4) or 3 × 10 of 66.7 × 25.4 mm (US letter); print it
at 100%. `page=` and `copies=` (API and CLI) pick a page and repeat each label.
Each label names the ends (`Source end: J1`, `Destination end: J2`, this end first) and
carries the design's part number and revision. `preset=` picks the label stock (the A4 and
Letter grids, or one label per page for Brady and Dymo sizes; the set is in Settings ›
Documents, which also sets the default), and `qr=1` adds a QR code of the part number and
revision, or of the address pattern set there (`{pn}` `{rev}` `{design}` `{label}`, and
`{revShort}` `{friendly}` `{platform}` as a label template has them).

### Harness labels

A design can also carry labels a person placed: the one or two identification labels on the whole
harness, as against a label per run end. They are the design's `labels`, a list of at most 8:

```json
{ "labels": [
  { "id": "main", "at": { "segment": "w1", "end": "a", "offsetMm": 120 }, "friendly": "P1 end" },
  { "id": "split", "at": { "mechanical": "m1" }, "lines": ["SPLITTER"], "template": "harness-id" } ] }
```

| Field | Meaning |
| --- | --- |
| `id` | kebab-case, unique among the design's labels |
| `at` | where it sits: `{ segment, end, offsetMm }` (so far from the source `a` or destination `b` end of a wire run) or `{ mechanical }` (on a sleeve, mold or other mechanical part of the design) |
| `friendly` | optional short name, at most 40 characters: usually the end it sits at |
| `lines` | optional text of its own, at most 3 lines of 40 characters, in place of the generated lines |
| `template` | optional label template id for this label on tape |
| `stock` | optional label stock for this label, a tape or tube preset id (`hse-17.7`, `tze-12-231`), in place of the tube sized from the cable |
| `cover` | optional, `true`: a clear heat-shrink cover goes over the label |

With no `lines`, a harness label reads its `friendly` over the design's name, or the design's name
alone. A label on a part sits where the part does: at the breakout for a breakout's mold, at the
middle of the run the part is attached to, or at the run end landed on the connector or board it
is attached to. A part attached to nothing has no place on the cable: its label is still listed
and printed, and no sheet draws it (the `label-no-place` warning says so).

Harness labels follow the wire labels in every label export (the CSV, the label sheet, tape and
`.lbx`, with the id `harness:<id>`), so both print. The drawing's assembly view flags each one where
it sits, the formboard ticks it on its run, and the build sheet lists them on the kit page (what to
print) and on the Assembly page (what each reads and where it goes). In the editor, select a wire
run and use **harness labels** in its label fields to add one, name it, set the end and distance,
write its text or remove it; a label on a part is written in the design's JSON.

Checks: `invalid-labels` (not the shape above, a bad id, more than 8) and `label-duplicate-id`
refuse a save. `label-unknown-segment` and `label-unknown-mechanical` are errors: the design
saves with the finding and cannot be released until it is cleared. `label-off-run` (a distance
beyond the run's length), `label-too-long` and `label-no-place` are warnings. Removing a run or
a part in the editor removes the labels placed on it.

### Heat-shrink tube, sized from the cable

A harness label is usually printed on heat-shrink tube and shrunk onto the harness, so its stock
follows the cable, not the print. The tube presets are printed 2:1 heat-shrink tube:

| Preset | Tube | Fits a cable of | Printer set to |
| --- | --- | --- | --- |
| `hse-5.8` | 5.8 mm (0.23 in) | 1.7 to 3.2 mm | 6 mm tape |
| `hse-8.8` | 8.8 mm (0.35 in) | 2.6 to 5.1 mm | 9 mm tape |
| `hse-11.7` | 11.7 mm (0.46 in) | 3.6 to 7.0 mm | 12 mm tape |
| `hse-17.7` | 17.7 mm (0.70 in) | 5.4 to 10.6 mm | 18 mm tape |
| `hse-23.6` | 23.6 mm (0.93 in) | 7.3 to 14.3 mm | 24 mm tape |

The widths and ranges are from Brother's HSe heat shrink tube data sheet. A tube is printed with
the printer set to the TZe tape of the nearest width, so its preview, its printable band and the
paper written into its `.lbx` are that tape's; that pairing is inferred, and the preset's `src`
says so. A tube is black on white. `preset=hse-17.7` prints any label on one.

Each harness label gets the smallest tube whose range holds the outside diameter of what it sits
on: the `odMm` of the stock of its run (over everything the stock has, a loom included), or, for a
run that carries one part of its stock, that part's own outer diameter. An 8 mm run takes
`hse-17.7`. A label's own `stock` wins over the pick, and may be a tape. Where the stock has no
outside diameter, the run carries several parts of its stock, or no tube fits, the label has no
stock of its own and prints on the print's stock as before.

A label with a stock of its own is drawn and written on it wherever labels are printed one to a
page: the tape preview and its PNG and PDF (any `tze-…` or `hse-…` preset) and every `.lbx`,
whatever stock the download asks for. A sheet of die-cut labels still lays every label out on its
grid. Labels of one stock are listed together, the stocks in the order the design first uses them,
so one cassette is printed at a time. The build sheet's kit and Assembly pages gain a Stock column
(`Heat-shrink tube 17.7 mm (0.70 in), for 8 mm`), and say `the print's stock` with the reason where
none was picked; the labels CSV gains `label_stock`, `tube_mm` and `cover`.

`"cover": true` adds a clear heat-shrink cover: tube of the label's size, cut 5 mm longer than the
printed label at each end. It is kit material, not a part of the library: the kit lists it under
its label with its cut length, and the Assembly page lists it straight after the label it goes
over. The cut length is worked out from the label as it prints (its template, the part number and
revision); a label on no tape or tube is given the margin in words. In the editor the run's
**harness labels** fields have **label stock** (Sized from the cable, or a tape or tube), a line
saying what the label prints on, and **clear cover**.

A `stock` that is not the id of a tape or tube is ignored (the sheet says so beside the label);
one that is not an id at all, or a `cover` that is not `true`, is `invalid-labels`.

### Brother P-touch tape (TZe)

`preset=tze-<width>-<code>` is a Brother TZe laminated tape: widths 3.5, 6, 9, 12, 18, 24 and 36
mm, in white on black, black on white and black on clear (`tze-12-335`, `tze-12-231` and
`tze-12-131` are the 12 mm cassettes; the 12 mm values are confirmed against P-touch Editor
files, the other widths' codes and `.lbx` paper values follow Brother's pattern and are marked inferred
in the preset's `src`). Each is one label per page, the page being the label at true tape
size, in the tape's colour and ink colour (SVG, PNG, PDF); the length follows the text, or is
fixed by the template. A QR code is drawn only where its modules print at two dots (0.28 mm)
or more, else it is left out and the SVG says so (`data-qr-omitted`); on dark tape it is the
tape showing through an ink-coloured square, so it scans as a normal code.

What goes on the tape comes from a **label template**, data like the rest of the art: lines
with `{headline}`, `{details}`, `{pnrev}` (and `{line2}`, `{line3}`, `{designation}`, `{end}`,
`{pn}`, `{rev}`, `{design}`, `{label}`, `{revShort}`, `{friendly}`, `{platform}`) tokens, a font
family, size, weight and alignment per
line, the separator that joins the detail lines, and the length (`auto` or mm). Built in:
`wire-id` (the default), `harness-id` (the default for a harness label: part number and short
revision, then its lines) and `single-line`. A shop's own go in Settings › Documents › Drawing art
(JSON) under `labelTemplates`, or in a data pack's `drawing-art.json`; they layer like other art
(the hub's first), and a pack can name its own fonts. `template=` picks one for a download; Settings
sets the default. A line's `family` is written to the `.lbx` as a name (P-touch Editor uses the
fonts installed on the PC), and leads the font stack of the SVG/PNG/PDF (it shows only where the
renderer has it); with none set, the hub's branding typeface is used.

Three tokens exist so one label can stay on a harness across small changes:

| Token | Gives |
| --- | --- |
| `{revShort}` | the revision cut to its major and minor numbers behind a `v`: `V1.1.3` and `1.1.0-PT1` give `v1.1`, `1.0` gives `v1.0`. A revision with one number keeps it (`2`, `rev 3`, `Rev6` give `v2`, `v3`, `v6`; `4-PT1.1` gives `v4`). One with no number is kept as written (`B`). The working copy gives nothing |
| `{friendly}` | a harness label's short name; empty on a wire label |
| `{platform}` | the value of the design's `platform/…` tag in capitals (`platform/utp` gives `UTP`), the first such tag; empty when it has none ([design tags](design-tags.md)) |

A harness label on tape uses the template the download asks for (`template=`), else its own
`template`, else the hub's default, else `harness-id`.

```json
{ "labelTemplates": { "house": { "label": "House layout", "src": "shop standard",
  "family": "Example Sans", "length": 60, "align": "center",
  "lines": [ { "text": "{headline} → {line2}", "weight": "bold" }, { "text": "{pnrev}", "size": 6 } ] } } }
```

`labels.lbx` (or `format=lbx` on the labels document, `--format lbx` on the CLI) writes a P-touch Editor
file for each label: a zip of `label.xml` and `prop.xml` with `style:paper` from the tape and one text
object per template line, and a QR code object on light tape. Editor opens one label per file, so several
come as a zip of `.lbx` files (`page=` gives one file). `printer=pt-d610bt` writes the PT-D610BT (Editor's
printer id 31792); the default names no particular printer, and Settings › Documents sets it. The files are
deterministic: a fixed timestamp, no clock. A tape preset is required (`tze-12-335` when none is set).
Not verified against Brother's own files: the auto-length form, the QR object, and the paper values
of widths other than 12 mm; Editor re-reads the tape from the connected printer on opening.

The generated text can be overridden in the inspector, per segment and connector: a segment's
**run label** replaces `W<n>`, its **end A / end B text** replaces the generated lines of that
end (lines separated by `|`, at most 3 of 40 characters), a connector's **label** replaces its
id in capitals in the `at` / `to` lines, and a **core label** (one per conductor of the stock)
prints an extra marker at both ends of the run (`core` column of the CSV). Cores nobody
named get no marker; with nothing entered the labels are exactly the generated ones.

Per-run label text typed in the inspector is not built yet (cs-5k1.20 stays open for it).

## Continuity tester export and test parameters

The continuity spec derives every connection that must read continuous and every pair that
must read open. `continuity.json` is that spec as data, with no tester's dialect in it:

```jsonc
{
  "format": "wirehub.continuity", "version": 1,
  "design": { "id": "de9-crossover", "label": "…", "productRef": "…" },
  "parameters": { "continuityOhmsMax": 5, "isolationVolts": 100, "isolationMinMohm": 10, "isolationSeconds": 1 },
  "points":      [{ "id": "j1.3", "instance": "j1", "terminal": "3", "label": "3", "end": "a", "signal": "…", "net": "net-3" }],
  "nets":        [{ "net": "net-3", "signal": "…", "points": ["j1.3", "j2.2"] }],   // the net-to-pin pairs
  "connections": [{ "id": "…", "kind": "path", "from": "j1.1", "to": "j2.1", "expect": "resistance", "ohms": 150, "through": "r1 (150 Ω)" }],
  "isolation":   [{ "id": "…", "a": "j1.1", "b": "j1.3", "end": "a", "rule": "signal vs ground", "netA": "…", "netB": "…" }],
  "opens":       [{ "id": "…", "kind": "unused-pin", "point": "j1.7 (7)", "why": "…" }]
}
```

Point ids are `<instance>.<terminal>`; only connector pins (and the pins of a connector a board
carries) are test points. `expect` on a connection is one of `continuity` (reads at or below
`continuityOhmsMax`), `resistance` (reads about `ohms`), `open-dc` (connected through a
capacitor or active silicon: a DC meter reads open), `conditional` (depends on a fitted build
option) or `unverified` (no reading is claimed). `kind: "commoned"` is a pair that is one net
on purpose.

`continuity.csv` is one flat table, `type, id, net, signal, from, to, expect, limit, unit,
test_volts, duration_s, note`, where `type` is:

- `net-pin`: `from` is on net `net`;
- `continuity`: `from` and `to` are connected; `expect` as above; `limit` is the threshold
  (`continuity`) or the resistance (`resistance`), in ohms;
- `isolation`: `from` and `to` must read at or above `limit` megohms at `test_volts`, held
  `duration_s` seconds;
- `hipot`, only when a hipot voltage is set: the withstand test applied between every pair
  of isolated nets (`from` is `*`); leakage above `limit` microamps fails;
- `open`: a deliberate open at `from`.

### Test parameters

| Parameter | Default | |
| --- | --- | --- |
| `continuityOhmsMax` | 5 Ω | a continuity reading at or below this passes |
| `isolationVolts` | 100 V DC | applied between nets that must be isolated |
| `isolationMinMohm` | 10 MΩ | an isolation reading at or above this passes |
| `isolationSeconds` | 1 s | how long the isolation voltage is held |
| `hipotVolts`, `hipotSeconds`, `hipotMaxMicroamps` | none | an optional withstand step |

Three layers, the later one wins: the base's defaults; the organisation's, set on the
Settings page under **Testing** (kept in `data/settings/engineering.json`, so it travels with
the catalog) or in the environment as
`WIREHUB_TEST_DEFAULTS='{"isolationVolts":250,"hipotVolts":1500,"hipotSeconds":2}'` (a bad
value stops the server at start with one line; a parameter the variable sets wins over the
page and shows there as "set by the server"); the design's own, edited on the
Continuity spec tab and saved in the drawing sidecar (`test` in `data/drawings/<id>.json`).
They are printed on the continuity spec (and the threshold is quoted in its expected
readings and on the build sheet's Test page) and carried in the exports. They are settings,
not facts of the cable, which is why they are not in the design.

### Tester-specific formats are module exporters

The base never writes a tester's own dialect. A module adds one through the existing exporter
extension point, asking the host for the neutral data:

```ts
exporters: [{
  id: 'acme-tester',
  label: 'ACME tester',
  source: 'continuity',            // the host derives the continuity data and passes it in
  render: (design, db, options) => {
    const data = options?.['continuity'] as ContinuityData;   // type: @wirehub/modules (MIT)
    return { mimeType: 'text/plain', fileName: `${design.id}.acme`, body: toAcme(data) };
  },
}]
```

The data comes with the design's test parameters already resolved, in the Documents toolbar
(as a download button) and at `GET /api/modules/<module>/_export/<exporter>?design=<id>`.
`ContinuityData` is declared in `@wirehub/modules`, so a module needs nothing but the module
API (`MODULE-EXCEPTION.md`). `modules/example` has a working one (`tester-netlist`).

## Without a browser

### API

A token (or a session) may GET these; they render the working copy, or a saved revision from
the definitions and drawing details frozen when it was saved (`rev=<n>` or `rev=latest`). A
revision saved before drawing details were frozen prints today's and answers
`X-WireHub-Drawing-Details: live` (`docs/document-manifest.md`).

```
GET /api/designs/:id/documents/:kind?format=…&rev=…&paper=<paper>&titleBlock=<layout>&variation=…&page=…&copies=…&preset=…&qr=1
GET /api/designs/:id/exports/:format?rev=…
GET /api/exports                       the lists below
```

Documents and the formats each comes in (default first):

| `:kind` | formats |
| --- | --- |
| `schematic` | `svg`, `pdf` |
| `build-sheet` | `html`, `svg`, `pdf`, `csv` (the wire list) |
| `bom` | `html`, `svg`, `pdf`, `csv` |
| `test-spec` | `html`, `svg`, `pdf`, `csv` (the continuity export) |
| `drawing` | `svg`, `html`, `pdf` |
| `labels` | `svg` (the label sheet), `pdf`, `csv`, `png` (one label; `page=`), `lbx` (P-touch Editor; a zip, or one file with `page=`) |
| `formboard` | `svg` (the overview, or one tile with `page=`), `html`, `pdf` (overview then every tile) |

A wire stock's spec sheet (the Library's Spec tab) has its own route:
`GET /api/definitions/wires/:id/wire-spec?format=html|svg|pdf&paper=A4|letter&titleBlock=<layout>`, named
`WSS_<document number>`. Its `html` is the browser's sheet byte for byte; its `pdf` is that
sheet printed by the browser PDF engine when one is configured (below). Otherwise `svg` and
`pdf` set the same sheet's text (facts, colour and signal map, notes) as plain pages, without
the cross-section figure.

The cable cutaway (the illustration at the top of the drawing sheet) comes on its own too, to use in
other documents: **Art** on a wire stock's Spec tab, and on a design's **Documents → Drawing** (one
set per stock the design is cut from), or

- `GET /api/definitions/wires/:id/cutaway?format=svg|png|pdf&callouts=0&style=art|drawn&scale=…|dpi=…`, a stock's;
- `GET /api/designs/:id/cutaway?segment=…&rev=…&format=…&callouts=0&scale=…|dpi=…`, the one the design's
  drawing prints: its trunk (or `segment`'s stock), from a saved revision's definitions with `rev`,
  in the drawing's own cutaway style unless `style` says otherwise.

`svg` (the default) has its text turned into outlines, so it looks the same in any program with no font
installed, the hub's typeface and a jacket marking's own face included; it is sized in points. `png` has
a transparent background at `scale` pixels per point (default 4, about 2100 px across) or `dpi`. `pdf`
is one page the size of the picture, rasterised at `dpi` (default 600). `callouts=0` leaves off the
labelled leaders and crops to the picture; supplied artwork is sent as it is. Files are named
`<part number>-cutaway[-bare].<ext>`. Read access, as the spec sheet; MCP: `generate_cutaway`.

The drawn cutaway is made from the stock's construction: the jacket's angled cut with its wall, each
overall screen or wrap stepped out of it (an overall foil as a thin metallic sleeve, called out as the
layer it is: it is never shown as a ground, landing or wire-table row), the bundle's cut face with every
core at its lay position as the lay order reads looking into its `viewedFrom` end, and one core leaving
the face from its own position (red when it lies on the near side, else the one nearest 10:30), stepped
down to its conductor.

`:format` of an export is one of the ids in the table at the top. A rendered sheet is sent
with `Content-Disposition` and a sandboxing `Content-Security-Policy`.

- **`html`** is the browser's own render, byte for byte (the same functions); the working
  copy's state is UNRELEASED when the studio keeps saved revisions, exactly as on screen, and
  the hub's branding (Settings) is on the sheets as the browser draws it.
- **One frame for every sheet.** The build sheet, BOM, continuity spec, drawing, formboard,
  label sheet and schematic carry the same border, title block (organisation, title, part
  number, revision, state, paper, drawn and checked, date, sheet n of m) and a small state
  stamp in the corner for a state that is not released (`UNRELEASED`, `UNAPPROVED`, `DRAFT`),
  in IBM Plex Sans and Mono with 0.5 pt hairlines (`packages/docs/src/frame/`). The drawing
  also carries a revision table (the saved revisions, oldest first). `?paper=` is honoured by
  every sheet: `A4`, `A3`, `A2`, `A1`, `A0`, `letter`, `legal`, `tabloid`, `ansi-c`, `ansi-d`,
  `ansi-e`; the drawing and the formboard turn the page landscape, and the label sheet, whose
  stock comes in two grids, takes A4 for the ISO sizes and Letter for the ANSI ones. The
  title-block layout is data: an ISO 7200 block at the bottom right, or an ANSI full-width
  block. **Where it is set:** Settings > Documents, "Paper" and "Title block" (stored with the
  branding; the title block follows the paper by default: ISO for the A sizes, ANSI for the
  North American ones). A design's own sheet options (the Documents view's Paper menu) win
  over the hub's setting, and `?paper=` over both.
- **Another title block for one sheet.** `?titleBlock=studio|ansi|iso` draws this render's frame
  in that layout over the hub's setting (the studio block switch and the standard); `default`
  or leaving it out is the hub's setting, and anything else is refused with 400. Nothing is
  saved. The answer says it is a preview (`X-WireHub-Preview: title-block=<layout>`,
  `Cache-Control: no-store`). A saved revision asked this way is rendered fresh: the stored
  render of the release (`docs/document-manifest.md`) is neither served for it nor replaced by
  it. In the studio, the same choice is the "Title block" menu on the Documents view and the
  wire spec sheet: it re-renders the preview, and Print and the label downloads use it; the
  browser remembers the last choice, the hub does not.
- **`formboard`** is the cable laid flat at true length with pegs, connectors and label
  positions, at 1:1 or `?scale=` (`0.5` or `1:2`) and tiled across `?paper=` pages with
  registration marks (`specs/formboard.md`).
- **`pdf` of the build sheet, BOM, continuity spec, drawing sheet and a wire stock's spec
  sheet, with a browser PDF engine** (`WIREHUB_PDF_ENGINE_URL`; the compose profile `pdf`,
  `docs/self-hosting.md` "Printed PDFs") is the `html` sheet printed by Chromium, exactly as a
  browser's Print → Save as PDF prints it: the sheet's own `@page` size and margins (`paper=`),
  the figures, the frame on every page with its state stamp, the hub's branding, selectable
  text. The sheet is sent with its images and fonts inline, set in the IBM Plex faces the
  sheets embed, so the file is the same whichever machine runs the engine. Code is `apps/studio/server/render/browser-pdf.ts`.
  When the hub set its own typeface (Settings, Branding; `docs/modules.md`) that font travels inline as
  well and is first in the stacks, so the PDF is set in it.
- **Without an engine** (or when it fails), those PDFs are the headless ones below, and the
  response says so: `X-WireHub-PDF-Fallback` gives the reason and the `render` command prints
  it as a note. Every PDF carries `X-WireHub-PDF-Renderer`: `browser`, `text-layout`, `raster`
  or `vector`.
- **`svg` and `pdf` of the schematic, the drawing sheet, the label sheet and the formboard** are the
  drawings themselves, inside the frame. **With an engine** the PDF of the schematic, the drawing
  sheet and the label sheet is that SVG printed by Chromium: vector, text selectable, renderer
  `browser`. **Without one** it is a rasterised page (SVG through `@resvg/resvg-js`, which
  the Library's 3D board textures already use, with the Liberation Sans faces in
  `packages/docs/fonts` and no system fonts, so it does not depend on the machine) and says so
  in `X-WireHub-PDF-Fallback`. The formboard's is always vector, so a 1:1 tile prints crisp. A hub's own typeface (Settings, Branding) is used by the drawing's raster PDF (a TrueType or
  OpenType file) and embedded as a subset in the formboard's vector PDF (TrueType outlines: `.ttf`, or an
  `.otf` that has them); a CFF `.otf` or a WOFF2 keeps the Liberation Sans on those two.
- **`svg` (and, without an engine, `pdf`) of the build sheet, BOM and continuity spec** are a
  plain page layout of the sheet's text (tables and notes, no figures): laying out the HTML
  sheets needs a browser engine, which the WireHub image does not ship. The PDF is written by
  `apps/studio/server/render/pdf.ts` with no dependency, in Helvetica; characters outside
  Latin-1 are transliterated (`Ω` as `ohm`).
- Board artwork on the headless schematic, build sheet and BOM comes from the hub's artwork
  store — on the database backend that includes uploaded artwork — over the catalog's own
  tree, and a saved revision draws the artwork it was saved with (as the browser does). The
  BOM carries the numbering scheme's proposals for unnumbered parts.

### Released revisions: content hashes and the document manifest

A saved revision's document or export asked for with nothing but `rev` (and `format` for a
document) is rendered once and then served as stored, so its bytes never move under the
revision: the response carries `ETag: "sha256:<hex>"`, `X-WireHub-Content-SHA256`,
`X-WireHub-Render-Key` and the stored `X-WireHub-PDF-*` headers, and `If-None-Match` answers 304.
A revision's sheets are dated with its release date (the approval's, else when it was saved) and
carry no part-number proposals.

```
GET /api/designs/:id/versions/:rev/documents      :rev = a number, latest or released
```

lists every document (each kind in each format, but `csv` and the label `png`/`lbx`) and every
export above of a locked revision, with its URL, size, media type and SHA-256, plus a
`packageHash` over them all: what an ERP or document control system checks before it downloads
anything. Details, the render key and where renders are kept: `docs/document-manifest.md`.

### Command line

```bash
pnpm --filter studio render de9-crossover bom --format csv
pnpm --filter studio render de9-crossover build-sheet --format pdf --rev latest --out ./out
pnpm --filter studio render de9-crossover all --out ./out         # every document, default format and PDF
pnpm --filter studio render de9-crossover continuity.json --out -  # to stdout
pnpm --filter studio render dc-2core-24awg wire-spec --format pdf  # a wire stock's spec sheet (<design> is the stock id)
```

`<what>` is a document kind, an export id, or `all`; options are `--format`, `--rev`, `--out`
(a directory, or `-` for stdout), `--paper`, `--variation`, `--page`, `--copies`. By
default it renders from the catalog this checkout (or `WIREHUB_BACKEND`) points at; with
`WIREHUB_API_URL` and `WIREHUB_API_TOKEN` set (as for `studio-api`) it asks the studio over
HTTP, so it works from any machine with a token. Run locally, it prints the HTML sheets
through a browser PDF engine when one is named (`WIREHUB_PDF_ENGINE_URL`, or Settings > Integrations) (for example a Gotenberg
started with `docker run --rm -p 127.0.0.1:3000:3000 gotenberg/gotenberg:8.37.0-chromium`, and
`WIREHUB_PDF_ENGINE_URL=http://127.0.0.1:3000`); over HTTP the studio's own setting applies.
A PDF that fell back to the headless one is reported as a `note:` line. Not built: the wire stock's spec sheet
(`/api/definitions/wires/:id/wire-spec`) is still browser-only.

### Label stock for one print

Open a cable’s **Documents → Wire labels** to preview its wire markers. Choose a
stock and whether to include QR codes for this print; **Hub default** follows
Settings → Documents. These choices apply to the preview, Print, label SVG and
P-touch downloads without changing the design or saved hub defaults. Stocks are
grouped by sheet or printer family, with Brother TZe tapes grouped by width.
Print includes every label page at the stock’s actual dimensions. The SVG download
contains the first page; P-touch downloads include the label files for the run.

When QR codes cannot fit a tape’s printable width, the preview says so. P-touch
files also omit QR codes on light ink over dark tape to avoid printing an inverted
code; choose dark ink on light tape for P-touch QR labels. Any export omissions
are reported with the download.

`continuity.json` and `continuity.csv` also carry the board trace when a placed board has native nets:
`boardTrace.paths` (each probe pair reached across board nets, hop by hop; a `kind` of `active` is a
declared passage through silicon, never copper) and `boardTrace.findings` (what the trace could not
claim). In the CSV they are `board-path` and `board-finding` rows.
