/**
 * The drawing art a design's sheets read, for a saved version to keep.
 *
 * The library holds drawing art by key (`Db.drawingArt`: traced faces, plugs, side-view profiles and
 * wire cutaways). A version that kept only its definitions would draw whatever art those keys hold
 * later, so the host freezes the art with the version (`FrozenDrawingArt`, `@wirehub/model`). The
 * keys come from the lookups themselves (`suppliedFaceKeys`, `plugKeys`, `profileKeys`), so what is
 * kept is what the sheets can read.
 */

import { findConnector, referencedDefinitionIds, type CableDesign, type Db, type FrozenDrawingArt } from '@wirehub/model';

import { profileKeys } from './assembly.ts';
import { plugKeys, suppliedFaceKeys } from './faces.ts';

/**
 * The library's drawing art under every key the sheets read for `design`: the entry where there
 * is one, `null` where there is none (the version then keeps drawing none under that key). Label
 * templates are not a part's art and are left out. The values are the library's own, not copies.
 */
export function usedDrawingArt(design: CableDesign, db: Db): FrozenDrawingArt {
  const ids = referencedDefinitionIds(design, db);
  const connectors = [...ids.connectors];
  const faces = new Set<string>();
  const plugs = new Set<string>();
  for (const id of connectors) {
    const def = findConnector(db, id);
    const keys = def === undefined ? { own: [id], mate: [] } : suppliedFaceKeys(def, db);
    for (const key of [...keys.own, ...keys.mate]) faces.add(key);
    for (const key of [id, def?.body]) if (key !== undefined) for (const plug of plugKeys(key)) plugs.add(plug);
  }
  const art = db.drawingArt;
  const pick = (section: keyof FrozenDrawingArt, keys: Iterable<string>): Record<string, unknown> =>
    Object.fromEntries([...keys].sort().map((key) => [key, art?.[section]?.[key] ?? null]));
  return {
    faces: pick('faces', faces),
    plugs: pick('plugs', plugs),
    profiles: pick('profiles', profileKeys(design, db, connectors)),
    cutaways: pick('cutaways', ids.wires),
  };
}
