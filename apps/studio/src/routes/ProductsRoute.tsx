/**
 * `/products` and `/products/$id` (`docs/products.md`): the product families a hub sells, each a
 * group of designs with its variants, and the lineup across them.
 *
 * The list shows every family with its number, variants and problems, and the lineup tab every
 * variant as a row with its released revision, cost and route, downloadable as JSON or CSV. A
 * family's page lists its variants (each linked to its design), asks the numbering scheme for the
 * next variant number, adds a variant, merges other families in, splits variants off, and edits names, options and variants with fields. Every save is one change set and raises `product.changed`.
 */

import { DesignMenu } from './DesignLinks.tsx';
import { matchesFamily, matchingVariants, variantCsv } from './product-search.ts';
import { ProductForm } from './ProductForm.tsx';
import { newRecordId } from '../display.ts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useMemo, useRef, useState, type JSX, type ReactNode } from 'react';
import { toast } from 'sonner';
import type { Db, LineupRow, ProductFamily } from '@wirehub/model';
import { Button, Callout, Checkbox, Chip, DataTable, Field, Input, KeyValues, Page, PageBody, SearchBox, Select, SidePanel, Tab, TabList, TabPanel, Tabs, Term, Toolbar, downloadOutput, useIntegrationDetails, type DataColumn } from '@wirehub/editor-react';

import { cableListKey, dbKey, loadCableList } from '../queries.ts';
import { EmptyState } from '../shell/EmptyState.tsx';
import { RouteChip } from '../shell/RouteChip.tsx';
import { RouteHeader } from '../shell/RouteHeader.tsx';
import { useStudio } from '../studio-context.tsx';
import {
  fetchLineup,
  fetchProductPage,
  fetchProducts,
  lineupKey,
  mergeProducts,
  type ProductView,
  nextVariantNumber,
  productKey,
  productsKey,
  saveProducts,
  splitProduct,
  unwrap,
  type ProductsView,
} from '../products.browser.ts';

const pretty = (v: unknown): string => JSON.stringify(v, null, 2);

function productIssueMessage(message: string, products: readonly ProductFamily[], designs: readonly { id: string; label: string }[]): string {
  const names = new Map(designs.map((d) => [d.id, d.label]));
  for (const p of products) {
    names.set(p.id, p.label || 'Unnamed product');
    for (const v of p.variants) names.set(v.id, v.label || names.get(v.design) || 'Unnamed variant');
    for (const axis of p.options ?? []) {
      names.set(axis.id, axis.label || 'Option');
      for (const choice of axis.values) names.set(choice.id, choice.label || 'Unnamed value');
    }
  }
  return message.replace(/[A-Za-z0-9][A-Za-z0-9_-]*/g, (key) => names.get(key) ?? (/^[a-f\d]{8}-[a-f\d-]{27,}$/i.test(key) ? 'unavailable item' : key));
}


function money(row: Pick<LineupRow, 'cost' | 'currency'>): string {
  if (row.cost === undefined) return '';
  return `${row.cost.toFixed(2)}${row.currency === undefined ? '' : ` ${row.currency}`}`;
}

const lineupId = (r: LineupRow): string => `${r.product}/${r.variant}`;

function lineupColumns(showProduct: boolean, products: readonly ProductFamily[], items: Db['items'] = []): DataColumn<LineupRow>[] {
  const assemblyLabel = (id: string): string => (items ?? []).find((i) => i.id === id)?.label ?? 'Unavailable assembly';
  return [
    ...(showProduct
      ? [{ id: 'product', header: 'Product', width: 285, sortValue: (r: LineupRow) => r.productLabel, cell: (r: LineupRow) => (
          <Link to="/products/$id" params={{ id: r.product }} title={r.productLabel} className="underline">
            {r.productLabel}
          </Link>
        ) }]
      : []),
    { id: 'variant', header: 'Variant', width: 130, sortValue: (r) => r.variantLabel || r.designLabel || 'Unnamed variant', cell: (r) => r.variantLabel || r.designLabel || 'Unnamed variant' },
    { id: 'number', header: 'Number', width: 130, mono: true, sortValue: (r) => r.partNumber ?? '', cell: (r) => r.partNumber ?? '' },
    { id: 'released', header: 'Released', width: 108, sortValue: (r) => r.releasedRev ?? -1, cell: (r) => {
      if (r.releasedRev === undefined) return <span className="text-dim" title="No release. Open the working copy.">Working</span>;
      const label = r.releasedLabel ?? `Rev ${r.releasedRev}`;
      return r.assembly ? <Link to="/library/$kind/$id" params={{ kind: 'items', id: r.assembly }} search={{ tab: 'revisions' }} className="underline" title="Assembly revisions">{label}</Link>
        : <Link to="/cables/$id" params={{ id: r.design }} search={{ view: 'documents', rev: String(r.releasedRev) }} className="underline" title="Released documents">{label}</Link>;
    } },
    { id: 'open', header: 'Actions', width: 80, fixed: true, cell: r => r.assembly ?
      <Link to="/library/$kind/$id" params={{ kind: 'items', id: r.assembly }} search={{ tab: 'history' }} className="underline">History</Link>
      : r.design && r.designLabel ? <DesignMenu id={r.design} name={r.variantLabel || r.designLabel} lineup={r} rev={r.releasedRev} label={r.releasedLabel} /> : null },
    { id: 'design', header: 'Design or assembly', width: 265, sortValue: (r) => (r.assembly === undefined ? r.designLabel || 'Unavailable design' : assemblyLabel(r.assembly)), cell: (r) => r.assembly !== undefined ? (
      <Link to="/library/$kind/$id" params={{ kind: 'items', id: r.assembly }} search={{ tab: 'structure' }} className="underline" title="An assembly">
        {assemblyLabel(r.assembly)}
      </Link>
    ) : !r.designLabel ? <span className="text-warn">Unavailable design</span> : (
      <Link to="/cables/$id" params={{ id: r.design }} search={{ view: 'build' }} title={r.designLabel + ' · Working copy'} className="block truncate underline">
        {r.designLabel}
      </Link>
    ) },
    { id: 'length', header: 'Length', title: 'Catalog length in mm. Check the build plan for each cut.', width: 90, numeric: true, sortValue: (r) => r.lengthMm ?? 0, cell: (r) => (r.lengthMm === undefined ? '' : `${r.lengthMm} mm`) },
    { id: 'options', header: 'Options', width: 160, cell: (r) => Object.entries(r.options).map(([k, v]) => { const axis = products.find((p) => p.id === r.product)?.options?.find((a) => a.id === k); return `${axis?.label || 'Option'}: ${v}`; }).join(', ') },
    { id: 'cost', header: 'Cost', width: 100, numeric: true, sortValue: (r) => r.cost ?? 0, cell: (r) => (r.costBasis === 'working' && r.cost !== undefined ? <span className="text-faint" title="No released revision: the working copy's cost">{money(r)}</span> : money(r)) },
    { id: 'route', header: 'Route', width: 110, cell: (r) => <RouteChip route={r.route} maker={r.maker} /> },
  ];
}

function LineupTable({ rows, showProduct, loading, options }: { rows: LineupRow[]; showProduct: boolean; loading?: boolean; options?: ReactNode }): JSX.Element {
  const { db } = useStudio();
  const [filter, setFilter] = useState('');
  const [release, setRelease] = useState('all');
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const anchor = useRef<string | undefined>(undefined);
  const range = useRef<string[]>([]);
  const shown = useMemo(() => {
    const names = new Map(db.items?.map(i => [i.id, i.label]));
    return matchingVariants(rows, filter, names).filter(r =>
      release === 'all' || (release === 'released') === (r.releasedRev !== undefined));
  }, [rows, db.items, filter, release]);
  const selected = rows.filter(r => picked.has(lineupId(r)));
  const hidden = selected.length - shown.filter(r => picked.has(lineupId(r))).length;
  const columns = useMemo((): DataColumn<LineupRow>[] => [
    { id: 'pick', header: 'Select', hideHeader: true, width: 46, fixed: true, cell: r =>
      <span className="flex items-center justify-center" title="Shift-click to select a range" onKeyDown={e => e.stopPropagation()} onClickCapture={event => {
        // This table renders every filtered row. Read its displayed sort order on shift-click.
        range.current = [lineupId(r)];
        if (event.shiftKey && anchor.current) {
          const order = Array.from(event.currentTarget.closest('tbody')?.querySelectorAll<HTMLElement>('tr[data-variant]') ?? [], tr => tr.dataset.variant!);
          const a = order.indexOf(anchor.current), b = order.indexOf(lineupId(r));
          if (a >= 0 && b >= 0) range.current = order.slice(Math.min(a, b), Math.max(a, b) + 1);
        }
      }}>
        <Checkbox aria-label={`Select ${r.variantLabel || r.designLabel || r.variant}${r.partNumber ? ` · ${r.partNumber}` : ''}`} checked={picked.has(lineupId(r))}
          onCheckedChange={on => {
            const ids = range.current;
            anchor.current = lineupId(r);
            setPicked(prev => {
              const next = new Set(prev);
              for (const id of ids) if (on) next.add(id); else next.delete(id);
              return next;
            });
          }} />
      </span> },
    ...lineupColumns(showProduct, db.products ?? [], db.items).filter(c => {
      if (c.id === 'options') return rows.some(r => Object.keys(r.options).length);
      if (c.id === 'cost') return rows.some(r => r.cost !== undefined);
      if (c.id === 'route') return rows.some(r => r.route !== undefined);
      if (c.id === 'length') return rows.some(r => r.lengthMm !== undefined);
      return true;
    }),
  ], [showProduct, db.products, db.items, picked, rows]);
  const download = selected.length ? selected : shown;
  return <>
    <Toolbar label="Find variants">
      <SearchBox label="Filter variants" value={filter} onChange={setFilter} />
      <div className="w-32 shrink-0"><Select size="xs" aria-label="Release filter" value={release} onValueChange={setRelease} options={[
        { value: 'all', label: 'All variants' }, { value: 'released', label: 'Released' }, { value: 'pending', label: 'No release' },
      ]} /></div>
      {options}
      <span className="text-xs text-faint">{shown.length} of {rows.length}</span>
      <Button size="xs" disabled={!shown.length} onClick={() => setPicked(prev => new Set([...prev, ...shown.map(lineupId)]))}>Select shown</Button>
      {hidden > 0 && <span className="text-xs text-warn">{hidden} selected outside filter</span>}
      {picked.size > 0 && <Button size="xs" onClick={() => { anchor.current = undefined; setPicked(new Set()); }}>Clear selection</Button>}
      <Button size="xs" disabled={!download.length} onClick={() => downloadOutput({ body: variantCsv(download), fileName: 'variants.csv', mimeType: 'text/csv' })}>
        CSV · {download.length} {selected.length ? 'selected' : 'shown'}
      </Button>
    </Toolbar>
    <DataTable
      loading={loading === true}
      label="Lineup"
      testId="lineup"
      className={showProduct ? undefined : 'cs-ui-dt-inline'}
      rows={shown}
      columns={columns}
      getRowId={lineupId}
      columnsKey={showProduct ? 'lineup' : 'variants'}
      rowAttrs={(r) => ({ 'data-variant': lineupId(r) })}
      empty={rows.length ? <span>No matching variants</span> : <EmptyState topic="products">No variants yet.</EmptyState>}
    />
  </>;
}


/** The assemblies a variant may be built as, in place of a design. */
const assembliesOf = (db: Db): { id: string; label: string }[] => (db.items ?? []).filter((i) => i.type === 'assembly').map((i) => ({ id: i.id, label: i.label }));

export function ProductsRoute(): JSX.Element {
  const client = useQueryClient();
  const studio = useStudio();
  const { me } = studio;
  const readOnly = me?.role === 'viewer';
  const navigate = useNavigate();
  const tab: 'families' | 'lineup' = (useSearch({ strict: false }) as { tab?: 'lineup' }).tab ?? 'families';
  const setTab = (next: 'families' | 'lineup'): void => void navigate({ to: '/products', search: next === 'lineup' ? { tab: 'lineup' } : {} });
  const designList = useQuery({ queryKey: cableListKey, queryFn: loadCableList, staleTime: 30_000 });
  const [retired, setRetired] = useState(false);
  const details = useIntegrationDetails();
  const query = useQuery({ queryKey: productsKey, queryFn: () => unwrap(fetchProducts()), retry: false });
  const lineup = useQuery({ queryKey: [...lineupKey, retired], queryFn: () => unwrap(fetchLineup(retired)), retry: false, enabled: tab === 'lineup' });
  const [editing, setEditing] = useState<string | undefined>(undefined);
  const [selected, setSelected] = useState<string>();
  const view = query.data;
  // designs with a number of their own and in no product yet: what an empty page offers to group
  const ungrouped = (designList.data?.entries ?? []).filter((e) => e.partNumber.pn !== undefined && (e.products ?? []).length === 0);
  const groupDesigns = (): void => {
    const taken: string[] = [];
    const variants = ungrouped.map((e) => {
      const id = newRecordId(e.partNumber.pn ?? e.id, taken, 'variant');
      taken.push(id);
      return { id, label: e.label, design: e.id, ...(e.partNumber.pn === undefined ? {} : { partNumber: e.partNumber.pn }) };
    });
    setEditing(pretty({ id: '', label: '', src: '', variants }));
  };
  const [filter, setFilter] = useState('');
  const families = useMemo(() => {
    const labels = new Map(studio.designs.map(d => [d.id, d.label]));
    for (const item of assembliesOf(studio.db)) labels.set('assembly:' + item.id, item.label);
    return view?.products.filter(p => matchesFamily(p, filter, labels)) ?? [];
  }, [view, studio.designs, studio.db, filter]);
  const selectedProduct = families.find((p) => p.id === selected);
  const issueMessage = (message: string): string => productIssueMessage(message, studio.db.products ?? [], studio.designs);

  const create = async (): Promise<void> => {
    if (view === undefined || editing === undefined) return;
    let record: ProductFamily;
    try {
      record = JSON.parse(editing) as ProductFamily;
    } catch (error) {
      toast.error('That is not valid JSON.', { description: error instanceof Error ? error.message : undefined });
      return;
    }
    if (!record.label?.trim()) return void toast.error('Give the product a name.');
    record = { ...record, id: newRecordId(record.label, view.products.map((p) => p.id), 'product') };
    const out = await saveProducts([...view.local, record], view.etag);
    if (!out.ok) {
      toast.error(out.message, { description: out.hint });
      return;
    }
    client.setQueryData(productsKey, out.value);
    void client.invalidateQueries({ queryKey: dbKey });
    void client.invalidateQueries({ queryKey: cableListKey });
    setEditing(undefined);
    toast.success(`Saved ${record.label}.`);
    void navigate({ to: '/products/$id', params: { id: record.id } });
  };

  const problemsOf = (p: ProductView) => (view?.issues ?? []).filter((i) => i.where === `products/${p.id}` || i.where?.startsWith(`products/${p.id}/`));
  const familyColumns = useMemo((): DataColumn<ProductView>[] => [
    { id: 'product', header: 'Product', width: 285, sortValue: (p) => p.label, cell: (p) => (
      <Link to="/products/$id" params={{ id: p.id }} className="font-semibold underline">
        {p.label}
      </Link>
    ) },
    { id: 'number', header: 'Number', width: 130, mono: true, sortValue: (p) => p.partNumber ?? '', cell: (p) => p.partNumber ?? '' },
    { id: 'variants', header: 'Variants', width: 90, numeric: true, sortValue: (p) => p.variants.length, cell: (p) => String(p.variants.length) },
    { id: 'aliases', header: 'Also known as', width: 200, cell: (p) => (p.aliases ?? []).join(', ') },
    { id: 'lengths', header: 'Lengths, mm', width: 168, cell: p => {
      const lengths = [...new Set(p.variants.flatMap(v => v.lengthMm === undefined ? [] : [v.lengthMm]))].sort((a, b) => a - b);
      return <span title={lengths.join(', ')}>{lengths.join(' · ')}</span>;
    } },
    { id: 'origin', header: 'Origin', width: 130, defaultHidden: true, cell: (p) => (p.origin === 'pack' ? `pack ${p.pack}` : '') },
    { id: 'problems', header: 'Checks', width: 185, sortValue: p => problemsOf(p).length, cell: (p) => {
      const problems = problemsOf(p);
      if (!problems.length) return null;
      const errors = problems.filter(i => i.severity === 'error').length;
      const pending = problems.filter(i => i.severity !== 'error' && i.code === 'product-variant-unreleased').length;
      const warnings = problems.length - errors - pending;
      return <span title={problems.map(i => issueMessage(i.message)).join('\n')}>
        {errors > 0 && <span className="mr-2 text-err">{errors} error{errors === 1 ? '' : 's'}</span>}
        {warnings > 0 && <span className="mr-2 text-warn">{warnings} warning{warnings === 1 ? '' : 's'}</span>}
        {pending > 0 && <span className="text-dim">{pending} unreleased</span>}
      </span>;
    } },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [view]);

  return (
    <Page testId="products">
      <RouteHeader
        title="Products"
        count={view === undefined ? undefined : `${view.products.length} ${view.products.length === 1 ? 'product' : 'products'}`}
        primary={readOnly ? undefined : <Button variant="primary" disabled={view === undefined || editing !== undefined} onClick={() => { setTab('families'); setEditing(pretty({ id: '', label: '', src: '', variants: [] })); }}>New product…</Button>}
      />
      <Tabs value={tab} onValueChange={(v) => setTab(v as 'families' | 'lineup')} className="flex min-h-0 flex-1 flex-col">
        <TabList aria-label="products" className="px-4">
          <Tab value="families">Families</Tab>
          <Tab value="lineup"><Term id="lineup">Lineup</Term></Tab>
        </TabList>
        <TabPanel value="families" className="flex min-h-0 flex-1 flex-col">
          <Toolbar label="Find products">
            <SearchBox label="Filter products" value={filter} onChange={setFilter} />
            {filter && <span className="text-xs text-faint">{families.length} matching</span>}
          </Toolbar>
          <PageBody
            panel={
              selectedProduct === undefined ? undefined : (
                <SidePanel
                  title={selectedProduct.label}
                  subtitle={selectedProduct.partNumber}
                  chips={selectedProduct.origin === 'pack' ? <Chip>{`pack ${selectedProduct.pack}`}</Chip> : undefined}
                  onClose={() => setSelected(undefined)}
                  label="Product details"
                  footer={<Link to="/products/$id" params={{ id: selectedProduct.id }} className="cs-ui-btn is-primary no-underline">Open</Link>}
                >
                  <div className="flex flex-col gap-3">
                    <KeyValues items={[['Number', selectedProduct.partNumber ?? '—'], ['Variants', String(selectedProduct.variants.length)], ['Also known as', (selectedProduct.aliases ?? []).join(', ') || '—']]} />
                    {problemsOf(selectedProduct).map((i) => (
                      <Callout key={`${i.where}:${i.message}`} tone={i.severity === 'error' ? 'err' : 'warn'}>{issueMessage(i.message)}</Callout>
                    ))}
                  </div>
                </SidePanel>
              )
            }
          >
            {view === undefined && query.isError ? (
              <div className="px-4 py-3 text-faint">The products could not be read.</div>
            ) : (
              <>
                {view === undefined || readOnly || editing === undefined ? null : (
                  <div className="flex max-w-3xl flex-col gap-2 p-4">
                    <ProductForm text={editing} onChange={setEditing} designs={studio.designs} assemblies={assembliesOf(studio.db)} />
                    <div className="flex gap-2">
                      <Button variant="primary" onClick={() => void create()}>Save</Button>
                      <Button onClick={() => setEditing(undefined)}>Cancel</Button>
                    </div>
                  </div>
                )}
                <DataTable
                  loading={view === undefined}
                  label="Product families"
                  testId="product-list"
                  rows={families}
                  columns={familyColumns}
                  getRowId={(p) => p.id}
                  selectedId={selected}
                  onSelect={(p) => setSelected(p.id)}
                  onActivate={(p) => void navigate({ to: '/products/$id', params: { id: p.id } })}
                  columnsKey="products"
                  rowAttrs={(p) => ({ 'data-product': p.id })}
                  empty={filter ? <span>No matching products</span> : <EmptyState topic="products" action={readOnly ? undefined : ungrouped.length > 0 ? (
                    <Button variant="primary" disabled={editing !== undefined} onClick={groupDesigns} title={ungrouped.map((e) => `${e.partNumber.pn} ${e.label}`).join('\n')}>Group {ungrouped.length} numbered {ungrouped.length === 1 ? 'design' : 'designs'} into a product…</Button>
                  ) : <Button variant="primary" disabled={editing !== undefined} onClick={() => setEditing(pretty({ id: '', label: '', src: '', variants: [] }))}>Create your first product</Button>}>Group your assembly designs into a product family and its variants.</EmptyState>}
                />
              </>
            )}
          </PageBody>
        </TabPanel>
        <TabPanel value="lineup" className="flex min-h-0 flex-1 flex-col">
          <PageBody>
            {lineup.data === undefined && lineup.isError ? <div className="px-4 py-3 text-faint">The lineup could not be read.</div> : <LineupTable rows={lineup.data?.rows ?? []} showProduct loading={lineup.data === undefined} options={<>
              <Checkbox checked={retired} onCheckedChange={setRetired} label="Include retired" />
              {details && <a className="text-xs underline" href={`/api/lineup${retired ? '?retired=1' : ''}`} download="lineup.json">Full JSON</a>}
            </>} />}
          </PageBody>
        </TabPanel>
      </Tabs>
    </Page>
  );
}

export function ProductRoute(): JSX.Element {
  const { id } = useParams({ strict: false }) as { id: string };
  return <ProductPage key={id} id={id} />;
}

function ProductPage({ id }: { id: string }): JSX.Element {
  const client = useQueryClient();
  const studio = useStudio();
  const navigate = useNavigate();
  const readOnly = studio.me?.role === 'viewer';
  const page = useQuery({ queryKey: productKey(id), queryFn: () => unwrap(fetchProductPage(id)), retry: false });
  const list = useQuery({ queryKey: productsKey, queryFn: () => unwrap(fetchProducts()), retry: false });
  const [json, setJson] = useState<string | undefined>(undefined);
  const [adding, setAdding] = useState<{ design: string; id: string; partNumber: string; lengthMm: string; options: Record<string, string> } | undefined>(undefined);
  const [mergeFrom, setMergeFrom] = useState<string[]>([]);
  const [splitPick, setSplitPick] = useState<string[]>([]);
  const [splitTo, setSplitTo] = useState({ id: '', label: '' });
  const product = page.data?.product;
  const others = useMemo(() => (list.data?.products ?? []).filter((p) => p.id !== id), [list.data, id]);

  const refresh = (view?: ProductsView): void => {
    if (view !== undefined) client.setQueryData(productsKey, view);
    void client.invalidateQueries({ queryKey: ['products'] });
    void client.invalidateQueries({ queryKey: dbKey });
    void client.invalidateQueries({ queryKey: cableListKey });
  };
  const saveFamily = async (next: ProductFamily, done: string): Promise<boolean> => {
    const view = list.data;
    if (view === undefined) return false;
    const out = await saveProducts([...view.local.filter((p) => p.id !== next.id), next], view.etag);
    if (!out.ok) {
      toast.error(out.message, { description: out.hint });
      return false;
    }
    refresh(out.value);
    toast.success(done);
    return true;
  };
  const suggest = async (): Promise<void> => {
    const out = await nextVariantNumber(id);
    if (!out.ok) return void toast.error(out.message, { description: out.hint });
    if (out.value.suggestion === null) return void toast.info('The numbering scheme proposes no number for this family.');
    setAdding((a) => (a === undefined ? a : { ...a, partNumber: out.value.suggestion!.pn }));
    toast.message(out.value.suggestion.explanation);
  };

  if (page.isError) return <Page><RouteHeader title="Product not found" /><PageBody padded><p className="text-err">This product is no longer available.</p></PageBody></Page>;
  if (product === undefined) return <Page><RouteHeader title="Products" /><PageBody padded><p className="text-faint">Loading…</p></PageBody></Page>;
  const designOptions = [
    ...studio.designs.map(d => ({ value: d.id, label: d.label })),
    ...assembliesOf(studio.db).map(a => ({ value: 'assembly:' + a.id, label: a.label + ' (assembly)' })),
  ];
  return (
    <Page testId="product-page">
      <RouteHeader
        title={product.label}
        count={product.partNumber === undefined ? undefined : <code className="cs-mono">{product.partNumber}</code>}
        secondary={<Link to="/products" className="cs-ui-btn no-underline">All products</Link>}
      />
      <PageBody padded>
      {(product.aliases ?? []).length === 0 ? null : <div className="text-faint">Also known as: {(product.aliases ?? []).join(', ')}</div>}
      {product.description === undefined ? null : <p className="max-w-2xl">{product.description}</p>}
      {page.data!.issues.length === 0 ? null : (
        <details open={page.data!.issues.length <= 2 || page.data!.issues.some(i => i.severity === 'error')}>
        <summary className="cursor-pointer text-xs text-dim">Review {page.data!.issues.length} finding{page.data!.issues.length === 1 ? '' : 's'}</summary>
        <ul className="my-2" role="alert">
          {page.data!.issues.map((i) => (
            <li key={`${i.where}:${i.message}`} className={i.severity === 'error' ? 'text-err' : 'text-warn'}>
              {productIssueMessage(i.message, [product], studio.designs)}
            </li>
          ))}
        </ul>
        </details>
      )}
      <h2 className="mt-1 mb-1 text-md font-semibold">Variants</h2>
      <LineupTable rows={page.data!.rows} showProduct={false} />
      {readOnly ? null : (
        <div className="mt-3 flex max-w-4xl flex-col gap-3">
          {json !== undefined ? null : adding === undefined ? (
            <Button variant="primary" className="self-start" onClick={() => setAdding({ design: '', id: '', partNumber: '', lengthMm: '', options: {} })}>
              Add a variant…
            </Button>
          ) : (
            <fieldset className="flex flex-wrap items-end gap-2 rounded-md border border-line p-2" data-testid="add-variant">
              <legend>New variant</legend>
              <Field label="Design">
                <Select aria-label="Variant design" className="w-56" placeholder="Design or assembly…" value={adding.design === '' ? undefined : adding.design} options={designOptions} onValueChange={(v) => setAdding({ ...adding, design: v, id: adding.id === '' || adding.id === designOptions.find(d => d.value === adding.design)?.label ? designOptions.find(d => d.value === v)?.label ?? 'Variant' : adding.id })} />
              </Field>
              <Field label="Variant name">
                <Input aria-label="Variant name" value={adding.id} onChange={(e) => setAdding({ ...adding, id: e.target.value })} />
              </Field>
              <Field label="Number">
                <Input mono aria-label="Variant number" value={adding.partNumber} onChange={(e) => setAdding({ ...adding, partNumber: e.target.value })} />
              </Field>
              <Button onClick={() => void suggest()}>Suggest</Button>
              <Field label="Length, mm">
                <Input aria-label="Variant length" className="w-20" value={adding.lengthMm} onChange={(e) => setAdding({ ...adding, lengthMm: e.target.value })} />
              </Field>
              {(product.options ?? []).map((axis) => (
                <Field key={axis.id} label={axis.label}>
                  <Select
                    aria-label={`Variant ${axis.label}`}
                    className="w-32"
                    placeholder="—"
                    value={adding.options[axis.id] === undefined || adding.options[axis.id] === '' ? undefined : adding.options[axis.id]}
                    options={axis.values.map((v) => ({ value: v.id, label: v.label }))}
                    onValueChange={(v) => setAdding({ ...adding, options: { ...adding.options, [axis.id]: v } })}
                  />
                </Field>
              ))}
              <Button
                variant="primary"
                disabled={!adding.design || !adding.id.trim()}
                onClick={() => {
                  const length = Number(adding.lengthMm);
                  if (adding.lengthMm.trim() && (!Number.isFinite(length) || length <= 0)) {
                    toast.error('Enter a positive length in mm or leave it blank.');
                    return;
                  }
                  const options = Object.fromEntries(Object.entries(adding.options).filter(([, v]) => v !== ''));
                  const variant = {
                    id: newRecordId(adding.id, product.variants.map((v) => v.id), 'variant'),
                    label: adding.id,
                    ...(adding.design.startsWith('assembly:') ? { design: '', assembly: adding.design.slice('assembly:'.length) } : { design: adding.design }),
                    ...(adding.partNumber.trim() === '' ? {} : { partNumber: adding.partNumber.trim() }),
                    ...(adding.lengthMm.trim() !== '' && Number.isFinite(length) && length > 0 ? { lengthMm: length } : {}),
                    ...(Object.keys(options).length === 0 ? {} : { options }),
                  };
                  void saveFamily({ ...product, variants: [...product.variants, variant] }, `Added variant ${adding.id}.`).then((ok) => ok && setAdding(undefined));
                }}
              >
                Add
              </Button>
              <Button onClick={() => setAdding(undefined)}>Cancel</Button>
            </fieldset>
          )}
          {json === undefined && adding === undefined && (others.length > 0 || product.variants.length > 1) && <details>
          <summary className="cursor-pointer text-xs text-dim">Merge or split products</summary>
          {others.length === 0 ? null : (
            <fieldset className="flex flex-wrap items-center gap-3 rounded-md border border-line p-2" data-testid="merge">
              <legend>Merge other products into this one</legend>
              {others.map((p) => (
                <Checkbox key={p.id} checked={mergeFrom.includes(p.id)} onCheckedChange={(on) => setMergeFrom((m) => (on ? [...m, p.id] : m.filter((x) => x !== p.id)))} label={p.label} />
              ))}
              <Button
                disabled={mergeFrom.length === 0}
                onClick={async () => {
                  const out = await mergeProducts(id, mergeFrom);
                  if (!out.ok) return void toast.error(out.message, { description: out.hint });
                  refresh(out.value);
                  setMergeFrom([]);
                  toast.success(`Merged ${mergeFrom.length} product${mergeFrom.length === 1 ? '' : 's'} into ${product.label}.`);
                }}
              >
                Merge
              </Button>
            </fieldset>
          )}
          {product.variants.length < 2 ? null : (
            <fieldset className="flex flex-wrap items-center gap-3 rounded-md border border-line p-2" data-testid="split">
              <legend>Split variants off into a new product</legend>
              {product.variants.map((v) => (
                <Checkbox key={v.id} checked={splitPick.includes(v.id)} onCheckedChange={(on) => setSplitPick((m) => (on ? [...m, v.id] : m.filter((x) => x !== v.id)))} label={v.label || studio.designs.find((d) => d.id === v.design)?.label || 'Unnamed variant'} />
              ))}

              <Input aria-label="New product name" placeholder="name" className="w-44" value={splitTo.label} onChange={(e) => setSplitTo({ id: newRecordId(e.target.value, (list.data?.products ?? []).map((p) => p.id), 'product'), label: e.target.value })} />
              <Button
                disabled={splitPick.length === 0 || splitTo.label.trim() === ''}
                onClick={async () => {
                  const out = await splitProduct(id, splitPick, splitTo);
                  if (!out.ok) return void toast.error(out.message, { description: out.hint });
                  refresh(out.value);
                  setSplitPick([]);
                  toast.success(`Split ${splitPick.length} variant${splitPick.length === 1 ? '' : 's'} into ${splitTo.label || 'new product'}.`);
                  void navigate({ to: '/products/$id', params: { id: splitTo.id } });
                }}
              >
                Split
              </Button>
            </fieldset>
          )}
          </details>}
          {adding !== undefined ? null : json === undefined ? (
            <Button className="self-start" onClick={() => setJson(pretty(product))}>
              Edit product…
            </Button>
          ) : (
            <div className="flex flex-col gap-2">
              <ProductForm text={json} onChange={setJson} designs={studio.designs} assemblies={assembliesOf(studio.db)} />
              <div className="flex gap-2">
                <Button
                  variant="primary"
                  onClick={() => {
                    try {
                      const next = JSON.parse(json) as ProductFamily;
                      void saveFamily(next, `Saved ${next.label}.`).then((ok) => ok && setJson(undefined));
                    } catch (error) {
                      toast.error('That is not valid JSON.', { description: error instanceof Error ? error.message : undefined });
                    }
                  }}
                >
                  Save
                </Button>
                <Button onClick={() => setJson(undefined)}>Cancel</Button>
              </div>
            </div>
          )}
        </div>
      )}
      </PageBody>
    </Page>
  );
}
