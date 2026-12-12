/** Read-only projection. Material newly available after reservation can cover only one build. */
import type { Db } from '@wirehub/model';

import { planCuts } from '../inventory/cuts.ts';
import { routeHint, type RouteHint, type ShortageLine } from '../inventory/requirements.ts';
import { freeOf, itemKey, roundQty, type Dimension, type ItemRef, type Lot, type Reservation } from '../inventory/types.ts';
import { basePack, currentOffers, type Offer } from './offers.ts';
import { packCuts } from './rollup.ts';

type Bucket = 'buy' | 'missing' | 'reel' | 'make' | 'review' | 'stock' | 'exception';
export interface PurchasingLine {
  item: ItemRef;
  label: string;
  partNumber?: string;
  dim: Dimension;
  bucket: Bucket;
  qty: number;
  supplier?: string;
  supplierRef?: string;
  pack?: number;
  packs?: number;
  longest?: number;
  reasons: string[];
  origins: { buildVariant?: Reservation['buildVariant']; reservation: string; design: string; rev?: number; qty: number; reason?: string; batch?: string }[];
}

// Use the same supplier and whole-pack calculation before and after a hold.
function source(item: ItemRef, dim: Dimension, route: RouteHint, offers: readonly Offer[], today: string, qty: number, cuts?: number[], remnants = false) {
  const offer = currentOffers(offers, dim, today)[0];
  const supplier = offer?.supplier ?? route.supplier;
  const pack = offer && basePack(offer);
  const longest = cuts?.reduce((n, length) => Math.max(n, length), 0);
  const tooLong = longest !== undefined && pack !== undefined && longest > pack;
  const bucket: Bucket = route.route === 'make' ? 'make' : !supplier ? 'missing' : tooLong || remnants ? 'reel' : 'buy';
  const reasons = tooLong ? ['Cut exceeds supplier pack'] : remnants ? ['Free remnants cannot cover remaining cuts'] : route.route === 'contract' ? ['Contract'] : [];
  if (bucket === 'make') return { item, dim, bucket, longest, reasons };
  const packs = pack && !tooLong ? (cuts ? packCuts(cuts, pack).length : Math.ceil(qty / pack)) : undefined;
  const supplierRef = offer?.supplierRef ?? (supplier?.toLowerCase() === route.supplier?.toLowerCase() ? route.supplierRef : undefined);
  return { item, dim, bucket, longest, reasons, supplier, supplierRef, pack, packs };
}

export function previewSources(lines: readonly ShortageLine[], byItem: ReadonlyMap<string, Offer[]>, today: string): PurchasingLine[] {
  const rows: PurchasingLine[] = [];
  for (const line of lines) {
    const { item, dim, label, partNumber, route, cutPlan } = line;
    const qty = line.short ?? line.shortAtLeast ?? 0;
    if (line.unknown || line.shortAtMost) {
      rows.push({ item, dim, label, partNumber, qty, bucket: 'review', reasons: [line.unknown ?? 'Check lots counted in other units'], origins: [] });
    } else if (qty > 0) {
      const cuts = cutPlan?.cuts.filter(c => !c.lot).map(c => c.qty);
      const hint = source(item, dim, route, byItem.get(itemKey(item)) ?? [], today, qty, cuts, cutPlan?.reels.some(r => r.remaining > 0));
      rows.push({ ...hint, qty, label, partNumber, origins: [] });
    }
  }
  return rows;
}

type Demand = { reservation: Reservation; qty: number };

type Group = { item: ItemRef; dim: Dimension; label: string; need: Demand[]; rows: Map<Bucket, PurchasingLine> };

export function purchasing(reservations: Reservation[], lots: Lot[], offers: Offer[], db: Db, today: string): PurchasingLine[] {
  const rows: PurchasingLine[] = [];
  const groups = new Map<string, Group>();

  function add(group: Group, bucket: Bucket, r: Reservation, qty: number, reason?: string, batch?: string): PurchasingLine {
    const { item, dim, label } = group;
    let row = group.rows.get(bucket);
    if (!row) {
      row = { item, dim, label, bucket, qty: 0, origins: [], reasons: [] };
      rows.push(row);
      group.rows.set(bucket, row);
    }
    if (reason && !row.reasons.includes(reason)) row.reasons.push(reason);
    row.qty = roundQty(row.qty + qty);
    const last = row.origins.at(-1);
    if (last && last.reservation === r.id && last.reason === reason && last.batch === batch) last.qty = roundQty(last.qty + qty);
    else row.origins.push({ buildVariant: r.buildVariant, reservation: r.id, design: r.design, rev: r.rev, qty, reason, batch });
    return row;
  }

  for (const r of [...reservations].sort((a,b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))) {
    for (const line of r.lines) {
      const { item, dim, label } = line;
      const key = itemKey(item) + ':' + dim;
      let group = groups.get(key);
      if (!group) {
        group = { item, dim, label, need: [], rows: new Map() };
        groups.set(key, group);
      }
      for (const e of line.exceptions ?? []) add(group, 'exception', r, e.missing, [e.reason, e.unknown].filter(Boolean).join(' · '), e.batch);
      const units = r.buildQty - (r.unitsDone ?? 0);
      if (r.status !== 'open' || line.released || units <= 0) continue;
      if (line.unknown) add(group, 'review', r, 0, line.unknown);
      if (line.cuts) {
        for (const c of line.cuts) {
          if (c.batch) continue;
          if (!c.lot) group.need.push({ reservation: r, qty: c.qty });
          else if (c.returned) add(group, 'review', r, c.returned, 'Issued cut returned · check replacement length');
        }
      } else {
        const perUnit = line.perUnit ?? line.needed / r.buildQty;
        const done = line.credited ?? (r.unitsDone ?? 0) * perUnit;
        const covered = line.allocations.reduce((s, a) => s + a.qty - a.returned, 0);
        const qty = roundQty(units * perUnit - Math.max(0, covered - done));
        if (qty <= 0) continue;
        if (dim === 'length') add(group, 'review', r, qty, 'No individual cut lengths');
        else group.need.push({ reservation: r, qty });
      }
    }
  }

  for (const group of groups.values()) {
    const { item, dim, need } = group;
    if (!need.length) continue;
    const key = itemKey(item);
    const stock = lots.filter(l => itemKey(l.item) === key && l.dim === dim && freeOf(l) > 0);
    const route = routeHint(db, item);
    const plan = dim === 'length' ? planCuts(need.map(d => d.qty), 1, stock) : undefined;
    let free = stock.reduce((s, lot) => s + freeOf(lot), 0);
    const remaining: Demand[] = [];
    for (const [index, d] of need.entries()) {
      const qty = plan ? (plan.cuts[index]?.lot ? d.qty : 0) : Math.min(d.qty, free);
      if (qty > 0) add(group, 'stock', d.reservation, qty, 'Free now · check holds');
      free = roundQty(free - qty);
      if (qty < d.qty) remaining.push({ reservation: d.reservation, qty: roundQty(d.qty - qty) });
    }
    if (!remaining.length) continue;
    const qty = roundQty(remaining.reduce((n, d) => n + d.qty, 0));
    const hint = source(item, dim, route, offers.filter(o => itemKey(o.item) === key), today, qty, plan && remaining.map(d => d.qty), plan !== undefined && free > 0);
    for (const d of remaining) add(group, hint.bucket, d.reservation, d.qty);
    Object.assign(group.rows.get(hint.bucket)!, hint);
  }
  return rows.sort((a, b) => (a.supplier ?? '').localeCompare(b.supplier ?? '') || a.label.localeCompare(b.label));
}
