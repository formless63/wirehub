/** A CAD receipt identifies a source snapshot. It is independent of mutable library and release labels. */
import { createHash } from 'node:crypto';
import { stableJson, type CadSource } from '@wirehub/model';

import type { ApiRequest, ApiResponse, WorkbenchDeps } from './api.ts';
import type { Manifest, ManifestItem } from './cad-publish.ts';

export const cadDigest = (value: unknown): string => createHash('sha256').update(stableJson(value)).digest('hex');
export const receiptPath = (id: string): string => `data/cad-receipts/${id}.json`;
export const receiptRef = (id: string) => ({ id, url: `/api/imports/cad/receipts/${id}` });

/** Transfer encoding, request preconditions, file order and the legacy mold spelling do not change the payload. */
export function cadIntent(manifest: Manifest, item: ManifestItem) {
  const { expected: _expected, sentKind: _sent, key, files, variant, ...payload } = item;
  const source: Omit<CadSource, 'publishedAt'> = {
    ...manifest.source, item: key, kind: item.kind, ...(variant === undefined ? {} : { variant }),
    files: files.map(({ data: _data, ...file }) => file).sort((a, b) => a.role < b.role ? -1 : a.role > b.role ? 1 : 0),
    ...(item.fitContext === undefined ? {} : { fitContext: item.fitContext }),
  };
  const id = cadDigest({ source, payload });
  // The role already participates in payload. Copy it to the record after hashing to preserve existing receipt ids.
  if (item.modelRole !== undefined) source.modelRole = item.modelRole;
  // The same revision cannot be reintroduced with a different file after a newer publish.
  const revision = cadDigest([source.system, source.project, source.item, source.revision]);
  return { id, source, revisionPath: `data/cad-receipts/revisions/${revision}.json` };
}

export type CadIntent = ReturnType<typeof cadIntent>;

export async function readCadReceipt(request: ApiRequest, deps: WorkbenchDeps): Promise<ApiResponse> {
  if (request.method.toUpperCase() !== 'GET') return { status: 405, body: { error: 'Read receipts with GET.' } };
  const id = /^\/api\/imports\/cad\/receipts\/([0-9a-f]{64})\/?$/.exec(request.path.split('?')[0]!)?.[1];
  if (id === undefined) return { status: 400, body: { error: 'Use the 64 hex digits of the receipt id.' } };
  const body = await deps.docs?.read(receiptPath(id));
  return body === undefined ? { status: 404, body: { error: 'No accepted CAD item has this receipt.' } } : { status: 200, body };
}
