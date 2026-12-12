/**
 * Built units and their test results (`src/units.ts`, `docs/inventory.md` § Units and test results):
 *
 *   GET  /api/units?design=<id>      the built units (of one design), newest batch first, each with
 *                                    its latest result per kind and whether it still applies
 *   GET  /api/units/:unit            one unit and every result recorded on it
 *   POST /api/units/:unit/tests      { kind, result, note? } → 201 { test }
 *
 * Units are read from the inventory's design batches; results live in their own append-only store
 * (`store.ts`). Not catalog data: no unit of work or change set. A write raises `inventory.changed`.
 */

import { randomBytes } from 'node:crypto';

import { unitTestInputProblems, type QueueFilter, type BuiltUnit, type UnitTest, type UnitTestInput, type UnitTestKind } from '../../src/units.ts';
import type { ApiResponse } from '../api.ts';
import type { EventHub } from '../events.ts';
import type { InventoryStore } from '../inventory/store.ts';
import { actorName, type StudioUser } from '../me.ts';
import { coverageFor, latestRev, withApplicability, type CoverageDeps } from './coverage.ts';
import { testQueue } from './queue.ts';
import { MAX_UNITS, designBatches, resolveUnitRef, unitRowById, unitsOfBatches, type UnitRow } from './resolve.ts';
import type { UnitTestStore } from './store.ts';

export const UNIT_ROUTES = [
  'GET    /api/units',
  'GET    /api/units/:unit',
  'POST   /api/units/:unit/tests',
] as const;

export interface UnitDeps extends CoverageDeps {
  inventory?: InventoryStore;
  unitTests?: UnitTestStore;
  events?: EventHub;
}

export const isUnitsPath = (path: string): boolean => /^\/api\/units(?:\/|$|\?)/.test(path);

const fail = (status: number, error: string, hint?: string): ApiResponse => ({ status, body: { error, ...(hint === undefined ? {} : { hint }) } });
async function labelsOf(deps: UnitDeps): Promise<Map<string, string>> {
  return new Map((await deps.designs.list()).map((d) => [d.id, d.label]));
}

/** One built unit by its id; undefined when its batch or place does not exist. */
async function unitById(deps: UnitDeps, id: string): Promise<UnitRow | undefined> {
  if (deps.inventory === undefined) return undefined;
  return unitRowById(deps.inventory, id, await labelsOf(deps));
}

async function latestOf(deps: UnitDeps, design: string, tests: UnitTest[]): Promise<BuiltUnit['latest']> {
  const newest: UnitTest[] = [];
  const seen = new Set<UnitTestKind>();
  for (const t of tests) {
    if (seen.has(t.kind)) continue;
    seen.add(t.kind);
    newest.push(t);
  }
  const views = await withApplicability(deps, design, newest);
  return Object.fromEntries(views.map((v) => [v.kind, v]));
}

export async function handleUnitsRequest(request: { method: string; path: string; body?: unknown; user?: StudioUser }, deps: UnitDeps, fallbackUser: StudioUser): Promise<ApiResponse> {
  if (deps.inventory === undefined) return fail(501, 'This hub keeps no inventory.', 'Run it with a data directory or a database.');
  const store = deps.unitTests;
  const method = request.method.toUpperCase();
  const [pathPart, queryPart = ''] = request.path.split('?');
  const query = new URLSearchParams(queryPart);
  const [, , id, action, extra] = (pathPart ?? '').split('/').filter((p) => p !== '').map((p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return p;
    }
  });

  if (id === undefined) {
    if (method !== 'GET') return fail(405, 'GET only.');
    const design = query.get('design') ?? undefined;
    const rev = query.get('rev');
    if (rev !== null && rev !== 'draft' && !/^\d+$/.test(rev)) return fail(400, 'Choose a saved revision or draft.');
    const product = query.get('product');
    const variant = query.get('variant');
    const snapshot = query.get('snapshot');
    if ((product === null) !== (variant === null)) return fail(400, 'Choose both a product and a variant.');
    const matches = (designId: string, builtRev?: number, v?: UnitRow['buildVariant']) =>
      (product === null || (v?.product === product && v?.variant === variant)) &&
      (snapshot === null || (v?.hash ?? 'base') === snapshot) &&
      (design === undefined || design === designId) && (rev === null || rev === String(builtRev ?? 'draft'));
    const scan = query.get('scan')?.trim();
    if (scan !== undefined) {
      const found = await resolveUnitRef(deps, scan);
      const row = found && await unitRowById(deps.inventory, found);
      if (!row) return fail(404, 'No unique match. Scan the full unit ID or a unique serial.');
      if (!matches(row.design, row.rev, row.buildVariant)) return fail(409, 'This unit is outside the selected design, variant or revision.');
      return { status: 200, body: { id: row.id } };
    }
    const kind = query.get('plan');
    if (kind !== null && kind !== 'continuity' && kind !== 'bench') return fail(400, 'Choose continuity or bench.');
    const filter = query.get('queue') ?? 'pending';
    if (!['pending', 'review', 'failed', 'stale', 'unknown', 'passed', 'all'].includes(filter)) return fail(400, 'Unknown test queue.');
    const offset = Number(query.get('offset') ?? 0);
    const limit = Number(query.get('limit') ?? MAX_UNITS);
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > MAX_UNITS) {
      return fail(400, `Use a non-negative offset and a limit of 1 to ${MAX_UNITS} units.`);
    }
    const batches = (await designBatches(deps.inventory, design)).filter(b => b.item.kind === 'designs' && matches(b.item.id, b.rev, b.buildVariant));
    const labels = await labelsOf(deps);
    const page = { ...deps, coverageCache: new Map(), latestCache: new Map() };
    const history = kind ? await store?.list({ design }) ?? [] : undefined;
    const queue = kind && history && await testQueue(page, batches, history, labels, kind, filter as QueueFilter, offset, limit);
    const total = queue ? queue.total : batches.reduce((n, b) => n + Math.floor(b.units), 0);
    const units = queue ? queue.rows : unitsOfBatches(batches, labels, offset, limit);
    const ids = new Set(units.map(u => u.id));
    const tests = store === undefined || !ids.size ? [] : history ? history.filter(t => ids.has(t.unit)) : await store.list({ units: ids });
    const byUnit = new Map<string, UnitTest[]>();
    for (const t of tests) byUnit.set(t.unit, [...(byUnit.get(t.unit) ?? []), t]);
    // Only share computed coverage inside this response. A saved revision can be reopened.
    const out: BuiltUnit[] = [];
    for (const u of units) {
      const mine = byUnit.get(u.id) ?? [];
      out.push({ ...u, latest: mine.length === 0 ? {} : await latestOf(page, u.design, mine), tests: mine.length });
    }
    return { status: 200, body: { units: out, total, ...(queue ? { groups: queue.groups } : {}), ...(offset + units.length < total ? { nextOffset: offset + units.length } : {}), ...(design === undefined ? {} : { design }) } };
  }

  const unit = await unitById(deps, id);
  if (unit === undefined) return fail(404, `There is no built unit '${id}'.`, 'GET /api/units lists them.');

  if (action === undefined) {
    if (method !== 'GET') return fail(405, 'GET only; record a result with POST …/tests.');
    const plan = query.get('plan');
    if (plan !== null) {
      if (plan !== 'continuity' && plan !== 'bench') return fail(400, 'Choose continuity or bench.');
      const latest = await latestRev(deps, unit.design);
      const target = latest === undefined ? undefined : await coverageFor(deps, unit.design, latest, plan, unit.buildVariant, true);
      return { status: 200, body: { latest, target } };
    }
    const tests = store === undefined ? [] : await store.list({ unit: unit.id });
    const views = await withApplicability(deps, unit.design, tests);
    return { status: 200, body: { unit: { ...unit, latest: tests.length === 0 ? {} : await latestOf(deps, unit.design, tests), tests: tests.length }, tests: views } };
  }

  if (action === 'tests' && extra === undefined) {
    if (method !== 'POST') return fail(405, 'POST only.');
    if (store === undefined) return fail(501, 'This hub keeps no test results.');
    const problems = unitTestInputProblems(request.body);
    if (problems.length > 0) return { status: 400, body: { error: 'The result cannot be saved.', problems } };
    const input = request.body as UnitTestInput;
    const user = request.user ?? fallbackUser;
    const target = input.target;
    const coverage = await coverageFor(deps, unit.design, target?.rev ?? unit.rev, input.kind, unit.buildVariant, !!target);
    if (unit.buildVariant && !coverage) return fail(409, 'This variant plan cannot be verified. Check the SKU, drawing, length and saved revision.');
    if (target && (coverage?.sha !== target.sha || (await latestRev(deps, unit.design)) !== target.rev))
      return fail(409, 'The test plan changed or is no longer the latest save.', 'Reopen Result and check the latest plan before recording a new result.');
    const note = typeof input.note === 'string' && input.note.trim() !== '' ? input.note.trim() : undefined;
    const test: UnitTest = {
      id: `ut-${randomBytes(5).toString('hex')}`,
      unit: unit.id,
      design: unit.design,
      kind: input.kind,
      result: input.result,
      ...(note === undefined ? {} : { note }),
      ...(coverage === undefined ? {} : { coverage }),
      at: new Date().toISOString(),
      by: actorName(user) ?? user.email ?? 'unknown',
    };
    // ?dryRun=1: the result is checked and shown as it would be saved; nothing is written
    if (query.get('dryRun') === '1') {
      const [preview] = await withApplicability(deps, unit.design, [test]);
      return { status: 200, body: { dryRun: true, status: 201, body: { test: preview ?? test } } };
    }
    await store.add(test);
    deps.events?.publish({ type: 'inventory' });
    const [view] = await withApplicability(deps, unit.design, [test]);
    return {
      status: 201,
      body: { test: view ?? test },
      events: [{ type: 'inventory.changed', subject: { kind: 'batch', id: unit.batch }, summary: { action: 'unit-tested', unit: unit.id, kind: test.kind, result: test.result } }],
    };
  }
  return fail(404, `${request.path} is not a units address.`);
}
