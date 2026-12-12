import type { BuildVariant } from '../../server/inventory/types.ts';

/** Use the recorded SKU and length even if the live product has changed. */
export function variantLabel(v?: BuildVariant): string {
  return v ? `${v.sku ?? v.label} · ${v.lengthMm} mm` : '';
}
