// @vitest-environment jsdom
import type { CableDesign } from '@wirehub/model';
import { afterEach, expect, it, vi } from 'vitest';

import { designDrafts } from '../src/design-drafts.ts';

const design: CableDesign = {
  schemaVersion: 4, id: 'scratch', label: 'Scratch', src: 'fixture',
  instances: { connectors: [], segments: [], pcbas: [], components: [], mechanical: [] }, joints: [],
};
afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

it('isolates scopes, retains another tab’s newer edit and removes only this account on sign-out', () => {
  const warn = vi.fn();
  const first = designDrafts('one', warn);
  first.update(design.id, design, 'first');
  const other = designDrafts('two', warn);
  expect(other.pending.size).toBe(0);
  other.update(design.id, design, 'other');
  const newer = designDrafts('one', warn);
  newer.update(design.id, { ...design, label: 'Newer edit' }, 'next');
  first.update(design.id);
  expect(designDrafts('one', warn).pending.get(design.id)?.design.label).toBe('Newer edit');
  first.clear();
  expect(designDrafts('one', warn).pending.size).toBe(0);
  expect(designDrafts('two', warn).pending.get(design.id)?.base).toBe('other');
  expect(designDrafts(undefined, warn).pending.size).toBe(0);
});

it('reports a blocked local save and never throws into the editor', () => {
  const warn = vi.fn();
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  designDrafts('blocked', warn).update(design.id, design, 'version');
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('this tab only'));
});
