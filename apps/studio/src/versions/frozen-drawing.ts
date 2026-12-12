/**
 * A saved revision's drawing details in the browser: the sidecar frozen with the version
 * (`DesignVersionFile.drawing`), never today's. The Documents view of `/cables/:id?rev=N` reads
 * them through this adapter, so it prints what the server's revision render prints. Saving is
 * refused: the details of a saved revision change only by saving a new one.
 */

import type { DrawingAdapter, DrawingSidecar } from '@wirehub/editor-react';
import type { DrawingMeta } from '@wirehub/docs';
import type { DesignVersionFile, FrozenDrawing } from '@wirehub/model';
import { workbenchDrawings } from '../persistence.browser.ts';

async function assetDataUri(base: string, asset: string): Promise<string | undefined> {
  try {
    const response = await fetch(`${base}/assets/${encodeURIComponent(asset)}`, { credentials: 'same-origin' });
    if (!response.ok) return undefined;
    const blob = await response.blob();
    return await new Promise<string | undefined>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : undefined);
      reader.onerror = () => resolve(undefined);
      reader.readAsDataURL(blob);
    });
  } catch {
    return undefined;
  }
}

/** Only versions saved before criteria capture read current test defaults. */
export function frozenDrawings(live: DrawingAdapter, frozen: FrozenDrawing | undefined, rev: number, criteria?: DesignVersionFile['testCriteria'], base = '/api'): DrawingAdapter {
  if (!frozen && !criteria) return live;
  let photo: Promise<string | undefined> | undefined;
  const refused = { ok: false as const, message: `Rev ${rev}'s drawing details were saved with it.`, hint: 'Edit them on the working copy and save a new version.' };
  return {
    async load(designId) {
      if (!frozen) return { ok: true, value: { meta: {}, testDefaults: criteria } };
      const now = criteria === undefined ? await live.load(designId) : undefined;
      const testDefaults = criteria ?? (now?.ok ? now.value.testDefaults : undefined);
      photo ??= frozen.photoAsset !== undefined ? assetDataUri(base, frozen.photoAsset) : Promise.resolve(frozen.photo);
      const shown = await photo;
      const value: DrawingSidecar = {
        meta: frozen.meta as DrawingMeta,
        ...(shown === undefined ? {} : { photo: shown }),
        ...(testDefaults === undefined ? {} : { testDefaults }),
      };
      return { ok: true, value };
    },
    save: async () => refused,
    savePhoto: async () => refused,
  };
}

/** A dropdown selection must never advance the ETag of the open working drawing. */
export async function revisionSidecar(file: DesignVersionFile): Promise<DrawingSidecar> {
  const reader = frozenDrawings(workbenchDrawings(), file.drawing, file.rev, file.testCriteria ?? file.release?.archive?.testCriteria ?? file.approval?.archive?.testCriteria);
  const result = await reader.load(file.designId);
  return result.ok ? result.value : { meta: {} };
}
