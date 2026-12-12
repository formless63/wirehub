/**
 * Design versions over the workbench API — the
 * browser half of `server/versions.ts`. Nothing here throws: every call is an
 * `Outcome`, the same contract as `persistence.browser.ts`.
 */

import type { Outcome } from '@wirehub/editor-react';
import { DESIGN_VERSION_FORMAT_V1, type CableDesign, type DesignVersionFile, type EffectiveInput, type Issue, type VersionSummary } from '@wirehub/model';

import { request } from './persistence.browser.ts';

export interface WorkingStatus {
  basedOnRev?: number;
  unreleased: boolean;
  /** the design is unchanged but records it uses changed (names) */
  inputsChanged?: string[];
  nextRev: number;
  latestRev?: number;
  /** release approvals are on */
  approvals?: boolean;
  approverRoles?: ('owner' | 'editor')[];
  selfApproval?: boolean;
  /** the latest released revision, and its label */
  releasedRev?: number;
  releasedLabel?: string;
  /** the label scheme, when it is not the default (Rev N) */
  labelScheme?: 'semver';
}

export interface DraftSummary {
  n: number;
  savedAt: string;
  savedBy: string;
  basedOnRev?: number;
  reason: string;
}

export interface VersionListing {
  revisions: VersionSummary[];
  working: WorkingStatus;
  drafts: DraftSummary[];
}

export interface ReplacedWorking extends VersionListing {
  design: CableDesign;
  keptDraft?: number;
}

export function versionsKey(id: string): readonly [string, string, string] {
  return ['studio', 'versions', id] as const;
}

export function versionKey(id: string, rev: number): readonly [string, string, string, number] {
  return ['studio', 'version', id, rev] as const;
}

const base = (id: string): string => `/api/designs/${encodeURIComponent(id)}/versions`;

export const listVersions = (id: string): Promise<Outcome<VersionListing>> => request<VersionListing>(base(id));

export const getVersion = (id: string, rev: number): Promise<Outcome<DesignVersionFile>> =>
  request<DesignVersionFile>(`${base(id)}/${rev}`);

/** Save the stored working copy as a version; `designTag` is the working copy's version the editor loaded (If-Match). */
export const saveVersion = (
  id: string,
  note: string,
  designTag: string | undefined,
): Promise<Outcome<VersionListing & { version: VersionSummary; drawingTag?: string; captured?: { design: string; rev: number; auto: boolean; lockedBy?: string }[] }>> =>
  request(base(id), { method: 'POST', body: { note }, ...(designTag === undefined ? {} : { headers: { 'if-match': designTag } }) });

/** What an unlock, an unlocked edit and a re-lock quote: the revision's content tag as shown (`versionTag`, If-Match; required). */
const quoting = (versionTag: string | undefined): { headers?: Record<string, string> } => (versionTag === undefined ? {} : { headers: { 'if-match': versionTag } });

/** Unlock an unreleased version with a reason (a released one, or one a released parent pins, is refused). */
export const unlockVersion = (id: string, rev: number, reason: string, versionTag: string | undefined): Promise<Outcome<DesignVersionFile & { versionTag?: string }>> =>
  request(`${base(id)}/${rev}/unlock`, { method: 'POST', body: { reason }, ...quoting(versionTag) });

/** Release a saved version (approvals off) or mark it a working target; `versionTag` names the content shown (If-Match). */
export const releaseStep = (id: string, rev: number, step: 'release' | 'target', body: { comment?: string; bump?: 'major' | 'minor' | 'patch'; acknowledge?: boolean }, versionTag: string | undefined): Promise<Outcome<VersionListing & { version: VersionSummary }>> =>
  request(`${base(id)}/${rev}/${step}`, { method: 'POST', body, ...quoting(versionTag) });

export const lockVersion = (id: string, rev: number, versionTag: string | undefined): Promise<Outcome<DesignVersionFile & { versionTag?: string }>> =>
  request(`${base(id)}/${rev}/lock`, { method: 'POST', body: {}, ...quoting(versionTag) });

export type ApprovalStep = 'submit' | 'approve' | 'reject';

/** submit, approve or reject a saved version; a comment is required, and `versionTag` names the content shown (If-Match; required to approve) */
export const approvalStep = (id: string, rev: number, step: ApprovalStep, comment: string, versionTag: string | undefined, acknowledge = false): Promise<Outcome<VersionListing & { version: VersionSummary }>> =>
  request(`${base(id)}/${rev}/${step}`, { method: 'POST', body: { comment, ...(acknowledge ? { acknowledge: true } : {}) }, ...(versionTag === undefined ? {} : { headers: { 'if-match': versionTag } }) });

export const editVersion = (id: string, rev: number, design: CableDesign, versionTag: string | undefined): Promise<Outcome<DesignVersionFile & { versionTag?: string }>> =>
  request(`${base(id)}/${rev}`, { method: 'PUT', body: { design }, ...quoting(versionTag) });

export const branchVersion = (id: string, rev: number): Promise<Outcome<ReplacedWorking>> =>
  request(`${base(id)}/${rev}/branch`, { method: 'POST', body: { confirm: rev } });

export const restoreDraft = (id: string, n: number): Promise<Outcome<ReplacedWorking>> =>
  request(`${base(id)}/drafts/${n}/restore`, { method: 'POST', body: { confirm: n } });

/** `2026-09-25T10:00:00.000Z` → `2026-09-25 10:00` (local time). */
export function shortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** A saved revision's copied artwork, as depiction modules keyed `<defId>/<file>`. */
export interface VersionArtwork {
  meta: Record<string, unknown>;
  vector: Record<string, string>;
  raster: Record<string, string>;
  missing: string[];
}

export const getVersionArtwork = (id: string, rev: number): Promise<Outcome<VersionArtwork>> =>
  request<VersionArtwork>(`${base(id)}/${rev}/artwork`);

/** What a revision draws its parts with: its own copies, and which definitions they fix. */
export interface VersionArt {
  own: { meta: Record<string, unknown>; vector: Record<string, string>; raster: Record<string, string> };
  covered: Set<string>;
  /** definitions whose copy could not be read back — they draw today's artwork */
  missing: string[];
}

/**
 * Fetch a revision's copied artwork. Every definition it froze is covered
 * (one that had no artwork then stays abstract), except in a v1 file, which
 * kept only hashes — that one draws today's artwork, as it always did.
 */
export async function loadVersionArt(id: string, file: DesignVersionFile): Promise<VersionArt> {
  const empty = { meta: {}, vector: {}, raster: {} };
  if (file.format === DESIGN_VERSION_FORMAT_V1) return { own: empty, covered: new Set(), missing: [] };
  const out = await getVersionArtwork(id, file.rev);
  if (!out.ok) return { own: empty, covered: new Set(), missing: Object.keys(file.depictions) };
  const d = file.definitions;
  const missing = new Set(out.value.missing);
  const covered = new Set(
    [...d.connectors, ...d.pcbas, ...d.wires, ...d.components, ...d.mechanicals].map((def) => def.id).filter((defId) => !missing.has(defId)),
  );
  const { missing: _missing, ...own } = out.value;
  return { own, covered, missing: [...missing] };
}

/** A saved revision as a row of the drawing's revision table: its note, the day it was saved and who saved it. */
export function revisionRow(summary: VersionSummary): { rev: string; description: string; date: string; by: string } {
  return {
    rev: String(summary.rev),
    description: summary.note.trim() === '' ? `Revision ${summary.rev}` : summary.note.trim(),
    date: summary.savedAt.slice(0, 10).replace(/-/g, '.'),
    by: summary.savedBy,
  };
}

/** One captured input of a saved version, against today (`server/effective-inputs.ts` `InputStatus`). */
export interface VersionInputStatus extends EffectiveInput {
  state: 'same' | 'changed' | 'gone';
  changed?: ('record' | 'artwork' | 'cover' | 'newer-version' | 'working-copy')[];
  fields?: string[];
  nowRecordRev?: number;
  latestRecordRev?: number;
  latestDesignRev?: number;
}

export interface VersionInputs {
  review?: {
    versionTag: string;
    changeOrder: boolean;
    issues: Issue[];
    manufacturing?: { cuts: string[]; meter: string[]; unavailable: string[] };
  };
  rev: number;
  capturedAt: string;
  source: 'version-save' | 'version-edit' | 'job' | 'derived';
  inputs: VersionInputStatus[];
  findings: Issue[];
  stale: number;
}

export function versionInputsKey(id: string, rev: number): readonly [string, string, string, number, string] {
  return ['studio', 'version', id, rev, 'inputs'] as const;
}

export const getVersionInputs = (id: string, rev: number): Promise<Outcome<VersionInputs>> =>
  request<VersionInputs>(`${base(id)}/${rev}/inputs`);

/**
 * The Documents preview's approval lookup for a listing (`DocumentRelease.approvals`):
 * present only when release approvals are on, so the preview's state word
 * matches the server render (`printedState`, @wirehub/docs).
 */
export function approvalsOf(listing: VersionListing | undefined): {
  approvals?: (rev: number) => { approval?: NonNullable<VersionSummary['approval']> };
  labels: (rev: number) => string | undefined;
  released: (rev: number) => { by: string; at: string; changeOrder?: string; hardware?: true } | undefined;
  legacyRev: (rev: number) => boolean;
  legacyMould: (rev: number) => boolean;
  legacyAssembly: (rev: number) => boolean;
  legacyLayout: (rev: number) => 'before-bands' | 'bands-1' | 'bands-2' | 'bands-3' | 'bands-4' | 'bands-5' | 'bands-6' | 'bands-7' | undefined;
} {
  const of = (rev: number): VersionSummary | undefined => listing?.revisions.find((r) => r.rev === rev);
  // the label and the recorded release, as the server's title block prints them (`releaseMeta`)
  const shared = {
    labels: (rev: number) => of(rev)?.label?.replace(/^Rev\s+/, ''),
    released: (rev: number) => {
      return of(rev)?.release;
    },
    // released before REV printed the drawing's own revision (`releaseMeta` on the server)
    legacyRev: (rev: number) => of(rev)?.released === true && of(rev)?.release?.revCell !== 'drawing',
    // released before the documents spelled it mold (`legacyMouldSpelling` on the server)
    legacyMould: (rev: number) => of(rev)?.released === true && of(rev)?.release?.spelling !== 'mold',
    // released before drawings carried the assembly illustration (`legacyAssemblySheet` on the server)
    legacyAssembly: (rev: number) => of(rev)?.released === true && of(rev)?.release?.assembly !== 'sheet',
    // released under an earlier sheet layout (`releasedBandsRules` on the server)
    legacyLayout: (rev: number) => {
      const v = of(rev);
      const layout = v?.release?.layout;
      if (v?.released !== true || layout === 'bands-8') return undefined;
      return layout === 'bands' ? 'bands-1' : layout === 'bands-2' || layout === 'bands-3' || layout === 'bands-4' || layout === 'bands-5' || layout === 'bands-6' || layout === 'bands-7' ? layout : 'before-bands';
    },
  };
  if (listing?.working.approvals !== true) return shared;
  return {
    ...shared,
    approvals: (rev) => {
      const approval = of(rev)?.approval;
      return approval === undefined ? {} : { approval };
    },
  };
}
