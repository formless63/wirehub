/**
 * One revision engine (`specs/item-backbone.md` §4.2): what every saved revision of every item has,
 * the derived revision state and label, and the explicit release steps. Design versions
 * (`versions.ts`) and library item revisions (`ItemRevisionFile`, below) both read it; `versions.ts`
 * re-exports what it used to define.
 *
 * Rules every item type follows: a save freezes the working copy as revision N+1; release is an
 * explicit step on a saved revision (or approval, with approvals on), never behind a newer
 * release; a released revision never changes; a saved, unreleased one may gain only `release`,
 * `target`, `approval`, `standing` and history lines. The integer `rev` is the storage key and the
 * URL, the label is derived (`revisionLabels`).
 *
 * Pure and deterministic: times and names come in as arguments.
 */

import type { StructureLine } from './structure.ts';
import type { Issue } from './model.ts';
import type { EffectiveInputs } from './versions.ts';

export type VersionHistoryAction = 'save' | 'unlock' | 'edit' | 'relock' | 'submit' | 'approve' | 'reject' | 'release' | 'target' | 'standing';

/** A revision-label scheme (Settings): `rev` = Rev N with working targets Rev N+1-PT1 …; `semver` = X.Y.Z. */
export type RevisionLabelScheme = 'rev' | 'semver';
export const REVISION_LABEL_SCHEMES: readonly RevisionLabelScheme[] = ['rev', 'semver'];
/** What a semver release (or the target of one) raises. */
export type ReleaseBump = 'major' | 'minor' | 'patch';

interface IssuedPackage {
  /** SHA-256 of the exact ZIP, stored alongside the design's other content-addressed blobs. */
  sha256: string;
  size: number;
  missing: number;
  /** Effective limits when an older saved design carried no criteria. */
  testCriteria?: Record<string, number>;
}

/** The recorded release of a version: who released it, when, and the label it was released under. */
export interface VersionRelease {
  archive?: IssuedPackage;
  at: string;
  by: string;
  /** what they said (optional with approvals off; the approval's comment with them on) */
  comment?: string;
  /** the label it was given (`revisionLabels`), kept so a later scheme change never renames a release */
  label: string;
  /** semver: what it raised */
  bump?: ReleaseBump;
  /** the change order that released it (`specs/change-orders.md`) */
  changeOrder?: string;
  /**
   * `drawing`: its sheets print the drawing's own revision in REV (the design revision label beside
   * it), the rule since 2026-11. Absent on a release made before: its sheets keep printing the
   * design revision label in REV, as released.
   */
  revCell?: 'drawing';
  /**
   * `mold`: its documents spell it mold, the rule since 2026-11. Absent on a release made before:
   * its documents keep printing "mould", byte for byte as released (`withMouldSpelling`).
   */
  spelling?: 'mold';
  /**
   * `sheet`: its drawing carries the assembly illustration on a second sheet, the rule since
   * 2026-12. Absent on a release made before: its drawing stays one sheet, byte for byte as released.
   */
  assembly?: 'sheet';
  /** New drawing bills include non-mold mechanicals. Older releases retain their original rows. */
  hardware?: true;
  /**
   * `bands`: its drawing is laid out in three bands (cutaway, remarks and BOM; the assembly view;
   * the pin map with plug symbols), identical plugs share a BOM line, the rule since 2026-12-07;
   * `bands-2`: the same with clear spacing between the bands and always one sheet (2026-12-08);
   * `bands-3`: no cable cutaway, angled hoods on one side of the cable (2026-12-08);
   * `bands-4`: two hoods drawn alike over the cable, leads over the cable where there is room;
   * `bands-5`: a grounded shell drawn as a grey band on the face's outline, on every face;
   * `bands-6`: a breakout's legs drawn in the design's leg order (2026-12-09);
   * `bands-7`: a mold placed along a leg drawn on it, with a BOM line of its own (`INLINE MOLD`);
   * `bands-8`: a turned part's lettering drawn reading (`ProfileView.marks`), a long title fitted for any face of its stack,
   *   a mold placed along a leg listed as `RETAINER`.
   * Absent on a release made before: its drawing and BOM keep the layout they were released with.
   */
  layout?: 'bands' | 'bands-2' | 'bands-3' | 'bands-4' | 'bands-5' | 'bands-6' | 'bands-7' | 'bands-8';
}

/** A version a person marked as a named working target of the next release (Rev N+1-PT1 …). */
export interface VersionTarget {
  at: string;
  by: string;
  /** semver: the release it works toward */
  bump?: ReleaseBump;
}

/** Where a saved version stands in release approval: absent on the file means draft (not submitted). */
export type ApprovalState = 'submitted' | 'approved' | 'rejected';

/** The latest approval step of a version (the whole trail is in `history`). */
export interface VersionApproval {
  /** For a newly approved format 1 or 2 design, where approval itself is the release. */
  archive?: IssuedPackage;
  state: ApprovalState;
  /** ISO time stamp of this step */
  at: string;
  /** who took this step */
  by: string;
  /** what they said (required) */
  comment: string;
  /** who submitted it, once it has been approved or rejected */
  submittedBy?: string;
  submittedAt?: string;
}

/** One line of a version's append-only history. */
export interface VersionHistoryEntry {
  action: VersionHistoryAction;
  /** ISO time stamp */
  at: string;
  by: string;
  /** save: the release note · unlock/edit: why it was unlocked · relock: optional */
  note?: string;
  /** edit only: what changed, one line each (`diffLines`) */
  changes?: string[];
}

/** A person's mark on an old revision: still built while stock lasts (`legacy`) or not to be built (`obsolete`). */
export type RevisionStanding = 'legacy' | 'obsolete';

/** What every saved revision of every item has (design versions already do). */
export interface RevisionHeader {
  /** 1, 2, 3 … storage key and URL, never shown */
  rev: number;
  savedAt: string;
  savedBy: string;
  note: string;
  basedOnRev?: number;
  /** recorded release (label kept forever) */
  release?: VersionRelease;
  target?: VersionTarget;
  approval?: VersionApproval;
  /** the source system's name for it (`Rev6`, KiCad/CAD/vendor), used as the label */
  sourceLabel?: string;
  /** append-only */
  history: VersionHistoryEntry[];
  inputs?: EffectiveInputs;
  findings?: Issue[];
  /** saved before release was recorded (design formats 1–2) */
  legacy?: true;
  standing?: RevisionStanding;
}

/** What `isReleased` and `revisionLabels` read of a revision. */
export interface ReleaseFacts {
  rev: number;
  approval?: VersionApproval;
  release?: VersionRelease;
  target?: VersionTarget;
  /** saved before release was a recorded step (design formats 1–2) */
  legacy?: true;
  sourceLabel?: string;
}

/**
 * Whether a saved revision is released — the one definition documents, the lineup, adopt, pins,
 * webhooks and the API read. A recorded release (format 3) or an approval releases it. A version
 * saved before release was recorded (`legacy`) keeps its old meaning: released when approved with
 * release approvals on, released on save with them off.
 */
export function isReleased(s: ReleaseFacts, approvalsOn: boolean): boolean {
  if (s.release !== undefined || s.approval?.state === 'approved') return true;
  return s.legacy === true && !approvalsOn;
}

/** The released revision of an item: the latest released one (`isReleased`). */
export function releasedRevision(summaries: readonly ReleaseFacts[], approvalsOn: boolean): number | undefined {
  const pool = summaries.filter((s) => isReleased(s, approvalsOn));
  return pool.length === 0 ? undefined : Math.max(...pool.map((s) => s.rev));
}

/** A revision's derived state (§4.1): never stored. */
export type RevisionState = 'saved' | 'target' | 'released' | 'superseded';

/** `released` and a later revision of the same item is released: `superseded`. */
export function revisionState(s: ReleaseFacts, summaries: readonly ReleaseFacts[], approvalsOn: boolean): RevisionState {
  if (isReleased(s, approvalsOn)) return summaries.some((o) => o.rev > s.rev && isReleased(o, approvalsOn)) ? 'superseded' : 'released';
  return s.target !== undefined ? 'target' : 'saved';
}

/** A version's label: what it is called on screen, in the title block, the lineup and the API. */
export interface VersionLabel {
  /** `Rev 3`, `Rev 4-PT1`, `Rev 4-PT1.2`, `Rev 4-dev.1`, `1.2.0`, a source's `Rev6` … */
  label: string;
  /** a release, a marked working target, or a plain save between them */
  kind: 'release' | 'target' | 'save';
  /** the label without a leading `Rev ` (what a title block's REV cell prints) */
  short: string;
}

/** `Rev 6` or `Rev6`: the number, and whether it was spelled with a space. */
const REV_LABEL = /^Rev( ?)(\d+)$/;
const SEMVER_LABEL = /^(\d+)\.(\d+)\.(\d+)$/;

function bumped([x, y, z]: readonly [number, number, number], bump: ReleaseBump | undefined): [number, number, number] {
  const b = bump ?? (x === 0 && y === 0 && z === 0 ? 'major' : 'minor');
  return b === 'major' ? [x + 1, 0, 0] : b === 'minor' ? [x, y + 1, 0] : [x, y, z + 1];
}

/**
 * Every saved revision's label under a scheme, from the item's revision list (any order). Pure and
 * deterministic; the integer `rev` stays the storage key, the label is derived:
 *
 * - `rev`: a release is `Rev N`, N one more than the release before it; a revision a person marked as
 *   a working target of the next release is `Rev N+1-PT1`, `-PT2` …; a plain save between them belongs
 *   to the current target (`Rev N+1-PT1.1`, `.2` …), or before any target to `Rev N+1-dev.1` ….
 * - `semver`: a release raises the one before it by its `bump` (major for the first, else minor by
 *   default): `1.0.0`, `1.1.0`; targets and saves as above (`1.1.0-PT1`, `1.1.0-dev.1`).
 *
 * A release keeps the label it was released under (`release.label`). A version saved before release
 * was recorded (`legacy`) is `Rev <rev>`, as it always printed; the next release counts on from the
 * highest of those, so no label is used twice. A revision with a `sourceLabel` (an outside system's
 * name, `Rev6`) is called by it, and what comes after counts on from it in its spelling (`Rev6` →
 * `Rev7-dev.1`, `Rev7`).
 */
export function revisionLabels(summaries: readonly ReleaseFacts[], scheme: RevisionLabelScheme, approvalsOn: boolean): Map<number, VersionLabel> {
  const out = new Map<number, VersionLabel>();
  let num = 0;
  let sem: [number, number, number] = [0, 0, 0];
  let targets = 0;
  let current: string | undefined;
  let saves = 0;
  // the spelling of the last counted `Rev N` label: `Rev 6` (default) or `Rev6`
  let space = ' ';
  const base = (bump: ReleaseBump | undefined): string => (scheme === 'semver' ? bumped(sem, bump).join('.') : `Rev${space}${num + 1}`);
  const put = (rev: number, label: string, kind: VersionLabel['kind']): void => void out.set(rev, { label, kind, short: label.replace(/^Rev\s*(?=\d)/, '') });
  const counted = (label: string): void => {
    const r = REV_LABEL.exec(label);
    const v = SEMVER_LABEL.exec(label);
    if (r !== null) {
      num = Math.max(num, Number(r[2]));
      space = r[1] ?? ' ';
      if (scheme === 'semver' && Number(r[2]) >= sem[0]) sem = [Number(r[2]), 0, 0];
    } else if (v !== null) {
      sem = [Number(v[1]), Number(v[2]), Number(v[3])];
      num = Math.max(num, Number(v[1]));
    }
    targets = 0;
    current = undefined;
    saves = 0;
  };
  for (const s of [...summaries].sort((a, b) => a.rev - b.rev)) {
    const released = isReleased(s, approvalsOn);
    if (s.legacy === true && s.release === undefined) {
      const label = `Rev ${s.rev}`;
      put(s.rev, label, released ? 'release' : 'save');
      counted(label);
      continue;
    }
    const source = s.sourceLabel === undefined || s.sourceLabel.trim() === '' ? undefined : s.sourceLabel.trim();
    if (released) {
      const recorded = s.release?.label;
      const label = recorded === undefined || recorded === '' ? (source ?? base(s.release?.bump)) : recorded;
      put(s.rev, label, 'release');
      counted(label);
    } else if (source !== undefined) {
      put(s.rev, source, s.target === undefined ? 'save' : 'target');
      counted(source);
    } else if (s.target !== undefined) {
      targets += 1;
      saves = 0;
      current = `${base(s.target.bump)}-PT${targets}`;
      put(s.rev, current, 'target');
    } else {
      saves += 1;
      put(s.rev, `${current ?? `${base(undefined)}-dev`}.${saves}`, 'save');
    }
  }
  return out;
}

/** The label a release of `rev` would take now (`revisionLabels` with it released). */
export function nextReleaseLabel(summaries: readonly ReleaseFacts[], rev: number, scheme: RevisionLabelScheme, approvalsOn: boolean, bump?: ReleaseBump): string {
  // an empty recorded label is computed (`revisionLabels`)
  const marked = summaries.map((s) => (s.rev === rev ? { ...s, release: { at: '', by: '', label: '', ...(bump === undefined ? {} : { bump }) } } : s));
  return revisionLabels(marked, scheme, approvalsOn).get(rev)?.label ?? `Rev ${rev}`;
}

/** Each summary with `released` and `label` filled from the whole list. */
export function labelSummaries<T extends ReleaseFacts & { released?: boolean; label?: string }>(summaries: readonly T[], scheme: RevisionLabelScheme, approvalsOn: boolean): T[] {
  const labels = revisionLabels(summaries, scheme, approvalsOn);
  return summaries.map((s) => ({ ...s, released: isReleased(s, approvalsOn), label: labels.get(s.rev)?.label ?? `Rev ${s.rev}` }));
}

/**
 * What a release (`release`) or a working-target mark (`target`) of a revision is refused for, given
 * the item's other revisions; `undefined` when it may go ahead. Labels count in revision order, so a
 * release or a target never goes behind a newer release (or a target behind a newer target): that
 * would rename what was already issued. `self` is the revision's own facts (its summary); `noun`
 * names it in the sentence (`Saved version 3`, `Revision 3`).
 */
export function revisionStepProblem(
  self: ReleaseFacts & { label?: string; unlocked?: unknown },
  summaries: readonly (ReleaseFacts & { label?: string })[],
  step: 'release' | 'target',
  approvalsOn: boolean,
  noun = `Saved version ${self.rev}`,
): string | undefined {
  if (self.unlocked !== undefined) return `${noun} is unlocked for an edit — lock it again first.`;
  const listed = summaries.find((s) => s.rev === self.rev) ?? self;
  if (isReleased(listed, approvalsOn)) return `${noun} is already released${listed.label === undefined ? '' : ` (${listed.label})`}.`;
  const newerRelease = summaries.find((s) => s.rev > self.rev && isReleased(s, approvalsOn));
  if (newerRelease !== undefined) return `A newer saved version (${newerRelease.label ?? newerRelease.rev}) is already released; save a new version instead.`;
  if (step === 'target') {
    if (self.target !== undefined) return `${noun} is already a working target.`;
    const newerTarget = summaries.find((s) => s.rev > self.rev && s.target !== undefined);
    if (newerTarget !== undefined) return `A newer saved version (${newerTarget.label ?? newerTarget.rev}) is already marked as a working target.`;
  }
  return undefined;
}

/** The revision with its release recorded under `label` (approvals off: one person's action). Keys of `release` in a fixed order. */
export function releaseRevision<T extends RevisionHeader>(file: T, at: string, by: string, label: string, comment?: string, bump?: ReleaseBump): T {
  const note = comment?.trim();
  return {
    ...file,
    release: { at, by, ...(note === undefined || note === '' ? {} : { comment: note }), label, ...(bump === undefined ? {} : { bump }) },
    history: [...file.history, { action: 'release', at, by, note: note === undefined || note === '' ? label : `${label}: ${note}` }],
  };
}

/** The revision marked as a named working target of the next release. */
export function markRevisionTarget<T extends RevisionHeader>(file: T, at: string, by: string, bump?: ReleaseBump): T {
  return {
    ...file,
    target: { at, by, ...(bump === undefined ? {} : { bump }) },
    history: [...file.history, { action: 'target', at, by }],
  };
}

/** What an approval step on a revision is refused for, or `undefined` when it may go ahead. A released one takes none. */
export function revisionApprovalProblem(file: RevisionHeader & { unlocked?: unknown }, step: 'submit' | 'approve' | 'reject', noun = `Rev ${file.rev}`): string | undefined {
  const state = file.approval?.state;
  if (file.unlocked !== undefined) return `${noun} is unlocked for an edit — lock it again first.`;
  if (file.release !== undefined) return `${noun} is already released (${file.release.label}).`;
  if (step === 'submit') {
    if (state === 'submitted') return `${noun} is already waiting for approval.`;
    if (state === 'approved') return `${noun} is already approved.`;
    return undefined;
  }
  if (state !== 'submitted') return `${noun} is ${state === undefined ? 'a draft that has not been submitted' : state}, so there is nothing to ${step}.`;
  return undefined;
}

/** Submit, approve (recording the release under `release.label`) or reject a revision. A comment is required. */
export function approvalStep<T extends RevisionHeader>(file: T, step: 'submit' | 'approve' | 'reject', at: string, by: string, comment: string, release?: { label: string; bump?: ReleaseBump }): T {
  const note = comment.trim();
  if (step === 'submit') return { ...file, approval: { state: 'submitted', at, by, comment: note }, history: [...file.history, { action: 'submit', at, by, note }] };
  const submitted = file.approval?.state === 'submitted' ? file.approval : undefined;
  const state = step === 'approve' ? 'approved' : 'rejected';
  return {
    ...file,
    approval: { state, at, by, comment: note, ...(submitted === undefined ? {} : { submittedBy: submitted.by, submittedAt: submitted.at }) },
    ...(release === undefined || step !== 'approve' ? {} : { release: { at, by, ...(note === '' ? {} : { comment: note }), label: release.label, ...(release.bump === undefined ? {} : { bump: release.bump }) } }),
    history: [...file.history, { action: step, at, by, note }],
  };
}

/* ------------------------------------------------------------------ *
 * Item revisions (every non-design item)
 * ------------------------------------------------------------------ */

export const ITEM_REVISION_FORMAT = 'wirehub/item-revision@1';

/** A record's 2D art at a revision: one drawn view, as SVG text (inert when shown as an image). */
export interface RevisionArt {
  view: string;
  svg: string;
}

/** `data/revisions/<list>/<id>/<rev>.json` (Postgres: `studio.item_revision`). */
export interface ItemRevisionFile extends RevisionHeader {
  format: typeof ITEM_REVISION_FORMAT;
  /** the item type (`connector`, `pcba` …) */
  type: string;
  id: string;
  partNumber?: string;
  /** the envelope + type payload as saved (a connector with pins composed) */
  record: Record<string, unknown>;
  /** an item with authored lines: its lines as saved, each child pinned to the revision it used (`pinLines`) */
  structure?: StructureLine[];
  art?: RevisionArt;
  model?: { asset: string; mime?: string };
}

/** The catalog path of one item revision. */
export const itemRevisionPath = (list: string, id: string, rev: number): string => `data/revisions/${list}/${id}/${rev}.json`;

/** `data/revisions/<list>/<id>/<rev>.json` → its parts, or `undefined`. */
export function parseItemRevisionPath(path: string): { list: string; id: string; rev: number } | undefined {
  const m = /^data\/revisions\/([a-z]+)\/([^/]+)\/(\d+)\.json$/.exec(path);
  return m === null ? undefined : { list: m[1]!, id: m[2]!, rev: Number(m[3]) };
}

/** A list view of a revision: everything but the snapshot and the art. */
export type ItemRevisionSummary = Omit<ItemRevisionFile, 'record' | 'art' | 'format' | 'history' | 'inputs' | 'findings'> & {
  hasArt: boolean;
  /** filled from the whole list (`labelSummaries`) */
  released?: boolean;
  label?: string;
};

export function itemRevisionSummary(file: ItemRevisionFile): ItemRevisionSummary {
  const { record: _r, art, format: _f, history: _h, inputs: _i, findings: _x, structure: _s, ...rest } = file;
  return { ...rest, hasArt: art !== undefined };
}

export interface NewItemRevision {
  note: string;
  at: string;
  by: string;
  sourceLabel?: string;
  art?: RevisionArt;
  model?: { asset: string; mime?: string };
  /** the lines frozen with it (an item with authored lines) */
  structure?: StructureLine[];
}

/** `record` saved as the next revision of the item, after `existing` (its revisions, any order). Keys in a fixed order. */
export function newItemRevision(existing: readonly Pick<ItemRevisionFile, 'rev'>[], type: string, id: string, record: Record<string, unknown>, input: NewItemRevision): ItemRevisionFile {
  const rev = existing.reduce((n, r) => Math.max(n, r.rev), 0) + 1;
  const pn = typeof record['partNumber'] === 'string' ? record['partNumber'] : typeof record['sku'] === 'string' ? record['sku'] : undefined;
  const label = input.sourceLabel?.trim();
  return {
    format: ITEM_REVISION_FORMAT,
    type,
    id,
    rev,
    savedAt: input.at,
    savedBy: input.by,
    note: input.note,
    ...(rev > 1 ? { basedOnRev: rev - 1 } : {}),
    ...(label === undefined || label === '' ? {} : { sourceLabel: label }),
    ...(pn === undefined ? {} : { partNumber: pn }),
    record,
    ...(input.structure === undefined ? {} : { structure: input.structure }),
    ...(input.art === undefined ? {} : { art: input.art }),
    ...(input.model === undefined ? {} : { model: input.model }),
    history: [{ action: 'save', at: input.at, by: input.by, note: input.note }],
  };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Why `after` may not replace the saved item revision `before`, or `undefined` when it may: a
 * released revision never changes; an unreleased one may gain only `release`, `target`,
 * `approval` and `standing`, with history lines appended (never rewritten). The database guard
 * (`0040_item_revision`) holds the same rule.
 */
export function itemRevisionChangeProblem(before: ItemRevisionFile, after: ItemRevisionFile | undefined): string | undefined {
  const name = `Revision ${before.rev} of ${before.id}`;
  if (after === undefined) return `${name} is saved and cannot be removed.`;
  if (same(before, after)) return undefined;
  if (isReleased(before, false)) return `${name} is released and cannot be changed.`;
  const strip = ({ release: _r, target: _t, approval: _a, standing: _s, history: _h, ...rest }: ItemRevisionFile): unknown => rest;
  if (!same(strip(before), strip(after))) return `${name} is saved; only a release, a target mark, an approval step or a standing may be added to it.`;
  if (!same(after.history.slice(0, before.history.length), before.history) || after.history.length <= before.history.length) return `${name}'s history only grows.`;
  if (before.release !== undefined && !same(before.release, after.release)) return `${name}'s release cannot be changed.`;
  if (before.target !== undefined && !same(before.target, after.target)) return `${name}'s target mark cannot be changed.`;
  return undefined;
}

/** What is wrong with an item revision file (one read from a tree or sent through an import), one sentence each. */
export function itemRevisionProblems(value: unknown, list: string, id: string, rev?: number): string[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return ['an item revision is an object'];
  const r = value as Partial<ItemRevisionFile>;
  const problems: string[] = [];
  if (r.format !== ITEM_REVISION_FORMAT) problems.push(`format must be '${ITEM_REVISION_FORMAT}'`);
  if (r.id !== id) problems.push(`it is a revision of '${String(r.id)}', not '${id}'`);
  if (!Number.isInteger(r.rev) || (r.rev as number) < 1) problems.push('rev must be a whole number from 1');
  else if (rev !== undefined && r.rev !== rev) problems.push(`its rev is ${r.rev}, not ${rev}`);
  if (typeof r.type !== 'string' || r.type === '') problems.push('type is required');
  if (typeof r.note !== 'string') problems.push('a note is required (it may be empty)');
  if (typeof r.savedBy !== 'string') problems.push('savedBy is required');
  if (typeof r.savedAt !== 'string' || Number.isNaN(Date.parse(r.savedAt))) problems.push('savedAt must be an ISO time');
  if (typeof r.record !== 'object' || r.record === null || Array.isArray(r.record)) problems.push("record must be the record's snapshot");
  else if ((r.record['id'] ?? r.record['sku']) !== id) problems.push(`the snapshot is of '${String(r.record['id'] ?? r.record['sku'])}', not '${id}'`);
  if (!Array.isArray(r.history)) problems.push('history must be a list');
  void list;
  return problems;
}
