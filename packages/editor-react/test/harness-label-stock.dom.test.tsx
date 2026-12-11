// @vitest-environment jsdom
/**
 * A harness label's stock in the run inspector: what it prints on, read from the design; the
 * stock a person picks for it in place of the tube sized from the cable; and the clear cover.
 */

import { withHarnessLabels, type Db, type HarnessLabel } from '@wirehub/model';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { JSX, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { choose } from './choose.ts';
import { EditorContext } from '../src/context.ts';
import { loadDbFromDisk, loadDesignFromDisk } from './fixture.ts';
import { PartPanel } from '../src/panels/Inspector.tsx';
import { initialEditorState, type EditorAction, type EditorState } from '../src/store.ts';

const db: Db = loadDbFromDisk();

afterEach(cleanup);

function harness(state: EditorState, children: ReactNode): { dispatch: ReturnType<typeof vi.fn>; ui: JSX.Element } {
  const dispatch = vi.fn<(action: EditorAction) => void>();
  return {
    dispatch,
    ui: (
      <EditorContext.Provider value={{ dispatch, selection: state.selection, openPicker: vi.fn(), partLabelsVisible: false }}>
        {children}
      </EditorContext.Provider>
    ),
  };
}

const MAIN: HarnessLabel = { id: 'main', at: { segment: 'w1', end: 'a', offsetMm: 120 } };

function open(labels: HarnessLabel[]): { dispatch: ReturnType<typeof vi.fn>; written: () => unknown } {
  const design = withHarnessLabels(loadDesignFromDisk('dc-y-splitter'), labels);
  const state: EditorState = { ...initialEditorState(design, db), selection: { kind: 'instance', id: 'w1' } };
  const { dispatch, ui } = harness(state, <PartPanel state={state} />);
  render(ui);
  return { dispatch, written: () => (dispatch.mock.calls.at(-1)![0] as { design: { labels: unknown } }).design.labels };
}

describe("a harness label's stock in the inspector", () => {
  it('says the tube the label prints on, sized from the run', () => {
    open([MAIN]);
    // the splitter's trunk is 5 mm over all
    expect(document.querySelector('[data-label-stock="main"]')?.textContent).toBe('Prints on Heat-shrink tube 8.8 mm (0.35 in), for 5 mm');
    expect(screen.getByRole('combobox', { name: 'main label stock' }).textContent).toContain('Sized from the cable');
  });

  it('writes the stock a person picks, and takes it off again', async () => {
    const first = open([MAIN]);
    await choose('main label stock', /^Heat-shrink tube 17\.7 mm/);
    expect(first.written()).toEqual([{ ...MAIN, stock: 'hse-17.7' }]);
    cleanup();

    const second = open([{ ...MAIN, stock: 'hse-17.7' }]);
    expect(document.querySelector('[data-label-stock="main"]')?.textContent).toBe('Prints on Heat-shrink tube 17.7 mm (0.70 in)');
    await choose('main label stock', 'Sized from the cable');
    expect(second.written()).toEqual([MAIN]);
  });

  it('adds and removes the clear cover', () => {
    const first = open([MAIN]);
    fireEvent.click(screen.getByLabelText('main clear cover'));
    expect(first.written()).toEqual([{ ...MAIN, cover: true }]);
    expect(first.dispatch.mock.calls.at(-1)![0]).toMatchObject({ description: 'added the clear cover of harness label main' });
    cleanup();

    const second = open([{ ...MAIN, cover: true }]);
    expect((screen.getByLabelText('main clear cover') as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByLabelText('main clear cover'));
    expect(second.written()).toEqual([MAIN]);
  });
});
