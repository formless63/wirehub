# Products, variants, the lineup and routes

A design documents one cable. A shop **sells products**: a family of builds that differ in length,
colour or an option, each documented by a design, each with its own number. WireHub keeps those
families as data, checks them against the designs and the numbering scheme, and lists them as a
**lineup** a catalog, a web shop or an ERP can read. Every part and design may also say how it is
**sourced** — made in house, by a contract manufacturer, or bought in.

The engine is in the base (`@wirehub/model` `products.ts`); the products themselves are data
(`products.json`, edited in the app, or shipped by a pack).

The cable list shows each design's family and variant in the Product column. An open cable's
header links those memberships to the family pages. Both the cable list and Quick open search
family names, declared aliases, variant names and ids, and family and variant part numbers.
Membership comes from the variant's design reference; matching a part number alone does not
make a design part of a family.

## Product families

```json
{
  "id": "dc-leads", "label": "DC leads", "partNumber": "CBL-00090-XX",
  "aliases": ["Power leads", "CBL-00012"],
  "options": [{ "id": "colour", "label": "Colour", "values": [{ "id": "black", "label": "Black" }, { "id": "red", "label": "Red" }] }],
  "variants": [
    { "id": "led", "label": "LED lead", "design": "dc-led-lead", "partNumber": "CBL-00090-01", "options": { "colour": "black" } },
    { "id": "pigtail-300", "design": "dc-pigtail-lead", "partNumber": "CBL-00090-02", "lengthMm": 300, "options": { "colour": "red" } }
  ],
  "src": "synthetic example"
}
```

- `partNumber`: the family's number — one number, or a **family pattern** whose `X`s the
  variants fill (`CBL-00090-XX` → `CBL-00090-01`), the same notation as a drawing's length family.
- `aliases`: the names and numbers the product is also known by (an old number, a marketing name,
  a family merged into this one). Search and the lineup carry them.
- `options`: the axes the builds differ on besides length; a variant names a value per axis.
- `variants`: each a build, documented by one `design`, with its own `partNumber`, its
  `lengthMm` (the design's trunk length otherwise), its option values, a `lifecycle` (Draft, Released, Superseded, Obsolete; an old `status` reads the same) and a `note`.
- `lifecycle` (an old `status` reads the same), `tags`, `description`, and the licence and provenance fields like any record.

### Checks

`productIssues(products, { designs, scheme, released })` — run by the API on every save and shown
on the product pages. A save refuses only ambiguous ids (`product-duplicate`, `product-bad-id`,
`product-variant-duplicate`); every other finding, errors included, is saved with the families
(`docs/saving-and-findings.md`):

| Code | Severity | |
| --- | --- | --- |
| `product-duplicate`, `product-bad-id`, `product-no-label`, `product-variant-duplicate` | error | ids |
| `product-variant-design` | error | a variant names a design that does not exist |
| `product-option-unknown` | error | a variant sets an axis or a value the family does not declare |
| `product-variants-ambiguous` | warning | two variants of one family have the same design or assembly, length and options |
| `product-design-shared`, `product-assembly-shared` | warning | one design or assembly is a variant of two families |
| `product-variant-pn` | warning | a variant's number is outside its family's pattern |
| `product-pn-format` | warning | the numbering scheme objects to a number |
| `product-variant-unreleased` | warning | a sold (active) variant's design has no released revision (`isReleased`: released with Release, or approved when approvals are on) |

`validateDb` runs the structural checks on `Db.products` too.

### Part numbers

Product and variant numbers are part numbers like any other: they count as taken for every
suggestion (`knownPartNumbers`), and the Part numbers page reports a number used twice. A variant
numbered like its own design's `productRef` is the same thing, not a duplicate. **Next number** on
a family asks the scheme for its next variant (`suggestVariantNumber`, the scheme's `variantOf`): a
declarative scheme with a variant segment proposes the next free variant of the family's number.
Nothing is written until a person accepts it.

## Merge and split

- **Merge** (`mergeProducts`): families once sold separately become one. The variants move into the
  target (ids made unique), option axes join, and each merged family's id, name, number and aliases
  become aliases of the target; the merged families are removed.
- **Split** (`splitProduct`): variants that should be sold on their own become a new family, with the
  option axes they use. At least one variant stays behind.

Both are one change set and raise `product.changed` for every family they touch.

## The lineup

`lineupRows(products, { designs, released, costs })` lists every variant of every family as a row:
family, variant, number, design, status, route and maker, length, option values (by label), the
design's **released revision** and its label (`releasedRev`, `releasedLabel`), its **cost roll-up**
for one cable (the BOM's at planning prices: dated offers first, then the parts' prices, and the
labour, `docs/interop.md`) with its
currency, and the family's aliases. The cost is that of the released revision's content: its design
and the definitions frozen with it, as its BOM document prints it. A design with no released
revision is costed from its working copy, and the row says so (`costBasis: 'working'`; the page
shows it faint). The CSV carries the label as `released_label`, then what builds the variant: `item_type` (`design` or `assembly`) and `item` (its id). Retired
variants are left out unless asked for. `lineupCsv` writes it as CSV (one column per option axis).

## Routes: make, contract, buy

Any library record (`RecordMeta`) and any design may carry:

- `route`: `make` (in house), `contract` (a contract manufacturer builds it) or `buy` (bought in finished);
- `maker`: who builds it, for `contract`;
- `suppliers`: `[{ supplier, number?, note? }]`, who sells it, for `buy` (a component's existing
  `suppliers`, or its `manufacturer` and `mpn`, count too).

`validateDb` and `validateDesign` warn about a `buy` record with no supplier
(`route-buy-no-supplier`) and a `contract` one with no maker (`route-contract-no-maker`); a route
that is not one of the three is an error (`invalid-route`). Declarative validation rules can select
by it too (`docs/validation-rules.md`). The cable list shows a `MAKE` / `CM` / `BUY` badge, the
Library a flag, and the lineup a column. The editor's Notes tab sets a design's route; each part
editor has a Sourcing section.

## Cables and sub-assemblies

A design's optional `kind` says what it documents:

- `cable` (the default when `kind` is absent): a finished cable;
- `subassembly`: a partial build, such as stock cut and stripped to length or one half of a cable.
  It is always finished into a cable and never sold on its own.

Any other value is an error (`invalid-kind`). The field is part of the design, so every saved
version carries it: `GET /api/designs/:id/versions/:rev` returns it as `design.kind`. A receiver
should read an absent `kind` as `cable`. The editor's Notes tab sets it. The Designs list marks a
sub-assembly `SUB` and filters by **Kind** (`?kind=subassembly`). Validation rules read it as
`design.kind`.

## In the app

Use **Products → Families** to find a family by name, alias, part number or design. Select
a row for its checks, or open the product name to see every build. **Lineup** searches
across families. Combine words such as `power black` to match an alias and an option,
then filter by release state. **Include retired** brings older variants into the list.

### From a variant to the bench

Select the release label to see the design's saved documents. **Working** means there is
no released revision. The design name always opens its working copy. For a generic
assembly, the name opens its structure and the release label opens its revisions.

For a design, choose **Open…** on the variant row.

- **Plan build** opens the stock check for one unit of the selected variant. Check the
  quantity and the version before reserving. Opening the plan makes no reservation.
- **Documents** and **Package** belong to the design revision. A variant's catalog length
  does not rewrite an issued drawing. The package is available for a saved revision.
- **Design tests** shows units across variants of that design. **Variant units** narrows
  the queue to the product and variant. Both use the displayed revision when released.
- **Working copy**, **Compare versions** and **History** let you check or adjust the
  design. Saving the working copy does not create a numbered version.

### Edit or export several variants

Choose **Add a variant…** to pick a design or assembly, **Suggest** a number and select
options. Under **Edit product…**, use **Copy variant** to reuse a build with a fresh
identity and blank number. Adjust lengths, names or options before saving the family.
**Merge or split products** holds the regrouping actions.

Check individual rows, Shift-click a range in display order or use **Select shown**.
The CSV includes all selected rows, even those outside the current filter. The toolbar
counts hidden selections. **Clear selection** to export just the visible matches.
With **Integration details** enabled in your account, **Full JSON** downloads the
entire lineup for the selected retirement setting.

## The API

| Route | |
| --- | --- |
| `GET /api/products` | the families (with `origin`: `local` / `pack`), their issues, the ETag |
| `PUT /api/products` | `{ products: [...] }`: this hub's own families (If-Match); refused (422) with errors |
| `GET /api/products/:id` | one family, its variants as lineup rows, its issues |
| `POST /api/products/:id/merge` | `{ from: [ids] }` |
| `POST /api/products/:id/split` | `{ variants: [ids], id, label, partNumber? }` |
| `GET /api/products/:id/next-number` | the scheme's proposal for the family's next variant |
| `GET /api/lineup`, `GET /api/lineup.csv` | the lineup (`?retired=1` includes retired variants) |

The families are the catalog document `data/products.json`, written through the unit of work on
both backends. Every change raises the **`product.changed`** webhook (`docs/webhooks.md`), whose
payload links the family and the lineup.

## What a private pack supplies

Only data: its product families, their numbers and aliases, its routes and makers on its own records.
