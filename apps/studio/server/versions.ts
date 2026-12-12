/**
 * Design versions — `/api/designs/:id/versions…` (* specs/studio-workbench.md "Design versions").
 *
 *   GET    /api/designs/:id/versions                     list + working status + drafts
 *   GET    /api/designs/:id/versions/:rev                one version file
 *   GET    /api/designs/:id/versions/:rev/artwork        the artwork copied into it
 *   GET    /api/designs/:id/versions/:rev/inputs         its captured effective inputs, and which differ today
 *   GET    /api/designs/:id/versions/:rev/documents      the released document manifest (:rev also latest | released; document-manifest.ts, routed by api.ts)
 *   POST   /api/designs/:id/versions                     { note }    save the stored working copy
 *   POST   /api/designs/:id/versions/:rev/unlock         { reason }   (If-Match: versionTag, as are the edit and the lock)
 *   PUT    /api/designs/:id/versions/:rev                { design }  save an unlocked version's edit, re-lock
 *   POST   /api/designs/:id/versions/:rev/lock           re-lock without an edit
 *   POST   /api/designs/:id/versions/:rev/release        { comment?, bump?, acknowledge? }  release it (approvals off; If-Match)
 *   POST   /api/designs/:id/versions/:rev/target         { bump? }   mark it a working target of the next release
 *   POST   /api/designs/:id/versions/:rev/submit         { comment }  ask for release approval
 *   POST   /api/designs/:id/versions/:rev/approve        { comment }  approver roles only
 *   POST   /api/designs/:id/versions/:rev/reject         { comment }  approver roles only
 *   POST   /api/designs/:id/versions/:rev/branch         { confirm: rev }  new version from this
 *   POST   /api/designs/:id/versions/drafts/:n/restore   { confirm: n }    bring a displaced working copy back
 *
 * The workbench's rules hold: a candidate validates before anything is
 * written (a version against its own frozen definitions, a working copy
 * against the live library), ids and numbers are checked before they become
 * paths, and a write that says nothing new leaves the file alone. Saved
 * versions are never overwritten except by a recorded unlock → edit, and a
 * released version never is: changing it means a new version.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { dataPath, designVersionsDir, isDesignId } from '@wirehub/catalog';
import { deriveBom, deriveLabels, deriveTestSpec, resolveTestParameters, type TestParameters } from '@wirehub/docs';
import {
  artworkBlobName,
  canonicalVersionFile,
  createVersion,
  designChangeSummary,
  designsDiffer,
  freezeDefinitions,
  pinSubassemblies,
  stableJson,
  workingDiffers,
  editVersion,
  errors,
  lifecycleOf,
  type LifecycleState,
  formatVersionJson,
  nextRevision,
  relockVersion,
  unlockVersion,
  validateDesign,
  validateVersion,
  versionDb,
  withAssemblies,
  versionArtwork,
  versionSummary,
  type ArtworkFiles,
  type CableDesign,
  type Db,
  type DesignVersionFile,
  type FrozenDefinitions,
  type FrozenDrawing,
  type Issue,
  type VersionSummary,
  approvalStepProblem,
  approveVersion,
  rejectVersion,
  isReleased,
  labelSummaries,
  markTarget,
  nextReleaseLabel,
  releasedRevision,
  releaseStepProblem,
  releaseVersion,
  submitVersion,
  DESIGN_VERSION_FORMAT,
  type ReleaseBump,
  type RevisionLabelScheme,
  UNCAPTURABLE_CODES,
  versionIntegrityIssues,
} from '@wirehub/model';

import type { ApiError, ApiResponse } from './api.ts';
import type { DesignStore } from './designs.ts';
import type { DrawingStore, StoredDrawing } from './drawings.ts';
import { actorName, type StudioUser } from './me.ts';
import { contentETag } from './etag.ts';
import { writeFileAtomic } from './atomic-write.ts';
import { recordWrite } from './write-journal.ts';
import type { Awaitable } from './storage/change-set.ts';
import type { DocStore } from './storage/doc-store.ts';
import { approvalPolicy, changeControlRequired, effectiveTestDefaults } from './settings.ts';
import { designReleases, directReleaseRefusal } from './releases.ts';
export { designReleases, type DesignReleases } from './releases.ts';
import { withDesignLibrary } from './assemblies.ts';
import type { DomainEvent } from './webhooks/events.ts';
import { hubCatalogSource } from './catalog-files.ts';
import { inputsOf, inputsStatus, versionInputs } from './effective-inputs.ts';
import { captureDevicePins, type PinDeps } from './devices/pins.ts';
import { checkIfMatch } from './etag.ts';
import { designUse } from './assemblies.ts';
import { holds, type LockStore } from './locks/lock-store.ts';
import { designRecord, LOCK_HEADER, tokensOf } from '../src/locks/records.ts';

export const VERSION_ROUTES = [
  'GET    /api/designs/:id/versions',
  'GET    /api/designs/:id/versions/:rev',
  'GET    /api/designs/:id/versions/:rev/artwork',
  'GET    /api/designs/:id/versions/:rev/inputs',
  'GET    /api/designs/:id/versions/:rev/documents',
  'POST   /api/designs/:id/versions',
  'PUT    /api/designs/:id/versions/:rev',
  'POST   /api/designs/:id/versions/:rev/unlock',
  'POST   /api/designs/:id/versions/:rev/lock',
  'POST   /api/designs/:id/versions/:rev/release',
  'POST   /api/designs/:id/versions/:rev/target',
  'POST   /api/designs/:id/versions/:rev/submit',
  'POST   /api/designs/:id/versions/:rev/approve',
  'POST   /api/designs/:id/versions/:rev/reject',
  'POST   /api/designs/:id/versions/:rev/branch',
  'POST   /api/designs/:id/versions/drafts/:n/restore',
] as const;

/** `_versions/<id>/working.json` — what the working copy descends from. */
export interface WorkingState {
  basedOnRev?: number;
}

/** `_versions/<id>/drafts/<n>.json` — a working copy displaced by "New version from this". */
export interface DraftFile {
  savedAt: string;
  savedBy: string;
  basedOnRev?: number;
  reason: string;
  design: CableDesign;
}

export interface DraftSummary {
  n: number;
  savedAt: string;
  savedBy: string;
  basedOnRev?: number;
  reason: string;
}

export interface VersionStore {
  revisions(id: string): Awaitable<number[]>;
  read(id: string, rev: number): Awaitable<DesignVersionFile | undefined>;
  write(file: DesignVersionFile): Awaitable<void>;
  /** A unit of work defers the expensive ZIP until the whole request is ready to commit. */
  stageRelease?(file: DesignVersionFile): Promise<void>;
  working(id: string): Awaitable<WorkingState>;
  setWorking(id: string, state: WorkingState): Awaitable<void>;
  drafts(id: string): Awaitable<DraftSummary[]>;
  readDraft(id: string, n: number): Awaitable<DraftFile | undefined>;
  /** stores a draft under the next free number and returns it */
  addDraft(id: string, draft: DraftFile): Awaitable<number>;
  removeDraft(id: string, n: number): Awaitable<void>;
  /** follow a design rename */
  move(from: string, to: string): Awaitable<void>;
  /**
   * Today's artwork of these definitions (the live depiction tree), hashed
   * per file, with the bytes ready to copy into a version. Absent: the host
   * keeps no artwork, and versions carry none.
   */
  snapshotArtwork?(defIds: string[]): Awaitable<ArtworkSnapshot>;
  /** copy blobs into `id`'s artwork store (content-addressed: an existing blob is left alone) */
  writeArtwork?(id: string, blobs: Record<string, Uint8Array>): Awaitable<void>;
  /** one stored blob (`<hex>.<ext>`), or undefined */
  readArtworkBlob?(id: string, blob: string): Awaitable<Uint8Array | undefined>;
}

/** What `snapshotArtwork` hands back. */
export interface ArtworkSnapshot {
  /** defId → file → `sha256:<hex>` (only definitions that have artwork) */
  files: Record<string, ArtworkFiles>;
  /** `<hex>.<ext>` → bytes */
  blobs: Record<string, Uint8Array>;
}

/**
 * A version's own artwork, shaped like the studio's depiction modules
 * (`<defId>/<file>` paths): manifests parsed, SVG as text, raster as data URIs.
 */
export interface VersionArtwork {
  meta: Record<string, unknown>;
  vector: Record<string, string>;
  raster: Record<string, string>;
  /** definitions whose copy could not be read back (a missing blob) */
  missing: string[];
}

const RASTER_TYPES: Readonly<Record<string, string>> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
const BLOB_NAME = /^[0-9a-f]{64}\.[a-z0-9]{1,8}$/;

function safeDefId(id: string): boolean {
  return /^[a-z0-9][a-z0-9.-]*$/.test(id) && !id.includes('..');
}

/** Read and hash the live depiction files of `defIds` from `depictionsDir`. */
export function snapshotDepictions(depictionsDir: string | undefined, defIds: string[]): ArtworkSnapshot {
  const files: Record<string, ArtworkFiles> = {};
  const blobs: Record<string, Uint8Array> = {};
  if (depictionsDir === undefined) return { files, blobs };
  for (const id of [...new Set(defIds)].sort()) {
    if (!safeDefId(id)) continue;
    const path = join(depictionsDir, id);
    if (!existsSync(path)) continue;
    const entry: ArtworkFiles = {};
    for (const name of readdirSync(path).sort()) {
      const bytes = readFileSync(join(path, name));
      const hash = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
      const blob = artworkBlobName(name, hash);
      if (blob === undefined) continue;
      entry[name] = hash;
      blobs[blob] = new Uint8Array(bytes);
    }
    if (Object.keys(entry).length > 0) files[id] = entry;
  }
  return { files, blobs };
}

/** A version's copied artwork, read back from its store. */
export async function readVersionArtwork(store: VersionStore, file: DesignVersionFile): Promise<VersionArtwork> {
  const out: VersionArtwork = { meta: {}, vector: {}, raster: {}, missing: [] };
  for (const [defId, files] of Object.entries(versionArtwork(file))) {
    const staged: Omit<VersionArtwork, 'missing'> = { meta: {}, vector: {}, raster: {} };
    let complete = true;
    for (const [name, hash] of Object.entries(files)) {
      const blob = artworkBlobName(name, hash);
      const bytes = blob === undefined ? undefined : await store.readArtworkBlob?.(file.designId, blob);
      if (bytes === undefined) {
        complete = false;
        break;
      }
      const path = `${defId}/${name}`;
      const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
      const text = (): string => new TextDecoder().decode(bytes);
      if (name === 'meta.json') staged.meta[path] = JSON.parse(text()) as unknown;
      else if (ext === 'svg') staged.vector[path] = text();
      else if (RASTER_TYPES[ext] !== undefined) staged.raster[path] = `data:${RASTER_TYPES[ext]};base64,${Buffer.from(bytes).toString('base64')}`;
    }
    if (!complete) {
      out.missing.push(defId);
      continue;
    }
    Object.assign(out.meta, staged.meta);
    Object.assign(out.vector, staged.vector);
    Object.assign(out.raster, staged.raster);
  }
  return out;
}

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function writeIfChanged(path: string, text: string): void {
  if (existsSync(path) && readFileSync(path, 'utf8') === text) return;
  mkdirSync(dirname(path), { recursive: true });
  writeFileAtomic(path, text, 'utf8');
}

function checkRev(rev: number): void {
  if (!Number.isInteger(rev) || rev < 0) throw new Error(`'${rev}' is not a revision number`);
}

/**
 * The catalog directory as the store: `data/designs/_versions/<id>/…`. Given no `root`, what it reads is the
 * live catalog with its installed packs under it (a pack can supply saved versions, so the next revision
 * number counts them) and what it writes is the catalog's own; given a `root`, that directory alone.
 */
export function fileVersionStore(
  root?: (id: string) => string,
  depictionsDir: string | undefined = dataPath('../depictions'),
): VersionStore {
  const dir = (id: string): string => {
    if (!isDesignId(id)) throw new Error(`'${id}' is not a usable design id`);
    return root === undefined ? dataPath(designVersionsDir(id)) : root(id);
  };
  const layered = root === undefined ? hubCatalogSource() : undefined;
  /** a file of `_versions/<id>/` as the hub sees it (pack layers under the catalog's own) */
  const textOf = (id: string, relative: string): string | undefined => {
    if (layered !== undefined) {
      dir(id);
      return layered.read(`${designVersionsDir(id)}/${relative}`);
    }
    const path = join(dir(id), relative);
    return existsSync(path) ? readFileSync(path, 'utf8') : undefined;
  };
  const namesIn = (id: string, relative: string): string[] => {
    if (layered !== undefined) {
      dir(id);
      return layered.list(relative === '' ? designVersionsDir(id) : `${designVersionsDir(id)}/${relative}`);
    }
    const path = relative === '' ? dir(id) : join(dir(id), relative);
    return existsSync(path) ? readdirSync(path) : [];
  };
  const numbered = (id: string, relative: string): number[] =>
    namesIn(id, relative)
      .map((name) => /^(\d+)\.json$/.exec(name)?.[1])
      .filter((n): n is string => n !== undefined)
      .map(Number)
      .sort((a, b) => a - b);
  const ownNumbered = (path: string): number[] => {
    if (!existsSync(path)) return [];
    return readdirSync(path)
      .map((name) => /^(\d+)\.json$/.exec(name)?.[1])
      .filter((n): n is string => n !== undefined)
      .map(Number)
      .sort((a, b) => a - b);
  };
  return {
    revisions: (id) => numbered(id, ''),
    read(id, rev) {
      checkRev(rev);
      const text = textOf(id, `${rev}.json`);
      return text === undefined ? undefined : (JSON.parse(text) as DesignVersionFile);
    },
    write(file) {
      checkRev(file.rev);
      writeIfChanged(join(dir(file.designId), `${file.rev}.json`), formatVersionJson(file));
    },
    working(id) {
      const text = textOf(id, 'working.json');
      return text === undefined ? {} : (JSON.parse(text) as WorkingState);
    },
    setWorking(id, state) {
      writeIfChanged(join(dir(id), 'working.json'), json(state.basedOnRev === undefined ? {} : { basedOnRev: state.basedOnRev }));
    },
    drafts(id) {
      return numbered(id, 'drafts').map((n) => {
        const { design: _design, ...rest } = JSON.parse(textOf(id, `drafts/${n}.json`) as string) as DraftFile;
        return { n, ...rest };
      });
    },
    readDraft(id, n) {
      checkRev(n);
      const text = textOf(id, `drafts/${n}.json`);
      return text === undefined ? undefined : (JSON.parse(text) as DraftFile);
    },
    addDraft(id, draft) {
      const taken = [...new Set([...numbered(id, 'drafts'), ...ownNumbered(join(dir(id), 'drafts'))])];
      const n = taken.length === 0 ? 1 : Math.max(...taken) + 1;
      writeIfChanged(join(dir(id), 'drafts', `${n}.json`), json(draft));
      return n;
    },
    removeDraft(id, n) {
      checkRev(n);
      const path = join(dir(id), 'drafts', `${n}.json`);
      if (existsSync(path)) unlinkSync(path);
      recordWrite(path);
    },
    move(from, to) {
      const source = dir(from);
      if (!existsSync(source) || from === to) return;
      const target = dir(to);
      // whole directories: staging them picks up every file moved in or out
      recordWrite(source, target);
      if (existsSync(target)) rmSync(target, { recursive: true });
      mkdirSync(dirname(target), { recursive: true });
      renameSync(source, target);
      // the snapshots name their design; a renamed cable's history follows it
      for (const rev of ownNumbered(target)) {
        const path = join(target, `${rev}.json`);
        const file = JSON.parse(readFileSync(path, 'utf8')) as DesignVersionFile;
        writeFileAtomic(path, formatVersionJson({ ...file, designId: to, design: { ...file.design, id: to } }), 'utf8');
      }
    },
    snapshotArtwork: (defIds) => snapshotDepictions(depictionsDir, defIds),
    writeArtwork(id, blobs) {
      const target = join(dir(id), 'artwork');
      for (const name of Object.keys(blobs).sort()) {
        if (!BLOB_NAME.test(name)) continue;
        const path = join(target, name);
        // content-addressed: the name is the bytes' hash, so a blob already there is already right
        if (existsSync(path)) {
          if (name.endsWith('.zip') && !readFileSync(path).equals(blobs[name]!)) throw new Error('Stored package differs from its digest');
          continue;
        }
        mkdirSync(target, { recursive: true });
        writeFileAtomic(path, blobs[name] as Uint8Array);
      }
    },
    readArtworkBlob(id, blob) {
      if (!BLOB_NAME.test(blob)) return undefined;
      const path = join(dir(id), 'artwork', blob);
      return existsSync(path) ? new Uint8Array(readFileSync(path)) : undefined;
    },
  };
}

/** For tests and read-only hosts; with `depictionsDir`, versions copy artwork from it. */
export function memoryVersionStore(depictionsDir?: string): VersionStore {
  const versions = new Map<string, Map<number, DesignVersionFile>>();
  const artwork = new Map<string, Map<string, Uint8Array>>();
  const working = new Map<string, WorkingState>();
  const drafts = new Map<string, Map<number, DraftFile>>();
  const of = <T, K = number>(map: Map<string, Map<K, T>>, id: string): Map<K, T> => {
    let inner = map.get(id);
    if (inner === undefined) {
      inner = new Map();
      map.set(id, inner);
    }
    return inner;
  };
  const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  return {
    revisions: (id) => [...of(versions, id).keys()].sort((a, b) => a - b),
    read: (id, rev) => {
      const file = of(versions, id).get(rev);
      return file === undefined ? undefined : clone(file);
    },
    write: (file) => void of(versions, file.designId).set(file.rev, JSON.parse(formatVersionJson(file)) as DesignVersionFile),
    working: (id) => ({ ...(working.get(id) ?? {}) }),
    setWorking: (id, state) => void working.set(id, { ...state }),
    drafts: (id) =>
      [...of(drafts, id).entries()]
        .sort(([a], [b]) => a - b)
        .map(([n, { design: _design, ...rest }]) => ({ n, ...rest })),
    readDraft: (id, n) => {
      const draft = of(drafts, id).get(n);
      return draft === undefined ? undefined : clone(draft);
    },
    addDraft: (id, draft) => {
      const inner = of(drafts, id);
      const n = inner.size === 0 ? 1 : Math.max(...inner.keys()) + 1;
      inner.set(n, clone(draft));
      return n;
    },
    removeDraft: (id, n) => void of(drafts, id).delete(n),
    ...(depictionsDir === undefined ? {} : { snapshotArtwork: (defIds: string[]) => snapshotDepictions(depictionsDir, defIds) }),
    writeArtwork: (id, blobs) => {
      for (const [name, bytes] of Object.entries(blobs)) {
        if (!of(artwork, id).has(name)) of(artwork, id).set(name, new Uint8Array(bytes));
      }
    },
    readArtworkBlob: (id, blob) => artwork.get(id)?.get(blob)?.slice(),
    move: (from, to) => {
      for (const map of [versions, drafts, artwork] as Map<string, Map<unknown, unknown>>[]) {
        const inner = map.get(from);
        if (inner === undefined) continue;
        map.delete(from);
        map.set(to, inner);
      }
      for (const file of of(versions, to).values()) {
        file.designId = to;
        file.design.id = to;
      }
      const state = working.get(from);
      if (state !== undefined) {
        working.delete(from);
        working.set(to, state);
      }
    },
  };
}

/* ------------------------------------------------------------------ *
 * What the handlers need
 * ------------------------------------------------------------------ */

export interface VersionDeps extends PinDeps {
  testDefaults?: TestParameters;
  designs: DesignStore;
  loadDb: () => Awaitable<Db>;
  versions?: VersionStore;
  drawings?: DrawingStore;
  /** the engineering settings live here (release approvals on or off, who approves) */
  docs?: DocStore;
  /** ISO time stamp (injected by tests) */
  now?: () => string;
  /** edit locks: a placed design someone else is editing is not saved behind their back */
  locks?: LockStore;
  lockClock?: () => number;
  /** set only by a change order's release (`changes/release.ts`): the order that releases this revision */
  changeRelease?: { number: string };
}

/** What a version request quotes: the version it was made from (`if-match`) and the edit locks it holds (`x-edit-lock`). */
export interface VersionRequestHeaders {
  'if-match'?: string;
  'x-edit-lock'?: string;
}

/**
 * A saved version's content tag (key-sorted, so the same on every backend): what `GET …/versions/:rev`
 * answers as its `ETag` (and `versionTag`), and what an approval quotes as `If-Match`.
 */
export function versionTag(file: DesignVersionFile): string {
  return `"${createHash('sha256').update(stableJson(file), 'utf8').digest('hex').slice(0, 32)}"`;
}

/** The If-Match refusal (428 missing, 409 stale) of a request acting on `file`, or undefined when it quotes the stored revision. */
function quotesRevision(file: DesignVersionFile, ifMatch: string | undefined): ApiResponse | undefined {
  return checkIfMatch(ifMatch, versionTag(file), 'saved version', `${file.designId} Rev ${file.rev}`);
}

/** How a person names saved version `rev`: its derived label (`Rev 2`, `Rev 3-PT1`, `1.2.0`), never the storage number. */
async function versionName(deps: VersionDeps, store: VersionStore, designId: string, rev: number | undefined): Promise<string> {
  if (rev === undefined) return 'the last saved version';
  return (await designReleases(deps, store, designId)).summaries.find((s) => s.rev === rev)?.label ?? `Rev ${rev}`;
}

/** A successful change of a revision answers with its new content tag (`ETag` and `versionTag`), which the next unlock, edit or lock quotes. */
async function tagged(store: VersionStore, file: DesignVersionFile, response: ApiResponse): Promise<ApiResponse> {
  if (response.status >= 300 || typeof response.body !== 'object' || response.body === null) return response;
  const now = await store.read(file.designId, file.rev);
  if (now === undefined) return response;
  const tag = versionTag(now);
  return { ...response, body: { ...(response.body as object), versionTag: tag }, headers: { ...(response.headers ?? {}), ETag: tag } };
}

function fail(status: number, error: string, hint?: string, issues?: Issue[]): ApiResponse {
  const body: ApiError = { error, ...(hint === undefined ? {} : { hint }) };
  if (issues !== undefined) body.issues = issues;
  return { status, body };
}

function ok(body: unknown, status = 200): ApiResponse {
  return { status, body };
}

function objectBody(body: unknown): Record<string, unknown> {
  return typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function parseNumber(segment: string | undefined): number | undefined {
  return segment !== undefined && /^\d{1,6}$/.test(segment) ? Number(segment) : undefined;
}

/** What a version list shows about the working copy. */
export interface WorkingStatus {
  basedOnRev?: number;
  /** the working copy's design or its inputs differ from `basedOnRev`'s (true when nothing is saved yet) */
  unreleased: boolean;
  /** the design is the same but records it uses changed since (board, enclosure, parts): their names */
  inputsChanged?: string[];
  /** the number the next Save version will take */
  nextRev: number;
  latestRev?: number;
  /** release approvals are on (hub settings) */
  approvals?: boolean;
  /** with approvals on: who may approve, and whether a submitter may approve their own (unset: only without sign-in) */
  approverRoles?: ('owner' | 'editor')[];
  selfApproval?: boolean;
  /** the latest released revision (`isReleased`; absent: none released yet) */
  releasedRev?: number;
  /** its label (`revisionLabels`) */
  releasedLabel?: string;
  /** the label scheme, when it is not the default `rev` */
  labelScheme?: 'semver';
  /** `basedOnRev`'s label (`revisionLabels`) and whether it is released (`isReleased`) */
  basedOnLabel?: string;
  basedOnReleased?: boolean;
}

export interface VersionListing {
  revisions: VersionSummary[];
  working: WorkingStatus;
  drafts: DraftSummary[];
}

// processes: the required-process vocabulary entries the design needs (a process added, edited or switched off since counts)
const FROZEN_LISTS = ['connectors', 'bodies', 'interfaces', 'wires', 'components', 'pcbas', 'mechanicals', 'processes'] as const satisfies readonly (keyof FrozenDefinitions)[];

/**
 * The records a working copy uses whose content differs from what `base` froze: a
 * board updated from a new file, an enclosure with new parameters, an edited part, a required
 * process whose vocabulary entry changed (or that the design newly needs or no longer does). Names, in the
 * order the version lists them. Empty: the version still holds exactly what the working copy uses.
 */
export async function inputChanges(working: CableDesign, base: Pick<DesignVersionFile, 'definitions'>, live: Db): Promise<string[]> {
  const now = freezeDefinitions(pinSubassemblies(working, live).design, live);
  const out: string[] = [];
  const name = (d: unknown): string => {
    const r = d as { id?: string; sku?: string; label?: string };
    return r.label ?? r.id ?? r.sku ?? '?';
  };
  const key = (d: unknown): string => (d as { id?: string; sku?: string }).id ?? (d as { sku?: string }).sku ?? '';
  for (const list of FROZEN_LISTS) {
    const before = new Map(((base.definitions[list] ?? []) as unknown[]).map((d) => [key(d), d]));
    const after = new Set<string>();
    for (const d of (now[list] ?? []) as unknown[]) {
      after.add(key(d));
      const old = before.get(key(d));
      if (old === undefined || stableJson(old) !== stableJson(d)) out.push(name(d));
    }
    for (const [k, d] of before) if (!after.has(k)) out.push(name(d));
  }
  if (stableJson(base.definitions.drawingArt ?? {}) !== stableJson(now.drawingArt)) out.push('drawing art');
  // tags follow the records they tag: named only when nothing else says why they moved
  if (out.length === 0 && stableJson(base.definitions.tags ?? null) !== stableJson(now.tags ?? null)) out.push('signal tags');
  // the vocabulary entries it names (frozen since 2026-11; a version saved before keeps reading today's lists)
  if (out.length === 0 && base.definitions.vocab !== undefined && stableJson(base.definitions.vocab) !== stableJson(now.vocab ?? null)) out.push('vocabulary');
  return out;
}

/**
 * Whether the live drawing sidecar differs from the one a version froze. An older version's frozen
 * revision was the version's own number (saving rewrote it), so it is left out there; from format 3
 * the drawing's revision is its own and a change to it counts.
 */
async function drawingChanged(deps: VersionDeps, id: string, frozen: FrozenDrawing, ownRevision: boolean): Promise<boolean> {
  if (deps.drawings === undefined) return false;
  const live = await deps.drawings.read(id);
  const { revision: a, ...now } = live.meta;
  const { revision: b, ...then } = frozen.meta;
  if (stableJson(now) !== stableJson(then) || (ownRevision && a !== b)) return true;
  const photo = live.photo === undefined ? undefined : ((await deps.drawings.photoAsset?.(id)) ?? live.photo);
  return photo !== (frozen.photoAsset ?? frozen.photo);
}

/**
 * The working copy's release state — also what the cable list's chip reads. A change to the records
 * it uses counts as a change (`inputsChanged`), so the next version can capture them; `inputs:
 * false` skips that check where only the revision numbers matter.
 */
export async function workingStatus(deps: VersionDeps, id: string, working: CableDesign | undefined, options: { inputs?: boolean; db?: Db } = {}): Promise<WorkingStatus> {
  const store = deps.versions;
  const revs = await store?.revisions(id) ?? [];
  const latestRev = revs[revs.length - 1];
  const state = await store?.working(id) ?? {};
  const basedOnRev = state.basedOnRev ?? latestRev;
  const base = basedOnRev === undefined ? undefined : await store?.read(id, basedOnRev);
  // the pins a save froze its sub-assemblies to are not a change
  const designChanged = working === undefined || base === undefined ? true : workingDiffers(working, base.design);
  let inputsChanged: string[] = [];
  if (!designChanged && working !== undefined && base !== undefined && options.inputs !== false) {
    inputsChanged = await inputChanges(working, base, await withDesignLibrary(deps, working, options.db ?? await deps.loadDb()));
  }
  // drawing details frozen with the base: editing them is a change the next version captures
  if (!designChanged && base?.drawing !== undefined && options.inputs !== false && (await drawingChanged(deps, id, base.drawing, base.format === DESIGN_VERSION_FORMAT))) inputsChanged = [...inputsChanged, 'drawing details'];
  if (!designChanged && base?.testCriteria !== undefined && options.inputs !== false) {
    const effective = resolveTestParameters((await deps.drawings?.read(id))?.meta.test, await effectiveTestDefaults(deps));
    if (stableJson(base.testCriteria) !== stableJson(effective)) inputsChanged.push('test criteria');
  }
  const unreleased = designChanged || inputsChanged.length > 0;
  const releases = await designReleases(deps, store, id);
  const releasedRev = releases.releasedRev;
  const releasedLabel = releases.summaries.find((s) => s.rev === releasedRev)?.label;
  const based = releases.summaries.find((s) => s.rev === basedOnRev);
  return {
    ...(releases.approvalsOn ? await (async () => { const p = await approvalPolicy(deps.docs); return { approvals: true, approverRoles: p.approverRoles, ...(p.selfApproval === undefined ? {} : { selfApproval: p.selfApproval }) }; })() : {}),
    ...(releases.scheme === 'semver' ? { labelScheme: 'semver' as const } : {}),
    ...(releasedRev === undefined ? {} : { releasedRev, ...(releasedLabel === undefined ? {} : { releasedLabel }) }),
    ...(basedOnRev === undefined ? {} : { basedOnRev }),
    ...(based?.label === undefined ? {} : { basedOnLabel: based.label }),
    ...(based === undefined ? {} : { basedOnReleased: based.released === true }),
    unreleased,
    ...(inputsChanged.length === 0 ? {} : { inputsChanged }),
    nextRev: nextRevision(revs, (await deps.drawings?.read(id))?.meta.revision),
    ...(latestRev === undefined ? {} : { latestRev }),
  };
}

async function listing(deps: VersionDeps, store: VersionStore, id: string): Promise<VersionListing> {
  const revisions = (await designReleases(deps, store, id)).summaries;
  return { revisions, working: await workingStatus(deps, id, await deps.designs.read(id)), drafts: await store.drafts(id) };
}

function frozenIds(file: Pick<DesignVersionFile, 'definitions'>): string[] {
  const d = file.definitions;
  return [...d.connectors, ...d.pcbas, ...d.wires, ...d.components, ...d.mechanicals].map((def) => def.id);
}

/** Today's artwork of every definition the version froze. */
async function artwork(store: VersionStore, file: Pick<DesignVersionFile, 'definitions'>): Promise<ArtworkSnapshot> {
  return (await store.snapshotArtwork?.(frozenIds(file))) ?? { files: {}, blobs: {} };
}

/** Only the blobs `files` names. */
function blobsFor(snapshot: ArtworkSnapshot, files: Record<string, ArtworkFiles>): Record<string, Uint8Array> {
  const out: Record<string, Uint8Array> = {};
  for (const entry of Object.values(files)) {
    for (const [name, hash] of Object.entries(entry)) {
      const blob = artworkBlobName(name, hash);
      const bytes = blob === undefined ? undefined : snapshot.blobs[blob];
      if (blob !== undefined && bytes !== undefined) out[blob] = bytes;
    }
  }
  return out;
}

/** Write a version and the artwork blobs it names (blobs first: a file never names a blob that is not there). */
async function writeWithArtwork(store: VersionStore, file: DesignVersionFile, snapshot: ArtworkSnapshot): Promise<void> {
  const copied = versionArtwork(file);
  if (Object.keys(copied).length > 0) await store.writeArtwork?.(file.designId, blobsFor(snapshot, copied));
  await store.write(file);
}

function versionRejected(id: string, rev: number, issues: Issue[]): ApiResponse {
  return fail(
    422,
    `Rev ${rev} of '${id}' does not validate against its own definitions.`,
    'Nothing was written. Fix the problems listed below first.',
    issues,
  );
}

/** A placed design captured for a save: the saved revision it is pinned to, and whether this save wrote it. */
export interface CapturedSubassembly {
  design: string;
  rev: number;
  auto: boolean;
  /**
   * someone else holds the placed design's edit lock and its working copy differs from every saved
   * revision: it was not saved behind their back — its last saved revision (`rev`) was pinned instead
   */
  lockedBy?: string;
}

/**
 * Pin every sub-assembly that follows a working copy to the saved version that captures that working
 * copy: the revision it equals, or — when it equals none — a version saved for it now, automatically.
 * Nobody has to freeze or release a child first; release is a separate, deliberate step. `chain` is
 * the designs being saved above this one (a cycle is left to validation, which refuses it).
 */
async function captureSubassemblies(
  deps: VersionDeps,
  store: VersionStore,
  design: CableDesign,
  forRev: { id: string; rev: number },
  user: StudioUser,
  chain: readonly string[],
  lockTokens: readonly string[] = [],
): Promise<{ ok: true; design: CableDesign; captured: CapturedSubassembly[]; events: DomainEvent[] } | { ok: false; response: ApiResponse }> {
  const subs = design.instances.subassemblies ?? [];
  const captured: CapturedSubassembly[] = [];
  const events: DomainEvent[] = [];
  const revOf = new Map<string, number>();
  for (const sub of subs) {
    if (sub.rev !== undefined || revOf.has(sub.def) || chain.includes(sub.def) || sub.def === design.id) continue;
    const child = await deps.designs.read(sub.def);
    if (child === undefined) continue;
    const status = await workingStatus(deps, sub.def, child);
    if (!status.unreleased && status.basedOnRev !== undefined) {
      revOf.set(sub.def, status.basedOnRev);
      captured.push({ design: sub.def, rev: status.basedOnRev, auto: false });
      continue;
    }
    // someone else is editing it: their working copy is not ours to save — pin what they last saved, or refuse
    const lock = await deps.locks?.get(designRecord(sub.def), (deps.lockClock ?? Date.now)());
    if (lock !== undefined && !holds(lock, lockTokens)) {
      if (status.basedOnRev === undefined) {
        return {
          ok: false,
          response: fail(
            423,
            `The placed design '${sub.def}' is being edited by ${lock.holder.name} and has no saved revision to pin.`,
            'Nothing was saved. Ask them to save a version of it (or to hand it over), then save this one again.',
            [{ code: 'edit-locked', severity: 'error', where: designRecord(sub.def), message: `${lock.holder.name} is editing '${sub.def}'` }],
          ),
        };
      }
      revOf.set(sub.def, status.basedOnRev);
      captured.push({ design: sub.def, rev: status.basedOnRev, auto: false, lockedBy: lock.holder.name });
      continue;
    }
    const saved = await saveVersion(deps, store, sub.def, { note: `Captured with ${forRev.id} Rev ${forRev.rev}` }, user, [...chain, design.id], lockTokens);
    if (saved.status >= 300) {
      const body = saved.body as ApiError;
      return { ok: false, response: fail(saved.status, `The placed design '${sub.def}' could not be captured: ${body.error}`, body.hint, body.issues) };
    }
    const rev = (saved.body as { version: VersionSummary }).version.rev;
    revOf.set(sub.def, rev);
    captured.push({ design: sub.def, rev, auto: true }, ...(((saved.body as { captured?: CapturedSubassembly[] }).captured) ?? []));
    events.push(...(saved.events ?? []));
  }
  if (revOf.size === 0) return { ok: true, design, captured, events };
  const pinned = subs.map((sub) => (sub.rev === undefined && revOf.has(sub.def) ? { ...sub, rev: revOf.get(sub.def) as number } : sub));
  return { ok: true, design: { ...design, instances: { ...design.instances, subassemblies: pinned } }, captured, events };
}

/** Findings a version keeps, and the ones that stop it being captured at all. */
function splitFindings(issues: Issue[]): { findings: Issue[]; blocking: Issue[] } {
  return {
    findings: issues,
    blocking: issues.filter((issue) => issue.severity === 'error' && UNCAPTURABLE_CODES.has(issue.code)),
  };
}

async function saveVersion(
  deps: VersionDeps,
  store: VersionStore,
  id: string,
  body: unknown,
  user: StudioUser,
  chain: readonly string[] = [],
  lockTokens: readonly string[] = [],
): Promise<ApiResponse> {
  const working = await deps.designs.read(id);
  if (working === undefined) return fail(404, `There is no design called '${id}'.`, 'Pick one from the cable list.');
  const revs = await store.revisions(id);
  const status = await workingStatus(deps, id, working);
  if (revs.length > 0 && !status.unreleased) {
    return fail(409, `The working copy is identical to ${await versionName(deps, store, id, status.basedOnRev)}.`, 'There is nothing new to save — make a change first.');
  }
  // the note is optional: without one, the version says what changed since the one it descends from
  const given = text(objectBody(body).note);
  const note = given !== ''
    ? given
    : (designChangeSummary(status.basedOnRev === undefined ? undefined : (await store.read(id, status.basedOnRev))?.design, working)
      ?? (status.inputsChanged === undefined ? 'No design changes' : `Changed ${status.inputsChanged.join(', ')}`));
  const drawing = await deps.drawings?.read(id);
  const rev = nextRevision(revs, drawing?.meta.revision);
  // the designs it places are captured as they are now (saved automatically where nothing saved matches)
  const subs = await captureSubassemblies(deps, store, working, { id, rev }, user, chain, lockTokens);
  if (!subs.ok) return subs.response;
  const design = subs.design;
  const live = await withDesignLibrary(deps, design, await deps.loadDb());
  // saving preserves work: design findings are kept with the version, not a reason to refuse it
  const { findings, blocking } = splitFindings([...validateDesign(design, live), ...pinSubassemblies(design, live).issues]);
  if (blocking.length > 0) {
    return fail(422, `'${id}' cannot be captured as a version.`, 'Nothing was saved. A placed design is missing or places itself — fix that in the editor first.', blocking);
  }
  const at = (deps.now ?? (() => new Date().toISOString()))();
  const draft = createVersion({
    design,
    db: live,
    rev,
    at,
    by: actorName(user) ?? user.name,
    note,
    ...(status.basedOnRev === undefined ? {} : { basedOnRev: status.basedOnRev }),
  });
  const art = await artwork(store, draft);
  const inputs = await inputsOf(deps, draft.design, draft.definitions, art.files, 'version-save', { withCovers: true, at });
  // a device version keeps the enclosure generations and board 3D exports it was saved with
  const device = await captureDevicePins(deps, draft.design, live);
  // the drawing details as they are now: its documents print these, not a later edit of the sidecar
  const frozenDrawing = drawing === undefined ? undefined : await freezeDrawing(deps, id, drawing);
  const testCriteria = resolveTestParameters(drawing?.meta.test, await effectiveTestDefaults(deps));
  const file = canonicalVersionFile({ ...draft, testCriteria, depictions: art.files, inputs, findings, ...(device === undefined ? {} : { device }), ...(frozenDrawing === undefined ? {} : { drawing: frozenDrawing }) });
  const issues = errors(versionIntegrityIssues(file));
  if (issues.length > 0) return versionRejected(id, rev, issues);
  await writeWithArtwork(store, file, art);
  await store.setWorking(id, { basedOnRev: rev });
  // the drawing's revision is its own (a vendor sheet's, say): saving a version never rewrites it;
  // documents print the version's label (`revisionLabels`)
  const subject = { kind: 'design', id, label: design.label, rev };
  const errorCount = errors(findings).length;
  const findingSummary = findings.length === 0 ? {} : { findings: { errors: errorCount, warnings: findings.length - errorCount } };
  const after = await listing(deps, store, id);
  const summary = after.revisions.find((r) => r.rev === rev) ?? versionSummary(file);
  // saving is not releasing: `version.released` comes with the release (or the approval)
  const events: DomainEvent[] = [...subs.events, { type: 'version.saved', subject, summary: { rev, label: summary.label, note, ...findingSummary, ...(status.basedOnRev === undefined ? {} : { basedOnRev: status.basedOnRev }) } }];
  const captured = subs.captured.length === 0 ? {} : { captured: subs.captured };
  return { ...ok({ version: summary, ...captured, ...after }, 201), events };
}

/** The drawing sidecar as a version keeps it: its meta as it is (the drawing's own revision included), the photo by asset id (a legacy photo by its bytes). */
async function freezeDrawing(deps: VersionDeps, id: string, drawing: StoredDrawing): Promise<FrozenDrawing> {
  const meta = JSON.parse(JSON.stringify(drawing.meta)) as Record<string, unknown>;
  if (drawing.photo === undefined) return { meta };
  const asset = await deps.drawings?.photoAsset?.(id);
  return asset === undefined ? { meta, photo: drawing.photo } : { meta, photoAsset: asset };
}

async function readVersion(store: VersionStore, id: string, rev: number): Promise<{ ok: true; file: DesignVersionFile } | { ok: false; response: ApiResponse }> {
  const file = await store.read(id, rev);
  if (file === undefined) {
    return { ok: false, response: fail(404, `'${id}' has no saved Rev ${rev}.`, 'Open the version list to see which revisions exist.') };
  }
  return { ok: true, file };
}

async function unlock(deps: VersionDeps, store: VersionStore, file: DesignVersionFile, body: unknown, user: StudioUser): Promise<ApiResponse> {
  const reason = text(objectBody(body).reason);
  if (reason === '') return fail(400, 'Unlocking a saved version needs a reason.', 'Write why it has to change — it is kept in the version history.');
  if (file.unlocked !== undefined) {
    return fail(409, `${await versionName(deps, store, file.designId, file.rev)} is already unlocked (by ${file.unlocked.by}: "${file.unlocked.reason}").`, 'Save & lock or Lock it first.');
  }
  // a released version never changes: a change is a new version
  const releases = await designReleases(deps, store, file.designId);
  const self = releases.summaries.find((s) => s.rev === file.rev);
  if (self !== undefined && isReleased(self, releases.approvalsOn)) {
    return fail(409, `${self.label ?? `Rev ${file.rev}`} of '${file.designId}' is released and cannot be changed.`, 'Nothing was unlocked. Start a new version from it (New version from this) and save that.');
  }
  // an edit of this revision changes every released parent revision that pins it: refused
  const parents = await releasedParents(deps, store, file);
  if (parents.length > 0) {
    const me = self?.label ?? `Rev ${file.rev}`;
    const names = await Promise.all(parents.map(async (p) => `${p.label ?? p.design} ${await versionName(deps, store, p.design, p.rev)}${p.approved ? ' (approved)' : ''}`));
    return fail(
      409,
      `${me} of '${file.designId}' is pinned by ${parents.length === 1 ? 'a released revision' : `${parents.length} released revisions`}: ${names.join(', ')}.`,
      'Nothing was unlocked. An edit of it would change what those releases contain — save a new version of it instead and adopt that.',
      parents.map((p, i) => ({ code: 'pinned-by-released-parent', severity: 'error', where: `${p.design}@${p.rev}`, message: `${names[i]} pins ${me}` }) as Issue),
    );
  }
  const next = unlockVersion(file, (deps.now ?? (() => new Date().toISOString()))(), user.name, reason);
  await store.write(next);
  return ok(next);
}

/** A parent revision that pins a placed design's revision. */
export interface PinningParent {
  design: string;
  rev: number;
  label?: string;
  approved: boolean;
}

/**
 * The released revisions (`isReleased`) of other designs that pin `file`'s revision. Their content
 * includes this revision, so it may not change.
 */
export async function releasedParents(deps: VersionDeps, store: VersionStore, file: Pick<DesignVersionFile, 'designId' | 'rev'>): Promise<PinningParent[]> {
  const approvals = (await approvalPolicy(deps.docs)).enabled;
  const use = await designUse({ designs: deps.designs, versions: store, ...(deps.docs === undefined ? {} : { docs: deps.docs }) }, file.designId);
  const out: PinningParent[] = [];
  for (const v of use.versions) {
    if (v.pinned !== file.rev) continue;
    const parent = await store.read(v.design, v.rev);
    if (parent === undefined) continue;
    const approved = parent.approval?.state === 'approved';
    if (!isReleased(versionSummary(parent), approvals)) continue;
    out.push({ design: v.design, rev: v.rev, ...(parent.design.label === undefined ? {} : { label: parent.design.label }), approved });
  }
  return out;
}

async function relock(deps: VersionDeps, store: VersionStore, file: DesignVersionFile, user: StudioUser): Promise<ApiResponse> {
  if (file.unlocked === undefined) return fail(409, `${await versionName(deps, store, file.designId, file.rev)} is already locked.`);
  const next = relockVersion(file, (deps.now ?? (() => new Date().toISOString()))(), user.name);
  await store.write(next);
  return ok(next);
}

// These are workshop observations, separate from the acknowledgement policy above.
// Use the same frozen BOM and meter plan as the printed sheets, without rendering any files.
function manufacturingReview(file: DesignVersionFile, library: Db) {
  const cuts: string[] = [];
  const meter = new Set<string>();
  const unavailable: string[] = [];
  const db = withAssemblies(versionDb(file.definitions), library.assemblies ?? { working: [] });
  const archive = file.release?.archive ?? file.approval?.archive;
  if (archive?.missing) unavailable.push(archive.missing + ' entries missing from issued ZIP. See manifest.json.');
  try {
    const bom = deriveBom(file.design, db, { explode: true });
    for (const line of bom.lines) {
      if (line.category === 'wire' && (line.length === undefined || line.length.mm <= 0)) cuts.push(line.provenance.join(', ') || line.ref);
    }
    if (file.design.instances.segments.length > 0 && deriveLabels(file.design, db).length === 0) unavailable.push('No printable wire labels.');
  } catch {
    unavailable.push('Parts and cut checks unavailable.');
  }
  try {
    const spec = deriveTestSpec(file.design, db);
    for (const finding of spec.boardTrace?.findings ?? []) if (finding.kind === 'contradiction') meter.add(finding.message);
    for (const issue of spec.issues) {
      if (issue.code === 'probe-unresolved' || issue.code.startsWith('subassembly-') && issue.severity === 'error') meter.add(issue.message);
    }
    for (const violation of spec.violations) meter.add('Unexpected continuity · ' + violation.a.text + ' ↔ ' + violation.b.text);
    if (spec.ports.length === 0) unavailable.push('No accessible test points.');
  } catch {
    unavailable.push('Meter checks unavailable.');
  }
  return { cuts, meter: [...meter], unavailable };
}

/** What the release boundary names: errors the version was saved with, and pins to unreleased placed designs. */
async function releaseProblems(deps: VersionDeps, file: DesignVersionFile, library?: Db): Promise<Issue[]> {
  const out: Issue[] = [...errors(file.findings ?? []), ...(await draftParts(deps, file))];
  if (!hasPins(file.design)) return out;
  const live = library ?? await withDesignLibrary(deps, file.design, await deps.loadDb());
  for (const sub of file.design.instances.subassemblies ?? []) {
    if (sub.rev === undefined) continue;
    const version = live.assemblies?.versions?.find((v) => v.designId === sub.def && v.rev === sub.rev);
    if (version !== undefined && !version.released) out.push({ code: 'subassembly-rev-unreleased', severity: 'error', where: sub.id, message: `sub-assembly '${sub.id}' is pinned to Rev ${sub.rev} of '${sub.def}', which is not released` });
  }
  return out;
}

/**
 * Parts of the version still Draft in the library: a warning to acknowledge at release, never a
 * refusal (a working design may use Draft parts freely; released is a later step for each).
 */
async function draftParts(deps: VersionDeps, file: DesignVersionFile): Promise<Issue[]> {
  const db = await deps.loadDb();
  const out: Issue[] = [];
  for (const list of ['connectors', 'wires', 'components', 'pcbas', 'mechanicals'] as const) {
    const live = new Map(((db[list] ?? []) as readonly { id: string; label?: string; partNumber?: string; lifecycle?: LifecycleState; status?: string }[]).map((r) => [r.id, r] as const));
    for (const frozen of (file.definitions?.[list] ?? []) as readonly { id: string }[]) {
      const record = live.get(frozen.id);
      if (record !== undefined && lifecycleOf(record) === 'draft') {
        out.push({ code: 'uses-draft-part', severity: 'warning', where: frozen.id, message: `${[record.partNumber, record.label].filter(Boolean).join(' ') || record.id} is still Draft` });
      }
    }
  }
  return out;
}

const hasPins = (design: CableDesign): boolean => (design.instances.subassemblies ?? []).some((s) => s.rev !== undefined);

const BUMPS: readonly ReleaseBump[] = ['major', 'minor', 'patch'];

/** `bump` from a request body: absent, or one of major, minor, patch (else a 400). */
function bumpOf(body: unknown): { ok: true; bump?: ReleaseBump } | { ok: false; response: ApiResponse } {
  const bump = objectBody(body).bump;
  if (bump === undefined || bump === null) return { ok: true };
  if (!BUMPS.includes(bump as ReleaseBump)) return { ok: false, response: fail(400, 'bump is major, minor or patch.') };
  return { ok: true, bump: bump as ReleaseBump };
}

/**
 * The deliberate release boundary: unresolved errors and placed designs pinned to unreleased
 * revisions are named and need an explicit acknowledgement (saving never asked for one). Answers the
 * 409 to send, or the note the step records.
 */
async function acknowledged(deps: VersionDeps, store: VersionStore, file: DesignVersionFile, body: unknown, comment: string, done: string): Promise<{ ok: true; said: string } | { ok: false; response: ApiResponse }> {
  const unresolved = await releaseProblems(deps, file);
  if (unresolved.length > 0 && objectBody(body).acknowledge !== true) {
    const name = await versionName(deps, store, file.designId, file.rev);
    return {
      ok: false,
      response: {
        status: 409,
        body: {
          error: `${name} has ${unresolved.length} unresolved item${unresolved.length === 1 ? '' : 's'} to acknowledge before it is ${done}.`,
          hint: 'Fix them in a new version, or acknowledge them to go ahead as it is.',
          needsAcknowledgement: true,
          issues: unresolved,
        },
      },
    };
  }
  const ack = `[acknowledged ${unresolved.length} unresolved: ${unresolved.map((u) => u.message).join('; ')}]`;
  return { ok: true, said: unresolved.length === 0 ? comment : comment === '' ? ack : `${comment} ${ack}` };
}

/**
 * Whether `user` may approve a submission they made themselves: the hub setting
 * (`approvals.selfApproval`) when set, else only on a hub without sign-in (one local person).
 */
function mayApproveOwn(policy: { selfApproval?: boolean }, user: StudioUser): boolean {
  return policy.selfApproval ?? user.source === 'local';
}

async function writeRelease(deps: VersionDeps, store: VersionStore, file: DesignVersionFile): Promise<void> {
  if (store.stageRelease !== undefined) return store.stageRelease(file);
  // Direct store callers (without a unit of work) also write the content-addressed bytes first.
  if (!store.writeArtwork || !store.readArtworkBlob) throw new Error('No storage for an issued package');
  const { issuedPackage } = await import('./repro/api.ts');
  const { archived, blob, bytes } = await issuedPackage(deps, file);
  await store.writeArtwork(file.designId, { [blob]: bytes });
  const stored = await store.readArtworkBlob(file.designId, blob);
  if (stored === undefined || !Buffer.from(bytes).equals(stored)) throw new Error('Issued package verification failed');
  await store.write(archived);
}

/**
 * Release a saved version (approvals off): one action by an owner or editor, the comment optional.
 * With approvals on, approving releases instead. Mark a working target: the same roles, no comment.
 */
async function releaseStep(deps: VersionDeps, store: VersionStore, file: DesignVersionFile, step: 'release' | 'target', body: unknown, user: StudioUser, ifMatch?: string): Promise<ApiResponse> {
  if (user.role === 'viewer') return fail(403, `Your role can view versions but not ${step === 'release' ? 'release them' : 'mark targets'}.`);
  const releases = await designReleases(deps, store, file.designId);
  const change = deps.changeRelease;
  // the one release rule: change orders when required, approvals when on (an approved order stands for both)
  const gate = step === 'release' ? await directReleaseRefusal(deps, 'the design', 'version') : undefined;
  if (gate !== undefined) return gate;
  if (file.format !== DESIGN_VERSION_FORMAT) return fail(409, `Saved version ${file.rev} was saved before release was a recorded step; it keeps the meaning it was saved under.`, 'Save a new version to release or mark it.');
  // a release names the content it releases: the version the person loaded (required)
  if (step === 'release' || ifMatch !== undefined) {
    const guard = checkIfMatch(ifMatch, versionTag(file), 'saved version', `${file.designId} Rev ${file.rev}`);
    if (guard !== undefined) return guard;
  }
  const problem = releaseStepProblem(file, releases.summaries, step, releases.approvalsOn);
  if (problem !== undefined) return fail(409, problem);
  const bump = bumpOf(body);
  if (!bump.ok) return bump.response;
  const at = (deps.now ?? (() => new Date().toISOString()))();
  const subject = { kind: 'design', id: file.designId, label: file.design.label, rev: file.rev };
  if (step === 'target') {
    const next = markTarget(file, at, user.name, releases.scheme === 'semver' ? bump.bump : undefined);
    await store.write(next);
    const after = await listing(deps, store, file.designId);
    return { ...ok({ version: after.revisions.find((r) => r.rev === file.rev) ?? versionSummary(next), ...after }) };
  }
  const comment = text(objectBody(body).comment);
  const ack = await acknowledged(deps, store, file, body, comment, 'released');
  if (!ack.ok) return ack.response;
  const semverBump = releases.scheme === 'semver' ? bump.bump : undefined;
  const label = nextReleaseLabel(releases.summaries, file.rev, releases.scheme, releases.approvalsOn, semverBump);
  const released = releaseVersion(file, at, user.name, label, ack.said, semverBump);
  // its sheets print the drawing's own revision in REV (`revCell`; releases made before keep the design label)
  const next = { ...released, release: { ...released.release!, ...(change === undefined ? {} : { changeOrder: change.number }), revCell: 'drawing' as const, spelling: 'mold' as const, assembly: 'sheet' as const, layout: 'bands-8' as const, hardware: true as const } };
  await writeRelease(deps, store, next);
  const after = await listing(deps, store, file.designId);
  const events: DomainEvent[] = [{ type: 'version.released', subject, summary: { rev: file.rev, label, ...(comment === '' ? {} : { comment }), by: user.name, approved: false, ...(change === undefined ? {} : { changeOrder: change.number }) } }];
  return { ...ok({ version: after.revisions.find((r) => r.rev === file.rev) ?? versionSummary(next), ...after }), events };
}

/** submit, approve or reject a saved version, with the person's role checked and a comment required */
async function approvalStep(
  deps: VersionDeps,
  store: VersionStore,
  file: DesignVersionFile,
  step: 'submit' | 'approve' | 'reject',
  body: unknown,
  user: StudioUser,
  ifMatch?: string,
): Promise<ApiResponse> {
  const policy = await approvalPolicy(deps.docs);
  if (!policy.enabled) return fail(409, 'Release approvals are not turned on for this hub.', 'Release the version directly, or have an owner turn approvals on under Settings.');
  const role = user.role;
  if (role === 'viewer') return fail(403, 'Your role can view versions but not submit or approve them.');
  if (step !== 'submit' && role !== undefined && !policy.approverRoles.includes(role)) {
    return fail(403, `Only ${policy.approverRoles.join(' or ')} can ${step} a release.`, 'Ask someone with that role, or have the hub settings allow editors to approve.');
  }
  // four eyes: whoever submitted it does not approve it, unless the hub allows that
  if (step === 'approve' && file.approval?.state === 'submitted' && file.approval.by === user.name && !mayApproveOwn(policy, user)) {
    return fail(403, `${user.name} submitted ${await versionName(deps, store, file.designId, file.rev)}, so someone else approves it.`, 'Ask another approver, or have an owner allow self-approval under Settings, Release approvals.');
  }
  const comment = text(objectBody(body).comment);
  if (comment === '') return fail(400, `A ${step} needs a comment.`, step === 'submit' ? 'Say what the reviewer should look at.' : 'Say why — it is kept in the version history and printed with the approval.');
  // an approval names the content it approves: the version the approver loaded (required),
  // so nobody approves a revision that was unlocked and edited, or re-submitted, after they looked
  if (step === 'approve' || ifMatch !== undefined) {
    const guard = checkIfMatch(ifMatch, versionTag(file), 'saved version', `${file.designId} Rev ${file.rev}`);
    if (guard !== undefined) return guard;
  }
  const problem = approvalStepProblem(file, step);
  if (problem !== undefined) return fail(409, problem);
  if (step === 'approve' && (await changeControlRequired(deps.docs))) return fail(409, 'This hub releases through change orders.', 'Start a change on the design, add this version and release the change order.');
  const releases = await designReleases(deps, store, file.designId);
  if (step !== 'reject') {
    // labels count in revision order: an approval never goes behind a newer release
    const behind = releaseStepProblem(file, releases.summaries, 'release', releases.approvalsOn);
    if (behind !== undefined) return fail(409, behind);
  }
  const bump = bumpOf(body);
  if (!bump.ok) return bump.response;
  let said = comment;
  if (step !== 'reject') {
    const ack = await acknowledged(deps, store, file, body, comment, step === 'submit' ? 'submitted' : 'approved');
    if (!ack.ok) return ack.response;
    said = ack.said;
  }
  const at = (deps.now ?? (() => new Date().toISOString()))();
  const semverBump = releases.scheme === 'semver' ? bump.bump : undefined;
  // a format-3 file records its release with the label; an older one's approval is its release (`Rev <rev>`)
  const label = file.format === DESIGN_VERSION_FORMAT ? nextReleaseLabel(releases.summaries, file.rev, releases.scheme, true, semverBump) : undefined;
  const next =
    step === 'submit'
      ? submitVersion(file, at, user.name, said)
      : step === 'approve'
        ? approveVersion(file, at, user.name, said, label === undefined ? undefined : { label, ...(semverBump === undefined ? {} : { bump: semverBump }) })
        : rejectVersion(file, at, user.name, said);
  // an approval that releases (format 3): its sheets print the drawing's own revision in REV (`revCell`)
  if (step === 'approve' && next.release !== undefined) next.release = { ...next.release, revCell: 'drawing', spelling: 'mold', assembly: 'sheet', layout: 'bands-8', hardware: true };
  if (step === 'approve') await writeRelease(deps, store, next);
  else await store.write(next);
  const after = await listing(deps, store, file.designId);
  const labelled = after.revisions.find((r) => r.rev === file.rev) ?? versionSummary(next);
  const subject = { kind: 'design', id: file.designId, label: file.design.label, rev: file.rev };
  const summary = { rev: file.rev, ...(labelled.label === undefined ? {} : { label: labelled.label }), comment, by: user.name };
  const events: DomainEvent[] =
    step === 'submit'
      ? [{ type: 'version.submitted', subject, summary }]
      : step === 'approve'
        ? [{ type: 'version.approved', subject, summary }, { type: 'version.released', subject, summary: { ...summary, approved: true } }]
        : [{ type: 'version.rejected', subject, summary }];
  return { ...ok({ version: labelled, ...after }), events };
}

async function editLocked(deps: VersionDeps, store: VersionStore, file: DesignVersionFile, body: unknown, user: StudioUser, lockTokens: readonly string[] = []): Promise<ApiResponse> {
  let design: CableDesign;
  if (file.unlocked === undefined) {
    return fail(409, `${await versionName(deps, store, file.designId, file.rev)} is locked.`, 'Unlock it with a reason first — a saved version never changes silently.');
  }
  if (file.release !== undefined) return fail(409, `${await versionName(deps, store, file.designId, file.rev)} is released and cannot be changed.`, 'Save a new version instead.');
  const sent = objectBody(body).design as CableDesign | undefined;
  if (sent === undefined || typeof sent !== 'object' || !Array.isArray(sent.joints) || typeof sent.instances !== 'object') {
    return fail(400, 'That is not a cable design document.', 'Send { design } — the edited version.');
  }
  if (sent.id !== file.designId) {
    return fail(400, `This edit is for '${file.designId}', but the document says '${String(sent.id)}'.`, 'A version cannot be moved to another design.');
  }
  design = sent;
  // a sub-assembly added in the edit is captured like one in a new save
  const subs = await captureSubassemblies(deps, store, design, { id: file.designId, rev: file.rev }, user, [], lockTokens);
  if (!subs.ok) return subs.response;
  design = subs.design;
  const live = await withDesignLibrary(deps, design, await deps.loadDb());
  const frozenDb = versionDb(file.definitions, live);
  const checkDb = live.assemblies === undefined ? frozenDb : { ...frozenDb, assemblies: live.assemblies };
  const { findings, blocking } = splitFindings([...validateDesign(design, checkDb), ...pinSubassemblies(design, checkDb).issues]);
  if (blocking.length > 0) {
    return fail(422, `${await versionName(deps, store, file.designId, file.rev)} cannot be locked again as it is.`, 'Nothing was written. A placed design is missing or places itself.', blocking);
  }
  const at = (deps.now ?? (() => new Date().toISOString()))();
  const edited = editVersion(file, design, live, at, user.name);
  // artwork the revision already kept stays its own; a part new to it is copied as it is today
  const art = await artwork(store, edited);
  const fresh = Object.fromEntries(Object.entries(art.files).filter(([defId]) => edited.depictions[defId] === undefined));
  const depictions = { ...edited.depictions, ...fresh };
  const inputs = await inputsOf(deps, edited.design, edited.definitions, depictions, 'version-edit', { withCovers: true, at });
  const next = canonicalVersionFile({ ...edited, depictions, inputs, findings });
  const issues = errors(versionIntegrityIssues(next));
  if (issues.length > 0) return versionRejected(file.designId, file.rev, issues);
  await writeWithArtwork(store, next, art);
  return { ...ok(next), ...(subs.events.length === 0 ? {} : { events: subs.events }) };
}

/** Replace the working copy with `design`, keeping the one it displaces as a draft. */
async function replaceWorking(
  deps: VersionDeps,
  store: VersionStore,
  id: string,
  design: CableDesign,
  basedOnRev: number | undefined,
  reason: string,
  user: StudioUser,
): Promise<ApiResponse> {
  const live = await withDesignLibrary(deps, design, await deps.loadDb());
  const failures = errors(validateDesign(design, live));
  if (failures.length > 0) {
    return fail(
      422,
      'That version no longer fits the current Library, so it cannot become the working copy.',
      'Nothing was changed. A definition it uses was removed or changed — the problems are listed below.',
      failures,
    );
  }
  const current = await deps.designs.read(id);
  let draft: number | undefined;
  if (current !== undefined && designsDiffer(current, design)) {
    const state = await store.working(id);
    draft = await store.addDraft(id, {
      savedAt: (deps.now ?? (() => new Date().toISOString()))(),
      savedBy: actorName(user) ?? user.name,
      ...(state.basedOnRev === undefined ? {} : { basedOnRev: state.basedOnRev }),
      reason,
      design: current,
    });
  }
  await deps.designs.write(id, design);
  await store.setWorking(id, basedOnRev === undefined ? {} : { basedOnRev });
  return ok({ design: await deps.designs.read(id), ...(draft === undefined ? {} : { keptDraft: draft }), ...await listing(deps, store, id) });
}

/**
 * Everything under `/api/designs/:id/versions`; `undefined` for anything else.
 * `parts` is the decoded path (`['api', 'designs', id, 'versions', …]`).
 */
export async function handleVersionRequest(
  method: string,
  parts: string[],
  body: unknown,
  deps: VersionDeps,
  user: StudioUser,
  headers: VersionRequestHeaders = {},
): Promise<ApiResponse | undefined> {
  const [, head, id, section, first, second, third, ...rest] = parts;
  const ifMatch = headers['if-match'];
  const lockTokens = tokensOf(headers[LOCK_HEADER]);
  if (head !== 'designs' || section !== 'versions' || id === undefined) return undefined;
  if (!isDesignId(id)) return fail(400, `${JSON.stringify(id)} cannot be used as a design id.`);
  const store = deps.versions;
  if (store === undefined) return fail(501, 'This hub does not keep design versions.', 'The working copy still saves as usual.');
  if (!await deps.designs.has(id)) return fail(404, `There is no design called '${id}'.`, 'Pick one from the cable list.');
  if (rest.length > 0) return fail(404, `${parts.join('/')} is not part of the server API.`);

  if (first === undefined) {
    if (method === 'GET') return ok(await listing(deps, store, id));
    if (method === 'POST') {
      // a version captures the stored working copy: the one the person saving it loaded (If-Match, required;
      // `*` for a script or a batch that wrote it in an earlier request)
      const guard = checkIfMatch(ifMatch, contentETag(await deps.designs.read(id)), 'design', id);
      if (guard !== undefined) return guard;
      return await saveVersion(deps, store, id, body, user, [], lockTokens);
    }
    return fail(405, `${method} is not something this address accepts.`, 'It answers GET and POST.');
  }

  if (first === 'drafts') {
    const n = parseNumber(second);
    if (n === undefined || third !== 'restore') return fail(404, `${parts.join('/')} is not part of the server API.`);
    if (method !== 'POST') return fail(405, `${method} is not something this address accepts.`, 'It answers POST.');
    const draft = await store.readDraft(id, n);
    if (draft === undefined) return fail(404, `'${id}' has no kept draft ${n}.`);
    if (objectBody(body).confirm !== n) {
      return fail(400, 'Restoring a draft replaces the working copy and has to be confirmed.', `Nothing was changed. Send { confirm: ${n} }.`);
    }
    const response = await replaceWorking(deps, store, id, { ...draft.design, id }, draft.basedOnRev, `replaced by kept draft ${n}`, user);
    if (response.status < 300) await store.removeDraft(id, n);
    return response.status < 300 ? ok({ ...(response.body as object), drafts: await store.drafts(id) }) : response;
  }

  const rev = parseNumber(first);
  if (rev === undefined) return fail(400, `'${first}' is not a revision number.`, 'Revisions are whole numbers: 0, 1, 2 …');
  const found = await readVersion(store, id, rev);
  if (!found.ok) return found.response;
  const file = found.file;

  if (second === undefined) {
    if (method === 'GET') {
      // not stored: which parts' artwork differs today from the copy this revision keeps
      // (the revision still draws its own copy — this only says the Library moved on)
      const now = (await artwork(store, file)).files;
      const artworkChanged = Object.keys(file.depictions).filter((def) => {
        const kept = file.depictions[def];
        const today = now[def];
        if (kept === undefined || today === undefined) return false;
        if (typeof kept === 'string') return false;
        return JSON.stringify(Object.entries(kept).sort()) !== JSON.stringify(Object.entries(today).sort());
      });
      const tag = versionTag(file);
      return { status: 200, body: { ...file, artworkChanged, versionTag: tag }, headers: { ETag: tag } };
    }
    if (method === 'PUT') return quotesRevision(file, ifMatch) ?? (await tagged(store, file, await editLocked(deps, store, file, body, user, lockTokens)));
    return fail(405, `${method} is not something this address accepts.`, 'It answers GET and PUT.');
  }
  if (third !== undefined) return fail(404, `${parts.join('/')} is not part of the server API.`);
  if (second === 'artwork') {
    if (method !== 'GET') return fail(405, `${method} is not something this address accepts.`, 'It answers GET.');
    return ok(await readVersionArtwork(store, file));
  }
  if (second === 'inputs') {
    if (method !== 'GET') return fail(405, `${method} is not something this address accepts.`, 'It answers GET.');
    const captured = await versionInputs(deps, file);
    const inputs = await inputsStatus(deps, captured, file.definitions);
    // Preview the same acknowledgement list as release, without submitting or approving.
    const library = await withDesignLibrary(deps, file.design, await deps.loadDb());
    const review = {
      versionTag: versionTag(file), changeOrder: await changeControlRequired(deps.docs),
      issues: await releaseProblems(deps, file, library), manufacturing: manufacturingReview(file, library),
    };
    return ok({ rev: file.rev, capturedAt: captured.capturedAt, source: captured.source, inputs, findings: file.findings ?? [], stale: inputs.filter((i) => i.state !== 'same').length, review });
  }
  if (method !== 'POST') return fail(405, `${method} is not something this address accepts.`, 'It answers POST.');
  // an unlock, a re-lock and an unlocked edit act on the revision the person was shown (If-Match: its versionTag)
  if (second === 'unlock') return quotesRevision(file, ifMatch) ?? (await tagged(store, file, await unlock(deps, store, file, body, user)));
  if (second === 'lock') return quotesRevision(file, ifMatch) ?? (await tagged(store, file, await relock(deps, store, file, user)));
  if (second === 'submit' || second === 'approve' || second === 'reject') return await approvalStep(deps, store, file, second, body, user, ifMatch);
  if (second === 'release' || second === 'target') return await releaseStep(deps, store, file, second, body, user, ifMatch);
  if (second === 'branch') {
    if (objectBody(body).confirm !== rev) {
      return fail(400, 'Starting a new version from an old one replaces the working copy and has to be confirmed.', `Nothing was changed. Send { confirm: ${rev} }.`);
    }
    return await replaceWorking(deps, store, id, file.design, rev, `replaced by a new version from Rev ${rev}`, user);
  }
  return fail(404, `${parts.join('/')} is not part of the server API.`);
}
