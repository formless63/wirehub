/**
 * `/api/inventory/offers` (dated supplier offers, `offers.ts`) and the optional sourcing view a
 * build answers with (`rollup.ts`). Mounted by the inventory router, so the same gate, events and
 * "no inventory → 501" apply.
 *
 *   GET    /api/inventory/offers?item=<kind>:<id>   newest first (all offers without `item`)
 *   POST   /api/inventory/offers                    { item, supplier, offeredOn?, price?, currency?, unit?, pack?, supplierRef?, note? }
 *   DELETE /api/inventory/offers/:id
 */

import { deriveBomSheet } from '@wirehub/docs';
import type { CableDesign, Db } from '@wirehub/model';
import type { ModuleRegistry } from '@wirehub/modules';

import type { ApiResponse } from '../api.ts';
import type { ShortageLine } from '../inventory/requirements.ts';
import { ITEM_KINDS, InventoryError, itemKey, type Allowance, type ItemKind, type Lot } from '../inventory/types.ts';
import { OFFER_ID, offerInput, type Offer, type OfferStore } from './offers.ts';
import { previewSources, type PurchasingLine } from './purchasing.ts';
import { livePricing } from './pricing.ts';
import { sourcingOf, type PlanningTotal, type SourcingSummary } from './rollup.ts';

export const OFFER_ROUTES = ['GET    /api/inventory/offers', 'POST   /api/inventory/offers', 'DELETE /api/inventory/offers/:id'] as const;

const fail = (status: number, error: string, hint?: string): ApiResponse => ({ status, body: { error, ...(hint === undefined ? {} : { hint }) } });

export async function handleOffers(method: string, id: string | undefined, query: URLSearchParams, body: unknown, offers: OfferStore | undefined, actor: string, now: string): Promise<ApiResponse> {
  if (offers === undefined) return fail(501, 'This hub keeps no supplier offers.');
  if (id === undefined) {
    if (method === 'GET') {
      const raw = query.get('item');
      if (raw === null) return { status: 200, body: { offers: await offers.list() } };
      const [kind, ...rest] = raw.split(':');
      if (!(ITEM_KINDS as readonly unknown[]).includes(kind) || rest.length === 0) return fail(400, 'item is <kind>:<id>.');
      return { status: 200, body: { offers: await offers.list([{ kind: kind as ItemKind, id: rest.join(':') }]) } };
    }
    if (method === 'POST') {
      const offer = offerInput(body, actor, now);
      await offers.add(offer);
      return { status: 201, body: { offer } };
    }
    return fail(405, `${method} is not something this address accepts.`, 'It answers GET and POST.');
  }
  if (method !== 'DELETE') return fail(405, `${method} is not something this address accepts.`, 'It answers DELETE.');
  if (!OFFER_ID.test(id)) return fail(400, `'${id}' is not an offer id.`);
  if (!(await offers.remove(id))) throw new InventoryError(404, `There is no offer '${id}'.`);
  return { status: 200, body: { deleted: id } };
}

/** The build view's optional sourcing: cost and waste for its shortage lines. Never fails a build: a broken offer store just leaves it out. */
export async function buildSourcing(lines: readonly ShortageLine[], build: { buildQty: number; allowance: Allowance }, lotsByItem: ReadonlyMap<string, Lot[]>, offers: OfferStore | undefined, db: Db, today: string): Promise<{ sourcing?: SourcingSummary; sources: PurchasingLine[]; offersUnavailable?: boolean }> {
  let offersUnavailable = false;
  let list: Offer[] = [];
  try {
    if (offers !== undefined) list = await offers.list(lines.map((l) => l.item));
  } catch {
    offersUnavailable = true;
  }
  const byItem = new Map<string, Offer[]>();
  for (const o of list) byItem.set(itemKey(o.item), [...(byItem.get(itemKey(o.item)) ?? []), o]);
  return { sourcing: sourcingOf(lines, build, lotsByItem, byItem, db, today), sources: previewSources(lines, byItem, today), offersUnavailable };
}

/**
 * The planning cost of a build: the BOM's own roll-up at `buildQty` with live planning prices, so
 * the build view shows the figure the BOM and the lineup show. Undefined when nothing is priced.
 */
export async function planningTotal(design: CableDesign, db: Db, buildQty: number, offers: OfferStore | undefined, today: string): Promise<PlanningTotal | undefined> {
  try {
    const cost = deriveBomSheet(design, db, { depictions: false, buildQty, pricing: await livePricing(offers, today) }).cost;
    if (cost === undefined) return undefined;
    return { unit: cost.total, build: cost.buildTotal, ...(cost.currency === undefined ? {} : { currency: cost.currency }), buildQty: cost.buildQty, unpriced: cost.unpriced.length, foreign: cost.foreign.length };
  } catch {
    return undefined;
  }
}

/** One figure for per-currency totals, from the first module that offers a cost conversion (API 1.8 `costing`); the base holds no rates. */
export function convertedCost(registry: ModuleRegistry | undefined, totals: Readonly<Record<string, number>>, design: CableDesign, db: Db): SourcingSummary['converted'] {
  for (const m of registry?.modules ?? []) {
    if (m.costing === undefined) continue;
    try {
      const out = m.costing.convert({ totals, design, db });
      if (out !== undefined) return out;
    } catch {
      // a module's conversion that throws is no conversion
    }
  }
  return undefined;
}
