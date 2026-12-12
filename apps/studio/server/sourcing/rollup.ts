/**
 * The optional side of a build's shortage list (`requirements.ts` `shortage`): what the build would
 * cost and, for cut stock, where the length goes. Pure: shortage lines, lots, offers and the
 * library in, numbers out. Nothing here is required — a hub with no prices gets no cost at all, and
 * a part without a price is counted as unpriced, never as free.
 *
 * Cost, per line:
 * - what comes **from stock** is priced from the lots it would come out of, oldest received first
 *   (Assigned reels or FIFO over free lots), at each lot's own `unitCost`; a lot without a cost leaves that part
 *   unpriced;
 * - what must be **bought** is priced at the planning price (`planningPrice` in `@wirehub/model`,
 *   the BOM's and the lineup's resolution order): the newest dated offer on or before today, in
 *   whole packs when it names a pack, else the record's catalog `cost` (its price break, at least its
 *   minimum order);
 * - a line whose need is open (a run with no length) is priced on its lower bound and says so.
 * This is the **stock cost**: the planning cost of the same build (the BOM's roll-up) is returned
 * beside it (`planning`). Currencies are never converted here: a total is kept per currency.
 *
 * Waste, per cut-stock (length) line whose cuts are known: the per-cut allowance and the scrap
 * percentage, the cuts placed on the free reels (best fit, longest cut first — a cut never spans
 * two reels), the offcuts left shorter than any cut of this build (drops), and what must be bought,
 * in packs when a current offer names a pack size.
 */

import type { ConvertedCost } from '@wirehub/modules';
import { costUnit, findComponent, findConnector, findMechanical, findPcba, findWire, planningPrice, type Db, type PartCost } from '@wirehub/model';

import type { ShortageLine } from '../inventory/requirements.ts';
import { cutLengths, planCuts } from '../inventory/cuts.ts';
import { freeOf, roundQty, type Allowance, type Lot } from '../inventory/types.ts';
import { basePack, basePrice, offerDim, type Offer } from './offers.ts';
import { planningOfferOf } from './pricing.ts';

export interface CostPart {
  from: 'stock' | 'offer' | 'catalog';
  /** base unit */
  qty: number;
  amount?: number;
  currency?: string;
  supplier?: string;
  offeredOn?: string;
  /** whole packs bought, and what one holds (base unit) */
  packs?: number;
  pack?: number;
}

export interface LineCost {
  parts: CostPart[];
  /** the line's whole cost, when every part is priced in one currency */
  amount?: number;
  currency?: string;
  /** priced on the open need's lower bound */
  atLeast?: boolean;
  /** why there is no `amount` */
  reason?: string;
}

export interface Waste {
  /** the cut lengths themselves, every unit */
  cut: number;
  /** the per-cut allowance (strip, trim, service) */
  allowance: number;
  /** the scrap percentage */
  scrap: number;
  /** cut from free reels */
  fromStock: number;
  /** offcuts left on the reels used, shorter than any cut of this build */
  drop: number;
  /** cuts no free reel holds: to buy */
  buy: number;
  /** whole packs to buy (when a current offer names a pack) and their size */
  packs?: number;
  pack?: number;
  /** what the new packs leave over, kept as stock */
  leftover?: number;
  /** a cut longer than one pack: the pack count cannot hold it */
  tooLong?: number;
}

export interface SourcingLine {
  key: string;
  cost?: LineCost;
  waste?: Waste;
}

export interface SourcingSummary {
  lines: SourcingLine[];
  /** the build's cost, per currency (`''` = no currency named) */
  totals: Record<string, number>;
  /** lines that need something and have no whole price */
  unpriced: number;
  /** some line was priced on a lower bound */
  atLeast: boolean;
  /** offers on file for the build's items (current or not), so the client can say "none yet" quietly */
  offers: number;
  /** the totals in one currency, from a module's cost conversion (`costing.convert`; absent without one) */
  converted?: ConvertedCost;
  /** the planning cost of the same build: the BOM's roll-up at this quantity (`planningPrice`), beside the stock cost above */
  planning?: PlanningTotal;
}

export interface PlanningTotal {
  /** one unit, and the whole build */
  unit: number;
  build: number;
  currency?: string;
  buildQty: number;
  /** BOM lines without a planning price (the figure is then a floor) */
  unpriced: number;
  /** priced lines in another currency, left out */
  foreign: number;
}

const r2 = (n: number): number => Math.round(n * 1e4) / 1e4 + 0;

function catalogCost(db: Db, line: ShortageLine): { cost: PartCost; isWire: boolean } | undefined {
  const { kind, id } = line.item;
  const found = kind === 'wires' ? findWire(db, id) : kind === 'connectors' ? findConnector(db, id) : kind === 'components' ? findComponent(db, id) : kind === 'pcbas' ? findPcba(db, id) : kind === 'mechanicals' ? findMechanical(db, id) : undefined;
  const cost = (found as { cost?: PartCost } | undefined)?.cost;
  return cost === undefined ? undefined : { cost, isWire: kind === 'wires' };
}

/** Assigned reels or FIFO over free lots: the price of taking `qty` out of stock. */
function stockPart(qty: number, lots: readonly Lot[], fallbackCurrency: string | undefined, cutPlan?: ShortageLine['cutPlan']): CostPart {
  const shares = cutPlan && new Map(cutPlan.reels.map(r => [r.lot, r.used]));
  let left = qty;
  let amount = 0;
  let currency: string | undefined;
  let priced = true;
  for (const lot of [...lots].sort((a, b) => a.receivedAt.localeCompare(b.receivedAt) || a.id.localeCompare(b.id))) {
    if (left <= 0) break;
    const take = Math.min(left, shares ? shares.get(lot.id) ?? 0 : freeOf(lot));
    if (take <= 0) continue;
    left = roundQty(left - take);
    const cur = lot.currency ?? fallbackCurrency;
    if (lot.unitCost === undefined || (currency !== undefined && cur !== currency)) {
      priced = false;
      continue;
    }
    currency = cur;
    amount += take * lot.unitCost;
  }
  // more than the lots hold (held or used elsewhere): the rest has no lot to price it
  if (left > 0) priced = false;
  return { from: 'stock', qty, ...(priced ? { amount: r2(amount), ...(currency === undefined ? {} : { currency }) } : {}) };
}

/** The priced unit of a line: a piece, a metre of length, else the inventory's base unit (g, ml). */
const pricedUnit = (line: ShortageLine): 'each' | 'm' | 'base' => (line.dim === 'count' ? 'each' : line.dim === 'length' ? 'm' : 'base');

/** The offer the planning price reads (`planningPrice`): the newest priced one on or before today. */
function newestOffer(offers: readonly Offer[], line: ShortageLine, today: string): Offer | undefined {
  return offers.filter((o) => offerDim(o) === line.dim && o.offeredOn <= today && basePrice(o) !== undefined).sort((a, b) => b.offeredOn.localeCompare(a.offeredOn) || b.createdAt.localeCompare(a.createdAt))[0];
}

/**
 * Buying `qty` (base unit) at the planning price (`planningPrice`, the BOM's resolution order): the
 * newest dated offer in whole packs, else the record's `cost` at its break and minimum order.
 * `packsOf` overrides the pack count (cuts cannot span packs).
 */
function buyPart(qty: number, line: ShortageLine, offers: readonly Offer[], db: Db, today: string, packsOf?: (pack: number) => number | undefined): CostPart {
  const unit = pricedUnit(line);
  const scale = unit === 'm' ? 1000 : 1;
  const cat = catalogCost(db, line);
  // a record price is per piece or per metre: it prices a count or a length, never a mass or a volume
  const cost = cat !== undefined && unit !== 'base' && costUnit(cat.cost, cat.isWire) === unit ? cat.cost : undefined;
  const price = planningPrice(qty / scale, { offers: offers.flatMap((o) => planningOfferOf(o, unit) ?? []), ...(cost === undefined ? {} : { cost }), today, ...(db.rules?.costing?.currency === undefined ? {} : { currency: db.rules.costing.currency }) });
  if (price === undefined) return { from: 'offer', qty };
  const pack = price.pack === undefined ? undefined : roundQty(price.pack * scale);
  const packs = pack === undefined ? undefined : (packsOf?.(pack) ?? price.packs);
  const amount = packs === undefined || pack === undefined ? price.amount : packs * (pack / scale) * price.unitPrice;
  return {
    from: price.from === 'offer' ? 'offer' : 'catalog',
    qty,
    amount: r2(amount),
    ...(price.currency === undefined ? {} : { currency: price.currency }),
    ...(price.supplier === undefined ? {} : { supplier: price.supplier }),
    ...(price.offeredOn === undefined ? {} : { offeredOn: price.offeredOn }),
    ...(packs === undefined || pack === undefined ? {} : { packs, pack }),
  };
}

// Best-fit decreasing for the individual continuous cuts that still have to be bought.
export function packCuts(unplaced: readonly number[], packOf: number): number[] {
  const packs: number[] = [];
  for (const c of [...unplaced].sort((a, b) => b - a)) {
    let at = -1;
    for (let i = 0; i < packs.length; i++) if (packs[i]! >= c && (at === -1 || packs[i]! < packs[at]!)) at = i;
    if (at === -1) packs.push(roundQty(packOf - c));
    else packs[at] = roundQty(packs[at]! - c);
  }
  return packs;
}

function wasteOf(line: ShortageLine, allowance: Allowance, buildQty: number, lots: readonly Lot[], packOf: number | undefined): Waste | undefined {
  if (line.dim !== 'length' || line.needed === undefined || line.pieces === undefined || line.pieces.length === 0) return undefined;
  const lengths = cutLengths(line.pieces, allowance);
  const fit = line.cutPlan ?? planCuts(lengths, buildQty, lots);
  const cut = roundQty(line.pieces.reduce((s, mm) => s + mm, 0) * buildQty);
  const allowanceTotal = roundQty(allowance.perCutMm * line.pieces.length * buildQty);
  const scrap = Math.max(0, roundQty(line.needed - cut - allowanceTotal));
  const shortest = lengths.reduce((a, b) => Math.min(a, b), Infinity);
  const drop = roundQty(fit.reels.reduce((sum, r) => sum + (r.used > 0 && r.remaining < shortest ? r.remaining : 0), 0));
  const out: Waste = { cut, allowance: allowanceTotal, scrap, fromStock: roundQty(line.needed - fit.missing), drop, buy: fit.missing };
  if (packOf !== undefined && out.buy > 0) {
    const unplaced = fit.cuts.filter(c => !c.lot).map(c => c.qty);
    const tooLong = unplaced.filter((c) => c > packOf);
    if (tooLong.length > 0) out.tooLong = tooLong.reduce((a, b) => Math.max(a, b), 0);
    else {
      const packs = packCuts(unplaced, packOf);
      out.packs = packs.length;
      out.pack = packOf;
      out.leftover = roundQty(packs.reduce((s, l) => s + l, 0));
    }
  }
  return out;
}

export function sourcingOf(
  lines: readonly ShortageLine[],
  build: { buildQty: number; allowance: Allowance },
  lotsByItem: ReadonlyMap<string, readonly Lot[]>,
  offersByItem: ReadonlyMap<string, readonly Offer[]>,
  db: Db,
  today: string,
): SourcingSummary {
  const fallback = db.rules?.costing?.currency;
  const totals: Record<string, number> = {};
  let unpriced = 0;
  let atLeast = false;
  let anyPrice = false;
  let offerCount = 0;
  const out: SourcingLine[] = [];
  for (const line of lines) {
    const key = `${line.item.kind}:${line.item.id}`;
    const lots = (lotsByItem.get(key) ?? []).filter((l) => l.dim === line.dim);
    const offers = offersByItem.get(key) ?? [];
    offerCount += offers.length;
    // the pack a cut-stock purchase would come in: the one the planning price buys from
    const packed = newestOffer(offers, line, today);
    const waste = wasteOf(line, build.allowance, build.buildQty, lots, packed === undefined ? undefined : basePack(packed));
    const want = line.needed ?? line.neededAtLeast;
    const entry: SourcingLine = { key, ...(waste === undefined ? {} : { waste }) };
    if (want !== undefined && want > 0) {
      const short = line.short ?? line.shortAtLeast ?? 0;
      const buy = waste?.buy ?? short;
      const fromStock = Math.max(0, roundQty(want - buy));
      const parts: CostPart[] = [];
      if (fromStock > 0) parts.push(stockPart(fromStock, lots, fallback, line.cutPlan));
      if (buy > 0) parts.push(buyPart(buy, line, offers, db, today, waste?.packs === undefined ? undefined : (pack) => (pack === waste.pack ? waste.packs : undefined)));
      const cost: LineCost = { parts, ...(line.needed === undefined ? { atLeast: true } : {}) };
      const currencies = new Set(parts.map((p) => p.currency ?? ''));
      if (parts.some((p) => p.amount !== undefined)) anyPrice = true;
      if (parts.some((p) => p.amount === undefined)) cost.reason = parts.find((p) => p.amount === undefined)!.from === 'stock' ? 'a lot has no cost' : 'no price to buy';
      else if (currencies.size > 1) cost.reason = `mixed currencies (${[...currencies].filter((c) => c !== '').join(', ')})`;
      else {
        cost.amount = r2(parts.reduce((s, p) => s + p.amount!, 0));
        const currency = [...currencies][0]!;
        if (currency !== '') cost.currency = currency;
        totals[currency] = r2((totals[currency] ?? 0) + cost.amount);
        if (cost.atLeast === true) atLeast = true;
      }
      if (cost.amount === undefined) unpriced += 1;
      entry.cost = cost;
    }
    out.push(entry);
  }
  // no price anywhere: no cost at all, rather than a column of "unpriced"
  if (!anyPrice) for (const l of out) delete l.cost;
  return { lines: out, totals, unpriced: anyPrice ? unpriced : 0, atLeast, offers: offerCount };
}
