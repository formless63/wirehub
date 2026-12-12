# Change orders and deviations

Light change control for a small shop: one record says *what changes, why, who agreed, and what
happens to the stock*, and releasing it releases every revision it names together. Design:
`specs/change-orders.md`.

## A change order

A numbered record (`CO-00001`) with a title, a reason, named reviewers and its **affected items**:
designs and library records, each moving **from** a released revision **to** a saved one (a marked
working target such as `Rev 3-PT1`, or a plain save). The number is the numbering scheme's proposal
for the kind `change-order` when the scheme numbers it (add `change-order` / `deviation` to a
prefix scheme's `prefixes`, or a value's `kinds` in a declarative one), else `CO-00001`, `DEV-00001`.

| Status | What happens |
| --- | --- |
| Draft | title, reason, reviewers, items, from/to revisions and dispositions are edited |
| In review | submitted: every item has a saved to-revision; what each holds is recorded |
| Approved | every named reviewer approved (none named: one approver) |
| Released | every to-revision released, in one change set |
| Rejected / Cancelled | a rejection needs a comment; Reopen takes a rejected one back to Draft |

**Withdraw** takes an order in review (or approved, not released) back to Draft; approvals so far
no longer count.

**Start change** on a record (its History tab in the Library, or *Versions and changes › Changes* on a
design) opens a draft with that record: from its released revision to its newest saved one.

### Review

The release-approval rules of Settings › Engineering apply: the reviewer's role must be an approver
role (owners; editors too when allowed), and whoever submitted does not approve their own unless
*Whoever submits may also approve* is on (or the hub runs without sign-in). With named reviewers,
only they review. Reviewers are picked from the hub's members (`GET /api/people/directory`: name,
email and role of everyone with access, for any member); a hub without sign-in has no member list,
so they are typed as `Name <email>`. The order's **Thread** keeps every step with who, when and the comment, and
takes comments.

### Impact

Each item row shows where its from-revision is used — released parents that pin it, saved design
versions built with it, working copies that place it — and its stock: lots on hand and reserved
(a library part's lots are kept per item, not per revision), open builds that use it and batches
built of it. A **disposition** says what happens to that stock: *use as is*, *rework*, *scrap*,
or *no stock affected*. `GET /api/changes/:number/impact` answers the same.

### Check the proposed build

Under **Items**, use the links for each design.

- **Compare** shows the previous and proposed saved versions when both are selected.
  Check changed parts, cut lengths, connections, meter checks, limits and drawing details.
  Nested parts and tests appear when both versions resolve every placement to a released
  revision with frozen definitions. Otherwise the comparison flags its limited scope.
- Open the proposed revision and select **Inputs** to check changed records, missing
  lengths, conflicting meter evidence and unavailable outputs. These notes help you
  review the build without adding another approval step.
- **Affected units** opens the test queue for the previous revision. Without a previous
  revision it shows units across the design. Use the results to decide what needs retesting.
- **Package** downloads the proposed revision's ZIP. After release it returns the issued
  files when archived. **Regenerated sheets** opens individual build instructions,
  cuts, tests and labels using the current renderer.

### Release

**Release N revisions** runs each revision's own release step (the same checks as Release on its
page) in one unit of work: library records first, then designs, a placed design before the design
that places it, then assemblies and custom items, a child item before the assembly that lists it. If any is refused, nothing is released. Unresolved errors a design version was
saved with are listed and need *Release anyway*, as on a version. A to-revision whose content
changed since the order was submitted is refused (withdraw and submit again). Each release records
the order (`release.changeOrder`) and the comment `CO-00001: <title>`; the history shows one entry,
`Release CO-00001: <title>`. With release approvals on, an approved order stands for each
revision's own approval. The printed release stamp names the order. A direct release still
counts after approvals are turned on.

Release checks the order version and each affected revision. If withdrawal wins the race,
release returns a conflict and the revisions stay unchanged. PostgreSQL commits the order,
its event and the revisions together. The single-writer file backend prepares replacements
before recording the commit in `.changes/release.pending`. On restart or the next request,
it verifies each file by hash and finishes any outstanding renames before allowing edits.
Keep the journal and staged files together if recovering an interrupted write. A missing
or altered file stops recovery so an operator can restore the matching backup.

Releasing a revision makes the earlier released ones **superseded** (as any release does). The
record's Changes section says *Rev 2 superseded by CO-00002*; superseded revisions stay readable.

After release the order's **Adopt** section lists the designs still placing an older revision of a
board, a hardware part or a placed design, with **Adopt** per design and **Adopt in all** (the
existing adopt step, `docs/revisions.md`). A connector or other library record needs no adopt:
working copies use the record as it is now.

### Require a change order

Settings › Engineering › *Require a change order to release* (off by default). When on, Release
and Approve on a version or revision answer 409 and point to a change order.

## A deviation

A permission to build or ship something that differs from a released revision, for a limited
scope: one item revision, **what deviates** (its title) and why (its reason), a **scope** (quantity, inventory batches by id or code,
serials, or until a date), an approver and an **expiry**. Submit, approve (the same rules), and it
is **Active** until its expiry or its scope's date; then *Expired*. It never changes a revision. It
is listed on the record's Changes section and shown as a chip on the inventory batches it covers.

## Home and notifications

Home's first groups: **Waiting for you** (orders and deviations to review, versions and revisions
submitted for release approval that you may approve) and **Your open changes**.

My account › **Notifications**: also send these to you by email (when the hub has SMTP set up,
Settings › Sign-in) or to a personal URL (an ntfy topic, a JSON or Slack-style webhook; private
addresses only when the hub allows webhooks to them, `WIREHUB_WEBHOOK_ALLOW_PRIVATE`). Reviewers
hear of a submission; the person who started an order hears of approval, rejection and release.

Webhook events (`docs/webhooks.md`): `change.submitted`, `change.approved`, `change.rejected`,
`change.released`, `deviation.approved` (subject kind `change`, its number).

## Storage

Change orders and deviations are their own rows on Postgres (`studio.change_record`,
`change_item`, `change_event`, migration 0043), not catalog documents: no change set, export or
git mirror carries them, and they are not part of a catalog backup's export (the database backup
holds them). The file backend keeps them in `<data>/.changes/state.json`.

## API

| Route | |
| --- | --- |
| `GET /api/changes?kind=&status=&record=` | summaries; with `record=` each one's labels for that record |
| `POST /api/changes` | `{ kind: order\|deviation, title?, reason?, items?: [{ record, fromRev?, toRev? }], reviewers?: [{ name, email? }], scope?, expires? }` |
| `GET /api/changes/inbox` | `{ waiting, versions, open }` for the person asking |
| `GET /api/changes/:number` | one, with labels, reviews, the thread and what the person may do (`can`); ETag |
| `PUT /api/changes/:number` | a draft's fields (If-Match) |
| `POST /api/changes/:number/submit\|approve\|reject\|withdraw\|reopen\|cancel\|comment\|release` | `{ comment?, acknowledge? }` (If-Match) |
| `GET /api/changes/:number/impact` | where used, stock, open builds, batches and the adopt address per item |

`record` is `design:<id>` or `definition:<kind>:<id>`. Revisions are the integer revisions of the
version and revision routes; answers carry their labels.
