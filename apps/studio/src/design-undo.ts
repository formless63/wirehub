/**
 * Undo for deleting a design (cs-8kj.6). A delete goes through at once; what was there is kept so
 * that "Undo" within ten seconds puts it back: the design as it was stored, and its drawing details
 * and photo (the sidecar). A deleted design never had a released revision (the server refuses
 * those) and uploads are never removed, so these are all there was. Even without Undo the delete
 * stays in the change history.
 */

import { stableJson, type CableDesign } from '@wirehub/model';
import type { DrawingAdapter, DrawingSidecar, Outcome, PersistenceAdapter } from '@wirehub/editor-react';

export interface DeletedDesign {
  design: CableDesign;
  sidecar?: DrawingSidecar;
}

/** the design and its drawing details, read just before a delete; `undefined` when it cannot be read (then cancel the delete) */
export async function captureDesign(persistence: Pick<PersistenceAdapter, 'load'>, drawings: Pick<DrawingAdapter, 'load'>, id: string): Promise<DeletedDesign | undefined> {
  const loaded = await persistence.load(id);
  if (!loaded.ok) return undefined;
  const sidecar = await drawings.load(id);
  if (!sidecar.ok) return sidecar.status === 501 ? { design: loaded.value } : undefined;
  const { meta, photo } = sidecar.value;
  return { design: loaded.value, ...(Object.keys(meta).length > 0 || photo !== undefined ? { sidecar: sidecar.value } : {}) };
}

type RestoreResult = Outcome<CableDesign> & { restored?: CableDesign; retry?: () => Promise<RestoreResult> };

/** A partial restore keeps its place. Retry reads a new ETag and never overwrites a competing edit. */
export async function restoreDesign(deleted: DeletedDesign, persistence: Pick<PersistenceAdapter, 'create'>, drawings: Pick<DrawingAdapter, 'load' | 'save' | 'savePhoto'>): Promise<RestoreResult> {
  const back = await persistence.create(deleted.design);
  const sidecar = deleted.sidecar;
  if (!back.ok || sidecar === undefined) return back;
  const design = back.value;
  const { meta: original, photo } = sidecar;
  let needsMeta = Object.keys(original).length > 0;
  const incomplete = (message: string): RestoreResult => ({ ok: false, message, restored: design, retry });
  async function retry(): Promise<RestoreResult> {
    const current = await drawings.load(design.id);
    if (!current.ok) return incomplete(current.message);
    if (needsMeta) {
      const meta = current.value.meta;
      if (Object.keys(meta).length === 0) {
        const saved = await drawings.save(design.id, original);
        if (!saved.ok) return incomplete(`Drawing details · ${saved.message}`);
      } else if (stableJson(meta) !== stableJson(original)) {
        return incomplete('Drawing details have changed. Review them before retrying.');
      }
      needsMeta = false;
    }
    if (photo !== undefined && current.value.photo !== photo) {
      if (current.value.photo !== undefined) return incomplete('Photo has changed. Review it before retrying.');
      const saved = await drawings.savePhoto(design.id, photo);
      if (!saved.ok) return incomplete(`Photo · ${saved.message}`);
    }
    return back;
  }
  return retry();
}
