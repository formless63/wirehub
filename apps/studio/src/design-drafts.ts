import { parseDesignJson, type CableDesign } from '@wirehub/model';

export interface LocalDraft {
  design: CableDesign;
  at: string;
  /** The ETag the edit started from, never the latest read. */
  base: string;
}

function keys(prefix: string): string[] {
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.startsWith(prefix)) keys.push(key);
  }
  return keys;
}

/** Capture only an authenticated scope (or an explicitly identified local catalog).
 * Each tab owns the snapshots it wrote or explicitly recovered. A late save cannot
 * erase another tab's newer copy. Storage failures never interrupt editing.
 */
export function designDrafts(scope: string | undefined, warn: (message: string) => void) {
  const prefix = `wirehub/design-drafts/1/${scope}/`;
  const pending = new Map<string, LocalDraft>();
  const seen = new Map<string, string>();
  let closed = false;
  if (scope !== undefined) {
    try {
      for (const key of keys(prefix)) {
        const text = localStorage.getItem(key);
        if (text === null) continue;
        try {
          const row = JSON.parse(text) as LocalDraft;
          const parsed = parseDesignJson(JSON.stringify(row.design));
          if (!parsed.ok || prefix + parsed.design.id !== key || typeof row.base !== 'string' || !row.base || !Number.isFinite(Date.parse(row.at))) continue;
          seen.set(parsed.design.id, text);
          pending.set(parsed.design.id, { design: parsed.design, at: row.at, base: row.base });
        } catch { /* an unreadable record must not hide other drafts */ }
      }
    } catch { /* the first edit reports storage unavailable */ }
  }

  function update(id: string, design?: CableDesign, base?: string): void {
    pending.delete(id);
    if (closed || scope === undefined) return;
    const key = prefix + id;
    try {
      if (localStorage.getItem(key) !== (seen.get(id) ?? null)) {
        if (design !== undefined) warn('Another tab changed the local draft. These edits are kept in this tab only.');
        return;
      }
      if (design === undefined) {
        localStorage.removeItem(key);
        seen.delete(id);
      } else if (base !== undefined && design.id === id) {
        const text = JSON.stringify({ design, base, at: new Date().toISOString() });
        localStorage.setItem(key, text);
        seen.set(id, text);
      } else warn('Version unavailable. Edits are kept in this tab only.');
    } catch {
      warn(design === undefined ? 'Could not remove a local draft.' : 'Browser storage unavailable. Edits are kept in this tab only.');
    }
  }

  function clear(): void {
    if (scope === undefined) return;
    closed = true;
    pending.clear();
    seen.clear();
    try {
      for (const key of keys(prefix)) localStorage.removeItem(key);
    } catch { warn('Could not clear local drafts.'); }
  }

  return { pending, update, clear };
}
