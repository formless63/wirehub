/**
 * Change orders and deviations over the API (`specs/change-orders.md`, `docs/change-orders.md`):
 *
 *   GET  /api/changes?kind=&status=&record=      summaries (with `record=`: each one's facts for that record)
 *   POST /api/changes                            { kind, title, reason?, items?, reviewers?, scope?, expires? } → a draft
 *   GET  /api/changes/inbox                      waiting for the person, and their own open changes
 *   GET  /api/changes/:number                    one record: items with labels, reviews, what the person may do; ETag
 *   PUT  /api/changes/:number                    a draft's fields (If-Match)
 *   POST /api/changes/:number/:action            submit, approve, reject, withdraw, reopen, cancel, comment, release (If-Match)
 *   GET  /api/changes/:number/impact             where used, stock, reservations and batches per item
 *
 * The records are their own rows, not catalog data (`ChangeStore`): they move without a catalog
 * commit, so no answer that reads them is kept in the read memo (`read-memo.ts`); only the saved
 * revisions waiting for approval (catalog data) are. Releasing an order runs the existing release
 * step of every to-revision in one unit of work (`release.ts`).
 */

import { SNAPSHOT_LISTS, itemTypeByList, revisionLabels, subassembliesOf, type ItemRef, type KnownPartNumber } from '@wirehub/model';

import type { ApiRequest, ApiResponse, WorkbenchDeps } from '../api.ts';
import { readAllDesigns } from '../designs.ts';
import { checkIfMatch } from '../etag.ts';
import { ITEM_KINDS, type ItemKind } from '../inventory/types.ts';
import { readItemRevisions } from '../item-revisions.ts';
import { authoredWhereUsed } from '../item-structure.ts';
import { LOCAL_FALLBACK, type StudioUser } from '../me.ts';
import { partNumberSchemeOf } from '../part-number-scheme.ts';
import { designReleases } from '../releases.ts';
import { approvalPolicy, changeControlRequired, revisionLabelScheme } from '../settings.ts';
import { memoised } from '../storage/read-memo.ts';
import { releasedParents } from '../versions.ts';
import type { DomainEvent } from '../webhooks/events.ts';
import { itemFacts, revisionContent, type ItemFacts, type Route } from './items.ts';
import { notifyPeople } from './notify.ts';
import { releaseChangeOrder } from './release.ts';
import { newChangeId } from './store.ts';
import {
  CHANGE_KINDS,
  CHANGE_STATUSES,
  ChangeError,
  DISPOSITIONS,
  currentRound,
  deviationExpired,
  parseRecordKey,
  reviewStates,
  samePerson,
  type ChangeEvent,
  type ChangeItem,
  type ChangeKind,
  type ChangeRecord,
  type ChangeStatus,
  type DeviationScope,
  type Person,
} from './types.ts';

export const CHANGE_ROUTES = [
  'GET    /api/changes?kind=&status=&record=',
  'POST   /api/changes',
  'GET    /api/changes/inbox',
  'GET    /api/changes/:number',
  'PUT    /api/changes/:number',
  'POST   /api/changes/:number/submit|approve|reject|withdraw|reopen|cancel|comment|release',
  'GET    /api/changes/:number/impact',
] as const;

export const isChangesPath = (path: string): boolean => /^\/api\/changes(?:\/|$|\?)/.test(path);

const ACTIONS = ['submit', 'approve', 'reject', 'withdraw', 'reopen', 'cancel', 'comment', 'release'] as const;
type Action = (typeof ACTIONS)[number];

const fail = (status: number, error: string, hint?: string, extra?: Record<string, unknown>): ApiResponse => ({ status, body: { error, ...(hint === undefined ? {} : { hint }), ...(extra ?? {}) } });
const ok = (body: unknown, status = 200, headers?: Record<string, string>): ApiResponse => ({ status, body, ...(headers === undefined ? {} : { headers }) });
const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown, max: number): string | undefined => (typeof v === 'string' ? v.trim().slice(0, max) : undefined);
export const changeTag = (r: Pick<ChangeRecord, 'version'>): string => `"chg-${r.version}"`;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const noun = (kind: ChangeKind): string => (kind === 'order' ? 'change order' : 'deviation');

function personOf(user: StudioUser): Person {
  return { name: user.name, ...(user.email === undefined ? {} : { email: user.email }) };
}

/* ------------------------------------------------------------------ *
 * Reading the request
 * ------------------------------------------------------------------ */

function readPeople(value: unknown): Person[] | string {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 12) return 'reviewers is a list of at most 12 people.';
  const out: Person[] = [];
  for (const raw of value) {
    const p = typeof raw === 'string' ? { name: raw } : obj(raw);
    const name = str(p['name'], 200);
    const email = str(p['email'], 320);
    if (name === undefined || name === '') return 'Each reviewer has a name.';
    const person: Person = { name, ...(email === undefined || email === '' ? {} : { email: email.toLowerCase() }) };
    if (!out.some((o) => samePerson(o, person))) out.push(person);
  }
  return out;
}

function readItems(value: unknown): ChangeItem[] | string {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 200) return 'items is a list of at most 200 affected items.';
  const out: ChangeItem[] = [];
  for (const raw of value) {
    const i = obj(raw);
    const record = str(i['record'], 300) ?? '';
    if (parseRecordKey(record) === undefined) return `${JSON.stringify(record)} is not a record (design:<id> or definition:<kind>:<id>).`;
    if (out.some((o) => o.record === record)) return 'An item appears once per change.';
    const rev = (k: string): number | undefined | 'bad' => (i[k] === undefined || i[k] === null ? undefined : Number.isInteger(i[k]) && (i[k] as number) >= 0 ? (i[k] as number) : 'bad');
    const fromRev = rev('fromRev');
    const toRev = rev('toRev');
    if (fromRev === 'bad' || toRev === 'bad') return 'fromRev and toRev are revision numbers.';
    const disposition = i['disposition'];
    if (disposition !== undefined && disposition !== null && !DISPOSITIONS.includes(disposition as never)) return `disposition is one of ${DISPOSITIONS.join(', ')}.`;
    const note = str(i['note'], 2000);
    out.push({
      record, ...(fromRev === undefined ? {} : { fromRev }), ...(toRev === undefined ? {} : { toRev }),
      ...(disposition === undefined || disposition === null ? {} : { disposition: disposition as ChangeItem['disposition'] & string }),
      ...(note === undefined || note === '' ? {} : { note }),
    });
  }
  return out;
}

function readScope(value: unknown): DeviationScope | undefined | string {
  if (value === undefined || value === null) return undefined;
  const s = obj(value);
  const list = (k: string): string[] | undefined | 'bad' => {
    const v = s[k];
    if (v === undefined || v === null) return undefined;
    if (!Array.isArray(v) || v.length > 500 || v.some((x) => typeof x !== 'string' || x.length > 120)) return 'bad';
    const clean = (v as string[]).map((x) => x.trim()).filter((x) => x !== '');
    return clean.length === 0 ? undefined : clean;
  };
  const batches = list('batches');
  const serials = list('serials');
  if (batches === 'bad' || serials === 'bad') return 'scope.batches and scope.serials are lists of text.';
  const qty = s['qty'];
  if (qty !== undefined && qty !== null && !(typeof qty === 'number' && qty > 0 && Number.isFinite(qty))) return 'scope.qty is a positive number.';
  const until = s['until'];
  if (until !== undefined && until !== null && !(typeof until === 'string' && DATE.test(until))) return 'scope.until is a date (YYYY-MM-DD).';
  const out: DeviationScope = {
    ...(typeof qty === 'number' ? { qty } : {}), ...(batches === undefined ? {} : { batches }), ...(serials === undefined ? {} : { serials }), ...(typeof until === 'string' ? { until } : {}),
  };
  return Object.keys(out).length === 0 ? undefined : out;
}

/* ------------------------------------------------------------------ *
 * Rules
 * ------------------------------------------------------------------ */

const submitterOf = (r: ChangeRecord): Person | undefined => [...r.events].reverse().find((e) => e.action === 'submitted')?.by;

interface Policy { approverRoles: string[]; selfApproval?: boolean }

/** Why `user` may not approve or reject `r` now, or undefined when they may (the release-approval rules). */
function approveProblem(r: ChangeRecord, user: StudioUser, policy: Policy): string | undefined {
  if (r.status !== 'review') return `${r.number} is not in review.`;
  if (user.role === 'viewer') return 'Your role can read changes but not review them.';
  if (user.role !== undefined && !policy.approverRoles.includes(user.role)) return `Only ${policy.approverRoles.join(' or ')} can approve a change.`;
  const me = personOf(user);
  if (r.reviewers.length > 0 && !r.reviewers.some((p) => samePerson(p, me))) return `${user.name} is not a reviewer of ${r.number}.`;
  if (samePerson(submitterOf(r), me) && !(policy.selfApproval ?? user.source === 'local')) return `${user.name} submitted ${r.number}, so someone else approves it.`;
  if (currentRound(r).some((e) => (e.action === 'approved' || e.action === 'rejected') && samePerson(e.by, me))) return `${user.name} has reviewed ${r.number} already.`;
  return undefined;
}

const writer = (user: StudioUser): boolean => user.role !== 'viewer';

function allowed(r: ChangeRecord, user: StudioUser, policy: Policy): Record<string, boolean> {
  const w = writer(user);
  const review = approveProblem(r, user, policy) === undefined;
  return {
    edit: w && r.status === 'draft',
    submit: w && r.status === 'draft',
    approve: review,
    reject: review,
    withdraw: w && (r.status === 'review' || (r.status === 'approved' && r.kind === 'order')),
    reopen: w && r.status === 'rejected',
    cancel: w && (r.status === 'draft' || r.status === 'review' || r.status === 'approved' || r.status === 'rejected'),
    comment: w,
    release: w && r.kind === 'order' && r.status === 'approved',
  };
}

/* ------------------------------------------------------------------ *
 * Numbers and defaults
 * ------------------------------------------------------------------ */

async function nextNumber(deps: WorkbenchDeps, kind: ChangeKind, title: string, taken: readonly string[]): Promise<string> {
  const pnKind = kind === 'order' ? 'change-order' : 'deviation';
  const known: KnownPartNumber[] = taken.map((pn) => ({ pn, kind: pnKind, source: noun(kind) }));
  try {
    const scheme = await partNumberSchemeOf(deps);
    const suggestion = scheme.suggest({ kind: pnKind, label: title }, known);
    if (suggestion !== undefined && !taken.includes(suggestion.pn)) return suggestion.pn;
  } catch {
    // a scheme that cannot answer falls back to the plain form
  }
  const prefix = kind === 'order' ? 'CO' : 'DEV';
  const re = new RegExp(`^${prefix}-(\\d+)$`);
  const n = taken.reduce((max, t) => Math.max(max, Number(re.exec(t)?.[1] ?? 0)), 0) + 1;
  return `${prefix}-${String(n).padStart(5, '0')}`;
}

/** An item named without revisions: from its released revision, to its newest saved one after that (orders). */
function withDefaults(item: ChangeItem, facts: ItemFacts | undefined, kind: ChangeKind): ChangeItem {
  if (item.fromRev !== undefined || item.toRev !== undefined || facts === undefined) return item;
  const fromRev = facts.releasedRev;
  const after = facts.revisions.filter((r) => !r.released && (fromRev === undefined || r.rev > fromRev)).at(-1)?.rev;
  return { ...item, ...(fromRev === undefined ? {} : { fromRev }), ...(kind === 'order' && after !== undefined ? { toRev: after } : {}) };
}

/* ------------------------------------------------------------------ *
 * Views
 * ------------------------------------------------------------------ */

const labelOf = (facts: ItemFacts | undefined, rev: number | undefined): string | undefined => (rev === undefined ? undefined : (facts?.revisions.find((r) => r.rev === rev)?.label ?? `Rev ${rev}`));

async function itemViews(deps: WorkbenchDeps, route: Route, r: ChangeRecord) {
  const out = [];
  for (const item of r.items) {
    const facts = await itemFacts(deps, route, item.record);
    const to = facts?.revisions.find((x) => x.rev === item.toRev);
    // the released revisions this order's release superseded: those whose next release is its to-revision
    const released = (facts?.revisions ?? []).filter((x) => x.released);
    const supersedes = to?.changeOrder === r.number ? released.filter((x, i) => x.rev < item.toRev! && released[i + 1]?.rev === item.toRev).map((x) => x.label) : [];
    out.push({
      ...item,
      label: facts?.label ?? item.record,
      ...(facts?.partNumber === undefined ? {} : { partNumber: facts.partNumber }),
      ...(facts?.missing === true ? { missing: true } : {}),
      ...(labelOf(facts, item.fromRev) === undefined ? {} : { fromLabel: labelOf(facts, item.fromRev) }),
      ...(labelOf(facts, item.toRev) === undefined ? {} : { toLabel: labelOf(facts, item.toRev) }),
      ...(to === undefined ? {} : { toState: to.state }),
      ...(supersedes.length === 0 ? {} : { supersedes }),
      revisions: (facts?.revisions ?? []).map((x) => ({ rev: x.rev, label: x.label, released: x.released, state: x.state, ...(x.changeOrder === undefined ? {} : { changeOrder: x.changeOrder }) })),
    });
  }
  return out;
}

async function view(deps: WorkbenchDeps, route: Route, r: ChangeRecord, user: StudioUser): Promise<ApiResponse> {
  const policy = await approvalPolicy(deps.docs);
  const submitter = submitterOf(r);
  const today = (deps.today?.() ?? new Date().toISOString().slice(0, 10));
  const body = {
    ...r,
    items: await itemViews(deps, route, r),
    reviews: reviewStates(r),
    ...(submitter === undefined ? {} : { submittedBy: submitter }),
    ...(deviationExpired(r, today) ? { expired: true } : {}),
    can: allowed(r, user, policy),
    required: await changeControlRequired(deps.docs),
    etag: changeTag(r),
  };
  return ok(body, 200, { ETag: changeTag(r) });
}

function summary(r: ChangeRecord, today: string) {
  const { events, ...rest } = r;
  return { ...rest, reviews: reviewStates(r), comments: events.filter((e) => e.action === 'comment').length, ...(deviationExpired(r, today) ? { expired: true } : {}) };
}

/* ------------------------------------------------------------------ *
 * Impact
 * ------------------------------------------------------------------ */

/** The structure reference of an affected record (what assembly lines name it by). */
async function itemRefOf(deps: WorkbenchDeps, key: NonNullable<ReturnType<typeof parseRecordKey>>): Promise<ItemRef | undefined> {
  if (key.type === 'design') return { type: 'cable', id: key.id };
  if (key.kind !== 'items') {
    const type = itemTypeByList(key.kind)?.id;
    return type === undefined ? undefined : { type, id: key.id };
  }
  const item = ((await deps.loadDb()).items ?? []).find((i) => i.id === key.id);
  return item === undefined ? undefined : { type: item.type, id: key.id };
}

async function impact(deps: WorkbenchDeps, route: Route, r: ChangeRecord): Promise<ApiResponse> {
  const items = [];
  const designs = await readAllDesigns(deps.designs);
  for (const item of r.items) {
    const key = parseRecordKey(item.record)!;
    const facts = await itemFacts(deps, route, item.record);
    const label = (rev: number | undefined): string | undefined => labelOf(facts, rev);
    const released: { design: string; label: string; rev: number; revLabel?: string; released?: boolean }[] = [];
    const working: { design: string; label: string; rev?: number }[] = [];
    if (key.type === 'design') {
      if (item.fromRev !== undefined && deps.versions !== undefined) {
        for (const p of await releasedParents(deps, deps.versions, { designId: key.id, rev: item.fromRev })) {
          const parent = (await designReleases(deps, deps.versions, p.design)).summaries.find((s) => s.rev === p.rev);
          released.push({ design: p.design, label: p.label ?? p.design, rev: p.rev, ...(parent?.label === undefined ? {} : { revLabel: parent.label }), released: true });
        }
      }
      for (const d of designs) {
        for (const s of subassembliesOf(d).filter((x) => x.def === key.id)) if (!working.some((w) => w.design === d.id && w.rev === s.rev)) working.push({ design: d.id, label: d.label, ...(s.rev === undefined ? {} : { rev: s.rev }) });
      }
    } else {
      const answer = await route({ method: 'GET', path: `/api/revisions/${encodeURIComponent(key.kind)}/${encodeURIComponent(key.id)}` }, deps);
      const used = (answer.body as { whereUsed?: { byRev?: Record<string, { design: string; label: string; version?: number; released?: boolean }[]>; unrecorded?: { design: string; label: string; version?: number }[] } } | undefined)?.whereUsed;
      const at = item.fromRev === undefined ? [] : (used?.byRev?.[String(item.fromRev)] ?? []);
      const versionLabel = async (design: string, rev: number): Promise<string | undefined> => (deps.versions === undefined ? undefined : (await designReleases(deps, deps.versions, design)).summaries.find((s) => s.rev === rev)?.label);
      for (const u of at) {
        if (u.version === undefined) working.push({ design: u.design, label: u.label });
        else {
          // every saved version built with it; `released` marks the one still current
          const revLabel = await versionLabel(u.design, u.version);
          released.push({ design: u.design, label: u.label, rev: u.version, ...(revLabel === undefined ? {} : { revLabel }), released: u.released === true });
        }
      }
      for (const u of used?.unrecorded ?? []) if (u.version === undefined && !working.some((w) => w.design === u.design)) working.push({ design: u.design, label: u.label });
    }
    // assemblies (and other authored items) whose lines use it: saved revisions that froze the
    // from-revision (or follow the newest), and working copies whose line does
    const assemblies: { record: string; label: string; partNumber?: string; rev?: number; revLabel?: string }[] = [];
    const ref = await itemRefOf(deps, key);
    if (ref !== undefined) {
      for (const use of await authoredWhereUsed(deps, await deps.loadDb(), ref)) {
        const parent = { record: `definition:items:${use.parent.id}`, label: use.parent.label, ...(use.parent.partNumber === undefined ? {} : { partNumber: use.parent.partNumber }) };
        for (const r of use.revisions) if (item.fromRev === undefined || r.childRev === undefined || r.childRev === item.fromRev) assemblies.push({ ...parent, rev: r.rev, ...(r.label === undefined ? {} : { revLabel: r.label }) });
        if (item.fromRev === undefined || use.rev === undefined || use.rev === item.fromRev) assemblies.push(parent);
      }
    }
    // stock, reservations and batches of the from-revision (a library part's lots are per item, not per revision)
    const invKind: ItemKind | undefined = key.type === 'design' ? 'designs' : ITEM_KINDS.includes(key.kind as ItemKind) ? (key.kind as ItemKind) : undefined;
    let stock: { onHand: number; reserved: number; unit: string; lots: number; perRevision: boolean } | undefined;
    const reservations: { id: string; design: string; label: string; buildQty: number; rev?: number; revLabel?: string }[] = [];
    const batches: { id: string; units: number; at: string; batchCode?: string; serials: number }[] = [];
    if (invKind !== undefined && deps.inventory !== undefined) {
      const ref = { kind: invKind, id: key.id };
      await deps.inventory.read(async (tx) => {
        const lots = await tx.lots({ item: ref });
        if (lots.length > 0) {
          const unit = lots[0]!.dim === 'length' ? 'mm' : lots[0]!.dim === 'mass' ? 'g' : lots[0]!.dim === 'volume' ? 'ml' : 'ea';
          stock = { onHand: lots.reduce((s, l) => s + l.onHand, 0), reserved: lots.reduce((s, l) => s + l.reserved, 0), unit, lots: lots.length, perRevision: false };
        }
        for (const res of await tx.reservations({ status: 'open' })) {
          const uses = key.type === 'design' ? res.design === key.id && (item.fromRev === undefined || res.rev === undefined || res.rev === item.fromRev) : res.lines.some((l) => l.item.kind === invKind && l.item.id === key.id);
          if (!uses) continue;
          const d = designs.find((x) => x.id === res.design);
          reservations.push({ id: res.id, design: res.design, label: res.label ?? d?.label ?? res.design, buildQty: res.buildQty, ...(res.rev === undefined ? {} : { rev: res.rev }) });
        }
        for (const b of await tx.batches({ item: ref, limit: 50 })) {
          if (key.type === 'design' && item.fromRev !== undefined && b.rev !== item.fromRev) continue;
          batches.push({ id: b.id, units: b.units, at: b.at, ...(b.batchCode === undefined ? {} : { batchCode: b.batchCode }), serials: b.serials.length });
        }
      });
    }
    const affected = (stock?.onHand ?? 0) > 0 || reservations.length > 0;
    items.push({
      record: item.record, label: facts?.label ?? item.record, ...(facts?.partNumber === undefined ? {} : { partNumber: facts.partNumber }),
      ...(label(item.fromRev) === undefined ? {} : { fromLabel: label(item.fromRev) }), ...(label(item.toRev) === undefined ? {} : { toLabel: label(item.toRev) }),
      whereUsed: { released, working, assemblies }, ...(stock === undefined ? {} : { stock }), reservations, batches,
      ...(item.disposition === undefined ? {} : { disposition: item.disposition }), stockAffected: affected,
      ...(key.type === 'design' ? { adopt: `/api/adopt/designs/${encodeURIComponent(key.id)}` } : key.kind === 'pcbas' || key.kind === 'mechanicals' ? { adopt: `/api/adopt/${key.kind}/${encodeURIComponent(key.id)}` } : {}),
    });
  }
  return ok({ number: r.number, items });
}

/* ------------------------------------------------------------------ *
 * Inbox
 * ------------------------------------------------------------------ */

interface Submitted { record: string; label: string; partNumber?: string; rev: number; revLabel: string; by: string; at: string; comment?: string }

/** Saved versions and item revisions waiting for release approval (kept per catalog version). */
async function submittedRevisions(deps: WorkbenchDeps): Promise<Submitted[]> {
  return memoised(deps, 'changes:submitted', async () => {
    const out: Submitted[] = [];
    if (!(await approvalPolicy(deps.docs)).enabled) return out;
    if (deps.versions !== undefined) {
      for (const d of await deps.designs.list()) {
        for (const s of (await designReleases(deps, deps.versions, d.id)).summaries) {
          if (s.approval?.state === 'submitted' && s.released !== true) out.push({ record: `design:${d.id}`, label: d.label, rev: s.rev, revLabel: s.label ?? `Rev ${s.rev}`, by: s.approval.by, at: s.approval.at, ...(s.approval.comment === undefined ? {} : { comment: s.approval.comment }) });
        }
      }
    }
    const db = await deps.loadDb();
    const scheme = await revisionLabelScheme(deps.docs);
    for (const list of SNAPSHOT_LISTS) {
      for (const rec of ((db as unknown as Record<string, { id?: string; label?: string; partNumber?: string }[] | undefined>)[list] ?? [])) {
        if (rec.id === undefined) continue;
        const revisions = (await readItemRevisions(deps.docs, list, rec.id)).revisions;
        if (!revisions.some((r) => r.approval?.state === 'submitted' && r.release === undefined)) continue;
        const labels = revisionLabels(revisions, scheme, true);
        for (const r of revisions) {
          if (r.approval?.state === 'submitted' && r.release === undefined) out.push({ record: `definition:${list}:${rec.id}`, label: rec.label ?? rec.id, ...(rec.partNumber === undefined ? {} : { partNumber: rec.partNumber }), rev: r.rev, revLabel: labels.get(r.rev)?.label ?? `Rev ${r.rev}`, by: r.approval.by, at: r.approval.at, ...(r.approval.comment === undefined ? {} : { comment: r.approval.comment }) });
        }
      }
    }
    return out;
  });
}

async function inbox(deps: WorkbenchDeps, store: NonNullable<WorkbenchDeps['changes']>, user: StudioUser): Promise<ApiResponse> {
  const policy = await approvalPolicy(deps.docs);
  const me = personOf(user);
  const today = deps.today?.() ?? new Date().toISOString().slice(0, 10);
  const all = await store.list();
  const waiting = all.filter((r) => approveProblem(r, user, policy) === undefined).map((r) => summary(r, today));
  const mayApproveVersions = user.role !== 'viewer' && (user.role === undefined || policy.approverRoles.includes(user.role));
  const versions = mayApproveVersions ? (await submittedRevisions(deps)).filter((s) => s.by !== user.name || (policy.selfApproval ?? user.source === 'local')) : [];
  const open = all.filter((r) => samePerson(r.createdBy, me) && (r.status === 'draft' || r.status === 'review' || (r.status === 'approved' && r.kind === 'order'))).map((r) => summary(r, today));
  return ok({ waiting, versions, open });
}

/* ------------------------------------------------------------------ *
 * Writes
 * ------------------------------------------------------------------ */

function eventOf(user: StudioUser, action: ChangeEvent['action'], at: string, comment?: string): ChangeEvent {
  return { at, by: personOf(user), action, ...(comment === undefined || comment === '' ? {} : { comment }) };
}

function domainEvent(type: DomainEvent['type'], r: ChangeRecord, extra: Record<string, unknown> = {}): DomainEvent {
  return { type, subject: { kind: 'change', id: r.number, label: r.title }, summary: { number: r.number, kind: r.kind, title: r.title, status: r.status, items: r.items.map((i) => ({ record: i.record, ...(i.fromRev === undefined ? {} : { fromRev: i.fromRev }), ...(i.toRev === undefined ? {} : { toRev: i.toRev }) })), ...extra } };
}

const link = (r: ChangeRecord): string => `/changes/${encodeURIComponent(r.number)}`;

async function create(deps: WorkbenchDeps, route: Route, store: NonNullable<WorkbenchDeps['changes']>, body: unknown, user: StudioUser): Promise<ApiResponse> {
  if (!writer(user)) return fail(403, 'Your role can read changes but not start them.');
  const b = obj(body);
  const kind = b['kind'] ?? 'order';
  if (!CHANGE_KINDS.includes(kind as ChangeKind)) return fail(400, 'kind is order or deviation.');
  const k = kind as ChangeKind;
  const items = readItems(b['items']);
  if (typeof items === 'string') return fail(400, items, 'Nothing was written.');
  if (k === 'deviation' && items.length > 1) return fail(400, 'A deviation is about one item revision.', 'Nothing was written.');
  const reviewers = readPeople(b['reviewers']);
  if (typeof reviewers === 'string') return fail(400, reviewers, 'Nothing was written.');
  const scope = readScope(b['scope']);
  if (typeof scope === 'string') return fail(400, scope, 'Nothing was written.');
  const expires = b['expires'];
  if (expires !== undefined && expires !== null && !(typeof expires === 'string' && DATE.test(expires))) return fail(400, 'expires is a date (YYYY-MM-DD).');
  const filled: ChangeItem[] = [];
  for (const item of items) filled.push(withDefaults(item, await itemFacts(deps, route, item.record), k));
  const first = filled[0] === undefined ? undefined : await itemFacts(deps, route, filled[0].record);
  const title = str(b['title'], 200) || (first === undefined ? '' : `${k === 'order' ? 'Change' : 'Deviation from'} ${first.partNumber ?? first.label}`);
  if (title === '') return fail(400, `A ${noun(k)} needs a title.`, 'Nothing was written.');
  const at = deps.now?.() ?? new Date().toISOString();
  for (let attempt = 0; ; attempt++) {
    const number = await nextNumber(deps, k, title, (await store.list()).map((r) => r.number));
    try {
      const saved = await store.save({
        id: newChangeId(), kind: k, number, title, reason: str(b['reason'], 4000) ?? '', status: 'draft', items: filled, reviewers,
        ...(scope === undefined ? {} : { scope }), ...(typeof expires === 'string' ? { expires } : {}),
        createdBy: personOf(user), createdAt: at, updatedAt: at, version: 1,
      }, undefined, [eventOf(user, 'created', at)]);
      const answer = await view(deps, route, saved, user);
      return { ...answer, status: 201 };
    } catch (error) {
      if (!(error instanceof ChangeError) || error.status !== 409 || attempt >= 2) throw error;
    }
  }
}

async function edit(deps: WorkbenchDeps, route: Route, store: NonNullable<WorkbenchDeps['changes']>, r: ChangeRecord, body: unknown, user: StudioUser): Promise<ApiResponse> {
  if (!writer(user)) return fail(403, 'Your role can read changes but not edit them.');
  if (r.status !== 'draft') return fail(409, `${r.number} is ${r.status}; only a draft is edited.`, r.status === 'review' ? 'Withdraw it to edit it.' : undefined);
  const b = obj(body);
  const next: ChangeRecord = { ...r };
  if (b['title'] !== undefined) {
    const title = str(b['title'], 200) ?? '';
    if (title === '') return fail(400, 'The title cannot be empty.');
    next.title = title;
  }
  if (b['reason'] !== undefined) next.reason = str(b['reason'], 4000) ?? '';
  if (b['items'] !== undefined) {
    const items = readItems(b['items']);
    if (typeof items === 'string') return fail(400, items, 'Nothing was written.');
    if (r.kind === 'deviation' && items.length > 1) return fail(400, 'A deviation is about one item revision.');
    const filled: ChangeItem[] = [];
    for (const item of items) filled.push(r.items.some((o) => o.record === item.record) ? item : withDefaults(item, await itemFacts(deps, route, item.record), r.kind));
    next.items = filled;
  }
  if (b['reviewers'] !== undefined) {
    const reviewers = readPeople(b['reviewers']);
    if (typeof reviewers === 'string') return fail(400, reviewers);
    next.reviewers = reviewers;
  }
  if (b['scope'] !== undefined) {
    const scope = readScope(b['scope']);
    if (typeof scope === 'string') return fail(400, scope);
    if (scope === undefined) delete next.scope; else next.scope = scope;
  }
  if (b['expires'] !== undefined) {
    const e = b['expires'];
    if (e === null || e === '') delete next.expires;
    else if (typeof e === 'string' && DATE.test(e)) next.expires = e;
    else return fail(400, 'expires is a date (YYYY-MM-DD).');
  }
  const at = deps.now?.() ?? new Date().toISOString();
  const saved = await store.save({ ...next, updatedAt: at }, r.version, []);
  return view(deps, route, saved, user);
}

async function act(deps: WorkbenchDeps, route: Route, store: NonNullable<WorkbenchDeps['changes']>, r: ChangeRecord, action: Action, body: unknown, user: StudioUser, request: ApiRequest): Promise<ApiResponse> {
  const comment = str(obj(body)['comment'], 4000) ?? '';
  const at = deps.now?.() ?? new Date().toISOString();
  const policy = await approvalPolicy(deps.docs);
  const can = allowed(r, user, policy);
  const save = async (status: ChangeStatus, ev: ChangeEvent, changes: Partial<ChangeRecord> = {}): Promise<ChangeRecord> => {
    const { events: _e, ...rest } = { ...r, ...changes };
    return store.save({ ...rest, status, updatedAt: at }, r.version, [ev]);
  };
  const answer = async (saved: ChangeRecord, events: DomainEvent[] = []): Promise<ApiResponse> => ({ ...(await view(deps, route, saved, user)), ...(events.length === 0 ? {} : { events }) });

  if (action === 'comment') {
    if (!can.comment) return fail(403, 'Your role can read changes but not comment on them.');
    if (comment === '') return fail(400, 'A comment needs text.');
    return answer(await save(r.status, eventOf(user, 'comment', at, comment)));
  }
  if (action === 'submit') {
    if (!can.submit) return fail(409, `${r.number} is ${r.status}; only a draft is submitted.`);
    if (r.items.length === 0) return fail(400, `${r.number} names no item.`, 'Add the items it changes first.');
    const items: ChangeItem[] = [];
    const problems: string[] = [];
    for (const item of r.items) {
      const facts = await itemFacts(deps, route, item.record);
      const name = facts?.partNumber ?? facts?.label ?? item.record;
      if (facts === undefined || facts.missing === true) { problems.push(`${name} no longer exists`); continue; }
      if (r.kind === 'deviation') {
        if (item.fromRev === undefined) problems.push(`${name}: name the revision it deviates from`);
        items.push(item);
        continue;
      }
      const to = facts.revisions.find((x) => x.rev === item.toRev);
      if (item.toRev === undefined || to === undefined) { problems.push(`${name}: save a revision of it and pick it as the new revision`); continue; }
      if (to.released) { problems.push(`${name}: ${to.label} is released already`); continue; }
      if (item.fromRev !== undefined && item.toRev <= item.fromRev) { problems.push(`${name}: the new revision comes after ${labelOf(facts, item.fromRev)}`); continue; }
      const content = await revisionContent(deps, route, item.record, item.toRev);
      items.push({ ...item, ...(content === undefined ? {} : { toHash: content.hash }) });
    }
    if (r.kind === 'deviation' && r.scope === undefined && r.expires === undefined) problems.push('a deviation needs a scope (quantity, batches, serials or a date) or an expiry');
    if (problems.length > 0) return fail(409, `${r.number} cannot be submitted yet.`, `${problems.join('; ')}.`, { problems });
    const saved = await save('review', eventOf(user, 'submitted', at, comment), { items });
    void notifyPeople(deps, saved.reviewers, { title: `${saved.number} waits for your review`, message: `${user.name} submitted ${saved.number}: ${saved.title}`, link: link(saved) });
    return answer(saved, r.kind === 'order' ? [domainEvent('change.submitted', saved, { comment })] : []);
  }
  if (action === 'approve' || action === 'reject') {
    const problem = approveProblem(r, user, policy);
    if (problem !== undefined) return fail(403, problem);
    if (action === 'reject' && comment === '') return fail(400, 'A rejection needs a comment.', 'Say why: it is kept on the change.');
    if (action === 'reject') {
      const saved = await save('rejected', eventOf(user, 'rejected', at, comment));
      void notifyPeople(deps, [saved.createdBy, ...(submitterOf(saved) === undefined ? [] : [submitterOf(saved)!])], { title: `${saved.number} was rejected`, message: `${user.name}: ${comment}`, link: link(saved) });
      return answer(saved, r.kind === 'order' ? [domainEvent('change.rejected', saved, { comment, by: user.name })] : []);
    }
    const ev = eventOf(user, 'approved', at, comment);
    const states = reviewStates({ ...r, events: [...r.events, ev] });
    const done = r.reviewers.length === 0 || states.every((s) => s.state === 'approved');
    const saved = await save(done ? 'approved' : 'review', ev);
    if (!done) return answer(saved);
    void notifyPeople(deps, [saved.createdBy, ...(submitterOf(saved) === undefined ? [] : [submitterOf(saved)!])], { title: `${saved.number} was approved`, message: `${saved.title}${r.kind === 'order' ? ' — ready to release' : ''}`, link: link(saved) });
    return answer(saved, [domainEvent(r.kind === 'order' ? 'change.approved' : 'deviation.approved', saved, { ...(comment === '' ? {} : { comment }), by: user.name })]);
  }
  if (action === 'withdraw') {
    if (!can.withdraw) return fail(409, `${r.number} is ${r.status}; it cannot be withdrawn.`);
    return answer(await save('draft', eventOf(user, 'withdrawn', at, comment)));
  }
  if (action === 'reopen') {
    if (!can.reopen) return fail(409, `${r.number} is ${r.status}; only a rejected change is reopened.`);
    return answer(await save('draft', eventOf(user, 'reopened', at, comment)));
  }
  if (action === 'cancel') {
    if (!can.cancel) return fail(409, `${r.number} is ${r.status}; it cannot be cancelled.`);
    return answer(await save('cancelled', eventOf(user, 'cancelled', at, comment)));
  }
  // release
  if (!can.release) return fail(r.kind === 'order' ? 409 : 400, r.kind === 'order' ? `${r.number} is ${r.status}; an approved change order is released.` : 'A deviation is not released; it applies once approved.');
  const event = eventOf(user, 'released', at, comment);
  const released = await releaseChangeOrder(deps, route, r, user, request, obj(body)['acknowledge'] === true, event);
  if (!released.ok) return released.response;
  const saved: ChangeRecord = { ...r, version: r.version + 1, status: 'released', updatedAt: at, releasedAt: at, events: [...r.events, event] };
  void notifyPeople(deps, [saved.createdBy], { title: `${saved.number} was released`, message: saved.title, link: link(saved) });
  return answer(saved, [domainEvent('change.released', saved, { by: user.name, released: released.released }), ...released.events]);
}

/* ------------------------------------------------------------------ *
 * The router
 * ------------------------------------------------------------------ */

export async function handleChangesRequest(request: ApiRequest, deps: WorkbenchDeps, route: Route): Promise<ApiResponse> {
  const store = deps.changes;
  if (store === undefined) return fail(501, 'This hub keeps no change orders.');
  const method = request.method.toUpperCase();
  const [path = '', query = ''] = request.path.split('?');
  const parts = path.split('/').filter((p) => p !== '').map((p) => decodeURIComponent(p));
  const [, , number, action, ...extra] = parts;
  const user = request.user ?? deps.localUser ?? LOCAL_FALLBACK;
  const ifMatch = request.headers?.['if-match'];
  try {
    if (number === undefined) {
      if (method === 'POST') return await create(deps, route, store, request.body, user);
      if (method !== 'GET') return fail(405, `${method} is not something this address accepts.`, 'It answers GET and POST.');
      const q = new URLSearchParams(query);
      const kind = q.get('kind');
      const status = q.get('status');
      const record = q.get('record');
      const today = deps.today?.() ?? new Date().toISOString().slice(0, 10);
      const all = (await store.list()).filter((r) => (kind === null || r.kind === kind) && (status === null || r.status === status) && (record === null || r.items.some((i) => i.record === record)));
      if (status !== null && !CHANGE_STATUSES.includes(status as ChangeStatus)) return fail(400, `status is one of ${CHANGE_STATUSES.join(', ')}.`);
      const changes = [];
      for (const r of all) {
        const base = summary(r, today);
        if (record === null) { changes.push(base); continue; }
        // for a record's own page: the labels of its revisions this change names
        const facts = await itemFacts(deps, route, record);
        const item = r.items.find((i) => i.record === record)!;
        changes.push({ ...base, item: { ...item, ...(labelOf(facts, item.fromRev) === undefined ? {} : { fromLabel: labelOf(facts, item.fromRev) }), ...(labelOf(facts, item.toRev) === undefined ? {} : { toLabel: labelOf(facts, item.toRev) }) } });
      }
      return ok({ changes, required: await changeControlRequired(deps.docs) });
    }
    if (number === 'inbox' && action === undefined) {
      if (method !== 'GET') return fail(405, `${method} is not something this address accepts.`, 'It answers GET.');
      return await inbox(deps, store, user);
    }
    if (extra.length > 0) return fail(404, `${path} is not part of the server API.`);
    const r = await store.get(number);
    if (r === undefined) return fail(404, `There is no change ${number}.`, 'Changes are listed under History › Changes.');
    if (action === undefined) {
      if (method === 'GET') return await view(deps, route, r, user);
      if (method !== 'PUT') return fail(405, `${method} is not something this address accepts.`, 'It answers GET and PUT.');
      return checkIfMatch(ifMatch, changeTag(r), 'change', r.number) ?? (await edit(deps, route, store, r, request.body, user));
    }
    if (action === 'impact') {
      if (method !== 'GET') return fail(405, `${method} is not something this address accepts.`, 'It answers GET.');
      return await impact(deps, route, r);
    }
    if (!ACTIONS.includes(action as Action)) return fail(404, `${path} is not part of the server API.`, `Actions: ${ACTIONS.join(', ')}.`);
    if (method !== 'POST') return fail(405, `${method} is not something this address accepts.`, 'It answers POST.');
    return checkIfMatch(ifMatch, changeTag(r), 'change', r.number) ?? (await act(deps, route, store, r, action as Action, request.body, user, request));
  } catch (error) {
    if (error instanceof ChangeError) return fail(error.status, error.message, error.hint);
    throw error;
  }
}

