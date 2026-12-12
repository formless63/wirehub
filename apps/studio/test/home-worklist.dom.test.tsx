// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { HomeRoute } from '../src/routes/HomeRoute.tsx';
import { homeKey } from '../src/home.browser.ts';
import { inboxKey } from '../src/changes.browser.ts';
import { historyKey } from '../src/history.browser.ts';
import { inventoryKey } from '../src/inventory.browser.ts';
import { cableListKey, dbKey } from '../src/queries.ts';
import { partNumbersKey } from '../src/part-numbers.browser.ts';
import { fetchJobs } from '../src/jobs.browser.ts';

vi.mock('../src/studio-context.tsx', () => ({ useStudio: () => ({ me: { role: 'viewer' } }) }));
vi.mock('../src/history/names.ts', () => ({ useRecordNames: () => ({}) }));
vi.mock('../src/shell/RouteHeader.tsx', () => ({ RouteHeader: ({ count }: { count?: string }) => <div>{count}</div> }));
vi.mock('../src/routes/JobsRoute.tsx', () => ({ describeJob: vi.fn(), kindLabel: vi.fn() }));
vi.mock('../src/jobs.browser.ts', () => ({ jobsKey: ['studio', 'jobs'], fetchJobs: vi.fn() }));
afterEach(cleanup);

it('withholds All clear until every enabled source succeeds and retries failed sections', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  for (const key of [homeKey, inboxKey, historyKey('home'), [...inventoryKey, false], cableListKey, dbKey, partNumbersKey]) {
    client.setQueryData(key, { live: true });
  }
  let fail!: () => void;
  vi.mocked(fetchJobs).mockImplementationOnce(() => new Promise((resolve) => {
    fail = () => resolve({ ok: false, status: 503, error: 'Unavailable' });
  })).mockResolvedValue({ ok: true, status: 200, value: { runner: 'local', kinds: [], jobs: [] } });
  render(<QueryClientProvider client={client}><HomeRoute /></QueryClientProvider>);
  expect(screen.getByText('Refreshing…')).toBeTruthy();
  expect(screen.queryByText('All clear.')).toBeNull();
  fail();
  await screen.findByText(/Unavailable · Jobs/);
  expect(screen.queryByText('nothing to do')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText('All clear.');
  await screen.findByText(/Last full refresh/);
  client.setQueryData(cableListKey, { offline: true });
  await screen.findByText(/Unavailable · Cables/);
  expect(screen.queryByText('All clear.')).toBeNull();
  expect(screen.getByText(/Last full refresh/)).toBeTruthy();
});
