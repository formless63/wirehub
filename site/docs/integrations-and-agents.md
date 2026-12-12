---
title: Integrations
summary: Keep a business system in step with the hub.
---

# Integrations

WireHub is the engineering record. Selling prices, store content, purchasing and accounting live in another system. That system **subscribes** to events, **pulls** what it needs with a read token, and writes back only what belongs to it.

## Pair a business system {#pair-a-business-system}

Keep an ERP, shop or spreadsheet robot in step with released items.

**When to use it.** Another system needs to know what is released, its structure and its documents.

**Steps**

1. Make a token for a person whose role fits: a viewer for a system that only reads, an editor for one that writes back. **API tokens** (Account menu); leave the scopes empty for read only. Note the expiry (at most 90 days) and renew before it.
2. **Settings › Webhooks & alerts**, **Add a webhook…**: the receiver URL and these events, make the signing secret and paste it into the other system, then **Send a test**.

   | Event | The other system should |
   | --- | --- |
   | `version.released` | fetch the item, its structure and its documents at `subject.rev` |
   | `structure.changed` | update its BOM; `fetch.compare` lists the differences |
   | `item.released`, `item.superseded`, `item.obsolete` | offer, keep or stop the item; `summary.supersededBy` names the successor |
   | `change.released` | see what moved together and why |
   | `part-number.assigned` | re-key the record |

3. On each event, verify the signature (`X-WireHub-Signature`, HMAC-SHA256 over `<t>.<raw body>`, reject a `t` more than five minutes off), note the event `id`, answer 2xx within 10 seconds.
4. Pull with the token, starting from the event's `fetch` links, under the stable prefix `/api/v1`:
   - the item: `GET /api/v1/items/<type>/<id>`
   - its structure: `GET /api/v1/structure/<type>/<id>?rev=<rev>&levels=all` (add `&format=csv`), and `…/compare?a=&b=` for changes
   - its documents: `GET /api/v1/designs/<id>/versions/<rev>/documents`, which lists every document with its URL and SHA-256 and a `packageHash`; keep the hash and download only what changed
5. To catch up after downtime or to start, page the lists: `GET /api/v1/items?lifecycle=released&limit=200`, and `GET /api/v1/search?q=` to find one item by part number, maker or customer number.
6. To write back (an ERP number as a customer number, a status attribute), give the token `catalog:write` and send `If-Match` with the ETag you read on every `PUT` and `DELETE`.

**Idempotent retries**

- Treat the **event id** as the delivery's idempotency key: a redelivery carries the same one.
- Send an **`Idempotency-Key`** (a UUID per intended action) on every `POST`. Retrying with the same key and body within 24 hours returns the first answer again (`Idempotent-Replayed: true`) instead of creating a second item, revision, release, change order, import or batch. The same key with a different body, or a retry while the first is still running, answers 409. Keys belong to the token that sent them. Postgres hubs keep them; a file-backed hub ignores the header.
- `POST /api/v1/batch` writes several records as one all-or-nothing change set. `?dryRun=1` previews a write on the routes that support it.

**What the system checks**

- Within `v1` a change only adds fields, routes and events; a breaking change goes to `/api/v2`, and `v1` keeps answering for at least 12 months after. Read answers tolerantly.
- Failed deliveries (network errors, timeouts, 408, 425, 429, 5xx) are retried after 30 s, 2 min, 10 min, 1 h and 6 h; any other answer fails at once. **Redeliver** in the delivery log sends the same event again.
- A webhook may not target single-label host names, localhost or link-local addresses; private and tailnet addresses only when an owner allows local-network receivers. Nothing is ever sent unsigned.
- Key your records by `subject.uuid` (unchanged by a rename), or by `type/id` and follow `design.saved` with `summary.action: "renamed"`.
- Requests are rate-limited per token: back off on 429 using `retry-after`.

**What happens to other records.** The hub changes nothing on its own because another system acted; a write-back is an ordinary save in History, attributed to the token's person.

**Related.** [Settings tour](../administration/#settings-tour). Reference: [Pairing a business system](../reference/integration/), [Webhooks](../reference/webhooks/); the full route list is under **Help › API reference** (`GET /api/v1/openapi.json`).

## Agents through MCP {#agents-through-mcp}

Let an AI agent read the library and prepare work, with limits a person controls.

**When to use it.** You want an agent (Claude Code or another MCP client) to find parts, draft designs, run tool stages or prepare a CAD publish.

**Steps**

1. Enable **Integration details** in **My account** and open **API tokens** (Account menu). For a bounded job tick **Draft work**, set a **Write budget** and a short **Expires after** (1 or 8 hours). For an agent that runs tools tick **Tool runs**, alone or with draft work. **Create token**; the secret is shown once with a command to copy.
2. Point the client at `https://<your hub>/api/mcp` with the header `Authorization: Bearer <token>`. For Claude Code: `claude mcp add --transport http wirehub https://<your hub>/api/mcp --header "Authorization: Bearer <token>"`.
3. The agent calls `whoami` first: the person it acts as, role, scopes and remaining budget.
4. It reads (`list_designs`, `search_library`, `get_design`, `get_library_item`, `list_items`, `get_structure`, `compare_structure`, `list_changes`, `get_change`), checks (`validate_design`), renders (`generate_document`, `generate_wire_spec`, `generate_cutaway`), writes (`create_design`, `update_design`, `save_library_item`, `apply_batch`), runs tools (`run_tool`, `get_tool_outputs`, `list_jobs`, `get_job`, `cancel_job`), explores combinations (`explore`, `explore_pick`) and publishes CAD (`publish_cad`).
5. **Dry runs.** Every write tool takes `dryRun: true` and returns the would-be change set (per record before and after, a patch, a line diff). Nothing is written and no budget is spent. Agents should preview first.
6. **Review.** Every committed write is a change set in **History**, attributed to the token's person. All of one token's change sets form a **token checkpoint** (**History › Who**): you review them together and undo them together in one new change set, unless someone else has changed one of those records since, in which case nothing is undone and the page names the record.

**What an agent may not do**

- Anything the token's person could not do. A viewer's token only reads.
- With draft work or tool runs only: delete, rename, save a version, approve, release, publish an import, or change settings, packs and modules. Those stay a person's act in the app. A batch from such a token may hold only draft writes. `publish_cad` needs the **CAD publish** scope, and still never releases.
- Overwrite what changed meanwhile: writes quote the `etag` they read, and a stale one is refused (409). A record someone holds open for editing is refused (423).
- Write past its budget: when spent, writes are refused and reads keep working. A refused write is given back.
- Undo its own work: the agent's token is not allowed to; a person does it.

**Related.** [People, roles and tokens](../administration/#people-roles-and-tokens), [Import and export data](../getting-data-in-and-out/#import-and-export-data). Reference: [Agents over MCP](../reference/mcp/).
