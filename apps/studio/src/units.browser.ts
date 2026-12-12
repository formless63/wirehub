/** Built units and their test results over the workbench API (`server/units/api.ts`, `src/units.ts`). */

import type { Outcome } from '@wirehub/editor-react';

import { request } from './definitions.browser.ts';
import type { FirmwareCommission } from './firmware-commission.ts';
import type { PlanGroup, UnitCoverage, QueueFilter, UnitTestKind, BuiltUnit, UnitTestInput, UnitTestView } from './units.ts';

// under the inventory key: any inventory write (a new batch, a result) refetches them
export const unitsKey = (design?: string) => (design === undefined ? (['inventory', 'units'] as const) : (['inventory', 'units', design] as const));
export const unitKey = (id: string) => ['inventory', 'unit', id] as const;
export const unitCommissionsKey = (id: string) => ['inventory', 'unit', id, 'commissions'] as const;

const enc = encodeURIComponent;

interface UnitPage { groups?: PlanGroup[]; units: BuiltUnit[]; total?: number; nextOffset?: number }
export interface UnitScope { product?: string; variant?: string; snapshot?: string; design?: string; rev?: number | 'draft' }
function scopeParams({ design, rev, product, variant, snapshot }: UnitScope): URLSearchParams {
  const params = new URLSearchParams();
  if (design !== undefined) params.set('design', design);
  if (rev !== undefined) params.set('rev', String(rev));
  if (product) params.set('product', product);
  if (variant) params.set('variant', variant);
  if (snapshot) params.set('snapshot', snapshot);
  return params;
}
export function scanUnit(ref: string, scope: UnitScope): Promise<Outcome<{ id: string }>> {
  const params = scopeParams(scope);
  params.set('scan', ref);
  return request(`/api/units?${params}`);
}
export function fetchUnits(design?: string, offset = 0, limit?: number, rev?: UnitScope['rev'], plan?: UnitTestKind, queue?: QueueFilter, selection?: Pick<UnitScope, 'product' | 'variant' | 'snapshot'>): Promise<Outcome<UnitPage>> {
  const params = scopeParams({ ...selection, design, rev });
  if (plan) params.set('plan', plan);
  if (queue && plan) params.set('queue', queue);
  if (offset > 0) params.set('offset', String(offset));
  if (limit !== undefined) params.set('limit', String(limit));
  return request(`/api/units${params.size === 0 ? '' : `?${params}`}`);
}
export const fetchUnit = (id: string): Promise<Outcome<{ unit: BuiltUnit; tests: UnitTestView[] }>> => request(`/api/units/${enc(id)}`);
export const fetchTestTarget = (id: string, kind: UnitTestKind): Promise<Outcome<{ latest?: number; target?: UnitCoverage }>> =>
  request(`/api/units/${enc(id)}?plan=${kind}`);
export const recordUnitTest = (id: string, input: UnitTestInput): Promise<Outcome<{ test: UnitTestView }>> => request(`/api/units/${enc(id)}/tests`, { method: 'POST', body: input });

type Listed = FirmwareCommission & { projectLabel?: string };

/** Commissioning of a unit, by its id and (for records made before the link) its serial. */
export async function fetchUnitCommissions(unit: Pick<BuiltUnit, 'id' | 'serial'>): Promise<Listed[]> {
  const out = new Map<string, Listed>();
  for (const ref of [unit.id, unit.serial]) {
    if (ref === undefined) continue;
    const got = await request<{ commissions: Listed[] }>(`/api/firmware/commissions?unit=${enc(ref)}`);
    if (got.ok) for (const c of got.value.commissions) out.set(c.id, c);
  }
  return [...out.values()].sort((a, b) => b.performedAt.localeCompare(a.performedAt));
}
