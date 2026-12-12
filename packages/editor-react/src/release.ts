/**
 * What the Documents view needs to print a **saved revision** rather than the
 * working copy (specs/studio-workbench.md "Design
 * versions"): only saved, locked versions go to printed sheets and to integrations
 * export; the working copy prints with an UNRELEASED mark and cannot export.
 *
 * Same contract as every other adapter: no URL and no `fetch` in this
 * package — the host loads a revision however it keeps them.
 */

import type { CableDesign, Db } from '@wirehub/model';
import type { PrintedApproval, RevisionRow } from '@wirehub/docs';
import type { DrawingSidecar } from './documents.ts';
import type { DepictionSource } from '@wirehub/render-svg';

/** What the editor has open: the working copy, or one saved revision. */
export type ReleaseShowing =
  | { kind: 'working'; unreleased: boolean; basedOnRev?: number }
  | { kind: 'rev'; rev: number };

export interface DocumentRelease {
  /** saved revision numbers, ascending */
  revisions: readonly number[];
  /** the saved revisions as the drawing's revision table prints them (note, date, who), by revision, ascending; absent: the table shows the numbers alone */
  rows?: readonly RevisionRow[];
  showing: ReleaseShowing;
  /**
   * a saved revision's design, resolved against its frozen definitions, and
   * the artwork it was saved with (absent: the page's own depictions)
   */
  /**
   * With release approvals on: a saved revision's approval (absent inside:
   * not submitted), so the preview prints RELEASED / UNAPPROVED the way the
   * server render does. Absent: approvals are off.
   */
  approvals?: (rev: number) => { approval?: PrintedApproval } | undefined;
  /** a saved revision's label as its title block prints it (`Rev 3` → `3`); absent: its number */
  labels?: (rev: number) => string | undefined;
  /** a saved revision's recorded release (approvals off), so the preview prints RELEASED as the server does */
  released?: (rev: number) => { by: string; at: string; changeOrder?: string; hardware?: true } | undefined;
  /** a saved revision released before sheets printed the drawing's own revision in REV: it keeps its design label there */
  legacyRev?: (rev: number) => boolean;
  /** a saved revision released before the documents spelled it mold: its sheets keep "mould", as the server prints them */
  legacyMould?: (rev: number) => boolean;
  /** a saved revision released before drawings carried the assembly illustration: its drawing stays one sheet */
  legacyAssembly?: (rev: number) => boolean;
  /** a saved revision released before the three-band drawing: its drawing and BOM keep the layout they were released with */
  legacyLayout?: (rev: number) => 'before-bands' | 'bands-1' | 'bands-2' | 'bands-3' | 'bands-4' | 'bands-5' | 'bands-6' | 'bands-7' | undefined;
  load: (rev: number) => Promise<{ design: CableDesign; db: Db; depictions?: DepictionSource; drawing?: DrawingSidecar } | undefined>;
}

/** What the Documents view prints: the working copy or a saved revision. */
export type DocumentTarget = 'working' | number;

/** Default: the revision being viewed; else the latest saved one; else the working copy. */
export function defaultDocumentTarget(release: DocumentRelease | undefined): DocumentTarget {
  if (release === undefined) return 'working';
  if (release.showing.kind === 'rev') return release.showing.rev;
  const latest = release.revisions[release.revisions.length - 1];
  return latest ?? 'working';
}

/** The title-block revision for a target: the saved revision's label (else its number), or a dash for the working copy. */
export function targetRevision(target: DocumentTarget, release?: Pick<DocumentRelease, 'labels'>): string {
  return target === 'working' ? '—' : (release?.labels?.(target) ?? String(target));
}

/** The drawing's revision table for a target: the saved revisions up to it, a working copy as its own row. */
export function revisionTable(release: DocumentRelease | undefined, target: DocumentTarget): RevisionRow[] | undefined {
  if (release === undefined) return undefined;
  const known = new Map((release.rows ?? []).map((r) => [r.rev, r]));
  const rows = release.revisions
    .filter((n) => target === 'working' || n <= target)
    .map((n) => {
      const row = known.get(String(n)) ?? { rev: String(n), description: `Revision ${n}` };
      const label = release.labels?.(n);
      return label === undefined ? row : { ...row, rev: label };
    });
  return target === 'working' ? [...rows, { rev: '—', description: 'Working copy, not released' }] : rows;
}

export { withUnreleasedMark } from '@wirehub/docs';
