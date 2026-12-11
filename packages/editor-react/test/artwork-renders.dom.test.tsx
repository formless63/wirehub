// @vitest-environment jsdom
/**
 * Renders in the Artwork tab (`specs/depictions.md` section 10): a connector's upload boxes
 * include the render views, and its pins can be placed on a render as on the drawn face, each
 * picture keeping its own anchors. The adapter is in memory; no picture is fetched.
 */

import './reactflow-jsdom.ts';

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { AnchorWrite, ArtworkAdapter, ArtworkDetail, ArtworkView } from '../src/artwork.ts';
import { ArtworkDetailPane } from '../src/panels/Artwork.tsx';

afterEach(cleanup);

const view = (name: string, more: Partial<ArtworkView>): ArtworkView => ({
  view: name,
  file: `${name}.svg`,
  kind: 'vector',
  mmPerUnit: 1,
  sourceKind: 'hand',
  widthUnits: 40,
  heightUnits: 20,
  src: 'synthetic example',
  derived: false,
  anchors: {},
  ...more,
});

function detailOf(renderAnchors: ArtworkView['anchors']): ArtworkDetail {
  return {
    defId: 'synthetic-housing',
    exists: true,
    views: [
      view('mating-face', { anchors: { '1': { x: 10, y: 10 } } }),
      view('render-wire-side', { file: 'render-wire-side.png', kind: 'raster', sourceKind: 'step', widthUnits: 400, heightUnits: 200, anchors: renderAnchors }),
    ],
    anchorFrame: 'mating-face',
    pinAnchors: { '1': { x: 10, y: 10 } },
    unanchored: ['2'],
    issues: [],
    uploadableViews: ['schematic-symbol', 'mating-face', 'board-top', 'illustration', 'render-wire-side', 'render-mating', 'render-iso'],
    definition: { kind: 'connector', id: 'synthetic-housing', label: 'Synthetic housing', terminals: [{ id: '1' }, { id: '2' }] },
  };
}

it('places pins on a render and saves them to that render', async () => {
  const saved: AnchorWrite[] = [];
  const adapter: ArtworkAdapter = {
    detail: async () => ({ ok: true, value: detailOf({ '1': { x: 100, y: 100 }, '2': { x: 300, y: 100 } }) }),
    upload: async () => ({ ok: false, message: 'not used in this test' }),
    saveAnchors: async (_id, write) => {
      saved.push(write);
      return { ok: true, value: detailOf(write.pinAnchors) };
    },
    artwork: async () => ({ ok: false, message: 'no artwork' }),
  };
  render(<ArtworkDetailPane defId="synthetic-housing" adapter={adapter} onOverlay={vi.fn()} />);

  // an upload box for each render view, beside the drawn ones
  for (const label of ['Render, wire side', 'Render, mating side', 'Render, isometric']) {
    expect(await screen.findByLabelText(`artwork file for ${label}`)).toBeTruthy();
  }

  // the drawn face is the picture being anchored, with its generated other side
  expect(screen.getByText('Mating face — the one you anchor')).toBeTruthy();
  expect(screen.getByText(/— generated$/)).toBeTruthy();
  expect(screen.getByText('1 to place')).toBeTruthy();

  const chooser = screen.getByLabelText('Picture the pins are placed on');
  fireEvent.click([...chooser.querySelectorAll('button')].find((button) => button.textContent === 'Render, wire side')!);
  expect(screen.getByText('Render, wire side — the one you anchor')).toBeTruthy();
  // a render has no other side worked out from it, and it shows its own two anchors
  expect(screen.queryByText(/— generated$/)).toBeNull();
  expect(screen.getByText('0 to place')).toBeTruthy();

  fireEvent.click(screen.getByTitle('take 2 off the picture'));
  // unsaved anchors are not thrown away by switching pictures
  fireEvent.click([...chooser.querySelectorAll('button')].find((button) => button.textContent === 'Mating face')!);
  expect(screen.getByRole('status').textContent).toContain('Save the anchors on this picture');
  expect(screen.getByText('Render, wire side — the one you anchor')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'save anchors' }));
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(saved[0]).toEqual({ anchorFrame: 'render-wire-side', pinAnchors: { '1': { x: 100, y: 100 } } });
  // still on the render after the save, showing what was stored
  await waitFor(() => expect(screen.getByText('1 to place')).toBeTruthy());
  expect(screen.getByText('Render, wire side — the one you anchor')).toBeTruthy();
});
