---
title: Administration
summary: First-run setup and the first hour, people and tokens, backups and upgrades, and a tour of Settings.
---

# Administration

For the person who owns the hub. Owners manage people, settings, packs and tokens; editors change the catalog; viewers read. Access control is these three roles and nothing finer.

## First-run setup {#first-run-setup}

Get a new hub from empty to usable.

**When to use it.** Once, right after you start the hub, then again as a checklist for the first hour.

**Steps**

1. Open the hub's address. Until setup is done, every page leads to **Set up WireHub** (`/setup`).
2. **Organisation**: the **Name** and a **Short name** (lowercase, used in addresses).
3. **Admin**: **Your name**, **Email** and a **Password** of 12 characters or more. (A hub that must never hold a password sets a sign-in provider on the server first; setup then asks you to sign in through it.)
4. **Setup code**: the code printed in the hub's log at start (or the one you set in `WIREHUB_SETUP_CODE`). **Copy the command** copies the command that prints the log.
5. **Domains**: tick the domain packs you want (PC & serial, Networking, Pro audio, AV / video, Automotive). None is ticked unless your deployment suggested it; the line under the button says what is selected. You can add more later.
6. Optionally unfold **Advanced**: **Catalog** chooses the starter catalog (example designs and the parts they use, the default) or an empty one with the base vocabulary only; **Part numbers** sets a prefix and the digits per kind (a kind with no prefix is not numbered).
7. Choose **Finish setup**. Missing fields are listed under the button. You are signed in and land on **Designs**.

**The first hour, in this order**

1. **Settings › Sign-in & accounts**: decide who can sign in (see [People, roles and tokens](#people-roles-and-tokens)).
2. **Settings › People**: invite the others.
3. **Settings › Documents**: organisation name, rights line and paper, so the first printed sheet looks right.
4. **Settings › Engineering**: revision label scheme, release approvals ([Approvals](../change-control/#approvals)), test defaults and costing currency ([Costing](../workshop/#costing)).
5. **Settings › Part numbering**: pick the scheme before records pile up ([Choose the revision label and numbering schemes](../revisions-and-releases/#choose-the-revision-label-and-numbering-schemes)).
6. **Backups**: turn the backup profile on and do one restore (see [Backup, restore and upgrade](#backup-restore-and-upgrade)). Set the public address and alerts under **Settings › System** and **Webhooks & alerts**.
7. **Extensions**: install the packs you need.

**What the system checks.** **Finish setup** lists every missing field (code, organisation name and short name, your name, email, a 12-character password). The setup code is asked only while setup is unfinished, so a hub exposed by mistake cannot be set up by a stranger. Public address, session secret and whether sign-in is on at all are install settings (environment variables), not screens. Values a variable sets are shown read-only in Settings.

**Related.** [Settings tour](#settings-tour). Reference: [Self-hosting essentials](../self-hosting-essentials/), [Self-hosting (full)](../reference/self-hosting/).

## People, roles and tokens {#people-roles-and-tokens}

Decide who can do what, and give software its own limited keys.

**When to use it.** Adding a colleague or an integration.

**Steps: people**

1. **Settings › People**: type the address in **Invite by email**, pick the **Role** (**Owner**, **Editor** or **Viewer**; Editor by default) and choose **Invite**. The link (*Link for … , shown once*) appears with **Copy**; send it yourself. It is valid for 7 days; **Withdraw** cancels an invitation not yet used. The person opens it, gives **Your name** and a password, and chooses **Join the hub**; they then appear in the list with their role.
2. Change someone's role in their row. **Revoke access** disables a person; **Give access back** restores them. You cannot do this to yourself.
3. **Settings › Sign-in & accounts** sets the sign-in options: local accounts, magic link (email), GitHub, Google and OIDC single sign-on. A save reloads sign-in at once; people already signed in stay signed in. Locked out? Set `AUTH_LOCAL_ACCOUNTS=true` on the server.
4. **Commissioning operators** (under the People list) names the editors, by sign-in email, allowed to record firmware commissioning; **Save**. Owners always may.

**Steps: API tokens**

1. Any person opens **API tokens**: the Account menu (their initials, top right) › **API tokens** (`/account/tokens`). A token acts as that person, with that person's role.
2. Fill **For** (a name), tick the scopes, optionally set a **Write budget** (1 to 10 000 writes) and **Expires after** (1 hour, 8 hours, 1 day, 7 days, the default, 30 days or 90 days), then **Create token**. The secret is shown once.
3. **Revoke** ends it; the next request is refused. The list shows when each was last used and how many writes it has made.

| Scope box | Lets the token |
| --- | --- |
| **Read (always)** (`read`; shown ticked and fixed) | read everything its person can read; tick nothing else for a read-only token |
| **Change the catalog** (`catalog:write`) | write what the person can write: records, designs, revisions, releases, batches |
| **Write imported documents** (`imports`) | write module documents |
| **Draft work** (`drafts:write`) | create and edit working designs and library items, run jobs; never delete, save versions, release or publish |
| **Tool runs** (`tools:run`) | start board outputs, enclosure, firmware, slicing and device exports; changes no records |
| **CAD publish** (`imports:write`) | publish reviewed CAD revisions only |

**What the system checks.** A viewer's token cannot write. Repeated refused tokens are rate-limited and raise an alert. Creating a token raises an alert too, and no token value ever appears in one.

**Related.** [Pair a business system](../integrations/#pair-a-business-system).

## Backup, restore and upgrade {#backup-restore-and-upgrade}

Keep a copy you have proved you can restore, and move to a new version safely.

**When to use it.** Before you rely on the hub; before every upgrade.

**Steps: backups**

1. Add `COMPOSE_PROFILES=backup` to the hub's `.env` and deploy again. A restic backup runs through Backrest (its own page, bound to localhost): a database dump daily, a mirror of the file store, and snapshots kept 7 daily, 4 weekly and 12 monthly.
2. Set `BACKUP_REPOSITORY` to somewhere that is not the same disk (a REST server, S3, SFTP). Unset, it keeps the repository on the same machine, which protects against mistakes, not against losing the disk.
3. Copy the repository password (`restic_password`) and the settings key (`settings_key`) elsewhere. Without the first, nothing restores; without the second, the secrets entered in Settings must be re-entered.
4. Restore once to a scratch stack: start the stack, put the snapshot's `backups/` folder back, stop the app, run `pg-restore.sh` and `blob-restore.sh` as the self-hosting guide shows, start the app and sign in. The restore checks every table's row count against the count taken with the dump.

**Steps: upgrade**

1. Read the release notes for the version.
2. **Take a backup first.** The upgrade is one way.
3. Set a newer image tag in `WIREHUB_IMAGE` (or take the new release's `compose.yaml`) and deploy again. Migrations run when the app starts, before it serves anything; `/healthz` says initialising meanwhile.

**Rollback.** An older image cannot open an upgraded database. To go back, restore the pre-upgrade backup and start the older image. There is no down-migration.

**What the system checks and does**

- Uploaded files are deleted only after a backup that holds them has completed.
- The app raises an alert (if a destination is set) for a stale backup, failing jobs, a stale worker or a failing blob store.
- `/healthz?deep=1` checks the database, migrations, blob store, the last backup and the worker, for an uptime monitor.
- Docker or OS auto-updates restart containers briefly; plan upgrades outside working hours.

**Related.** [Self-hosting essentials](../self-hosting-essentials/). Reference: [Self-hosting (full)](../reference/self-hosting/), upgrade notes in the release notes.

## Settings tour {#settings-tour}

What each Settings section is for, in the order they appear.

**Documents.** Organisation name, standard name, rights line, website, default designer, label QR address, wire spec file prefix, **Paper**, **Studio block** (a classic three-row title block versus the hub's default), label stock and drawing art (traced faces, plugs, cutaways, and **profiles**: top and side views at true scale that the assembly sheet draws; a CAD publish or `apps/studio/scripts/import-profile-art.ts` adds them). Leave a field empty for the generic text. Changing it changes the next render, never a stored revision's documents.

**Engineering.** **Testing** (default continuity parameters; a design's own win), **Electrical rules** (warnings where currents are declared), **Costing** (currency, labour rate), **Revision labels** (**Rev N, working targets PT1 …** or **Semver (1.2.0)**), **Boards as items** ([Board revisions](../revisions-and-releases/#board-revisions)) and, folded until you open it, **Release approvals and change control (optional)** ([Approvals](../change-control/#approvals)): **Require approval for releases**, **Editors may approve**, **Whoever submits may also approve**, **Require a change order to release**. Only an owner changes these four; an editor sees them disabled (*Owner only*). The rest of Engineering is open to owners and editors. Releasing is always its own step, also with approvals off.

**Item types.** Your own kinds of item and their attributes ([Define a custom item type](../library-and-items/#define-a-custom-item-type)).

**Part numbering.** Part-number schemes and suggestions ([Choose the revision label and numbering schemes](../revisions-and-releases/#choose-the-revision-label-and-numbering-schemes)).

**Validation rules.** Checks written as data (what it is about, when it applies, what must hold, a severity and a message). They run with the built-in checks and show in each design's issues panel; an error blocks a save.

**Processes.** The vocabulary of manufacturing processes (overmolding, PCBA assembly) that designs declare or that are derived from their parts. **Add**, **Override…**, **Turn off** or remove a process. A saved version keeps the list it was saved with.

**Sign-in & accounts, People, System.** See above. Sign-in & accounts also holds SMTP for magic links and the per-token API rate limits. **System** holds **Integrations** (store rules, local-network webhook receivers, the PDF engine, the git mirror), **Jobs & limits** (model build window, largest import file, backup alert age; an editor may change these) and **Rotate key** for the settings key.

**Webhooks & alerts.** **Add a webhook…**: a receiver URL and the events it wants, its signing secret (shown once), **Send a test**, on or off. The **Delivery log** lists each attempt with **Redeliver**. **Alerts** is the hub's own channel for stale backups and failed jobs: one **Webhook URL** with a **Format** (chat or ntfy style) and an optional **Access token**, unsigned, best effort; **Save alerts**. Webhooks may not target private addresses unless an owner allows them.

**Per-person notifications.** Account menu › **My account**, **Notifications**: tick **Email me changes to review and decisions on mine**, or give a **Personal URL** and **Format** (**ntfy**, **JSON** or **Slack**). Saved on the hub, not in the browser.

**What the system checks.** Sign-in, notification, integration and webhook settings are owner-only everywhere, including exports and history. Secrets are write-only and encrypted.

**Related.** [Pair a business system](../integrations/#pair-a-business-system). Reference: [Required processes](../reference/processes/), [Validation rules](../reference/validation-rules/), [Part numbers](../reference/part-numbers/), [Webhooks](../reference/webhooks/).
