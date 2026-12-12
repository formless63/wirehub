/**
 * Fit context (`docs/fit-context.md`): what one part has to fit, read from a saved revision of a
 * design, for a CAD system to design the part against; and the binding of a published part to that
 * slot, with its stale flag.
 *
 *   GET  /api/designs/:id/fit-context?target=breakout:<id>|end:<segment>@<a|b>|shell:<instance>[&rev=latest|released|<n>]
 *   GET  /api/designs/:id/fit-bindings            the published parts bound to the design's slots: current, stale or missing
 *   POST /api/designs/:id/fit-bindings/accept     { record: '<kind>/<id>', sha256 }: a person accepts the current context
 *
 * The context is built by `@wirehub/model` (`buildFitContext`) from the revision's design and its
 * frozen definitions; the 3D models it names are the library's model links now. `sha256` is the
 * sha256 of its canonical JSON (`fitContextCanonical`). A part published with `fitContext`
 * (`cad-publish.ts`) keeps the binding on its `cadSource`; it is **stale** when the context of the
 * design's latest saved revision no longer hashes to the one it was made against (or accepted).
 */

import { createHash } from 'node:crypto';

import { isDesignId } from '@wirehub/catalog';
import {
  buildFitContext,
  cadFitDocument,
  type CadFitDocument,
  fitContextCanonical,
  fitContextChanges,
  fitTargetText,
  FitTargetMissing,
  parseFitTarget,
  stableJson,
  type CadFitBinding,
  type CadSource,
  type Db,
  type FitContext,
  type FitContextBody,
  type FitModel,
  type FitModelResolver,
  type FitTarget,
} from '@wirehub/model';

import type { ApiRequest, ApiResponse, WorkbenchDeps } from './api.ts';
import { loadRevision, resolveRevision } from './documents.ts';
import { editLockGate } from './locks/lock-api.ts';
import { LOCAL_FALLBACK } from './me.ts';
import type { ModelLink } from './models/links.ts';
import { runtimeEnv } from './runtime-settings.ts';

export const FIT_CONTEXT_ROUTES = [
  'GET    /api/designs/:id/fit-context',
  'GET    /api/designs/:id/fit-bindings',
  'POST   /api/designs/:id/fit-bindings/accept',
] as const;

/** How many saved revisions a publish looks back through to find the one a part was made against. */
export const MAX_REVISIONS_SEARCHED = 50;

/** The collections a CAD publish writes, where bindings live. */
export const BOUND_COLLECTIONS = ['pcbas', 'mechanicals', 'wires'] as const;
export type BoundCollection = (typeof BOUND_COLLECTIONS)[number];

type Route = (request: ApiRequest, deps: WorkbenchDeps) => Promise<ApiResponse>;

const fail = (status: number, error: string, hint?: string): ApiResponse => ({ status, body: { error, ...(hint === undefined ? {} : { hint }) } });
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const SHA = /^[0-9a-f]{64}$/;

export const isFitPath = (parts: readonly string[]): boolean => parts[0] === 'api' && parts[1] === 'designs' && (parts[3] === 'fit-context' || parts[3] === 'fit-bindings');

/** The hex sha256 of the context's canonical JSON. */
export function fitContextSha(context: Parameters<typeof fitContextCanonical>[0]): string {
  return createHash('sha256').update(fitContextCanonical(context), 'utf8').digest('hex');
}

/** The library's model links as a resolver: each record's model by content, and its exact source file when the hub keeps one. */
function modelResolver(links: Map<string, ModelLink>, db: Db): FitModelResolver {
  return (collection, id) => {
    const link = links.get(`${collection}/${id}`);
    if (link === undefined) return null;
    if (link.parametric !== undefined) return { url: null, asset: link.asset, sha256: null, format: 'parametric', sourceKind: link.sourceKind, parametric: link.parametric };
    const record = (db[collection] ?? []).find((r) => r.id === id) as { cadSource?: CadSource } | undefined;
    const cad = record?.cadSource;
    const published = cad?.modelRole === undefined
      ? cad?.files.find((f) => f.role === 'step') ?? cad?.files.find((f) => f.role === 'stl' || f.role === 'glb')
      : cad.files.find((f) => f.role === cad.modelRole);
    const source: FitModel['source'] =
      cad?.modelRole === undefined && link.original !== undefined
        ? { url: `/api/blobs/${link.original.asset}`, sha256: link.original.asset, format: 'stl' }
        : published !== undefined
          ? { url: `/api/blobs/${published.sha256}`, sha256: published.sha256, format: published.role }
          : undefined;
    // an uploaded model is stored under the sha256 of its bytes; one built from sources (`files`) under their
    // key, and its bytes' sha256 is read from the model cache afterwards (`withBuiltModelHashes`)
    const hashed = link.files === undefined && SHA.test(link.asset);
    return { url: `/api/assets/${link.asset}`, asset: link.asset, sha256: hashed ? link.asset : null, format: 'glb', sourceKind: link.sourceKind, ...(source === undefined ? {} : { source }) };
  };
}

/**
 * Every model of a context the hub builds from source files (a board's GLB from its `.kicad_pcb`):
 * its `sha256` is the sha256 of the bytes the model cache serves for its key. Builds are
 * reproducible, so it is stable; it stays null only while the model is not built yet (the model-cache
 * job has not run on this box), when `url` has no bytes to serve either.
 */
async function withBuiltModelHashes(deps: WorkbenchDeps, body: FitContextBody): Promise<void> {
  const models = [...body.stocks, ...body.housed, ...body.connectors].map((p) => p.model).filter((m): m is FitModel => m !== null && m.sha256 === null && m.format === 'glb');
  const known = new Map<string, string | undefined>();
  for (const model of models) {
    if (!known.has(model.asset)) known.set(model.asset, await deps.modelCache?.sha256?.(model.asset));
    const sha = known.get(model.asset);
    if (sha !== undefined) model.sha256 = sha;
  }
}

/** The fit context of `target` at saved revision `rev`; an answer when the revision cannot be read; throws `FitTargetMissing`. */
interface FitSnapshot {
  context: FitContext;
  cad: () => CadFitDocument;
}

async function snapshotAt(deps: WorkbenchDeps, id: string, target: FitTarget, rev: number): Promise<FitSnapshot | ApiResponse> {
  const loaded = await loadRevision(deps, id, rev);
  if ('status' in loaded) return loaded;
  const hub = (runtimeEnv(deps)['WIREHUB_PUBLIC_URL'] ?? '').trim().replace(/\/+$/, '');
  const links = new Map(((await deps.modelLinks?.list()) ?? []).map((l) => [l.record, l]));
  const body = buildFitContext(loaded.design, loaded.db, target, {
    revision: rev,
    savedAt: loaded.version!.savedAt,
    hub: hub === '' ? null : hub,
    modelOf: modelResolver(links, loaded.db),
  });
  await withBuiltModelHashes(deps, body);
  const context = { ...body, sha256: fitContextSha(body) };
  let document: CadFitDocument | undefined;
  return {
    context,
    cad: () => document ??= cadFitDocument(
      context, loaded.design, loaded.db, loaded.version!.definitions,
      (text) => createHash('sha256').update(text).digest('hex'),
      (record) => links.get(record)?.frame,
    ),
  };
}

export async function fitContextAt(deps: WorkbenchDeps, id: string, target: FitTarget, rev: number): Promise<FitContext | ApiResponse> {
  const snapshot = await snapshotAt(deps, id, target, rev);
  return 'status' in snapshot ? snapshot : snapshot.context;
}

/** The design's latest saved revision, or undefined when it has none. */
async function latestOf(deps: WorkbenchDeps, id: string): Promise<number | undefined> {
  const all = (await deps.versions?.revisions(id)) ?? [];
  return all[all.length - 1];
}

/** `GET /api/designs/:id/fit-context`. */
async function getFitContext(deps: WorkbenchDeps, id: string, query: URLSearchParams): Promise<ApiResponse> {
  const profile = query.get('profile');
  const against = query.get('against');
  if (profile !== null && profile !== 'cad') return fail(400, 'Unknown fit profile. Use profile=cad or omit it for the original response.');
  if (against !== null && (profile !== 'cad' || !SHA.test(against))) return fail(400, 'Use profile=cad and against=<handoff.fitSha256> (64 lowercase hex characters).');
  const targetText = query.get('target');
  const target = parseFitTarget(targetText);
  if (target === undefined) return fail(400, targetText === null ? 'Say which slot: ?target=…' : `'${targetText}' is not a slot of a design.`, 'target is breakout:<breakout id>, end:<segment id>@<a|b> or shell:<mechanical instance id>.');
  if (deps.versions === undefined) return fail(501, 'This hub does not keep saved revisions, and a fit context is read from one.');
  if (!(await deps.designs.has(id))) return fail(404, `There is no design called '${id}'.`, 'Pick one from GET /api/designs.');
  // the latest saved revision unless asked otherwise; never the working copy
  const revText = query.get('rev') ?? 'latest';
  const revHint = 'rev is latest (the default), released or a revision number: a fit context is read from a saved revision, never the working copy.';
  if (!/^(latest|released|\d{1,6})$/.test(revText)) return fail(400, `'${revText}' is not a saved revision.`, revHint);
  const rev = await resolveRevision(deps, id, revText);
  if (typeof rev !== 'number') return { ...rev, body: { ...(rev.body as Record<string, unknown>), hint: revHint } };
  try {
    const snapshot = await snapshotAt(deps, id, target, rev);
    if ('status' in snapshot) return snapshot;
    const document = profile === 'cad' ? snapshot.cad() : undefined;
    if (against !== null && document !== undefined && against !== document.handoff.fitSha256) {
      return { status: 409, body: {
        error: 'The slot has changed. Read the context without against to review it.',
        slot: { id: document.handoff.slot.id, state: 'changed' }, revision: rev, expected: against, current: document.handoff.fitSha256,
      } };
    }
    const context = document ?? snapshot.context;
    return { status: 200, body: context, headers: { ETag: `"${context.sha256}"` } };
  } catch (error) {
    if (error instanceof FitTargetMissing && profile === 'cad') {
      return { status: 404, body: {
        error: error.message, slot: { id: `${id}/${fitTargetText(target)}`, state: error.state }, revision: rev, current: null,
      } };
    }
    if (error instanceof FitTargetMissing) return fail(404, `Rev ${rev} of '${id}' has no slot ${fitTargetText(target)}: ${error.message}.`, 'GET /api/designs/:id lists its breakouts, segments and mechanical parts.');
    throw error;
  }
}

/* ------------------------------------------------------------------ *
 * Binding a published part
 * ------------------------------------------------------------------ */

export type BindingState = 'current' | 'stale' | 'missing';

/** What a publish binds: the binding to keep on the record, and how it stands now. */
export type BindResult = { ok: true; binding: CadFitBinding; state: Exclude<BindingState, 'missing'>; latest: number; note?: string } | { ok: false; reason: string };

/**
 * The binding of a part published with `fitContext: { design, target, sha256, revision? }`: the
 * slot must exist in the design's latest saved revision; a revision whose context hashes to
 * `sha256` is looked up (the latest, the one named, then newest first). The latest's context hashing
 * to it is `current`, whatever revision the part was read from. Not found: bound, and stale.
 */
export async function bindFitContext(deps: WorkbenchDeps, wanted: Pick<CadFitBinding, 'design' | 'target' | 'sha256' | 'revision' | 'profile'>): Promise<BindResult> {
  const target = parseFitTarget(wanted.target)!;
  if (deps.versions === undefined) return { ok: false, reason: 'This hub does not keep saved revisions, so it cannot bind a part to a fit context.' };
  if (!(await deps.designs.has(wanted.design))) return { ok: false, reason: `There is no design called '${wanted.design}' to bind the part to.` };
  const all = await deps.versions.revisions(wanted.design);
  const latest = all[all.length - 1];
  if (latest === undefined) return { ok: false, reason: `'${wanted.design}' has no saved revision, and a fit context is read from one.` };
  // the latest first (the slot must be there), then the revision named, then newest first
  const order = [...new Set([latest, ...(wanted.revision !== undefined && all.includes(wanted.revision) ? [wanted.revision] : []), ...[...all].reverse().slice(0, MAX_REVISIONS_SEARCHED)])];
  // the hash covers the fit facts only, so several revisions can give it: the first in `order` is kept
  let newest: FitSnapshot | undefined;
  for (const rev of order) {
    let snapshot: FitSnapshot | ApiResponse;
    try {
      snapshot = await snapshotAt(deps, wanted.design, target, rev);
    } catch (error) {
      if (!(error instanceof FitTargetMissing)) throw error;
      if (rev === latest) return { ok: false, reason: `Rev ${latest} of '${wanted.design}' has no slot ${wanted.target} (${error.message}).` };
      continue;
    }
    if ('status' in snapshot) {
      if (rev === latest) return { ok: false, reason: 'Cannot read the latest fit context.' };
      continue;
    }
    newest ??= snapshot;
    // CAD readers may send their verified whole-document digest. Persist the stable fit
    // fingerprint so a later save with unchanged requirements still matches.
    const cad = wanted.profile === 'cad' || snapshot.context.sha256 !== wanted.sha256;
    const sha256 = cad ? snapshot.cad().handoff.fitSha256 : snapshot.context.sha256;
    if (sha256 !== wanted.sha256 && snapshot.cad().sha256 !== wanted.sha256) continue;
    const binding: CadFitBinding = { design: wanted.design, target: fitTargetText(target), sha256, revision: rev, ...(cad ? { profile: 'cad' } : {}) };
    const current = cad ? newest.cad().handoff.fitSha256 : newest.context.sha256;
    return current === sha256
      ? { ok: true, binding, state: 'current', latest }
      : { ok: true, binding, state: 'stale', latest, note: `It was made against Rev ${rev} of ${wanted.design}; what it fits has changed since (Rev ${latest}): GET /api/designs/${wanted.design}/fit-bindings says what.` };
  }
  return {
    ok: true,
    binding: { design: wanted.design, target: fitTargetText(target), sha256: wanted.sha256, ...(wanted.profile === 'cad' ? { profile: 'cad' } : {}) },
    state: 'stale',
    latest,
    note: `No saved revision of ${wanted.design} gives that fit context now: the part is bound and shown as stale until it is republished or accepted.`,
  };
}

export interface BindingStatus {
  record: { kind: BoundCollection; id: string; label: string; url: string };
  target: string;
  state: BindingState;
  profile?: 'cad';
  /** the context the part counts as made for: the accepted one, else the one it was made against */
  sha256: string;
  /** the context of the latest saved revision now; null when that revision has no such slot */
  current: string | null;
  /** the latest saved revision */
  revision: number | null;
  /** the revision the part was made against (or accepted at), when known */
  madeAgainst: number | null;
  /** stale: the hashed sections that changed since (`stocks`, `connectors` …), when the hub can still rebuild the old context */
  changed?: string[];
  accepted?: CadFitBinding['accepted'];
  cadSource: { system: string; project: string; item: string; revision: string; revisionLabel?: string };
}

const URL_KIND: Readonly<Record<BoundCollection, string>> = { pcbas: 'boards', mechanicals: 'hardware', wires: 'wires' };

/** The parts bound to `design`'s slots, each with its state against the design's latest saved revision. */
export async function fitBindings(deps: WorkbenchDeps, design: string): Promise<{ revision: number | null; bindings: BindingStatus[] }> {
  const db = await deps.loadDb();
  const latest = await latestOf(deps, design);
  const contexts = new Map<string, Promise<FitSnapshot | null>>();
  const at = (target: string, rev: number): Promise<FitSnapshot | null> => {
    const key = `${rev} ${target}`;
    let found = contexts.get(key);
    if (found === undefined) {
      found = snapshotAt(deps, design, parseFitTarget(target)!, rev).then(
        (c) => ('status' in c ? null : c),
        (error: unknown) => {
          if (error instanceof FitTargetMissing) return null;
          throw error;
        },
      );
      contexts.set(key, found);
    }
    return found;
  };
  const bindings: BindingStatus[] = [];
  for (const kind of BOUND_COLLECTIONS) {
    for (const record of (db[kind] ?? []) as { id: string; label: string; cadSource?: CadSource }[]) {
      const binding = record.cadSource?.fitContext;
      if (binding === undefined || binding.design !== design || parseFitTarget(binding.target) === undefined) continue;
      const sha256 = binding.accepted?.sha256 ?? binding.sha256;
      const madeAgainst = binding.accepted === undefined ? (binding.revision ?? null) : (binding.accepted.revision ?? null);
      const now = latest === undefined ? null : await at(binding.target, latest);
      const hash = (s: FitSnapshot) => binding.profile === 'cad' ? s.cad().handoff.fitSha256 : s.context.sha256;
      const state: BindingState = now === null ? 'missing' : hash(now) === sha256 ? 'current' : 'stale';
      let changed: string[] | undefined;
      if (state === 'stale' && now !== null && madeAgainst !== null) {
        const then = await at(binding.target, madeAgainst);
        if (then !== null && hash(then) === sha256) {
          changed = fitContextChanges(then.context, now.context);
          if (binding.profile === 'cad') {
            for (const section of ['interfaces', 'requirements'] as const) {
              if (stableJson(then.cad().handoff[section]) !== stableJson(now.cad().handoff[section])) changed.push(section);
            }
          }
        }
      }
      const cad = record.cadSource!;
      bindings.push({
        record: { kind, id: record.id, label: record.label, url: `/library/${URL_KIND[kind]}/${record.id}` },
        target: binding.target,
        state,
        sha256,
        ...(binding.profile === 'cad' ? { profile: 'cad' } : {}),
        current: now === null ? null : hash(now),
        revision: latest ?? null,
        madeAgainst,
        ...(changed === undefined ? {} : { changed }),
        ...(binding.accepted === undefined ? {} : { accepted: binding.accepted }),
        cadSource: { system: cad.system, project: cad.project, item: cad.item, revision: cad.revision, ...(cad.revisionLabel === undefined ? {} : { revisionLabel: cad.revisionLabel }) },
      });
    }
  }
  bindings.sort((a, b) => (a.target < b.target ? -1 : a.target > b.target ? 1 : a.record.id < b.record.id ? -1 : 1));
  return { revision: latest ?? null, bindings };
}

/** `POST /api/designs/:id/fit-bindings/accept` `{ record: 'mechanicals/<id>', sha256 }`: the part fits the current context as it is. */
async function acceptBinding(request: ApiRequest, deps: WorkbenchDeps, design: string, route: Route): Promise<ApiResponse> {
  const body = request.body;
  const usage = "Send { record: '<pcbas|mechanicals|wires>/<id>', sha256: '<the current context's sha256>' }.";
  if (!isObject(body) || typeof body['record'] !== 'string' || typeof body['sha256'] !== 'string' || !SHA.test(body['sha256'])) return fail(400, 'Say which part and which context it is accepted for.', usage);
  const [kind, id, extra] = body['record'].split('/');
  if (!(BOUND_COLLECTIONS as readonly (string | undefined)[]).includes(kind) || id === undefined || id === '' || extra !== undefined) return fail(400, `'${body['record']}' is not a part.`, usage);
  const listed = (await fitBindings(deps, design)).bindings.find((b) => b.record.kind === kind && b.record.id === id);
  if (listed === undefined) return fail(404, `${kind}/${id} is not bound to a slot of '${design}'.`, 'GET /api/designs/:id/fit-bindings lists the bound parts.');
  if (listed.state === 'missing') return fail(409, `The slot ${listed.target} is not in the latest saved revision of '${design}'.`, 'Bind a part to a slot the design has (publish it again).');
  if (listed.current !== body['sha256']) return fail(409, `The context of ${listed.target} is now ${listed.current}, not ${body['sha256']}.`, 'Read it again (GET …/fit-context) and accept what you looked at.');
  if (listed.state === 'current') return { status: 200, body: { accepted: false, binding: listed } };
  const user = request.user ?? deps.localUser ?? LOCAL_FALLBACK;
  const path = `/api/definitions/${kind}/${id}`;
  const held = await editLockGate({ method: 'PUT', path, user, ...(request.headers?.['x-edit-lock'] === undefined ? {} : { lockHeader: request.headers['x-edit-lock'] }) }, { ...(deps.locks === undefined ? {} : { locks: deps.locks }), ...(deps.lockClock === undefined ? {} : { clock: deps.lockClock }) });
  if (held !== undefined) return held;
  const as = request.user === undefined ? {} : { user: request.user };
  const current = await route({ method: 'GET', path, ...as }, deps);
  const etag = current.headers?.['ETag'];
  if (current.status >= 400 || etag === undefined) return current;
  const record = current.body as { cadSource: CadSource };
  const fitContext: CadFitBinding = { ...record.cadSource.fitContext!, accepted: { sha256: body['sha256'], ...(listed.revision === null ? {} : { revision: listed.revision }), by: user.name, at: (deps.now?.() ?? new Date().toISOString()) } };
  const saved = await route({ method: 'PUT', path, headers: { 'if-match': etag }, body: { ...record, cadSource: { ...record.cadSource, fitContext } }, ...as }, deps);
  if (saved.status >= 400) return saved;
  return { status: 200, body: { accepted: true, binding: { ...listed, state: 'current', sha256: body['sha256'], madeAgainst: listed.revision, accepted: fitContext.accepted } } };
}

/** The fit routes under `/api/designs/:id/`. */
export async function handleFitRequest(request: ApiRequest, parts: readonly string[], deps: WorkbenchDeps, route: Route): Promise<ApiResponse> {
  const method = request.method.toUpperCase();
  const id = parts[2] ?? '';
  if (!isDesignId(id)) return fail(400, `${JSON.stringify(id)} cannot be used as a design id.`);
  const query = new URLSearchParams(request.path.split('?')[1] ?? '');
  if (parts[3] === 'fit-context' && parts.length === 4) return method === 'GET' ? getFitContext(deps, id, query) : fail(405, `${method} is not something this address accepts.`, 'It answers GET.');
  if (parts[3] === 'fit-bindings' && parts.length === 4) {
    if (method !== 'GET') return fail(405, `${method} is not something this address accepts.`, 'It answers GET.');
    if (!(await deps.designs.has(id))) return fail(404, `There is no design called '${id}'.`, 'Pick one from GET /api/designs.');
    return { status: 200, body: { design: id, ...(await fitBindings(deps, id)) } };
  }
  if (parts[3] === 'fit-bindings' && parts[4] === 'accept' && parts.length === 5) {
    if (method !== 'POST') return fail(405, `${method} is not something this address accepts.`, 'It answers POST.');
    if (!(await deps.designs.has(id))) return fail(404, `There is no design called '${id}'.`, 'Pick one from GET /api/designs.');
    return acceptBinding(request, deps, id, route);
  }
  return fail(404, `${request.path.split('?')[0]} is not part of the server API.`, `Try one of: ${FIT_CONTEXT_ROUTES.join('; ')}.`);
}
