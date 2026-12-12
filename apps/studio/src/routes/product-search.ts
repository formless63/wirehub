import { lineupCsv, type LineupRow, type ProductFamily } from '@wirehub/model';
import { pnMatches } from '../pn-search.ts';

type Value = string | number | undefined;
const numberKey = (text: string) => text.toUpperCase().replace(/[-\s]/g, '');
function numberMatch(term: string, number: string) {
  const key = numberKey(term);
  return key.length > 0 && (numberKey(number).includes(key) || (/X$/i.test(term) && pnMatches(term, number)));
}
function matches(query: string, values: Value[], numbers: Value[]) {
  const fields = values.join(' ').toLowerCase();
  return query.trim().toLowerCase().split(/\s+/).every(term =>
    fields.includes(term) || numbers.some(n => typeof n === 'string' && numberMatch(term, n)));
}

export function matchesFamily(p: ProductFamily, query: string, labels: ReadonlyMap<string, string>): boolean {
  if (!query.trim()) return true;
  return matches(query, [
    p.id, p.label, p.description, ...(p.tags ?? []), ...(p.aliases ?? []),
    ...p.variants.flatMap(v => [v.id, v.label, v.assembly ?? v.design, labels.get(v.assembly ? 'assembly:' + v.assembly : v.design)]),
    ...(p.options ?? []).flatMap(a => [a.label, ...a.values.map(v => v.label)]),
  ], [p.partNumber, ...(p.aliases ?? []), ...p.variants.map(v => v.partNumber)]);
}

// A scanned SKU wins over a family alias or an overlapping number. Resolve it
// before the release filter, so excluding the exact match never selects a sibling.
export function matchingVariants(rows: LineupRow[], query: string, labels: ReadonlyMap<string, string>): LineupRow[] {
  const key = numberKey(query);
  if (!key) return rows;
  const exact = rows.filter(r => r.partNumber && numberKey(r.partNumber) === key);
  if (exact.length) return exact;
  return rows.filter(r => matchesVariant(r, query, labels.get(r.assembly ?? '')));
}

function matchesVariant(row: LineupRow, query: string, assemblyLabel?: string): boolean {
  if (!query.trim()) return true;
  return matches(query, [
    row.product, row.productLabel, row.variant, row.variantLabel, row.design, row.designLabel, row.assembly, assemblyLabel,
    row.status, row.route, row.maker, row.lengthMm, row.releasedLabel, ...row.aliases, ...Object.values(row.options),
  ], [row.productPartNumber, row.partNumber, ...row.aliases]);
}

// Escape spreadsheet formulas before the model quotes commas, newlines and quotes.
// Keep numeric columns numeric and leave the catalog and machine export unchanged.
export function variantCsv(rows: readonly LineupRow[]): string {
  const cell = (text: string): string => /^[\s\u0000-\u001f]*[=+@\-＝＋＠－]/u.test(text) ? "'" + text : text;
  return lineupCsv(rows.map(row => ({
    ...row,
    ...Object.fromEntries(Object.entries(row).filter(([, v]) => typeof v === 'string').map(([k, v]) => [k, cell(v)])),
    aliases: row.aliases.map(cell),
    options: Object.fromEntries(Object.entries(row.options).map(([k, v]) => [k, cell(v)])),
  })));
}
