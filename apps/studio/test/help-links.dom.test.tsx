import { createContext, useContext } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { IntegrationDetailsContext } from '@wirehub/editor-react';
import { afterEach, expect, it, vi } from 'vitest';

import { HelpRoute } from '../src/routes/HelpRoute.tsx';

const Ready = createContext(false);
vi.mock('../src/studio-context.tsx', () => ({ useStudio: () => ({ prefsReady: useContext(Ready) }) }));

afterEach(cleanup);

async function open(link: string) {
  const root = createRootRoute();
  const route = createRoute({ getParentRoute: () => root, path: '/help/$', component: HelpRoute });
  const history = createMemoryHistory({ initialEntries: [link] });
  const router = createRouter({ history, routeTree: root.addChildren([route]) });
  await router.load();
  const view = (details?: boolean) => (
    <Ready.Provider value={details !== undefined}>
      <IntegrationDetailsContext.Provider value={details === true}><RouterProvider router={router} /></IntegrationDetailsContext.Provider>
    </Ready.Provider>
  );
  const { rerender } = render(view());
  await screen.findByTestId('help-article');
  return {
    history,
    settle: (details: boolean) => rerender(view(details)),
  };
}

it.each(['/help/reference/mcp/', '/help/reference/mcp/#connect', '/help/integrations/#agents-through-mcp', '/help/reference/integration/#agents', '/help/integrations-and-agents/#agents-through-mcp'])('replaces %s with the actual overview after preferences settle', async (link) => {
  const { history, settle } = await open(link);
  expect(history.location.href).toBe(link.replace('/#', '#'));
  expect(screen.getByTestId('help-article').textContent).toBe('');
  settle(false);
  await waitFor(() => expect(history.location.href).toBe('/help/'));
  expect(history.length).toBe(1);
  await screen.findByRole('heading', { name: 'WireHub documentation' });
  const linkHref = screen.getByTestId('help-article').querySelector('a[href="quick-start/"]')?.getAttribute('href');
  expect(new URL(linkHref!, 'https://docs.invalid' + history.location.href).pathname).toBe('/help/quick-start/');
});

it('keeps the original page and section when the account has opted in', async () => {
  const { history, settle } = await open('/help/reference/mcp/#connect');
  settle(true);
  await screen.findByRole('heading', { name: 'Agents over MCP' });
  expect(history.location.href).toBe('/help/reference/mcp#connect');
});

it('retains the ordinary pairing section on legacy links', async () => {
  const { history } = await open('/help/integrations-and-agents/#pair-a-business-system');
  await waitFor(() => expect(history.location.href).toBe('/help/integrations/#pair-a-business-system'));
  expect(history.length).toBe(1);
});
