import { createHash } from 'node:crypto';
import type { LengthVariant } from '@wirehub/docs';
import { continuousRuns, continuousCutMm, stableJson, type CableDesign, type Db } from '@wirehub/model';

import { InventoryError, type BuildVariant } from './types.ts';

export type Selection = Pick<BuildVariant, 'product' | 'variant'>;

export function selection(product?: string, variant?: string): Selection | undefined {
  if (product === undefined && variant === undefined) return;
  if (!product || !variant) throw new InventoryError(400, 'Select both a product and a variant from the lineup.');
  return { product, variant };
}

/** Lineup uses the first segment as the trunk. No scale factor ever applies to other runs. */
export function resolveVariant(db: Db, design: CableDesign, pick: Selection, lengths?: unknown, definitions: Db = db): BuildVariant {
  const families = (db.products ?? []).filter(f => f.id === pick.product);
  const rows = families[0]?.variants.filter(v => v.id === pick.variant) ?? [];
  if (families.length !== 1 || rows.length !== 1)
    throw new InventoryError(409, 'This product and variant no longer identify one build. Select the row again in Lineup.');
  const row = rows[0]!;
  if (row.design !== design.id || row.assembly) throw new InventoryError(409, 'This variant does not identify this cable design.');
  const segments = design.instances.segments;
  const first = segments[0];
  const lengthMm = row.lengthMm ?? first?.lengthMm;
  if (!first || !lengthMm || !Number.isFinite(lengthMm) || lengthMm <= 0)
    throw new InventoryError(409, 'The variant needs a first segment and a positive trunk length.');
  const sku = row.partNumber ?? design.productRef;
  if (lengths !== undefined && !Array.isArray(lengths)) throw new InventoryError(409, 'Check the drawing length table.');
  const table: LengthVariant[] = lengths ?? [];
  const matches = table.filter(v => v && typeof v.suffix === 'string' &&
    (v.suffix ? sku?.endsWith(v.suffix) : table.length === 1));
  if ((table.length && matches.length !== 1) || (!table.length && segments.length > 1))
    throw new InventoryError(409, 'A single matching drawing length is required. Check the SKU suffix and length table for this revision.');
  const selected = matches[0];
  const trunkMm = selected?.mm ?? lengthMm;
  const run = continuousRuns(design, definitions).get(first.id);
  const cut = run && continuousCutMm(trunkMm, run);
  if (!Number.isFinite(trunkMm) || trunkMm <= 0 || cut === undefined)
    throw new InventoryError(409, 'Check the first segment and all continuous run lengths before planning this variant.');
  if (cut !== lengthMm || (selected?.overallMm ?? trunkMm) !== lengthMm)
    throw new InventoryError(409, `Review this length before building. Lineup: ${lengthMm} mm. Trunk: ${trunkMm} mm. Drawing overall: ${selected?.overallMm ?? 'unspecified'}. Continuous cut: ${cut} mm.`);
  const basis = { product: pick.product, variant: pick.variant, sku, options: row.options, trunk: first.id, lengthMm, trunkMm,
    drawingSuffix: selected?.suffix, overallMm: selected?.overallMm };
  const hash = createHash('sha256').update(stableJson(basis)).digest('hex');
  return { ...basis, hash, label: row.label ?? row.id };
}

export function variantDesign(design: CableDesign, snapshot: BuildVariant): CableDesign {
  const [trunk, ...others] = design.instances.segments;
  if (!trunk || trunk.id !== snapshot.trunk) throw new InventoryError(409, 'This design no longer has the expected first segment.');
  return { ...design, instances: { ...design.instances, segments: [{ ...trunk, lengthMm: snapshot.trunkMm }, ...others] } };
}
