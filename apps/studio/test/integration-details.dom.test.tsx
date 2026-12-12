// Presentation preference only. Two people sharing a browser and a display name
// must not inherit each other's opt-in, even when one of them is an owner.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { authorLabel, IntegrationDetailsContext } from '@wirehub/editor-react';

import { loadDocsIndex, optionalHelp, searchDocs } from '../src/docs-search.ts';
import { RecordDiffView } from '../src/history/HistoryPanel.tsx';
import { historyRaw, historySummary } from '../src/history/labels.ts';
import { known, type HistoryEntry, type RecordDiff } from '../src/history/types.ts';
import type { StudioUser } from '../src/me.browser.ts';
import { TokensPanel } from '../src/routes/TokensPanel.tsx';
import { useIntegrationPreference } from '../src/prefs.browser.ts';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('isolates opt-in by person and catalog, independent of role', () => {
  const owner: StudioUser = { name: 'Editor', source: 'session', role: 'owner', draftScope: 'first' };
  const viewer: StudioUser = { ...owner, role: 'viewer', draftScope: 'second' };
  const { result, rerender } = renderHook(useIntegrationPreference, { initialProps: owner });
  expect(result.current[0]).toBe(false);
  act(() => result.current[1](true));
  rerender(viewer);
  expect(result.current[0]).toBe(false);
  rerender(owner);
  expect(result.current[0]).toBe(true);
  act(() => result.current[1](false));
  rerender(owner);
  expect(result.current[0]).toBe(false);
  rerender({ name: 'Editor', source: 'local' });
  act(() => result.current[1](true));
  rerender({ name: 'Another', source: 'local' });
  expect(result.current[0]).toBe(false);
});

it('keeps pairing and CAD docs searchable, with optional client setup out of ordinary Help', async () => {
  const pages: { path: string; title: string; html: string; standardHtml?: string }[] = (await import('../src/docs-pages.json')).default;
  for (const page of pages.filter((p) => !optionalHelp(p.path))) {
    expect(page.title + (page.standardHtml ?? page.html), page.path).not.toMatch(/\bagents?\b|\bmcp\b|agentic|claude code/i);
  }
  const index = await loadDocsIndex();
  expect(searchDocs(index, 'MCP')).toEqual([]);
  expect(searchDocs(index, 'agents')).toEqual([]);
  expect(searchDocs(index, 'pair a business system').length).toBeGreaterThan(0);
  expect(searchDocs(index, 'CAD publish').length).toBeGreaterThan(0);
  expect(searchDocs(index, 'MCP', 6, true).some((e) => e.path === 'reference/mcp/')).toBe(true);
});

it('formats attribution, tooltips and structured history without changing record data or notes', () => {
  const name = 'Editor via token CAD-agent (agent draft grant)';
  const entry: HistoryEntry = { id: '27', source: 'studio', message: 'CAD publish: synthetic-exporter task revision', body: name, by: { name }, at: '2026-11-02', touches: [] };
  expect(authorLabel(name)).toBe('Editor via API');
  expect(authorLabel(name, true)).toBe(name);
  expect(historySummary(entry)).toBe('CAD publish: task revision');
  expect(historyRaw(entry)).not.toMatch(/synthetic-exporter|agent/i);
  expect(historyRaw(entry, true)).toContain(name);
  const after = {
    label: 'Bench', notes: 'Keep this agent note',
    cadSource: { system: 'synthetic-exporter', project: 'fixture', url: 'https://example.test/import' },
    src: 'Published from synthetic-exporter project fixture, revision A, by Editor on 2026-11-02 (reused from pcbas/part, 2026-11-03)',
  };
  const diff: RecordDiff = { subject: 'definition:pcbas:part', label: 'Board', part: 'record', op: 'changed', before: known({ label: 'Bench' }), after: known(after), restorable: false };
  const view = (enabled: boolean) => <IntegrationDetailsContext.Provider value={enabled}><RecordDiffView diff={diff} /></IntegrationDetailsContext.Provider>;
  const { container, rerender } = render(view(false));
  expect(container.innerHTML).not.toContain(after.cadSource.system);
  expect(container.innerHTML).not.toContain(after.cadSource.url);
  expect(container.textContent).toContain('Imported from CAD project fixture');
  expect(container.textContent).toContain(after.notes);
  rerender(view(true));
  expect(container.textContent).toContain(after.cadSource.system);
  expect(container.textContent).toContain(after.cadSource.url);
  expect(after.cadSource.system).toBe('synthetic-exporter');
});

it('keeps token scopes and one-time copy available without exposing a client setup prompt', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) =>
    Response.json(init?.method === 'POST' ? { secret: 'fixture-only' } : { tokens: [] })));
  const view = (details: boolean) => (
    <QueryClientProvider client={client}>
      <IntegrationDetailsContext.Provider value={details}><TokensPanel /></IntegrationDetailsContext.Provider>
    </QueryClientProvider>
  );
  const { container, rerender } = render(view(false));
  expect(screen.getByText('Draft work')).toBeTruthy();
  fireEvent.change(screen.getByPlaceholderText('laptop scripts'), { target: { value: 'fixture' } });
  fireEvent.submit(screen.getByRole('form', { name: 'New token' }));
  expect((await screen.findByTestId('token-secret')).textContent).toBe('fixture-only');
  expect(container.textContent).not.toMatch(/agents?|mcp|claude/i);
  expect(screen.getByRole('button', { name: 'Copy' })).toBeTruthy();
  rerender(view(true));
  expect(screen.getByTestId('mcp-config').textContent).toContain('/api/mcp');
  rerender(view(false));
  expect(screen.queryByTestId('mcp-config')).toBeNull();
  client.clear();
});
