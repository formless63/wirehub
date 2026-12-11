/**
 * Twisted pairs on the documents the server renders: the design's own choice (its drawing
 * details), else the hub's (the branding), else not marked.
 */

import { loadDb, loadDesign } from '@wirehub/catalog';
import { describe, expect, it } from 'vitest';

import { brandingArt } from '../module-art.ts';
import { renderDocument } from '../server/render/index.ts';

const db = loadDb();
const design = loadDesign('dc-y-splitter');
const text = (body: string | Uint8Array): string => (typeof body === 'string' ? body : new TextDecoder().decode(body));

async function svg(kind: 'schematic' | 'drawing', request: Partial<Parameters<typeof renderDocument>[0]> = {}): Promise<string> {
  const result = await renderDocument({ kind, format: 'svg', design, db, ...request });
  if (!result.ok) throw new Error(JSON.stringify(result));
  return text(result.output.body);
}

describe('twisted pairs on the rendered documents', () => {
  const hub = brandingArt({ twistedPairs: true });

  it('the hub setting becomes drawing art, and no setting none', () => {
    expect(hub).toMatchObject({ titleBlock: { twistedPairs: true } });
    expect(brandingArt({})?.titleBlock?.twistedPairs).toBeUndefined();
  });

  it('the schematic marks the pairs for the design\'s choice, the hub\'s, and not otherwise', async () => {
    const plain = await svg('schematic');
    expect(plain).not.toContain('pair-twist');
    expect(await svg('schematic', { drawing: { twistedPairs: 'on' } })).toContain('pair-twist');
    expect(await svg('schematic', { ...(hub === undefined ? {} : { branding: hub }) })).toContain('pair-twist');
    expect(await svg('schematic', { ...(hub === undefined ? {} : { branding: hub }), drawing: { twistedPairs: 'off' } })).not.toContain('pair-twist');
  });

  it('the build sheet names the pairs under the same choice', async () => {
    const sheet = async (request: Partial<Parameters<typeof renderDocument>[0]> = {}): Promise<string> => {
      const result = await renderDocument({ kind: 'build-sheet', format: 'html', design, db, ...request });
      if (!result.ok) throw new Error(JSON.stringify(result));
      return text(result.output.body);
    };
    const note = 'Twisted pairs: White and Blue (Pair 1); White and Orange (Pair 2).';
    expect(await sheet()).not.toContain('Twisted pair');
    expect(await sheet({ drawing: { twistedPairs: 'on' } })).toContain(note);
    expect(await sheet({ ...(hub === undefined ? {} : { branding: hub }) })).toContain(note);
    expect(await sheet({ ...(hub === undefined ? {} : { branding: hub }), drawing: { twistedPairs: 'off' } })).not.toContain('Twisted pair');
  });

  it('the drawing sheet follows the same choice', async () => {
    expect(await svg('drawing')).not.toContain('ra-pair');
    expect(await svg('drawing', { drawing: { twistedPairs: 'on' } })).toContain('ra-pair');
    expect(await svg('drawing', { ...(hub === undefined ? {} : { branding: hub }) })).toContain('ra-pair');
    expect(await svg('drawing', { ...(hub === undefined ? {} : { branding: hub }), drawing: { twistedPairs: 'off' } })).not.toContain('ra-pair');
  });
});
