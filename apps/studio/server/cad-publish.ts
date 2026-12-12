/**
 * CAD publish (`docs/cad-publish.md`): an external CAD system sends the
 * manifest of a saved, reviewed revision and the hub creates or updates the
 * library records it names, with their files, in one request.
 *
 *   POST /api/imports/cad[?dryRun=1]
 *        { schema: 'wirehub.cad-publish/1', source: { system, project, revision, … },
 *          items: [{ key, kind, label, files: [{ role, name, sha256, bytes, data? }] }] }
 *
 * - `(source.system, source.project, item.key)` names one record; the record
 *   keeps it as `cadSource` (with the revision and every file's hash). The same
 *   revision again is `unchanged`; a new one updates the record through the
 *   paths a person's update takes (a board through its importer's "update from
 *   a new file", a part through the definition save) and re-links its model.
 * - Files travel in the request as base64 (`data`), each checked against its
 *   `sha256` and `bytes`; a file the hub already holds (its asset library, by
 *   hash) may be sent without `data`. Every file is kept in the asset library.
 * - Each item is its own change set: a refused item writes nothing and the
 *   others still go in. Nothing is released, deleted or bought: every new
 *   definition starts in Draft and no revision is saved.
 * - A `wire` item carries the stock's definition (`stock`); a `mold` item may
 *   carry its `mold` block (body, pair, material, shot mass, exits).
 * - Any item may name the fit context it was made against (`fitContext`,
 *   `fit-context.ts`): the record keeps the binding to that design's slot, and
 *   the slot shows it stale when the context changes. The design is not edited.
 */

import { createHash } from 'node:crypto';

import {
  electricalPaths,
  moldProblems,
  normaliseMold,
  parseFitTarget,
  placesRecord,
  type CadFitBinding,
  type CadSource,
  type Db,
  type DrawingArtData,
  type MechanicalDefinition,
  type MechanicalKind,
  type MoldSpec,
  type PcbaDefinition,
  type WireDefinition,
} from '@wirehub/model';

import { drawingArtProblems, type ProfileArt } from '@wirehub/docs';

import type { ApiRequest, ApiResponse, WorkbenchDeps } from './api.ts';
import type { AssetMime } from './assets.ts';
import { CAD_PUBLISH_PATH, isCadPublishPath } from './auth/imports-grant.ts';
import { isDryRun } from './batch.ts';
import { geometryProblem } from './cad-geometry.ts';
import { cadDigest, cadIntent, receiptPath, receiptRef, type CadIntent } from './cad-receipt.ts';
import { commitUnit, publishCatalog } from './catalog-commit.ts';
import { readAllDesigns } from './designs.ts';
import { readOwnArt, writeOwnArt } from './drawing-art-store.ts';
import { bindFitContext, type BindResult } from './fit-context.ts';
import { editLockGate } from './locks/lock-api.ts';
import { LOCAL_FALLBACK, type StudioUser } from './me.ts';
import { handleModelRequest, modelDepsOf } from './models/api.ts';
import { proposalOf, stageImportExtras, ImportExtrasRefused } from './module-io.ts';
import { UnitOfWork } from './storage/unit-of-work.ts';
import { withWriteLock } from './storage/write-lock.ts';

export const CAD_PUBLISH_SCHEMA = 'wirehub.cad-publish/1';
export const CAD_PUBLISH_ROUTES = ['POST   /api/imports/cad', 'GET    /api/imports/cad/receipts/:id'] as const;
export { isCadPublishPath };

export const CAD_KINDS = ['pcba', 'shell', 'mechanical', 'mold', 'wire'] as const;
export type CadKind = (typeof CAD_KINDS)[number];
/** the item kind and block a publish written before the shop spelled it mold sends: read as `mold` */
const OLD_MOLD = 'mould';

/** The roles each kind takes, and the MIME type a role's bytes are kept under. */
const ROLE_MIME: Readonly<Record<string, AssetMime>> = {
  kicad_pcb: 'application/octet-stream',
  kicad_sch: 'application/octet-stream',
  kicad_pro: 'application/octet-stream',
  gerbers: 'application/zip',
  step: 'model/step',
  stl: 'model/stl',
  glb: 'model/gltf-binary',
  '3mf': 'model/3mf',
  drawing: 'application/pdf',
  datasheet: 'application/pdf',
};
/** roles whose file is a PDF kept as one of the record's documents (`vendorDocs`) */
const DOCUMENT_ROLES = ['drawing', 'datasheet'] as const;
const KIND_ROLES: Readonly<Record<CadKind, readonly string[]>> = {
  pcba: ['kicad_pcb', 'kicad_sch', 'kicad_pro', 'gerbers', 'step', 'drawing'],
  shell: ['step', 'stl', 'glb', '3mf', 'drawing'],
  mechanical: ['step', 'stl', 'glb', '3mf', 'drawing'],
  mold: ['step', 'stl', 'glb', '3mf', 'drawing'],
  wire: ['step', 'glb', 'drawing', 'datasheet'],
};
/** the model a part is shown with, best first */
const MODEL_ROLES = ['step', 'stl', 'glb'] as const;
const MECHANICAL_KIND_OF: Readonly<Record<Exclude<CadKind, 'pcba' | 'wire'>, MechanicalKind>> = { shell: 'shell', mechanical: 'other', mold: 'other' };
/** the fields of a wire stock a `wire` item's `stock` carries (the rest of the record is the hub's) */
export const STOCK_FIELDS = ['structure', 'odMm', 'profile', 'layOrder', 'layPitch', 'bendRadius', 'bonded', 'colourCode', 'jacketMarking', 'massPerLength'] as const;
type StockFields = Pick<WireDefinition, (typeof STOCK_FIELDS)[number]>;
const MECHANICAL_CHOICES: readonly MechanicalKind[] = ['other', 'boot', 'fastener', 'shell'];

export const MAX_ITEMS = 50;
const MAX_FILES = 20;
/** a side view's JSON: a projected part is a few kB, a dense one tens */
const MAX_PROFILE_BYTES = 128 * 1024;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;
const RECORD_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SHA = /^[0-9a-f]{64}$/;

export interface ManifestFile {
  role: string;
  name: string;
  sha256: string;
  bytes: number;
  /** the file, base64; absent when the hub already holds these bytes */
  data?: string;
}

export interface ManifestItem {
  key: string;
  kind: CadKind;
  variant?: string;
  expected?: string;
  modelRole?: 'step' | 'stl' | 'glb';
  profileModelSha256?: string;
  /** the kind as the publish spelled it, when that was the old `mould`: the answer names it so */
  sentKind?: typeof OLD_MOLD;
  label: string;
  partNumber?: string;
  /** the part's own revision, as printed (a board's title block otherwise) */
  revision?: string;
  /** for `mechanical`: other (default), boot, fastener or shell */
  mechanicalKind?: MechanicalKind;
  /** the record id to create under (else one is made from the label) */
  id?: string;
  /** with `id`: take over that existing record, which was not published from CAD before */
  adopt?: boolean;
  /** for `wire`: the stock's definition */
  stock?: StockFields;
  /** for `mold`: which body it is, its pair, material and exits (`MoldSpec`) */
  mold?: MoldSpec;
  /** for `mold`: the shot mass, grams (the record's `mass`) */
  shotMassG?: number;
  /** the fit context the part was made against: a slot of a design, by the context's sha256 */
  fitContext?: { profile?: 'cad'; design: string; target: string; sha256: string; revision?: number };
  /** for `shell`, `mechanical` and `mold`: its side view at true scale (`ProfileArt` without `src`), kept as the hub's drawing art */
  profile?: Omit<ProfileArt, 'src'>;
  files: ManifestFile[];
}

export interface Manifest {
  schema: string;
  guarded?: boolean;
  source: { sequence?: number; system: string; project: string; revision: string; revisionLabel?: string; url?: string; reviewedBy?: string };
  items: ManifestItem[];
}

export type CadAction = 'created' | 'updated' | 'unchanged' | 'refused';

export interface CadItemResult {
  key: string;
  kind: string;
  action: CadAction;
  record?: { kind: Collection; id: string; url: string };
  reason?: string;
  /** files the hub needs sent with `data` (by sha256): it does not hold them */
  needs?: string[];
  /** a board update: the terminals it adds, removes and renames, and the designs that place the board */
  impact?: { terminalsAdded: string[]; terminalsRemoved: string[]; designs: string[] };
  /** with `fitContext`: the slot the record is bound to and how it stands against the design's latest saved revision */
  binding?: { design: string; target: string; state: 'current' | 'stale'; revision?: number };
  notes?: string[];
  source?: CadIntent['source'];
  expected?: string;
  previous?: { revision: string; sequence?: number; receipt?: string };
  changes?: string[];
  workingChanged?: boolean;
  receipt?: ReturnType<typeof receiptRef>;
}

const fail = (status: number, error: string, hint?: string): ApiResponse => ({ status, body: { error, ...(hint === undefined ? {} : { hint }) } });
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max = 200): v is string => typeof v === 'string' && v.trim() !== '' && v.length <= max && !/[\u0000-\u001f]/.test(v);
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function envelopeOf(body: unknown): { ok: true; manifest: Manifest; items: unknown[] } | { ok: false; error: string } {
  const no = (error: string): { ok: false; error: string } => ({ ok: false, error });
  if (!isObject(body)) return no('Send the publish manifest as a JSON object.');
  if (body['schema'] !== CAD_PUBLISH_SCHEMA) return no(`schema must be '${CAD_PUBLISH_SCHEMA}'.`);
  const source = body['source'];
  if (!isObject(source)) return no('source is { system, project, revision, revisionLabel?, url?, reviewedBy? }.');
  for (const field of ['system', 'project'] as const) if (typeof source[field] !== 'string' || !NAME.test(source[field] as string)) return no(`source.${field} is a short name: letters, digits and . _ : - (at most 100).`);
  if (!text(source['revision'])) return no('source.revision is the saved revision\'s id in the source system.');
  for (const field of ['revisionLabel', 'reviewedBy'] as const) if (source[field] !== undefined && !text(source[field])) return no(`source.${field} is text.`);
  if (source['url'] !== undefined && !(typeof source['url'] === 'string' && /^https?:\/\/[^\s]+$/.test(source['url']) && source['url'].length <= 2000)) return no('source.url is an http(s) link.');
  if (body['guarded'] !== undefined && typeof body['guarded'] !== 'boolean') return no('guarded must be a boolean.');
  if (source['sequence'] !== undefined && !(Number.isSafeInteger(source['sequence']) && (source['sequence'] as number) >= 0)) return no('source.sequence must be a nonnegative integer.');
  const items = body['items'];
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_ITEMS) return no(`items lists 1 to ${MAX_ITEMS} items.`);
  const s = source as Record<string, string | undefined>;
  return {
    ok: true, items,
    manifest: {
      schema: CAD_PUBLISH_SCHEMA,
      ...(body['guarded'] === true ? { guarded: true } : {}),
      source: { ...(source['sequence'] === undefined ? {} : { sequence: source['sequence'] as number }), system: s['system']!, project: s['project']!, revision: s['revision']!.trim(), ...(s['revisionLabel'] === undefined ? {} : { revisionLabel: s['revisionLabel'].trim() }), ...(s['url'] === undefined ? {} : { url: s['url'] }), ...(s['reviewedBy'] === undefined ? {} : { reviewedBy: s['reviewedBy'].trim() }) },
      items: [],
    },
  };
}

/** The manifest, or the sentence that says what is wrong with it. */
export function readManifest(body: unknown, checkPairs = true): { ok: true; manifest: Manifest } | { ok: false; error: string } {
  const envelope = envelopeOf(body);
  if (!envelope.ok) return envelope;
  const { items, manifest } = envelope;
  const no = (error: string): { ok: false; error: string } => ({ ok: false, error });
  const keys = new Set<string>();
  const out: ManifestItem[] = [];
  for (const [i, sent] of items.entries()) {
    const at = `items[${i}]`;
    if (!isObject(sent)) return no(`${at} is an object.`);
    // a publish made before the shop spelled it mold: kind mould reads as mold
    const raw: Record<string, unknown> = sent['kind'] === OLD_MOLD ? { ...sent, kind: 'mold', sentKind: OLD_MOLD } : sent;
    if (typeof raw['key'] !== 'string' || !NAME.test(raw['key'])) return no(`${at}.key is a short stable name within the project.`);
    if (keys.has(raw['key'])) return no(`${at}.key '${raw['key']}' is listed twice.`);
    keys.add(raw['key']);
    if (!(CAD_KINDS as readonly unknown[]).includes(raw['kind'])) return no(`${at}.kind is one of ${CAD_KINDS.join(', ')}.`);
    if ((manifest.guarded === true || raw['variant'] !== undefined) && !(typeof raw['variant'] === 'string' && NAME.test(raw['variant']))) return no(`${at}.variant must name one saved variant. Choose one before publishing.`);
    if (raw['expected'] !== undefined && !(typeof raw['expected'] === 'string' && SHA.test(raw['expected']))) return no(`${at}.expected must be the token from the dry run.`);
    if (raw['modelRole'] !== undefined && !(MODEL_ROLES as readonly unknown[]).includes(raw['modelRole'])) return no(`${at}.modelRole must be step, stl or glb.`);
    if (raw['profileModelSha256'] !== undefined && (raw['profile'] === undefined || typeof raw['profileModelSha256'] !== 'string' || !SHA.test(raw['profileModelSha256']))) return no(`${at}.profileModelSha256 needs a profile and its model's SHA-256.`);
    if (!text(raw['label'])) return no(`${at}.label is the part's name.`);
    for (const field of ['partNumber', 'revision'] as const) if (raw[field] !== undefined && !text(raw[field], 80)) return no(`${at}.${field} is text.`);
    if (raw['mechanicalKind'] !== undefined && (raw['kind'] !== 'mechanical' || !(MECHANICAL_CHOICES as readonly unknown[]).includes(raw['mechanicalKind']))) return no(`${at}.mechanicalKind goes with kind mechanical: ${MECHANICAL_CHOICES.join(', ')}.`);
    if (raw['id'] !== undefined && (typeof raw['id'] !== 'string' || !RECORD_ID.test(raw['id']) || raw['id'].length > 80)) return no(`${at}.id is a record id: lowercase words joined by hyphens.`);
    if (raw['adopt'] !== undefined && (typeof raw['adopt'] !== 'boolean' || (raw['adopt'] && raw['id'] === undefined))) return no(`${at}.adopt is true or false, and needs id.`);
    const extra = readItemExtras(raw, at);
    if (typeof extra === 'string') return no(extra);
    const files = raw['files'];
    if (!Array.isArray(files) || files.length > MAX_FILES) return no(`${at}.files lists at most ${MAX_FILES} files.`);
    const list: ManifestFile[] = [];
    for (const [j, f] of files.entries()) {
      const fat = `${at}.files[${j}]`;
      if (!isObject(f)) return no(`${fat} is { role, name, sha256, bytes, data? }.`);
      if (typeof f['role'] !== 'string' || ROLE_MIME[f['role']] === undefined) return no(`${fat}.role is one of ${Object.keys(ROLE_MIME).join(', ')}.`);
      if (!text(f['name']) || /[\\/]/.test(f['name'] as string)) return no(`${fat}.name is the file's name (no folders).`);
      if (typeof f['sha256'] !== 'string' || !SHA.test(f['sha256'])) return no(`${fat}.sha256 is 64 lowercase hex digits.`);
      if (!Number.isSafeInteger(f['bytes']) || (f['bytes'] as number) < 0) return no(`${fat}.bytes is the file's size.`);
      if (f['data'] !== undefined && (typeof f['data'] !== 'string' || !/^[A-Za-z0-9+/\s]*={0,2}\s*$/.test(f['data']))) return no(`${fat}.data is the file, base64.`);
      list.push({ role: f['role'], name: (f['name'] as string).trim(), sha256: f['sha256'], bytes: f['bytes'] as number, ...(f['data'] === undefined ? {} : { data: f['data'] as string }) });
    }
    out.push({
      key: raw['key'],
      ...(raw['variant'] === undefined ? {} : { variant: raw['variant'] as string }),
      ...(raw['expected'] === undefined ? {} : { expected: raw['expected'] as string }),
      ...(raw['modelRole'] === undefined ? {} : { modelRole: raw['modelRole'] as (typeof MODEL_ROLES)[number] }),
      ...(raw['profileModelSha256'] === undefined ? {} : { profileModelSha256: raw['profileModelSha256'] as string }),
      kind: raw['kind'] as CadKind,
      ...(sent['kind'] === OLD_MOLD ? { sentKind: OLD_MOLD } : {}),
      label: (raw['label'] as string).trim(),
      ...(raw['partNumber'] === undefined ? {} : { partNumber: (raw['partNumber'] as string).trim() }),
      ...(raw['revision'] === undefined ? {} : { revision: (raw['revision'] as string).trim() }),
      ...(raw['mechanicalKind'] === undefined ? {} : { mechanicalKind: raw['mechanicalKind'] as MechanicalKind }),
      ...(raw['id'] === undefined ? {} : { id: raw['id'] as string }),
      ...(raw['adopt'] === true ? { adopt: true } : {}),
      ...extra,
      files: list,
    });
  }
  // a mold's pair is another mold item of this publish, by its key: resolved to that record's id when published
  if (checkPairs) for (const [i, item] of out.entries()) {
    const pair = item.mold?.pairWith;
    if (pair === undefined) continue;
    const other = out.find((o) => o.key === pair);
    if (other === undefined) return no(`items[${i}].mold.pairWith '${pair}' is not an item of this publish: send the paired mold in the same publish.`);
    if (other.kind !== 'mold') return no(`items[${i}].mold.pairWith '${pair}' is a ${other.kind}, not a mold.`);
  }
  manifest.items = out;
  return { ok: true, manifest };
}

/** A `wire`'s stock, a `mold`'s block and shot mass, any item's fit context; or what is wrong with them. */
function readItemExtras(raw: Record<string, unknown>, at: string): Pick<ManifestItem, 'stock' | 'mold' | 'shotMassG' | 'fitContext' | 'profile'> | string {
  const out: Pick<ManifestItem, 'stock' | 'mold' | 'shotMassG' | 'fitContext' | 'profile'> = {};
  const profile = raw['profile'];
  if (profile !== undefined) {
    if (raw['kind'] === 'wire' || raw['kind'] === 'pcba') return `${at}.profile goes with kind shell, mechanical or mold.`;
    const problems = isObject(profile) ? drawingArtProblems({ profiles: { [String(raw['key'])]: { ...profile, src: 'publish' } } }) : ['it is not an object'];
    if (JSON.stringify(profile).length > MAX_PROFILE_BYTES) problems.push(`it is larger than ${MAX_PROFILE_BYTES / 1024} KiB`);
    if (problems.length > 0) return `${at}.profile is a side view { label, units: "mm", box, fills, edges, exit, mating?, legs? }: ${problems[0]}.`;
    const { src: _src, ...kept } = profile as Record<string, unknown>;
    out.profile = structuredClone(kept) as unknown as Omit<ProfileArt, 'src'>;
  }
  const stock = raw['stock'];
  if (raw['kind'] === 'wire') {
    if (!isObject(stock) || !isObject(stock['structure'])) return `${at}.stock is the stock's definition: { structure, odMm?, profile?, layOrder?, layPitch?, bendRadius?, bonded?, colourCode?, jacketMarking?, massPerLength? }.`;
    // the twist pitch is `layPitch`: `layOrder` is where the cores sit, so a bare `lay` would be read as either
    if (stock['lay'] !== undefined) return `${at}.stock.lay is sent as layPitch: { lengthMm, hand: right | left, src } (layOrder stays the arrangement).`;
    const stray = Object.keys(stock).find((k) => !(STOCK_FIELDS as readonly string[]).includes(k));
    if (stray !== undefined) return `${at}.stock.${stray} is not a stock field a CAD publish sets (${STOCK_FIELDS.join(', ')}).`;
    out.stock = structuredClone(stock) as unknown as StockFields;
  } else if (stock !== undefined) return `${at}.stock goes with kind wire.`;
  if (raw['mold'] !== undefined && raw[OLD_MOLD] !== undefined) return `${at} sends its mold block once, as mold.`;
  const mold = raw['mold'] ?? raw[OLD_MOLD];
  if (mold !== undefined) {
    if (raw['kind'] !== 'mold') return `${at}.mold goes with kind mold.`;
    const { shotMassG, ...sentBlock } = isObject(mold) ? mold : { shotMassG: undefined };
    // exit directions are stored as unit vectors; a zero or non-finite one is refused
    const block = normaliseMold(sentBlock) as Record<string, unknown>;
    const problems = moldProblems(block, { pairWith: 'key' });
    if (problems.length > 0) return `${at}.${problems[0]}.`;
    if (block['pairWith'] !== undefined && block['pairWith'] === raw['key']) return `${at}.mold.pairWith names the item itself.`;
    if (shotMassG !== undefined && !(typeof shotMassG === 'number' && Number.isFinite(shotMassG) && shotMassG > 0)) return `${at}.mold.shotMassG is the shot mass in grams.`;
    out.mold = structuredClone(block) as unknown as MoldSpec;
    if (shotMassG !== undefined) out.shotMassG = shotMassG as number;
  }
  const fit = raw['fitContext'];
  if (fit !== undefined) {
    const usage = `${at}.fitContext is { design, target, sha256, revision? }: the design id, its slot (breakout:<id>, end:<segment>@<a|b> or shell:<instance>) and the fit context's sha256.`;
    if (!isObject(fit) || typeof fit['design'] !== 'string' || !RECORD_ID.test(fit['design']) || parseFitTarget(fit['target']) === undefined || typeof fit['sha256'] !== 'string' || !SHA.test(fit['sha256'])) return usage;
    if (fit['revision'] !== undefined && !(Number.isSafeInteger(fit['revision']) && (fit['revision'] as number) >= 0)) return usage;
    if (fit['profile'] !== undefined && fit['profile'] !== 'cad') return usage;
    out.fitContext = { ...(fit['profile'] === 'cad' ? { profile: 'cad' } : {}), design: fit['design'], target: fit['target'] as string, sha256: fit['sha256'], ...(fit['revision'] === undefined ? {} : { revision: fit['revision'] as number }) };
  }
  return out;
}

type Collection = 'pcbas' | 'mechanicals' | 'wires';
type AnyRecord = (PcbaDefinition | MechanicalDefinition | WireDefinition) & { cadSource?: CadSource };
const collectionOf = (kind: CadKind): Collection => (kind === 'pcba' ? 'pcbas' : kind === 'wire' ? 'wires' : 'mechanicals');
const URL_KIND: Readonly<Record<Collection, string>> = { pcbas: 'boards', mechanicals: 'hardware', wires: 'wires' };
const recordRef = (collection: Collection, id: string): NonNullable<CadItemResult['record']> => ({ kind: collection, id, url: `/library/${URL_KIND[collection]}/${id}` });

const sameIdentity = (cad: CadSource | undefined, m: Manifest, key: string): boolean => cad !== undefined && cad.system === m.source.system && cad.project === m.source.project && cad.item === key;
const fileKey = (files: readonly { role: string; sha256: string }[]): string => files.map((f) => `${f.role}:${f.sha256}`).sort().join('|');

/** The record `(system, project, key)` names, in any collection. */
function findPublished(db: Db, m: Manifest, key: string): { collection: Collection; record: AnyRecord } | undefined {
  for (const collection of ['pcbas', 'mechanicals', 'wires'] as const) {
    const record = ((db[collection] ?? []) as AnyRecord[]).find((r) => sameIdentity(r.cadSource, m, key));
    if (record !== undefined) return { collection, record };
  }
  return undefined;
}

/** A free record id from `base`, against the library and any ids `reserved` for other items of the publish. */
function freeId(db: Db, base: string, reserved: ReadonlySet<string> = new Set()): string {
  const taken = new Set([...db.pcbas, ...(db.mechanicals ?? []), ...db.connectors, ...db.components, ...db.wires].map((r) => r.id).concat([...reserved]));
  const stem = (base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 72) || 'part').replace(/-+$/, '');
  if (!taken.has(stem)) return stem;
  for (let n = 2; ; n += 1) if (!taken.has(`${stem}-${n}`)) return `${stem}-${n}`;
}

const errorOf = (answer: ApiResponse): string => {
  const body = answer.body as { error?: unknown; issues?: { message?: unknown }[] } | null;
  const issue = body?.issues?.[0]?.message;
  return `${typeof body?.error === 'string' ? body.error : `Refused (${answer.status}).`}${typeof issue === 'string' ? ` ${issue}` : ''}`;
};

/**
 * The record id each item of a publish writes to, worked out before any is written, so a mold's
 * `pairWith` (an item key) can be stored as the paired record's id: the record already published
 * under the key, the `id` sent, or a free id from the label (none taken twice in one publish).
 */
function planTargets(db: Db, m: Manifest): Map<string, string> {
  const out = new Map<string, string>();
  // Explicit ids keep their place even when an earlier label would generate the same id.
  const reserved = new Set(m.items.flatMap((item) => item.id === undefined ? [] : [item.id]));
  for (const item of m.items) {
    const published = findPublished(db, m, item.key);
    const id = published?.record.id ?? item.id ?? freeId(db, item.label, reserved);
    reserved.add(id);
    out.set(item.key, id);
  }
  return out;
}

/** A step of an item that refuses it: nothing of the item is written. */
class ItemRefused extends Error {}

/**
 * Legacy manifests keep the all-or-nothing structural validation. Guarded manifests validate each
 * selection separately, retaining its position so refused items never shift a receipt onto a sibling.
 */
function selections(body: unknown): { manifest: Manifest; rows: (ManifestItem | CadItemResult)[] } | { error: string } {
  if (!isObject(body) || body['guarded'] !== true) {
    const read = readManifest(body);
    return read.ok ? { manifest: read.manifest, rows: read.manifest.items } : { error: read.error };
  }
  const envelope = envelopeOf(body);
  if (!envelope.ok) return { error: envelope.error };
  const { manifest, items } = envelope;
  const rows = items.map((raw, i): ManifestItem | CadItemResult => {
    const key = isObject(raw) && typeof raw['key'] === 'string' ? raw['key'] : `items[${i}]`;
    const kind = isObject(raw) && typeof raw['kind'] === 'string' ? raw['kind'] : 'unknown';
    const refuse = (reason: string): CadItemResult => ({ key, kind, action: 'refused', reason });
    if (items.some((r, j) => i !== j && isObject(r) && r['key'] === key)) return refuse('Duplicate item key. Choose one variant per key or give each variant its own key.');
    const parsed = readManifest({ ...body, items: [raw] }, false);
    if (!parsed.ok) return refuse(parsed.error.replace('items[0]', `items[${i}]`));
    const item = parsed.manifest.items[0]!;
    if (item.id !== undefined && items.some((r, j) => i !== j && isObject(r) && r['id'] === item.id)) return refuse('Two items target this record. Give each a distinct id.');
    return item;
  });
  manifest.items = rows.filter((row): row is ManifestItem => !('action' in row));
  return { manifest, rows };
}

/** `POST /api/imports/cad`. */
export async function handleCadPublish(request: ApiRequest, deps: WorkbenchDeps, route: (request: ApiRequest, deps: WorkbenchDeps) => Promise<ApiResponse>): Promise<ApiResponse> {
  if (request.method.toUpperCase() !== 'POST') return fail(405, 'Use POST for a CAD publish.');
  const read = selections(request.body);
  if ('error' in read) return fail(400, read.error, 'Nothing was written. See docs/cad-publish.md for the manifest.');
  const { manifest, rows } = read;
  const dryRun = isDryRun(request.path);
  const user = request.user ?? deps.localUser ?? LOCAL_FALLBACK;
  const items: CadItemResult[] = [];
  const planned = planTargets(await deps.loadDb(), manifest);
  for (const item of rows) {
    if ('action' in item) {
      items.push(item);
      continue;
    }
    const pair = item.mold?.pairWith;
    if (pair !== undefined && !manifest.items.some((o) => o.key === pair && o.kind === 'mold')) {
      items.push({ key: item.key, kind: item.kind, action: 'refused', reason: `Include the paired mold '${pair}' in this publish.` });
      continue;
    }
    // Read the current destination and check the preview under the same lock as the write.
    items.push(await withWriteLock(() => publishItem(manifest, item, { deps, route, user, dryRun, planned, ...(request.user === undefined ? {} : { requestUser: request.user }) })));
  }
  for (const [i, item] of rows.entries()) {
    if ('action' in item) continue;
    const pair = item.mold?.pairWith;
    const result = items[i]!;
    if (pair === undefined || result.action === 'refused' || !items.some((o) => o.key === pair && o.action === 'refused')) continue;
    result.notes = [...(result.notes ?? []), `Its pair '${pair}' was refused, so mold.pairWith names mechanicals/${planned.get(pair)}, which this publish did not write: publish the pair again.`];
  }
  const refused = items.filter((i) => i.action === 'refused').length;
  const status = refused === items.length ? 'refused' : refused > 0 ? 'partial' : items.every((i) => i.action === 'unchanged') ? 'unchanged' : dryRun ? 'planned' : 'done';
  const needs = [...new Set(items.flatMap((i) => i.needs ?? []))];
  return { status: 200, body: { schema: CAD_PUBLISH_SCHEMA, dryRun, status, source: manifest.source, items, ...(needs.length === 0 ? {} : { needs }) } };
}

interface Context {
  deps: WorkbenchDeps;
  route: (request: ApiRequest, deps: WorkbenchDeps) => Promise<ApiResponse>;
  user: StudioUser;
  requestUser?: StudioUser;
  dryRun: boolean;
  /** the record id each item key writes to (`planTargets`) */
  planned: ReadonlyMap<string, string>;
}

async function publishItem(m: Manifest, sent: ManifestItem, ctx: Context): Promise<CadItemResult> {
  // the pair is stored as the record id its item key writes to
  const pairKey = sent.mold?.pairWith;
  const item: ManifestItem = pairKey === undefined || sent.mold === undefined ? sent : { ...sent, mold: { ...sent.mold, pairWith: ctx.planned.get(pairKey)! } };
  const intent = cadIntent(m, sent);
  const base: Omit<CadItemResult, 'action'> = { key: item.key, kind: item.sentKind ?? item.kind, source: intent.source };
  const refused = (reason: string, extra: Partial<CadItemResult> = {}): CadItemResult => ({ ...base, action: 'refused', reason, ...extra });
  const { deps } = ctx;
  const uow = new UnitOfWork(deps);
  const db = await uow.deps.loadDb();
  const collection = collectionOf(item.kind);

  // which record this item is
  const published = findPublished(db, m, item.key);
  if (published !== undefined && ([...db.pcbas, ...db.wires, ...(db.mechanicals ?? [])]).filter(r => sameIdentity(r.cadSource, m, item.key)).length > 1) {
    return refused('Several library records claim this project and item key. Resolve the duplicate source identities first.');
  }
  let existing: AnyRecord | undefined;
  if (published !== undefined) {
    if (published.collection !== collection) return refused(`It was published before as ${published.collection}/${published.record.id}; a published item keeps its kind.`, { record: recordRef(published.collection, published.record.id) });
    if (item.id !== undefined && item.id !== published.record.id) return refused(`It is already published as ${collection}/${published.record.id}.`, { record: recordRef(collection, published.record.id) });
    existing = published.record;
  } else if (item.id !== undefined) {
    const owner = (db[collection] ?? []).find((r) => r.id === item.id) as AnyRecord | undefined;
    if (owner !== undefined) {
      if (owner.cadSource !== undefined) return refused(`${collection}/${item.id} is published from another source (${owner.cadSource.system} ${owner.cadSource.project} ${owner.cadSource.item}).`, { record: recordRef(collection, item.id) });
      if (item.adopt !== true) return refused(`${collection}/${item.id} already exists and was not published from CAD; send adopt: true to take it over.`, { record: recordRef(collection, item.id) });
      existing = owner;
    } else if (freeId(db, item.id) !== item.id) return refused(`The id '${item.id}' is taken by another kind of record.`);
  }
  const planned = ctx.planned.get(item.key);
  const target = existing?.id ?? item.id ?? (planned !== undefined && freeId(db, planned) === planned ? planned : freeId(db, item.label));
  const record = recordRef(collection, target);

  const before = existing?.cadSource;
  const guarded = m.guarded === true;
  const docs = uow.deps.docs;
  if (guarded && docs === undefined) return refused('This hub needs catalog document storage for guarded receipts.', { record });
  if (before !== undefined) {
    base.previous = { revision: before.revision, ...(before.sequence === undefined ? {} : { sequence: before.sequence }), ...(before.receipt === undefined ? {} : { receipt: before.receipt }) };
    if (before.variant !== undefined && before.variant !== item.variant) return refused(`This key belongs to variant '${before.variant}'. Select it or publish the other variant under a separate item key.`, { record });
    if (before.kind !== undefined && before.kind !== item.kind) return refused(`This key belongs to a ${before.kind}. Use a different key for a ${item.kind}.`, { record });
  }
  if (existing !== undefined && collection === 'mechanicals') {
    const expectedKind = item.kind === 'shell' ? 'shell' : item.mechanicalKind ?? 'other';
    if ((existing as MechanicalDefinition).kind !== expectedKind) return refused(`The target is a ${(existing as MechanicalDefinition).kind} part. Select a ${expectedKind} record or use a new key.`, { record });
  }

  if (guarded && planned !== target) return refused('The planned destination changed. Dry-run again and check the record id.', { record });

  // the files: roles, hashes, bytes
  const roles = KIND_ROLES[item.kind];
  const stray = item.files.find((f) => !roles.includes(f.role));
  if (stray !== undefined) return refused(`A ${item.kind} takes ${roles.join(', ')} files, not ${stray.role} (${stray.name}).`, { record });
  const twice = item.files.find((f, i) => item.files.findIndex((g) => g.role === f.role) !== i);
  if (twice !== undefined) return refused(`Two ${twice.role} files: send one per role.`, { record });
  const has = (role: string): boolean => item.files.some((f) => f.role === role);
  if (item.kind === 'pcba' && !has('kicad_pcb')) return refused('A pcba needs its kicad_pcb file.', { record });
  if ((item.kind === 'shell' || item.kind === 'mechanical') && !MODEL_ROLES.some(has)) return refused(`A ${item.kind} needs a step, stl or glb file for its 3D model.`, { record });
  if (item.kind === 'mold' && !has('drawing') && !MODEL_ROLES.some(has)) return refused('A mold needs its drawing (PDF) or a step, stl or glb file.', { record });
  if (item.kind === 'wire' && existing !== undefined && (await deps.wireLibrary?.read())?.recipes.some((r) => r.id === existing.id) === true) {
    return refused(`wires/${existing.id} is built from a recipe in the wire builder; a CAD publish would leave the recipe behind. Change it there, or publish under another id.`, { record });
  }
  const bytes = new Map<string, Uint8Array>();
  for (const file of item.files) {
    if (file.data === undefined) continue;
    const decoded = new Uint8Array(Buffer.from(file.data, 'base64'));
    if (sha256(decoded) !== file.sha256) return refused(`${file.name}: the bytes sent do not hash to the sha256 given (hash mismatch). Nothing was written.`, { record });
    if (decoded.byteLength !== file.bytes) return refused(`${file.name}: ${decoded.byteLength} bytes sent, ${file.bytes} declared. Nothing was written.`, { record });
    bytes.set(file.sha256, decoded);
  }

  // the slot it was made for: it must exist in the design's latest saved revision
  let bound: Extract<BindResult, { ok: true }> | undefined;
  if (item.fitContext !== undefined) {
    const result = await bindFitContext(deps, item.fitContext);
    if (!result.ok) return refused(result.reason, { record });
    bound = result;
  }
  const binding: CadItemResult['binding'] =
    bound === undefined ? undefined : { design: bound.binding.design, target: bound.binding.target, state: bound.state, ...(bound.binding.revision === undefined ? {} : { revision: bound.binding.revision }) };

  // bytes not sent: the hub's own copy, by hash
  const needs: string[] = [];
  for (const file of item.files) {
    if (bytes.has(file.sha256)) continue;
    const held = await deps.assets?.get(file.sha256);
    if (held !== undefined && sha256(held.bytes) === file.sha256) bytes.set(file.sha256, new Uint8Array(held.bytes));
    else needs.push(file.sha256);
  }
  if (needs.length > 0 && !ctx.dryRun) return refused(`The hub does not hold ${needs.length === 1 ? 'one file' : `${needs.length} files`} and ${needs.length === 1 ? 'it was' : 'they were'} not sent: send ${needs.length === 1 ? 'it' : 'them'} with data.`, { record, needs });
  for (const file of item.files) {
    if ((DOCUMENT_ROLES as readonly string[]).includes(file.role) && bytes.has(file.sha256) && !Buffer.from(bytes.get(file.sha256)!.subarray(0, 5)).equals(Buffer.from('%PDF-'))) return refused(`${file.name}: a ${file.role} is a PDF.`, { record });
  }

  for (const file of item.files) {
    const length = bytes.get(file.sha256)?.byteLength;
    if (length !== undefined && length !== file.bytes) return refused(`${file.name}: ${length} bytes held, ${file.bytes} declared. Check the saved file size.`, { record });
  }
  const geometry = geometryProblem(item, bytes, guarded);
  if (geometry !== undefined) return refused(geometry, { record });
  if (binding !== undefined) base.binding = binding;
  const sameFit = (had: CadFitBinding | undefined): boolean =>
    had === undefined ? bound === undefined : bound !== undefined && had.design === bound.binding.design && had.target === bound.binding.target && had.sha256 === bound.binding.sha256;
  const workingHash = async (): Promise<string> => {
    const current = (await uow.deps.definitions?.list(collection))?.find((r) => r.id === target);
    const model = await uow.deps.modelLinks?.get(`${collection}/${target}`);
    const profile = item.profile === undefined || docs === undefined ? undefined : (await readOwnArt(docs)).view?.profiles?.[target];
    return cadDigest({ record, current: current ?? existing ?? null, model: model ?? null, profile: profile ?? null });
  };
  const accepted = await docs?.read(receiptPath(intent.id));
  // Old records have no digest; preserve their no-op replay without certifying an unverified variant.
  const legacyReplay = before !== undefined && before.receipt === undefined && !guarded && item.variant === undefined &&
    before.revision === m.source.revision && fileKey(before.files) === fileKey(item.files) && sameFit(before.fitContext);
  if (before?.receipt === intent.id || legacyReplay) {
    if (legacyReplay) return { ...base, action: 'unchanged', record, changes: [] };
    if (!isObject(accepted)) return refused('The record names a missing receipt. Restore the original receipt or save a new revision.', { record });
    if (accepted['pair'] !== item.mold?.pairWith) return refused('The paired mold now resolves to a different record. Check both ids and save a new revision.', { record });
    const workingChanged = accepted['workingSha256'] !== await workingHash();
    const notes = workingChanged ? ['The working record changed after acceptance. This replay preserves those edits.'] : [];
    if (bound?.note !== undefined) notes.push(bound.note);
    return { ...base, action: 'unchanged', record, changes: [], workingChanged, ...(notes.length ? { notes } : {}), receipt: receiptRef(intent.id) };
  }
  if (guarded && bound?.state === 'stale') return refused('Stale fit context. Fetch the latest slot, check the geometry and save the corrected variant before publishing.', { record });
  if (before?.sequence !== undefined && (m.source.sequence === undefined || m.source.sequence <= before.sequence)) {
    return refused(`Older or conflicting source sequence. Send a saved revision newer than sequence ${before.sequence}.`, { record });
  }
  const seen = await docs?.read(intent.revisionPath);
  if (seen !== undefined && before?.revision !== m.source.revision) return refused('An older revision was already accepted and superseded. Save a new revision before publishing.', { record });
  if (guarded && before?.revision === m.source.revision && before.receipt !== undefined) return refused('This saved revision was already accepted with different content. Save a new revision id. The display label may stay the same.', { record });
  if (accepted !== undefined) return refused('This receipt has already been superseded. Publish a new saved revision.', { record });

  // Include the record, linked model and art the operator saw. File data may arrive after the preview.
  const expected = cadDigest({ id: intent.id, working: await workingHash(), pair: item.mold?.pairWith ?? null });
  const changes = [...new Set([...(before?.files ?? []), ...item.files].map((f) => f.role))]
    .filter((role) => before?.files.find((f) => f.role === role)?.sha256 !== item.files.find((f) => f.role === role)?.sha256);
  base.changes = [existing === undefined ? 'create record' : 'update provenance', ...changes.map((r) => `file:${r}`)];
  if (item.profile !== undefined) base.changes.push('profile');
  if (item.mold !== undefined || (existing as MechanicalDefinition | undefined)?.mould !== undefined) base.changes.push('mold');
  if (item.stock !== undefined) base.changes.push('stock');
  if (!sameFit(before?.fitContext)) base.changes.push('fitContext');
  if (item.expected !== undefined && item.expected !== expected) return refused('Stale preview. The selection, files or working record changed. Dry-run again and review the changes.', { record });
  if (guarded && !ctx.dryRun && item.expected === undefined) return refused('Run a dry run first and copy this item’s expected token into the publish.', { record });
  if (ctx.dryRun) base.expected = expected;

  // someone editing the record holds it
  if (existing !== undefined) {
    const held = await editLockGate({ method: 'PUT', path: `/api/definitions/${collection}/${existing.id}`, user: ctx.user }, { ...(deps.locks === undefined ? {} : { locks: deps.locks }), ...(deps.lockClock === undefined ? {} : { clock: deps.lockClock }) });
    if (held !== undefined) return refused(errorOf(held), { record });
  }

  const cadSource: CadSource = {
    ...intent.source,
    ...(docs === undefined ? {} : { receipt: intent.id }),
    publishedAt: new Date().toISOString(),
    ...(bound === undefined ? {} : { fitContext: bound.binding }),
  };
  const citation = `Published from ${m.source.system} project ${m.source.project}, revision ${m.source.revisionLabel ?? m.source.revision}${m.source.reviewedBy === undefined ? '' : `, reviewed by ${m.source.reviewedBy}`}, by ${ctx.user.name} on ${cadSource.publishedAt.slice(0, 10)}`;
  const action: CadAction = existing === undefined ? 'created' : 'updated';
  const run = (): Promise<CadItemResult> =>
    stageItem({ m, item, ctx, collection, existing, target, cadSource, citation, bytes, needs }, uow).then(
      async ({ uow, notes, impact }) => {
        if (bound?.note !== undefined) notes.push(bound.note);
        const result: CadItemResult = { ...base, action, record, ...(needs.length === 0 ? {} : { needs }), ...(impact === undefined ? {} : { impact }), ...(binding === undefined ? {} : { binding }), ...(notes.length === 0 ? {} : { notes }) };
        if (ctx.dryRun) return result;
        if (docs !== undefined) {
          result.receipt = receiptRef(intent.id);
          await docs.write(receiptPath(intent.id), {
            schema: 'wirehub.cad-receipt/1', ...result, source: cadSource, workingSha256: await workingHash(),
            ...(item.mold?.pairWith === undefined ? {} : { pair: item.mold.pairWith }),
            ...(item.fitContext === undefined ? {} : { requestedFit: item.fitContext }),
            ...(item.profile === undefined ? {} : { profileSha256: cadDigest(item.profile) }),
            ...(item.modelRole === undefined ? {} : { modelRole: item.modelRole }),
          });
          if (seen === undefined) await docs.write(intent.revisionPath, { receipt: intent.id });
        }
        const message = `CAD publish: ${m.source.system} ${m.source.project} ${m.source.revisionLabel ?? m.source.revision}, ${item.key} → ${collection}/${target}`;
        const committed = await commitUnit(uow, { method: 'POST', path: CAD_PUBLISH_PATH, body: { message }, ...(ctx.requestUser === undefined ? {} : { user: ctx.requestUser }) }, { status: 200, body: null });
        if (committed.status >= 400) return refused(errorOf(committed), { record });
        if (uow.changes.length > 0) await publishCatalog(deps);
        return result;
      },
      (error: unknown) => {
        if (error instanceof ItemRefused) return refused(error.message, { record });
        throw error;
      },
    );
  return run();
}

interface Staging {
  m: Manifest;
  item: ManifestItem;
  ctx: Context;
  collection: Collection;
  existing: AnyRecord | undefined;
  target: string;
  cadSource: CadSource;
  citation: string;
  bytes: Map<string, Uint8Array>;
  needs: string[];
}

/** Stage one item in a unit of work: its files, its record, its art and its model. Throws `ItemRefused`. */
async function stageItem(s: Staging, uow: UnitOfWork): Promise<{ uow: UnitOfWork; notes: string[]; impact?: CadItemResult['impact'] }> {
  const { ctx, item, collection, existing, target } = s;
  const as = ctx.requestUser === undefined ? {} : { user: ctx.requestUser };
  const notes: string[] = [];
  const fileOf = (role: string): ManifestFile | undefined => item.files.find((f) => f.role === role);
  const bytesOf = (role: string): Uint8Array | undefined => {
    const f = fileOf(role);
    return f === undefined ? undefined : s.bytes.get(f.sha256);
  };
  const write = async (req: ApiRequest): Promise<ApiResponse> => {
    const answer = await ctx.route({ ...req, ...as }, uow.deps);
    if (answer.status >= 400) throw new ItemRefused(errorOf(answer));
    return answer;
  };

  // every file, kept as sent in the asset library (content-addressed: a file it holds is not written twice)
  if (!ctx.dryRun) {
    if (uow.deps.assets === undefined) throw new ItemRefused('This hub does not keep an asset library, so it cannot keep the files.');
    for (const file of item.files) {
      const data = s.bytes.get(file.sha256);
      if (data !== undefined) await uow.deps.assets.put(Buffer.from(data), ROLE_MIME[file.role]!, file.name, `${file.name} (${file.role}), ${s.citation}`);
    }
  }
  const documents = DOCUMENT_ROLES.map((role) => fileOf(role)).filter((f) => f !== undefined);
  const vendorDocs = (current: AnyRecord | undefined): { vendorDocs?: AnyRecord['vendorDocs'] } => {
    // the drawing (and datasheet) of an earlier publish gives way to this one's; a person's own documents stay
    const earlier = new Set((current?.cadSource?.files ?? []).filter((f) => (DOCUMENT_ROLES as readonly string[]).includes(f.role)).map((f) => f.sha256));
    const kept = (current?.vendorDocs ?? []).filter((d) => !earlier.has(d.asset));
    const docs = [...kept, ...documents.map((f) => ({ asset: f.sha256, label: `${f.role === 'drawing' ? 'Drawing' : 'Datasheet'} ${s.m.source.revisionLabel ?? s.m.source.revision} (${f.name})`, src: s.citation }))];
    return docs.length === 0 ? {} : { vendorDocs: docs };
  };

  let impact: CadItemResult['impact'];
  if (item.kind === 'pcba') {
    const board = bytesOf('kicad_pcb');
    if (board === undefined) {
      notes.push('The board file was not sent, so its terminals are not read in this dry run.');
      return { uow, notes };
    }
    const importer = ctx.deps.modules?.importers().find((i) => i.accepts.includes('.board-set.json'));
    if (importer === undefined) throw new ItemRefused('This hub has no board importer (a module that reads .board-set.json, such as board-import), so it cannot read a board file.');
    const gerbers = existing === undefined ? fileOf('gerbers') : undefined;
    const bundle = {
      format: 'wirehub.board-set',
      version: 1,
      board: { fileName: fileOf('kicad_pcb')!.name, base64: Buffer.from(board).toString('base64') },
      ...(gerbers === undefined || s.bytes.get(gerbers.sha256) === undefined ? {} : { gerbers: { fileName: gerbers.name, base64: Buffer.from(s.bytes.get(gerbers.sha256)!).toString('base64') } }),
    };
    const options: Record<string, string> =
      existing !== undefined ? { update: existing.id } : { id: target, label: item.label, partNumber: item.partNumber ?? '', ...(item.revision === undefined ? {} : { revision: item.revision }) };
    const db = await uow.deps.loadDb();
    let result;
    try {
      result = await importer.import({ fileName: `${item.key}.board-set.json`, bytes: new TextEncoder().encode(JSON.stringify(bundle)), options }, db);
    } catch (error) {
      throw new ItemRefused(`${importer.label} could not read ${fileOf('kicad_pcb')!.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
    notes.push(...result.notes.filter((n) => !/already has a board/.test(n)));
    const read = (existing === undefined ? result.definitions?.pcbas : result.updates?.pcbas)?.find((p) => p.id === target);
    if (read === undefined) throw new ItemRefused(`${importer.label} proposed no board '${target}'.`);
    // Importers supply the board data. Only the hub controls lifecycle, including
    // the legacy status field and replacement links on a superseded board.
    const { status: _status, lifecycle: _lifecycle, supersededBy: _replacement, ...boardData } = read;
    const { extras } = proposalOf({ ...result, definitions: {}, updates: {} }, db, new Set());
    if (existing === undefined) {
      await write({ method: 'POST', path: '/api/definitions/pcbas', body: { ...boardData, lifecycle: 'draft', src: `${s.citation}; ${read.src}`, ...vendorDocs(undefined), cadSource: s.cadSource } });
    } else {
      const before = existing as PcbaDefinition;
      const current = await ctx.route({ method: 'GET', path: `/api/definitions/pcbas/${existing.id}`, ...as }, uow.deps);
      const etag = current.headers?.['ETag'];
      if (current.status >= 400 || etag === undefined) throw new ItemRefused(errorOf(current));
      const { status, lifecycle, supersededBy } = current.body as PcbaDefinition;
      await write({ method: 'PUT', path: `/api/definitions/pcbas/${existing.id}`, headers: { 'if-match': etag }, body: {
        ...boardData,
        ...(status === undefined ? {} : { status }),
        ...(lifecycle === undefined ? {} : { lifecycle }),
        ...(supersededBy === undefined ? {} : { supersededBy }),
        ...(item.revision === undefined ? {} : { revision: item.revision }),
        src: `${s.citation}; ${read.src}`,
        ...vendorDocs(existing),
        cadSource: s.cadSource,
      } });
      const old = new Set(before.terminals.map((t) => t.id));
      const next = new Set(read.terminals.map((t) => t.id));
      const designs = (await readAllDesigns(uow.deps.designs)).filter((d) => placesRecord(d, 'pcbas', existing.id)).map((d) => d.id);
      impact = { terminalsAdded: [...next].filter((t) => !old.has(t)), terminalsRemoved: [...old].filter((t) => !next.has(t)), designs };
      if (impact.terminalsRemoved.length > 0 && designs.length > 0) notes.push(`${impact.terminalsRemoved.length} terminal(s) are gone and ${designs.length} design(s) place this board: check their joints.`);
    }
    try {
      const staged = await stageImportExtras(uow.deps, extras);
      if (staged.skippedAnchors.length > 0) notes.push(`Art anchors left out: ${staged.skippedAnchors.join(', ')}.`);
    } catch (error) {
      if (error instanceof ImportExtrasRefused) throw new ItemRefused(error.message);
      throw error;
    }
    if (!ctx.dryRun) await attachModel(s, uow, 'pcbas', fileOf('kicad_pcb')!, board);
    return { uow, notes, ...(impact === undefined ? {} : { impact }) };
  }

  if (item.kind === 'wire') {
    await stageWire(s, uow, write, vendorDocs, notes);
    const model = item.modelRole === undefined ? MODEL_ROLES.map(fileOf).find((f) => f !== undefined) : fileOf(item.modelRole);
    if (model !== undefined && !ctx.dryRun) await attachModel(s, uow, 'wires', model, s.bytes.get(model.sha256)!);
    return { uow, notes };
  }

  // a shell, a mechanical part or a mold
  const kind = item.kind === 'mechanical' ? (item.mechanicalKind ?? 'other') : MECHANICAL_KIND_OF[item.kind];
  const mass = item.shotMassG === undefined ? {} : { mass: { g: item.shotMassG, src: `shot mass, ${s.citation}` } };
  if (existing === undefined) {
    const created: MechanicalDefinition & { cadSource: CadSource } = {
      id: target,
      lifecycle: 'draft',
      label: item.label,
      ...(item.partNumber === undefined ? {} : { partNumber: item.partNumber }),
      ...(item.revision === undefined ? {} : { revision: item.revision }),
      kind,
      ...mass,
      ...(item.mold === undefined ? {} : { mould: item.mold }),
      src: s.citation,
      ...vendorDocs(undefined),
      cadSource: s.cadSource,
    };
    await write({ method: 'POST', path: '/api/definitions/mechanicals', body: created });
  } else {
    const current = await ctx.route({ method: 'GET', path: `/api/definitions/mechanicals/${existing.id}`, ...as }, uow.deps);
    const etag = current.headers?.['ETag'];
    if (current.status >= 400 || etag === undefined) throw new ItemRefused(errorOf(current));
    // a mold block is the publish's: a revision without one states none
    const { vendorDocs: _old, mould: _mold, ...rest } = current.body as MechanicalDefinition;
    await write({ method: 'PUT', path: `/api/definitions/mechanicals/${existing.id}`, headers: { 'if-match': etag }, body: { ...rest, ...(item.revision === undefined ? {} : { revision: item.revision }), ...mass, ...(item.mold === undefined ? {} : { mould: item.mold }), src: s.citation, ...vendorDocs(existing), cadSource: s.cadSource } });
  }
  // its side view: the hub's own drawing art under the record's id (the assembly illustration reads it)
  if (item.profile !== undefined && uow.deps.docs !== undefined) {
    const own = await readOwnArt(uow.deps.docs);
    const art: DrawingArtData = own.view ?? { src: 'Hub settings (entered in the app)' };
    await writeOwnArt(uow.deps.docs, own.stored, { ...art, profiles: { ...(art.profiles ?? {}), [target]: { ...item.profile, src: s.citation } } });
    notes.push('Its side view is kept as drawing art for the assembly sheet.');
  }
  const model = item.modelRole === undefined ? MODEL_ROLES.map(fileOf).find((f) => f !== undefined) : fileOf(item.modelRole);
  if (model !== undefined && !ctx.dryRun) await attachModel(s, uow, 'mechanicals', model, s.bytes.get(model.sha256)!);
  if (model === undefined && fileOf('3mf') !== undefined) notes.push('A 3MF is kept with the files; the 3D view needs a step, stl or glb.');
  return { uow, notes };
}

/** A `wire` item: the stock record created, or its stock fields replaced (the rest of the record stays the hub's). */
async function stageWire(
  s: Staging,
  uow: UnitOfWork,
  write: (req: ApiRequest) => Promise<ApiResponse>,
  vendorDocs: (current: AnyRecord | undefined) => { vendorDocs?: AnyRecord['vendorDocs'] },
  notes: string[],
): Promise<void> {
  const { ctx, item, existing, target } = s;
  const stock = item.stock!;
  const as = ctx.requestUser === undefined ? {} : { user: ctx.requestUser };
  if (item.revision !== undefined) notes.push('A wire stock keeps no revision field: the publish\'s revision is on its cadSource.');
  if (existing === undefined) {
    await write({ method: 'POST', path: '/api/definitions/wires', body: { id: target, label: item.label, ...(item.partNumber === undefined ? {} : { partNumber: item.partNumber }), ...stock, lifecycle: 'draft', src: s.citation, ...vendorDocs(undefined), cadSource: s.cadSource } });
    return;
  }
  const current = await ctx.route({ method: 'GET', path: `/api/definitions/wires/${existing.id}`, ...as }, uow.deps);
  const etag = current.headers?.['ETag'];
  if (current.status >= 400 || etag === undefined) throw new ItemRefused(errorOf(current));
  const before = current.body as WireDefinition;
  const { vendorDocs: _docs, ...kept } = before;
  for (const field of STOCK_FIELDS) delete (kept as Partial<WireDefinition>)[field];
  // the marking's typeface is a font the hub holds, chosen in the hub: kept while the words are the same
  const marking = stock.jacketMarking !== undefined && stock.jacketMarking.font === undefined && before.jacketMarking?.font !== undefined && before.jacketMarking.text === stock.jacketMarking.text ? { jacketMarking: { ...stock.jacketMarking, font: before.jacketMarking.font } } : {};
  await write({ method: 'PUT', path: `/api/definitions/wires/${existing.id}`, headers: { 'if-match': etag }, body: { ...kept, ...stock, ...marking, src: s.citation, ...vendorDocs(existing), cadSource: s.cadSource } });
  const gone = electricalPaths(before.structure).filter((p) => !electricalPaths(stock.structure).includes(p));
  const designs = (await readAllDesigns(uow.deps.designs)).filter((d) => d.instances.segments.some((seg) => seg.def === existing.id)).map((d) => d.id);
  if (designs.length > 0) notes.push(`${designs.length} design(s) use this stock (${designs.slice(0, 10).join(', ')}${designs.length > 10 ? ' …' : ''}).`);
  if (gone.length > 0 && designs.length > 0) notes.push(`Conductors or screens are gone (${gone.join(', ')}): check those designs' joints.`);
}

/** Link the record's 3D model through the model upload, inside the item's unit of work. */
async function attachModel(s: Staging, uow: UnitOfWork, collection: Collection, file: ManifestFile, data: Uint8Array): Promise<void> {
  const deps = modelDepsOf(uow.deps, s.ctx.requestUser);
  const answer = await handleModelRequest(
    { method: 'POST', path: `/api/models/${collection}/${s.target}/upload`, body: { name: file.name, data: Buffer.from(data).toString('base64'), sourceCitation: s.citation }, ifMatch: '*' },
    { ...deps, transact: (write) => write(deps) },
  );
  if (answer.status >= 400) throw new ItemRefused(`The 3D model from ${file.name} was refused: ${errorOf(answer)}`);
}
