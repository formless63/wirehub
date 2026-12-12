import { variantLabel } from '../inventory/variant.ts';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { Button, Dialog, SearchBox, Toolbar } from '@wirehub/editor-react';
import { toast } from 'sonner';
import { useState, type JSX } from 'react';

import type { PurchasingLine } from '../../server/sourcing/purchasing.ts';
import { request } from '../definitions.browser.ts';
import { formatQty, inventoryKey, unwrap, type Reservation } from '../inventory.browser.ts';
import { ItemLink } from '../routes/InventoryRoute.tsx';
import { localDateTime } from '../when.ts';

import { headings, purchaseSheet } from './purchase-copy.ts';

function Source({ id, onClose }: { id: string; onClose: () => void }): JSX.Element {
  const query = useQuery({
    queryKey: [...inventoryKey, 'reservation', id],
    queryFn: () => unwrap(request<{ reservation: Reservation }>(`/api/inventory/reservations/${encodeURIComponent(id)}`)),
    retry: false,
  });
  const r = query.data?.reservation;
  return (
    <Dialog open title={`Reservation ${id}`} onOpenChange={open => { if (!open) onClose(); }}>
      {query.isError ? <p role="alert">{query.error.message}</p> : !r ? 'Loading…' : (
        <>
          <Link to="/cables/$id" params={{ id: r.design }} search={{ view: 'build', planQty: r.buildQty, planProduct: r.buildVariant?.product, planVariant: r.buildVariant?.variant, planRev: r.rev ?? 'working' }} className="underline">{r.design} {variantLabel(r.buildVariant)} · Build</Link>
          {' · '}{r.rev === undefined ? 'Draft' : `Save #${r.rev}`} · {r.unitsDone ?? 0}/{r.buildQty} done · {r.status} · {localDateTime(r.createdAt)}
          {r.label ? <div>{r.label}</div> : null}
          {r.lines.map(l => (
            <div className="mt-2 border-t border-line pt-1" key={l.item.kind + l.item.id}>
              <ItemLink item={l.item} label={l.label} /> · {l.unknown ?? formatQty(l.needed, l.dim)} needed
              {l.exceptions?.map(e => <div key={e.batch} className="text-warn">{e.batch} · {formatQty(e.missing, l.dim)} · {e.reason}</div>)}
            </div>
          ))}
        </>
      )}
    </Dialog>
  );
}

export function PurchasingTab(): JSX.Element {
  const [filter, setFilter] = useState('');
  const navigate = useNavigate();
  const { reservation } = useSearch({ strict: false }) as { reservation?: string };
  const query = useQuery({
    queryKey: [...inventoryKey, 'purchasing'],
    queryFn: () => unwrap(request<{ lines: PurchasingLine[]; labels: Record<string, string> }>('/api/inventory/purchasing')),
    retry: false,
  });
  const design = (id: string): string => query.data?.labels[`designs:${id}`] ?? id;
  const lines = query.data?.lines.filter(l => [
    l.item.id, l.label, l.supplier, l.supplierRef, ...l.reasons, ...l.origins.map(o => `${design(o.design)} ${variantLabel(o.buildVariant)} ${o.reservation}`),
  ].join(' ').toLowerCase().includes(filter.trim().toLowerCase()));
  return (
    <>
      <Toolbar label="Purchasing">
        <SearchBox label="Filter supplier, part or build" value={filter} onChange={setFilter} />
        <span className="text-xs text-dim">Planning only · latest offer or catalog supplier</span>
      </Toolbar>
      <div className="overflow-auto px-4 py-2 text-xs">
        {query.isError ? <p role="alert">{query.error.message}</p> : !lines ? 'Loading…' : lines.length === 0 ? (filter ? 'No matches.' : 'No uncovered demand or exceptions.') : null}
        {lines?.length ? <SupplyRows lines={lines} design={design} /> : null}
      </div>
      {reservation ? <Source id={reservation} onClose={() => void navigate({ to: '/inventory', search: { tab: 'purchasing' } })} /> : null}
    </>
  );
}

export function SupplyRows({ lines, design, preview }: { lines: PurchasingLine[]; design?: (id: string) => string; preview?: string }): JSX.Element {
  const [manual, setManual] = useState('');
  const suppliers = new Map<string, PurchasingLine[]>();
  for (const l of lines) {
    if (l.supplier && (l.bucket === 'buy' || l.bucket === 'reel')) {
      const key = l.supplier.trim().toLowerCase();
      const list = suppliers.get(key) ?? [];
      list.push(l);
      suppliers.set(key, list);
    }
  }
  const groups = [
    ...[...suppliers.keys()].sort().map(key => ({ title: suppliers.get(key)![0]!.supplier!, rows: suppliers.get(key)! })),
    ...(['missing', 'review', 'make', 'stock', 'exception'] as const).map(bucket => ({ title: headings[bucket], rows: lines.filter(l => l.bucket === bucket) })),
  ].filter(g => g.rows.length > 0);
  const copy = async (rows: PurchasingLine[]): Promise<void> => {
    const text = purchaseSheet(rows, preview);
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Copied for spreadsheet.');
    } catch {
      setManual(text);
    }
  };
  const orderRows = groups.flatMap(g => g.rows).filter(l => l.bucket === 'buy' || l.bucket === 'reel' || l.bucket === 'missing');
  return (
    <div className="text-xs">
      {orderRows.length > 0 ? (
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <Button size="xs" onClick={() => void copy(orderRows)}>Copy for spreadsheet</Button>
          <span className="text-dim">{orderRows.length} purchase {orderRows.length === 1 ? 'line' : 'lines'} · {suppliers.size} {suppliers.size === 1 ? 'supplier' : 'suppliers'} · includes flagged shortages</span>
        </div>
      ) : null}
      {groups.map(({ title, rows }) => (
        <section key={rows[0]!.supplier ? 'supplier:' + title : rows[0]!.bucket} className="mb-4">
          <div className="mb-1 flex items-center gap-2">
            <h3 className="font-medium">{title} · {rows.length}</h3>
            {rows[0]!.supplier ? <Button size="xs" variant="ghost" onClick={() => void copy(rows)} aria-label={`Copy ${title}`}>Copy supplier</Button> : null}
          </div>
          <table className="w-full text-left" aria-label={title}>
            <thead className="text-dim"><tr><th>Part</th><th>Supplier ref</th><th>Quantity</th><th>Pack / cut</th>{preview ? null : <th>Reservations</th>}</tr></thead>
            <tbody>{rows.map(l => (
              <tr className="border-t border-line align-top" key={l.item.kind + ':' + l.item.id + ':' + l.dim}>
                <td className="py-1 pr-3"><ItemLink item={l.item} label={l.label} /> {l.label.includes(l.partNumber ?? l.item.id) ? null : <span className="text-faint">{l.partNumber ?? l.item.id}</span>}</td>
                <td className="pr-3">{l.supplierRef ?? '—'}</td>
                <td className="whitespace-nowrap pr-3">{l.qty ? formatQty(l.qty, l.dim) : 'Unknown'}</td>
                <td className="pr-3">
                  {l.pack ? <div>{l.packs ? `${l.packs} × ` : 'Pack '}{formatQty(l.pack, l.dim)}</div> : null}
                  {l.longest ? <div>Longest {formatQty(l.longest, l.dim)}</div> : null}
                  {l.reasons.map(reason => <div className="text-warn" key={reason}>{reason}</div>)}
                </td>
                {preview ? null : <td>{l.origins.map((o, i) => (
                  <Link key={i} className="mr-3 inline-block underline" title={o.reservation} to="/inventory" search={{ tab: 'purchasing', reservation: o.reservation }}>
                    {design?.(o.design) ?? o.design} {variantLabel(o.buildVariant)} · {o.rev === undefined ? 'Draft' : `Save #${o.rev}`}{o.qty ? ` · ${formatQty(o.qty, l.dim)}` : ''}{o.batch ? ` · ${o.batch}` : ''}
                  </Link>
                ))}</td>}
              </tr>
            ))}</tbody>
          </table>
        </section>
      ))}
      {manual ? <Dialog open title="Copy spreadsheet rows" onOpenChange={() => setManual('')}>
        <textarea readOnly className="h-40 w-full font-mono text-xs" aria-label="Spreadsheet rows" value={manual} onFocus={e => e.target.select()} />
      </Dialog> : null}
    </div>
  );
}
