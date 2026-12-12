/** Physical cuts used by the build preview, reservation, failed units and sourcing. */
import { freeOf, roundQty, type Allowance, type Lot, type ReservedCut } from './types.ts';

export function cutLengths(pieces: readonly number[], allowance: Allowance): number[] {
  return pieces.map(mm => roundQty((mm + allowance.perCutMm) * (1 + allowance.pct / 100)));
}

/** Keep the better of two deterministic best-fit plans. Prefer complete kits over raw length. */
export function planCuts(lengths: readonly number[], units: number, lots: readonly Lot[]): {
  cuts: ReservedCut[];
  reels: { lot: string; remaining: number; used: number }[];
  missing: number;
  feasible: number;
} {
  const byLength = place(lengths, units, lots, false);
  if (byLength.missing === 0 || units === 1 || lengths.length < 2) return byLength;
  const byUnit = place(lengths, units, lots, true);
  return byUnit.feasible > byLength.feasible || (byUnit.feasible === byLength.feasible && byUnit.missing < byLength.missing) ? byUnit : byLength;
}

function place(lengths: readonly number[], units: number, lots: readonly Lot[], byUnit: boolean) {
  const reels = lots.filter(l => l.dim === 'length' && freeOf(l) > 0).map(l => ({ lot: l.id, remaining: freeOf(l), used: 0 }));
  const cuts: ReservedCut[] = [];
  let missing = 0;
  let feasible = units;
  const order = lengths.map((qty, index) => ({ qty, index })).sort((a, b) => b.qty - a.qty);
  for (let i = 0; i < units * lengths.length; i++) {
    const unit = 1 + (byUnit ? Math.floor(i / lengths.length) : i % units);
    const { qty, index } = order[byUnit ? i % lengths.length : Math.floor(i / units)]!;
    let best: (typeof reels)[number] | undefined;
    for (const reel of reels) if (reel.remaining >= qty && (!best || reel.remaining < best.remaining)) best = reel;
    const cut: ReservedCut = { id: `${unit}.${index + 1}`, unit, qty, issued: 0 };
    if (best) {
      cut.lot = best.lot;
      best.remaining = roundQty(best.remaining - qty);
      best.used = roundQty(best.used + qty);
    } else {
      missing = roundQty(missing + qty);
      feasible = Math.min(feasible, unit - 1);
    }
    cuts[(unit - 1) * lengths.length + index] = cut;
  }
  return { cuts, reels, missing, feasible };
}
