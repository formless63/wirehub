import { describe, expect, it } from 'vitest';
import type { CableDesign } from '@wirehub/model';

import { captureDesign, restoreDesign } from '../src/design-undo.ts';
import { workbenchDrawings } from '../src/persistence.browser.ts';

const design = { id: 'demo-cable', label: 'Demo cable' } as unknown as CableDesign;

describe('undoing a design delete', () => {
  it('captures the design and its drawing details, and puts both back', async () => {
    const created: CableDesign[] = [];
    const saved: unknown[] = [];
    const photos: unknown[] = [];
    const captured = await captureDesign(
      { load: async () => ({ ok: true, value: design }) },
      { load: async () => ({ ok: true, value: { meta: { title: 'T' } as never, photo: 'data:image/png;base64,AA' } }) },
      'demo-cable',
    );
    expect(captured?.sidecar?.photo).toBeDefined();
    const back = await restoreDesign(captured!, { create: async (d) => (created.push(d), { ok: true, value: d }) }, { load: async () => ({ ok: true, value: { meta: {} } }), save: async (_id, meta) => (saved.push(meta), { ok: true, value: meta }), savePhoto: async (_id, p) => (photos.push(p), { ok: true, value: {} }) });
    expect(back.ok).toBe(true);
    expect(created).toEqual([design]);
    expect(saved).toEqual([{ title: 'T' }]);
    expect(photos).toEqual(['data:image/png;base64,AA']);
  });

  it('offers no undo for a design that cannot be read, skips an empty sidecar, and reports a refused create', async () => {
    expect(await captureDesign({ load: async () => ({ ok: false, message: 'gone' }) }, { load: async () => ({ ok: false, message: 'x' }) }, 'a')).toBeUndefined();
    const captured = await captureDesign({ load: async () => ({ ok: true, value: design }) }, { load: async () => ({ ok: true, value: { meta: {} as never } }) }, 'demo-cable');
    expect(captured?.sidecar).toBeUndefined();
    const refused = await restoreDesign(captured!, { create: async () => ({ ok: false, message: 'id in use' }) }, { load: async () => ({ ok: true, value: { meta: {} } }), save: async () => { throw new Error('not called'); }, savePhoto: async () => { throw new Error('not called'); } });
    expect(refused).toEqual({ ok: false, message: 'id in use' });
  });
});

it.each([true, false])('restores photo with fresh preconditions, retrying only the refused step (metadata %s)', async (includeMeta) => {
  const photo = 'data:image/png;base64,AA';
  const meta = includeMeta ? { designer: 'Test' } : {};
  const captured = await captureDesign(
    { load: async () => ({ ok: true, value: design }) },
    { load: async () => ({ ok: true, value: { meta, photo } }) }, design.id,
  );
  expect(captured?.sidecar?.photo).toBe(photo);
  const fetchBefore = globalThis.fetch;
  let creates = 0;
  const writes: string[] = [];
  let tag = 'empty';
  let refused = true;
  globalThis.fetch = async (url, init) => {
    if (init?.method === 'PUT') {
      const write = String(url).endsWith('/photo') ? 'photo' : 'details';
      writes.push(write);
      if (new Headers(init.headers).get('if-match') !== tag) return Response.json({ error: 'Missing version' }, { status: 428 });
      if (write === 'photo' && refused) {
        refused = false;
        tag = 'concurrent';
        return Response.json({ error: 'Interrupted' }, { status: 409 });
      }
      tag = write;
    }
    return Response.json({ meta: tag === 'empty' ? {} : meta }, { headers: { ETag: tag } });
  };
  try {
    const result = await restoreDesign(captured!, { create: async () => { creates++; return { ok: true, value: design }; } }, workbenchDrawings());
    expect(result.ok).toBe(false);
    expect((await result.retry?.())?.ok).toBe(true);
    expect(creates).toBe(1);
    expect(writes).toEqual(includeMeta ? ['details', 'photo', 'photo'] : ['photo', 'photo']);
  } finally {
    globalThis.fetch = fetchBefore;
  }
});

it('allows a hub without drawings but refuses to lose an unreadable sidecar', async () => {
  const capture = (status: number) => captureDesign({ load: async () => ({ ok: true, value: design }) },
    { load: async () => ({ ok: false, message: 'Unavailable', status }) }, design.id);
  expect(await capture(501)).toEqual({ design });
  expect(await capture(503)).toBeUndefined();
});
