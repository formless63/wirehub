// @vitest-environment jsdom
/** The products pages: the family list, a family's variants, adding a variant, the lineup tab. */

import { join } from 'node:path';

import { QueryClient } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { matchingVariants, variantCsv } from '../src/routes/product-search.ts';
import { lineupRows, type ProductFamily } from '@wirehub/model';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { handleWorkbenchRequest, type WorkbenchDeps } from '../server/api.ts';
import { clearOfflineCache } from '../src/offline-cache.browser.ts';
import { memoryWriteBackend } from './storage-contract/writes.ts';
import { pickOption } from './ui-helpers.ts';

const { App } = await import('../src/App.tsx');
const { createStudioRouter, parseStudioSearch } = await import('../src/router.tsx');
const { registry } = await import('../src/modules.browser.ts');

const DATA = join(process.cwd(), '..', '..', 'packages', 'catalog', 'data');
const realFetch = globalThis.fetch;
let deps: WorkbenchDeps;

const LEADS: ProductFamily = {
  id: 'dc-leads',
  label: 'DC leads',
  partNumber: 'CBL-00090-XX',
  aliases: ['Power leads', 'CBL-00012'],
  options: [{ id: 'colour', label: 'Colour', values: [{ id: 'black', label: 'Black' }, { id: 'red', label: 'Red' }] }],
  variants: [{ id: 'led', label: 'Indicator lead', design: 'dc-led-lead', partNumber: 'CBL-00090-01', options: { colour: 'black' } }],
  src: 'synthetic example',
};

async function serve(): Promise<void> {
  deps = { ...memoryWriteBackend(undefined, join(DATA, '..')).deps, loadPartNumberFiles: () => ({}) };
  const call = (method: string, path: string, body?: unknown, headers?: Record<string, string>) => handleWorkbenchRequest({ method, path, ...(body === undefined ? {} : { body }), ...(headers === undefined ? {} : { headers }) }, deps);
  const first = await call('GET', '/api/products');
  expect((await call('PUT', '/api/products', { products: [LEADS] }, { 'if-match': first.headers?.ETag ?? '' })).status).toBe(200);
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await handleWorkbenchRequest(
      { method: init?.method ?? 'GET', path: String(input), ...(typeof init?.body === 'string' ? { body: JSON.parse(init.body) as unknown } : {}), headers: Object.fromEntries(new Headers(init?.headers).entries()) },
      deps,
    );
    return new Response(JSON.stringify(response.body), { status: response.status, headers: { 'content-type': 'application/json', ...(response.headers ?? {}) } });
  }) as unknown as typeof fetch;
}

const mount = (at: string) =>
  render(<App router={createStudioRouter(createMemoryHistory({ initialEntries: [at] }))} queryClient={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })} modules={registry} />);

beforeEach(() => {
  clearOfflineCache();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  globalThis.fetch = realFetch;
});

describe('products', () => {
  it('keeps New product prominent from either section and exposes keyboard tab state', async () => {
    await serve(); mount('/products');
    await screen.findByTestId('product-list');
    const families=screen.getByRole('tab',{name:'Families'}), lineup=screen.getByRole('tab',{name:'Lineup'});
    families.focus();fireEvent.keyDown(families,{key:'ArrowRight'});
    await vi.waitFor(() => expect(lineup.getAttribute('aria-selected')).toBe('true'));expect(document.activeElement).toBe(lineup);
    const panel=screen.getByRole('tabpanel');expect(panel.getAttribute('aria-labelledby')).toBe(lineup.id);
    const create=screen.getByRole('button',{name:'New product…'});
    expect(create.getAttribute('data-variant')).toBe('primary');
    fireEvent.click(create);
    await vi.waitFor(() => expect(screen.getByRole('tab',{name:'Families'}).getAttribute('aria-selected')).toBe('true'));
    expect(await screen.findByRole('textbox',{name:'Product name'})).toBeTruthy();
  });

  it('offers an immediate creation action when the product catalog is empty', async () => {
    await serve();
    const current = await handleWorkbenchRequest({ method: 'GET', path: '/api/products' }, deps);
    const emptied = await handleWorkbenchRequest({ method: 'PUT', path: '/api/products', body: { products: [] }, headers: { 'if-match': current.headers?.ETag ?? '' } }, deps);
    expect(emptied.status).toBe(200);
    mount('/products');
    // with numbered designs in no product, the action groups them; else it starts an empty family
    const create = await screen.findByRole('button', { name: /^(Create your first product|Group \d+ numbered designs? into a product…)$/ });
    fireEvent.click(create);
    expect(await screen.findByRole('textbox', { name: 'Product name' })).toBeTruthy();
  });

  it('creates a family through fields without JSON or an internal key', async () => {
    await serve(); mount('/products');
    fireEvent.click(await screen.findByRole('button', { name: 'New product…' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Product name' }), { target: { value: 'Workshop family' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Source' }), { target: { value: 'Synthetic test' } });
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
    await screen.findByTestId('product-page');
    const stored = (await handleWorkbenchRequest({ method: 'GET', path: '/api/products/workshop-family' }, deps)).body as { product: ProductFamily };
    expect(stored.product).toMatchObject({ label: 'Workshop family', src: 'Synthetic test', variants: [] });
  });

  it('removes deleted option selections from variants when editing a family', async () => {
    await serve(); mount('/products/dc-leads');
    await screen.findByTestId('product-page');
    fireEvent.click(screen.getByRole('button', { name: 'Edit product…' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove value' })[0]!);
    expect(screen.getByRole('combobox', { name: 'Variant 1 Colour' }).textContent).toContain('Not specified');
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
    await vi.waitFor(async () => {
      const stored = (await handleWorkbenchRequest({ method: 'GET', path: '/api/products/dc-leads' }, deps)).body as { product: ProductFamily };
      expect(stored.product.options?.[0]?.values).toEqual([{ id: 'red', label: 'Red' }]);
      expect(stored.product.variants[0]?.options).toEqual({});
    });
  });

  it('lists the families and shows the lineup', async () => {
    await serve();
    mount('/products');
    const list = await screen.findByTestId('product-list');
    expect(list.textContent).toContain('DC leads');
    expect(list.textContent).toContain('CBL-00090-XX');
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Lineup' }), { button: 0 });
    const lineup = await screen.findByTestId('lineup');
    expect(await within(lineup).findByText('CBL-00090-01')).toBeTruthy();
    expect(await within(lineup).findByText('Colour: Black')).toBeTruthy();
  });

  it('shows membership in the list and header and searches aliases in Quick open', async () => {
    await serve();
    mount('/cables');
    await screen.findByText('DC leads · Indicator lead');
    expect(screen.getByRole('columnheader', { name: /Product/ })).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox', { name: 'Filter designs' }), { target: { value: 'Power leads' } });
    await vi.waitFor(() => {
      const cables = document.querySelectorAll('a[href^="/cables/"]:not([data-testid="new-hub-strip"] a)');
      expect([...cables].map((a) => a.getAttribute('href'))).toEqual(['/cables/dc-led-lead']);
    });
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    const dialog = await screen.findByRole('dialog', { name: 'Quick open' });
    const search = within(dialog).getByPlaceholderText('Search…');
    for (const alias of ['Power leads', 'Indicator lead', 'CBL-00012', 'CBL-00090-01']) {
      fireEvent.change(search, { target: { value: alias } });
      await vi.waitFor(() => {
        const results = dialog.querySelectorAll('[cmdk-item][data-value^="cable:"]');
        expect([...results].map((r) => r.getAttribute('data-value'))).toEqual(['cable:dc-led-lead']);
      });
    }
    fireEvent.click(dialog.querySelector('[data-value="cable:dc-led-lead"]')!);
    const membership = await screen.findByLabelText('Product membership');
    const family = within(membership).getByRole('link', { name: 'DC leads · Indicator lead' });
    expect(family.getAttribute('href')).toBe('/products/dc-leads');
    fireEvent.click(family);
    expect((await screen.findByTestId('product-page')).textContent).toContain('CBL-00090-01');
  });

  it('adds a variant on the family page', async () => {
    await serve();
    mount('/products/dc-leads');
    const page = await screen.findByTestId('product-page');
    expect(page.textContent).toContain('CBL-00090-01');
    expect(screen.getByRole('alert').textContent).toContain("variant 'Indicator lead'");
    expect(screen.getByRole('alert').textContent).not.toContain('dc-led-lead');
    fireEvent.click(screen.getByRole('button', { name: 'Add a variant…' }));
    await pickOption('Variant design', 'JST XH 2-pin → flying leads, DC pigtail lead');
    fireEvent.change(screen.getByLabelText('Variant number'), { target: { value: 'CBL-00090-02' } });
    await pickOption('Variant Colour', 'Red');
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await vi.waitFor(async () => {
      const stored = (await handleWorkbenchRequest({ method: 'GET', path: '/api/products/dc-leads' }, deps)).body as { product: ProductFamily };
      expect(stored.product.variants.map((v) => [v.design, v.partNumber, v.options?.['colour']])).toEqual([
        ['dc-led-lead', 'CBL-00090-01', 'black'],
        ['dc-pigtail-lead', 'CBL-00090-02', 'red'],
      ]);
    });
    // The palette was mounted before this edit; it must see the updated memberships.
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    const dialog = await screen.findByRole('dialog', { name: 'Quick open' });
    fireEvent.change(within(dialog).getByPlaceholderText('Search…'), { target: { value: 'Power leads' } });
    await vi.waitFor(() => {
      const results = dialog.querySelectorAll('[cmdk-item][data-value^="cable:"]');
      expect([...results].map((r) => r.getAttribute('data-value')).sort()).toEqual(['cable:dc-led-lead', 'cable:dc-pigtail-lead']);
    });
  });
});

it('filters by product aliases and option values, keeping saved revision zero in every shortcut', async () => {
  await serve();
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const response = await original(url, init);
    if (!String(url).endsWith('/api/lineup')) return response;
    const data = await response.json();
    data.rows[0].releasedRev = 0;
    data.rows[0].releasedLabel = 'Rev A';
    return Response.json(data);
  };
  mount('/products?tab=lineup');
  const table = await screen.findByTestId('lineup');
  await within(table).findByText('Indicator lead');
  const filter = screen.getByLabelText('Filter variants');
  fireEvent.change(filter, { target: { value: 'Power red' } });
  expect(within(table).queryByText('Indicator lead')).toBeNull();
  fireEvent.change(filter, { target: { value: 'Power black' } });
  const href = (label: string) => screen.getByRole('link', { name: label }).getAttribute('href')!;
  const revision = new URL(href('Rev A'), 'https://example.test');
  expect(revision.pathname).toBe('/cables/dc-led-lead');
  expect(parseStudioSearch(revision.search)).toEqual({ view: 'documents', rev: '0' });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select Indicator lead · CBL-00090-01' }));
  expect(screen.getByText('CSV · 1 selected')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Open actions for Indicator lead' }));
  await screen.findByText('Plan build');
  expect(href('Plan build')).toMatch(/dc-led-lead.*planRev=0/);
  expect(href('Plan build')).toContain('planProduct=dc-leads');
  expect(href('Plan build')).toContain('planVariant=led');
  expect(href('Design tests')).toMatch(/units.*design=dc-led-lead.*rev=0/);
  expect(href('Variant units')).toContain('product=dc-leads');
  expect(href('Variant units')).toContain('variant=led');
  expect(href('Package')).toBe('/api/repro/designs/dc-led-lead/0/package');
  expect(href('Compare versions')).toContain('panel=versions');
  expect(screen.getAllByRole('link', { name: 'History' }).some(link => link.getAttribute('href')?.includes('panel=changes'))).toBe(true);
});

it('copies a variant for a quick tweak without duplicating its number or saving automatically', async () => {
  await serve();
  mount('/products/dc-leads');
  fireEvent.click(await screen.findByRole('button', { name: 'Edit product…' }));
  fireEvent.click(screen.getByRole('button', { name: 'Copy variant' }));
  expect((screen.getByLabelText('Variant 2 number') as HTMLInputElement).value).toBe('');
  expect(screen.getByRole('combobox', { name: 'Variant 2 Colour' }).textContent).toContain('Black');
  const result = await handleWorkbenchRequest({ method: 'GET', path: '/api/products/dc-leads' }, deps);
  expect((result.body as {product: ProductFamily}).product.variants).toHaveLength(1);
});

it('keeps formula-like labels inert in selected-row CSV and preserves the original catalog', () => {
  const rows = lineupRows([LEADS]);
  const row = { ...rows[0]!, variantLabel: '=1+1', aliases: [' @sum'], options: { hint: '+one,two' } };
  const csv = variantCsv([row]);
  expect(csv).toContain("'=1+1");
  expect(csv).toContain("' @sum");
  expect(csv).toContain("'+one,two");
  expect(row.variantLabel).toBe('=1+1');
});

it('selects a range in displayed order and includes hidden selections in the CSV count', async () => {
  await serve();
  const current = await handleWorkbenchRequest({ method: 'GET', path: '/api/products' }, deps);
  const product = { ...LEADS, variants: ['first', 'second', 'third'].map((label, i) => ({
    id: label, label, design: 'dc-led-lead', lengthMm: 300 + 100 * i,
  })) };
  const result = await handleWorkbenchRequest({ method: 'PUT', path: '/api/products', body: { products: [product] }, headers: { 'if-match': current.headers?.ETag ?? '' } }, deps);
  expect(result.status).toBe(200);
  mount('/products/dc-leads');
  const table = await screen.findByTestId('lineup');
  fireEvent.click(within(table).getByRole('checkbox', { name: /^Select first\b/ }));
  fireEvent.click(within(table).getByRole('checkbox', { name: /^Select third\b/ }), { shiftKey: true });
  expect(screen.getByText('CSV · 3 selected')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Filter variants'), { target: { value: 'second' } });
  expect(screen.getByText('2 selected outside filter')).toBeTruthy();
  expect(screen.getByText('CSV · 3 selected')).toBeTruthy();
});

it('gives an exact scanned variant number priority over a family pattern or alias', () => {
  const rows = lineupRows([{ ...LEADS, variants: ['34', '36', '38', '40'].map(n => ({
    id: 'size-' + n, design: 'dc-led-lead', partNumber: 'CBL-00090-' + n,
  })) }]);
  const matched = (query: string) => matchingVariants(rows, query, new Map()).map(row => row.variant);
  expect(matched('CBL-00090-36')).toEqual(['size-36']);
  expect(matched('cbl0009036')).toEqual(['size-36']);
  expect(matched('CBL 00090 36')).toEqual(['size-36']);
  expect(matched('CBL-00090-39')).toEqual([]);
  expect(matched('CBL-00090-3X')).toEqual(['size-34', 'size-36', 'size-38']);
  expect(matched('CBL00012')).toHaveLength(4);
  expect(matched('Power leads')).toHaveLength(4);
});
