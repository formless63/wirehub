/**
 * Per-record licence and provenance (`docs/catalog-store.md` §2, §6).
 *
 * Every catalog record keeps its mandatory `src` citation. A record that came
 * from a catalog pack, or that a store will publish, may add three optional
 * fields, all defined here and checked by `validateDb`:
 *
 * - `license`: an SPDX licence expression (`CC0-1.0`, `CC-BY-4.0`,
 *   `CC-BY-SA-4.0 OR CC0-1.0`, `LicenseRef-vendor-terms`); the default is the
 *   licence of the pack the record sits in, else the catalog's (CC0-1.0).
 * - `provenance`: how the values were obtained (`method`), the sources they
 *   came from (a URL, a citation, or both) and who checked them.
 * - `derivedFrom`: the pack record this one was forked from
 *   (`{ pack, id, version }`), so a deployment's copy still says where it began.
 *
 * Pure: strings in, issues out. No IO, no network (a URL is checked for its
 * shape, never fetched).
 */

import { costIssues, type PartCost } from './cost.ts';
import { massIssues } from './mass.ts';
import { sourcingShapeIssues, type PartRoute, type PartSupplier } from './products.ts';
import type { Issue } from './model.ts';
import { envelopeIssues, type ApprovedMaker, type AttributeValue, type CustomerNumber, type ItemFile, type ItemRef, type LifecycleState } from './items.ts';

/** How a record's values were obtained. */
export const PROVENANCE_METHODS = ['transcribed', 'derived', 'measured', 'generated', 'synthetic'] as const;
export type ProvenanceMethod = (typeof PROVENANCE_METHODS)[number];

/** One source a record's values came from: a citation, a URL, or both. */
export interface ProvenanceSource {
  /** the citation: document, revision, clause */
  title?: string;
  /** where it can be read; `http(s)` */
  url?: string;
  /** ISO date (`2026-09-30`) the source was read */
  retrieved?: string;
}

/** A review of the record against its sources. */
export interface ProvenanceReview {
  by: string;
  /** ISO date */
  on: string;
}

export interface RecordProvenance {
  method: ProvenanceMethod;
  sources: ProvenanceSource[];
  reviewed?: ProvenanceReview[];
}

/** The pack record a local record was forked from. */
export interface DerivedFrom {
  pack: string;
  id: string;
  version: string;
}

/**
 * One of a manufacturer's own documents (a datasheet, a drawing) for a record: a PDF held by
 * content address, in the shared asset library or shipped in a data pack (`docs/` or `assets/`),
 * so it opens in the app and is served by `/api/blobs/<asset>`. A citation, never our document number.
 */
export interface VendorDoc {
  /** the sha256 of the PDF's bytes, hex */
  asset: string;
  /** what it is, in words ("the vendor C146 technical datasheet") */
  label: string;
  src: string;
}

/** One file of a CAD publish, as the source system sent it (`docs/cad-publish.md`). */
export interface CadSourceFile {
  /** what the file is for: `kicad_pcb`, `step`, `drawing` … */
  role: string;
  name: string;
  /** the sha256 of its bytes, hex; the bytes are in the hub's asset library under this id */
  sha256: string;
  bytes: number;
}

/**
 * Where a record was published from: an external CAD system's saved revision
 * (`POST /api/imports/cad`, `docs/cad-publish.md`). `(system, project, item)`
 * names the record; a publish of the same `revision` again changes nothing.
 */
export interface CadSource {
  system: string;
  project: string;
  /** the item's stable key within the project */
  item: string;
  /** Explicit selection when supplied by the publisher. */
  variant?: string;
  /** Which of the supplied model files the publisher selected for this part. */
  modelRole?: 'step' | 'stl' | 'glb';
  /** Monotonic ordering supplied by the source, independent of the display label. */
  sequence?: number;
  /** Immutable CAD receipt id, distinct from a library release. */
  receipt?: string;
  /** The normalized publish kind, including the distinction between a shell and a mold. */
  kind?: string;
  /** the saved revision's id in the source system */
  revision: string;
  /** how people name that revision (`Rev3`) */
  revisionLabel?: string;
  /** a link back to the revision in the source system */
  url?: string;
  reviewedBy?: string;
  /** ISO time of the publish */
  publishedAt: string;
  files: CadSourceFile[];
  /** the slot of a design the part was made for, and the fit context it was made against (`docs/fit-context.md`) */
  fitContext?: CadFitBinding;
}

/**
 * A published part's binding to a slot of a design (`docs/fit-context.md`): the fit context it was
 * made against, by sha256. The part is **stale** when the design's current context for the slot no
 * longer hashes to `accepted.sha256` (when a person accepted a later one), else to `sha256`.
 */
export interface CadFitBinding {
  profile?: 'cad';
  /** the design id */
  design: string;
  /** `breakout:<id>`, `end:<segment>@<a|b>` or `shell:<instance>` */
  target: string;
  /** the fit context's sha256 the part was made against (64 hex) */
  sha256: string;
  /** the saved design revision whose context hashed to `sha256`, when the hub found it */
  revision?: number;
  /** a person's acceptance of a later context: the part fits it as it is */
  accepted?: { sha256: string; revision?: number; by: string; at: string };
}

/** The optional fields a catalog record may carry besides `src`. */
export interface RecordMeta {
  /** published from an external CAD system (`CadSource`) */
  cadSource?: CadSource;
  license?: string;
  /** the manufacturer's own documents for this record, by content address (`VendorDoc`) */
  vendorDocs?: VendorDoc[];
  provenance?: RecordProvenance;
  derivedFrom?: DerivedFrom;
  /** optional price (`cost.ts`); absent = unpriced */
  cost?: PartCost;
  /** how the part is sourced (`products.ts`): made in house, by a contract manufacturer, or bought in */
  route?: PartRoute;
  /** who sells it, for a bought-in part */
  suppliers?: readonly PartSupplier[];
  /** who builds it, for a contract-manufactured part */
  maker?: string;
  /** where the item stands (`items.ts`); absent = its old `status`, else Released */
  lifecycle?: LifecycleState;
  /** what replaces it, while Superseded */
  supersededBy?: ItemRef;
  /** values by attribute key of its item type's schema (`item-types.ts`) */
  attributes?: Record<string, AttributeValue>;
  /** datasheets, drawings, firmware images (`itemFiles` also reads the old `vendorDocs`) */
  files?: ItemFile[];
  /** the approved manufacturer parts (`makersOf` also reads the old `manufacturer` + `mpn`) */
  makers?: ApprovedMaker[];
  /** customers' own numbers for it */
  customerNumbers?: CustomerNumber[];
}

const SPDX_ID = /^(?:LicenseRef-[A-Za-z0-9.-]+|[A-Za-z0-9][A-Za-z0-9.-]*\+?)$/;
const SPDX_OPERATOR = /^(?:AND|OR|WITH)$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * Whether `value` looks like an SPDX licence expression: ids joined by
 * `AND`, `OR` or `WITH`, optionally parenthesised. A shape check — it does not
 * know the SPDX list, so a typo that is still shaped like an id passes; a
 * sentence, an empty string or stray punctuation does not.
 */
export function isSpdxLike(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 200) return false;
  const tokens = value.replace(/[()]/g, ' $& ').trim().split(/\s+/);
  if (tokens.length === 0 || tokens[0] === '') return false;
  let depth = 0;
  let expectId = true;
  for (const token of tokens) {
    if (token === '(') {
      if (!expectId) return false;
      depth += 1;
    } else if (token === ')') {
      if (expectId) return false;
      depth -= 1;
      if (depth < 0) return false;
    } else if (expectId) {
      if (!SPDX_ID.test(token) || SPDX_OPERATOR.test(token)) return false;
      expectId = false;
    } else {
      if (!SPDX_OPERATOR.test(token)) return false;
      expectId = true;
    }
  }
  return !expectId && depth === 0;
}

/** Whether `value` is an absolute `http(s)` URL. */
export function isSourceUrl(value: unknown): value is string {
  if (typeof value !== 'string' || /\s/.test(value)) return false;
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname !== '';
  } catch {
    return false;
  }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

/**
 * The problems with a record's `license`, `provenance` and `derivedFrom`
 * (every one an error: a value that is present has to be well formed; absent is
 * fine). `where` is the record's address in `Issue.where` (`connectors/x`).
 */
export function recordMetaIssues(record: object, where: string): Issue[] {
  const r = record as Record<string, unknown>;
  const issues: Issue[] = [];
  const bad = (code: string, message: string): void => {
    issues.push({ code, severity: 'error', message: `record '${where}': ${message}`, where });
  };

  if (r['license'] !== undefined && !isSpdxLike(r['license'])) {
    bad('record-license', `license ${JSON.stringify(r['license'])} is not an SPDX licence expression (like CC0-1.0 or CC-BY-4.0)`);
  }

  const provenance = r['provenance'];
  if (provenance !== undefined) {
    if (!isObject(provenance)) {
      bad('record-provenance', 'provenance must be an object { method, sources }');
    } else {
      if (!(PROVENANCE_METHODS as readonly unknown[]).includes(provenance['method'])) {
        bad('record-provenance', `provenance.method must be one of ${PROVENANCE_METHODS.join(', ')}`);
      }
      const sources = provenance['sources'];
      if (!Array.isArray(sources) || sources.length === 0) {
        bad('record-provenance', 'provenance.sources must list at least one source (a URL or a citation)');
      } else {
        sources.forEach((source, index) => {
          const at = `provenance.sources[${index}]`;
          if (!isObject(source)) return bad('record-provenance', `${at} must be an object { title?, url?, retrieved? }`);
          if (!isText(source['title']) && source['url'] === undefined) bad('record-provenance', `${at} needs a title (a citation) or a url`);
          if (source['title'] !== undefined && !isText(source['title'])) bad('record-provenance', `${at}.title must be text`);
          if (source['url'] !== undefined && !isSourceUrl(source['url'])) bad('record-provenance', `${at}.url must be an http(s) URL`);
          if (source['retrieved'] !== undefined && !(typeof source['retrieved'] === 'string' && ISO_DATE.test(source['retrieved']))) {
            bad('record-provenance', `${at}.retrieved must be an ISO date (2026-09-30)`);
          }
        });
      }
      const reviewed = provenance['reviewed'];
      if (reviewed !== undefined) {
        if (!Array.isArray(reviewed)) bad('record-provenance', 'provenance.reviewed must be a list of { by, on }');
        else {
          reviewed.forEach((review, index) => {
            if (!isObject(review) || !isText(review['by']) || typeof review['on'] !== 'string' || !ISO_DATE.test(review['on'])) {
              bad('record-provenance', `provenance.reviewed[${index}] must be { by, on } with an ISO date`);
            }
          });
        }
      }
    }
  }

  const docs = r['vendorDocs'];
  if (docs !== undefined) {
    if (!Array.isArray(docs) || docs.length > 20) bad('record-vendor-docs', 'vendorDocs must be a list of at most 20 { asset, label, src }');
    else {
      docs.forEach((doc, index) => {
        if (!isObject(doc) || typeof doc['asset'] !== 'string' || !/^[0-9a-f]{64}$/.test(doc['asset']) || !isText(doc['label']) || !isText(doc['src'])) {
          bad('record-vendor-docs', `vendorDocs[${index}] must be { asset (the sha256 of the PDF, 64 hex digits), label, src }`);
        }
      });
    }
  }

  const cad = r['cadSource'];
  if (cad !== undefined) {
    const files = isObject(cad) ? cad['files'] : undefined;
    const shaped =
      isObject(cad) &&
      ['system', 'project', 'item', 'revision', 'publishedAt'].every((k) => isText(cad[k])) &&
      (cad['sequence'] === undefined || (Number.isSafeInteger(cad['sequence']) && (cad['sequence'] as number) >= 0)) &&
      (cad['receipt'] === undefined || (typeof cad['receipt'] === 'string' && /^[0-9a-f]{64}$/.test(cad['receipt']))) &&
      ['revisionLabel', 'reviewedBy', 'variant', 'kind'].every((k) => cad[k] === undefined || isText(cad[k])) &&
      (cad['url'] === undefined || isSourceUrl(cad['url'])) &&
      Array.isArray(files) &&
      files.length <= 50 &&
      files.every((f) => isObject(f) && isText(f['role']) && isText(f['name']) && typeof f['sha256'] === 'string' && /^[0-9a-f]{64}$/.test(f['sha256']) && Number.isInteger(f['bytes']));
    const role = isObject(cad) ? cad['modelRole'] : undefined;
    if (role !== undefined && (!['step', 'stl', 'glb'].some((r) => r === role) || !Array.isArray(files) || files.filter((f) => isObject(f) && f['role'] === role).length !== 1)) {
      bad('record-cad-source', 'cadSource.modelRole must identify exactly one step, stl or glb file.');
    }
    const fit = isObject(cad) ? cad['fitContext'] : undefined;
    const sha = (v: unknown): boolean => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
    const rev = (v: unknown): boolean => v === undefined || (Number.isSafeInteger(v) && (v as number) >= 0);
    const accepted = isObject(fit) ? fit['accepted'] : undefined;
    const fitShaped =
      fit === undefined ||
      (isObject(fit) &&
        (fit['profile'] === undefined || fit['profile'] === 'cad') &&
        isText(fit['design']) &&
        typeof fit['target'] === 'string' &&
        /^(breakout|end|shell):\S+$/.test(fit['target']) &&
        sha(fit['sha256']) &&
        rev(fit['revision']) &&
        (accepted === undefined || (isObject(accepted) && sha(accepted['sha256']) && rev(accepted['revision']) && isText(accepted['by']) && isText(accepted['at']))));
    if (!fitShaped) bad('record-cad-source', 'cadSource.fitContext must be { design, target (breakout:… | end:… | shell:…), sha256 (64 hex), revision?, accepted?: { sha256, revision?, by, at } }');
    if (!shaped) bad('record-cad-source', 'cadSource must be { system, project, item, revision, publishedAt, revisionLabel?, url? (http(s)), reviewedBy?, files: [{ role, name, sha256, bytes }] }');
  }

  const derived = r['derivedFrom'];
  if (derived !== undefined) {
    if (!isObject(derived) || typeof derived['pack'] !== 'string' || !KEBAB.test(derived['pack']) || !isText(derived['id']) || typeof derived['version'] !== 'string' || !SEMVER.test(derived['version'])) {
      bad('record-derived-from', 'derivedFrom must be { pack (kebab-case), id, version (semver) }');
    }
  }
  issues.push(...envelopeIssues(record, where));
  issues.push(...costIssues(record, where));
  issues.push(...massIssues(record, where));
  issues.push(...sourcingShapeIssues(record, where));
  return issues;
}
