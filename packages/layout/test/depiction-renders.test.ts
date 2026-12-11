/**
 * A depiction that holds only renders (supplied pictures of the part) draws no block, so it must
 * not hide the drawn face its body has (`specs/depictions.md` section 10).
 */

import { describe, expect, it } from 'vitest';

import type { DepictionMeta } from '@wirehub/catalog';

import { resolveDepiction, type DepictionSource } from '../src/index.ts';

const FACE = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 20"><rect x="1" y="1" width="8" height="18" fill="none" stroke="currentColor"/></svg>';

const body: DepictionMeta = {
  defId: 'a-body',
  views: { 'mating-face': { file: 'mating-face.svg', kind: 'vector', mmPerUnit: 1, sourceKind: 'hand', widthUnits: 10, heightUnits: 20, src: 'synthetic example' } },
  pinAnchors: { '1': { x: 5, y: 5 }, '2': { x: 5, y: 15 } },
  anchorFrame: 'mating-face',
  src: 'synthetic example',
};

const rendered: DepictionMeta = {
  defId: 'a-connector',
  views: {
    'render-wire-side': {
      file: 'render-wire-side.png',
      kind: 'raster',
      mmPerUnit: 1,
      sourceKind: 'photo',
      widthUnits: 80,
      heightUnits: 60,
      anchors: { '1': { x: 20, y: 30 }, '2': { x: 60, y: 30 } },
      src: 'synthetic example',
    },
  },
  pinAnchors: {},
  anchorFrame: 'render-wire-side',
  src: 'synthetic example',
};

function sourceOf(...metas: DepictionMeta[]): DepictionSource {
  return {
    meta: (id) => metas.find((meta) => meta.defId === id),
    artwork: (id, view) =>
      metas.find((meta) => meta.defId === id)?.views[view] === undefined ? undefined : view === 'mating-face' ? { kind: 'vector', source: FACE } : { kind: 'raster', dataUri: 'data:image/png;base64,AAAA' },
  };
}

describe('resolving a block whose connector has only a render', () => {
  it('draws the body face as it did before the render was added', () => {
    const before = resolveDepiction(sourceOf(body), 'connector', 'a-connector', ['1', '2'], ['a-body']);
    const after = resolveDepiction(sourceOf(body, rendered), 'connector', 'a-connector', ['1', '2'], ['a-body']);
    expect(before.status).toBe('drawn');
    expect(after).toEqual(before);
    expect(after.depiction?.defId).toBe('a-body');
  });

  it('never draws a block from a render', () => {
    const alone = resolveDepiction(sourceOf(rendered), 'connector', 'a-connector', ['1', '2'], ['a-body']);
    // as a part with no artwork at all: the block is drawn the way it was before the render arrived
    expect(alone).toEqual(resolveDepiction(sourceOf(), 'connector', 'a-connector', ['1', '2'], ['a-body']));
    expect(alone.status).toBe('no-depiction');
    expect(alone.depiction).toBeUndefined();
  });
});
