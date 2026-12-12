import { variantLabel } from './variant.ts';
import type { PurchasingLine } from '../../server/sourcing/purchasing.ts';

export const headings = {
  buy: 'To source',
  missing: 'Missing supplier',
  reel: 'Check reel lengths',
  review: 'Check quantities',
  make: 'Make in house',
  stock: 'Available now · still unreserved',
  exception: 'Material exceptions · recorded separately',
} satisfies Record<PurchasingLine['bucket'], string>;

const units = { length: 'mm', count: 'ea', volume: 'ml', mass: 'g' };

// Keep one spreadsheet cell per field and treat formula-like supplier or part text as data.
function cell(value: string | number | undefined): string {
  if (typeof value === 'number') return String(value);
  const text = (value ?? '').replace(/[\t\r\n]+/g, ' ').trim();
  return /^[=+@-]/.test(text) ? "'" + text : text;
}

export function purchaseSheet(lines: readonly PurchasingLine[], preview?: string): string {
  const rows = lines.filter(l => l.bucket === 'buy' || l.bucket === 'reel' || l.bucket === 'missing');
  const header = ['Supplier', 'Supplier ref', 'Kind', 'Part ID', 'Part number', 'Name', 'Short', 'Unit', 'Pack size', 'Packs', 'Longest cut (mm)', 'Status', 'Check', 'Builds'];
  return [header, ...rows.map(l => [
    l.supplier, l.supplierRef, l.item.kind, l.item.id, l.partNumber, l.label, l.qty, units[l.dim], l.pack, l.packs, l.longest,
    headings[l.bucket], l.reasons.join(' · '), preview ?? l.origins.map(o => `${o.design}${o.buildVariant ? ' · ' + variantLabel(o.buildVariant) : ''} ${o.rev === undefined ? 'draft' : '#' + o.rev} ${o.reservation} × ${o.qty}`).join(', '),
  ])].map(row => row.map(cell).join('\t')).join('\n');
}
