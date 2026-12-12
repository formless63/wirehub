/**
 * Releasing a change order (`specs/change-orders.md` §2): every to-revision through its existing
 * release step (`versions.ts`, `revisions.ts`), staged in one unit of work and committed once, so
 * the order's items are released together or not at all. The steps see `changeRelease` in their
 * deps: the approved order stands for a revision's own approval, and the release records the
 * order's number. Library records go first, then designs (a placed design before its parent), then
 * assemblies and custom items (a child item before its parent).
 */

import type { ApiRequest, ApiResponse, WorkbenchDeps } from '../api.ts';
import { commitUnit, publishCatalog } from '../catalog-commit.ts';
import { readItemRevisions } from '../item-revisions.ts';
import { releasePinnedByChange } from '../pinned-items.ts';
import type { StudioUser } from '../me.ts';
import { UnitOfWork } from '../storage/unit-of-work.ts';
import type { DomainEvent } from '../webhooks/events.ts';
import { itemFacts, releasePath, revisionContent, type Route } from './items.ts';
import { parseRecordKey, type ChangeEvent, type ChangeItem, type ChangeRecord } from './types.ts';

export type ReleaseOutcome =
  | { ok: true; released: { record: string; rev: number; label?: string }[]; events: DomainEvent[] }
  | { ok: false; response: ApiResponse };

const fail = (status: number, error: string, hint?: string, extra?: Record<string, unknown>): ApiResponse => ({ status, body: { error, ...(hint === undefined ? {} : { hint }), ...(extra ?? {}) } });

/** One kind of record in children-first order: `placed(item)` names the ids of the order it places. */
function childrenFirst(items: readonly ChangeItem[], placed: Map<string, string[]>): ChangeItem[] {
  const byId = new Map(items.map((i) => [parseRecordKey(i.record)!.id, i] as const));
  const out: ChangeItem[] = [];
  const done = new Set<string>();
  const visit = (id: string, path: Set<string>): void => {
    if (done.has(id) || path.has(id) || !byId.has(id)) return;
    path.add(id);
    for (const dep of placed.get(id) ?? []) visit(dep, path);
    done.add(id);
    out.push(byId.get(id)!);
  };
  for (const id of byId.keys()) visit(id, new Set());
  return out;
}

/**
 * Library records first; then designs, each after the designs of the order it places; then
 * assemblies and other custom items (their lines may pin any of those), each after the items of
 * the order its lines name.
 */
async function ordered(deps: WorkbenchDeps, items: readonly ChangeItem[]): Promise<ChangeItem[]> {
  const keyed = items.map((i) => ({ item: i, key: parseRecordKey(i.record) }));
  const defs = keyed.filter((k) => k.key?.type === 'definition' && k.key.kind !== 'items').map((k) => k.item);
  const designs = keyed.filter((k) => k.key?.type === 'design').map((k) => k.item);
  const generic = keyed.filter((k) => k.key?.type === 'definition' && k.key.kind === 'items').map((k) => k.item);
  const designNeeds = new Map<string, string[]>();
  for (const item of designs) {
    const id = parseRecordKey(item.record)!.id;
    const file = item.toRev === undefined ? undefined : await deps.versions?.read(id, item.toRev);
    designNeeds.set(id, (file?.design.instances.subassemblies ?? []).map((s) => s.def).filter((d) => d !== id));
  }
  const itemNeeds = new Map<string, string[]>();
  if (generic.length > 0 && deps.docs !== undefined) {
    for (const item of generic) {
      const id = parseRecordKey(item.record)!.id;
      const file = item.toRev === undefined ? undefined : (await readItemRevisions(deps.docs, 'items', id)).revisions.find((r) => r.rev === item.toRev);
      itemNeeds.set(id, (file?.structure ?? []).map((l) => l.child.id).filter((d) => d !== id));
    }
  }
  return [...defs, ...childrenFirst(designs, designNeeds), ...childrenFirst(generic, itemNeeds)];
}

export async function releaseChangeOrder(deps: WorkbenchDeps, route: Route, order: ChangeRecord, user: StudioUser, request: ApiRequest, acknowledge: boolean, event: ChangeEvent): Promise<ReleaseOutcome> {
  const uow = new UnitOfWork(deps);
  const staged: WorkbenchDeps = { ...uow.deps, changeRelease: { number: order.number } };
  const as = request.user === undefined ? {} : { user: request.user };
  const released: { record: string; rev: number; label?: string }[] = [];
  const events: DomainEvent[] = [];
  const toAcknowledge: { record: string; label: string; issues: unknown[] }[] = [];
  for (const item of await ordered(deps, order.items)) {
    const facts = await itemFacts(staged, route, item.record);
    const name = facts?.partNumber ?? facts?.label ?? item.record;
    if (item.toRev === undefined) return { ok: false, response: fail(409, `${name} has no new revision on ${order.number}.`, 'Nothing was released. Withdraw the order, pick the saved revision and submit it again.') };
    const to = facts?.revisions.find((r) => r.rev === item.toRev);
    if (to === undefined) return { ok: false, response: fail(409, `${name} has no saved revision ${item.toRev}.`, 'Nothing was released.') };
    // released by this order already (a retry after its status was not written): nothing to do
    if (to.released && to.changeOrder === order.number) { released.push({ record: item.record, rev: item.toRev, label: to.label }); continue; }
    if (to.released) return { ok: false, response: fail(409, `${name} ${to.label} is released already, outside ${order.number}.`, 'Nothing was released. Withdraw the order and change the item.') };
    const content = await revisionContent(staged, route, item.record, item.toRev);
    if (content === undefined) return { ok: false, response: fail(409, `${name} ${to.label} could not be read.`, 'Nothing was released.') };
    if (item.toHash !== undefined && item.toHash !== content.hash) {
      return { ok: false, response: fail(409, `${name} ${to.label} changed since ${order.number} was submitted.`, 'Nothing was released. Withdraw the order and submit it again, so the reviewers see what is released.') };
    }
    const answer = await route({
      method: 'POST', path: releasePath(item.record, item.toRev)!, headers: { 'if-match': content.tag },
      body: { comment: `${order.number}: ${order.title}`, ...(acknowledge ? { acknowledge: true } : {}) }, ...as,
    }, staged);
    if (answer.status === 409 && (answer.body as { needsAcknowledgement?: boolean } | null)?.needsAcknowledgement === true) {
      toAcknowledge.push({ record: item.record, label: `${name} ${to.label}`, issues: (answer.body as { issues?: unknown[] }).issues ?? [] });
      continue;
    }
    if (answer.status >= 400) {
      const b = (answer.body ?? {}) as { error?: string; hint?: string };
      return { ok: false, response: fail(answer.status, `${name} ${to.label}: ${b.error ?? `refused (${answer.status})`}`, `Nothing was released.${b.hint === undefined ? '' : ` ${b.hint}`}`) };
    }
    // a board record's revision: the board item's revision it is a build of is released with it
    const key = parseRecordKey(item.record);
    const board = key?.type === 'definition' ? await releasePinnedByChange(staged, key.kind, key.id, user.name) : undefined;
    events.push(...(board?.events ?? []));
    const after = await itemFacts(staged, route, item.record);
    released.push({ record: item.record, rev: item.toRev, ...(after?.revisions.find((r) => r.rev === item.toRev)?.label === undefined ? {} : { label: after!.revisions.find((r) => r.rev === item.toRev)!.label }) });
    events.push(...(answer.events ?? []));
  }
  if (toAcknowledge.length > 0) {
    return { ok: false, response: fail(409, `${toAcknowledge.length} of the revisions have unresolved items to acknowledge.`, 'Nothing was released. Fix them in new revisions, or acknowledge them and release the order.', { needsAcknowledgement: true, items: toAcknowledge }) };
  }
  // committed as a batch with its own message (the history names it `Release CO-00001: …`)
  uow.orderRelease = { order, event };
  const committed = await commitUnit(uow, { method: 'POST', path: '/api/batch', body: { message: `Release ${order.number}: ${order.title}` }, ...as }, { status: 200, body: { released } });
  if (committed.status >= 400) return { ok: false, response: committed };
  if (uow.changes.length > 0) await publishCatalog(deps);
  return { ok: true, released, events };
}
