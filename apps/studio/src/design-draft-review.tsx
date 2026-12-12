import { ConfirmDialog } from '@wirehub/editor-react';
import { diffLines, diffVersions, type CableDesign, type FrozenDefinitions } from '@wirehub/model';
import { useMemo, useState, type JSX } from 'react';
import { toast } from 'sonner';

import { useStudio } from './studio-context.tsx';
import { PLAIN_BUTTON, PRIMARY_BUTTON } from './versions/shared.tsx';
import { localDateTime } from './when.ts';

const definitions: FrozenDefinitions = { connectors: [], bodies: [], interfaces: [], wires: [], components: [], pcbas: [], mechanicals: [] };
const labels: Record<string, string> = {
  label: 'Name', def: 'Part', src: 'Source', productRef: 'Product', qty: 'Quantity', lengthMm: 'Length', schemaVersion: 'Format',
};
function fieldName(key: string): string {
  const words = key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return labels[key] ?? words.charAt(0).toUpperCase() + words.slice(1);
}

function changes(saved: CableDesign, mine: CableDesign): string[] {
  const diff = diffVersions({ design: saved, definitions }, { design: mine, definitions });
  const lines = diff.fields.map((key) => {
    const left = saved[key as keyof CableDesign];
    const right = mine[key as keyof CableDesign];
    return typeof left === 'string' && typeof right === 'string' && left.length + right.length < 160
      ? `${fieldName(key)} · ${left} → ${right}` : `${fieldName(key)} changed`;
  });
  for (const { id, kind, detail } of diff.instances.changed) {
    const fields = detail.split(', ').map((key) => {
      if (kind !== 'wire' || key !== 'lengthMm') return fieldName(key);
      const old = saved.instances.segments.find((part) => part.id === id);
      const next = mine.instances.segments.find((part) => part.id === id);
      return `${old?.lengthMm ?? '—'} → ${next?.lengthMm ?? '—'} mm`;
    });
    lines.push(`${kind} ${id} · ${fields.join(', ')}`);
  }
  return [...lines, ...diffLines({ ...diff, fields: [], instances: { ...diff.instances, changed: [] } })];
}

export function DraftReview({ onDiscardGone }: { onDiscardGone: () => void }): JSX.Element | null {
  const { draftReview: review, stored, gone, resolveDraft } = useStudio();
  const [discard, setDiscard] = useState(false);
  const mine = review?.draft.design;
  const lines = useMemo(() => !stored || !mine || gone ? [] : changes(stored, mine), [stored, mine, gone]);
  if (!review || !stored || !mine) return null;
  return (
    <section className="max-h-full overflow-auto border-b border-line bg-panel px-4 py-3 text-xs" data-testid="draft-review">
      <div className="flex flex-wrap items-center gap-2">
        <strong>{review.pending ? 'Unsaved draft on this device' : 'Saved design changed'}</strong>
        {review.pending ? <span className="text-faint">{mine.label} · {localDateTime(review.draft.at)}</span> : null}
        {gone ? <span className="text-warn">No longer on the server</span> : null}
        <button type="button" className={PRIMARY_BUTTON} onClick={() => resolveDraft(true)}>{review.conflict ? 'Use mine as draft' : 'Restore draft'}</button>
        <button type="button" className={PLAIN_BUTTON} onClick={() => setDiscard(true)}>Discard draft</button>
      </div>
      {review.conflict ? <p className="my-1 text-warn">The saved design changed. Using yours keeps these differences for the next Save.</p> : null}
      {lines.length > 0 ? <details open={review.conflict} className="mt-1">
        <summary className="cursor-pointer text-dim">Saved → Your draft</summary>
        <ul className="my-1 max-h-36 list-none overflow-auto p-0">
          {lines.map((line, index) => <li key={index}>{line}</li>)}
        </ul>
      </details> : null}
      <ConfirmDialog open={discard} title="Discard local draft?" destructive confirmLabel="Discard draft" cancelLabel="Keep draft"
        onCancel={() => setDiscard(false)} onConfirm={() => { resolveDraft(false); if (gone) onDiscardGone(); }}>
        {gone ? 'This will remove the only local copy.' : 'Your edits will be replaced by the latest saved design.'}
      </ConfirmDialog>
    </section>
  );
}

/** Both account menus perform the same cleanup, only after sign-out succeeds. */
export function useDraftSignOut() {
  const { dirtyIds, recoverable, clearLocalDrafts } = useStudio();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const signOut = async () => {
    setConfirm(false);
    setBusy(true);
    try {
      const response = await fetch('/api/auth/sign-out', { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', body: '{}' });
      if (!response.ok) throw new Error();
      clearLocalDrafts();
      window.location.href = '/sign-in';
    } catch {
      toast.error('Could not sign out.');
      setBusy(false);
    }
  };
  return {
    busy,
    request: () => { if (dirtyIds.length || recoverable.length) setConfirm(true); else void signOut(); },
    dialog: <ConfirmDialog open={confirm} title="Discard drafts and sign out?" destructive confirmLabel="Discard and sign out" cancelLabel="Stay"
      onCancel={() => setConfirm(false)} onConfirm={() => void signOut()}>
      Signing out removes your local design drafts from this browser.
    </ConfirmDialog>,
  };
}
