import { describe, expect, it } from 'vitest';

import { wireDefinitionOf, wireFormOf } from '../src/library.ts';
import { LOOSE, LOOSE_WIRES } from '../../model/test/fixtures/loose-bundle.ts';

describe('the stock form and a loose bundle', () => {
  const bundle = LOOSE_WIRES.find((w) => w.id === LOOSE.bundle)!;

  it('keeps build and cutFrom when the record goes through the form', () => {
    const draft = wireFormOf(bundle);
    expect(draft).toBeDefined();
    const saved = wireDefinitionOf(draft!);
    expect(saved.build).toBe('loose');
    expect(saved.cutFrom).toEqual(bundle.cutFrom);
  });

  it('adds neither to a made cable', () => {
    const made = LOOSE_WIRES.find((w) => w.id === 'hookup-24awg-red')!;
    const saved = wireDefinitionOf(wireFormOf(made)!);
    expect('build' in saved).toBe(false);
    expect('cutFrom' in saved).toBe(false);
  });
});
