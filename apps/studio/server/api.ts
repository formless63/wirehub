/**
 * The workbench API — request in, response out, no IO.
 *
 * Every endpoint under `/api/` is handled by `handleWorkbenchRequest`, a pure
 * function of `(request, deps)`. The Vite plugin in `plugin.ts` is the only
 * part that knows about sockets; this file is the only part that knows the
 * rules. That split is what lets the whole surface be tested without a server,
 * and what lets the future ERP host reuse the rules with its own transport.
 *
 * The rules the spec fixes (specs/studio-workbench.md, "Architecture"):
 *
 * 1. **Validate before write.** Every candidate runs through the model's
 *    `validateDesign` (and every registered module rule) against the live definition db. Errors → 422 with the
 *    issue list; nothing touches disk.
 * 2. **Ids are slugs, never paths.** A request naming `../../etc/passwd` is
 *    refused before the store is consulted (and the store refuses it again).
 * 3. **Destructive operations need an explicit confirm token** from the UI.
 * 4. **`src` is required.** Provenance is an input, not an afterthought.
 *
 * Errors are written for a person: `error` is a sentence about what happened,
 * `hint` is what to do next, and `issues` (422 only) is the validator's own
 * list, which the GUI renders in plain language. Nothing here ever dead-ends.
 */

import { isDeepStrictEqual } from 'node:util';
import { isDesignId, type DesignId, type InstalledPacks } from '@wirehub/catalog';
import { designChangeLines, integrityIssues, isReadableSchemaVersion, savedWithFindings, MAX_SCHEMA_VERSION, subassemblyParents, upgradeDesignSchema, validateDesign, type CableDesign, type Db, type Issue } from '@wirehub/model';
import type { ModuleRegistry } from '@wirehub/modules';

import { cableListEntry, usedInFeature, type CableListContext, type CableListEntry, type CableListPnContext } from '../src/cable-list.ts';
import { assetSummaryWithDataUri, isFontAsset, isImageAsset, isModelAsset, type AssetStore } from './assets.ts';
import type { AssetReferenceFinder } from './asset-remove.ts';
import type { ConvertedModel } from './models/convert.ts';
import type { ModelLinkStore } from './models/links.ts';
import type { ModelCache } from './models/cache.ts';
import type { ThumbnailCache } from './thumbnails.ts';
import { cachedModelFile, handleModelRequest, isModelPath, modelDepsOf, MODEL_ROUTES } from './models/api.ts';
import { BUILDS_ROUTES, handleBuildsRequest, type BuildsStore } from './builds.ts';
import type { DefinitionStore } from './definition-store.ts';
import { DEFINITION_ROUTES, handleDefinitionRequest } from './definitions.ts';
import { handleStructureRequest, isStructurePath, type StructureSource } from './structure.ts';
import type { AttributeFilter } from '@wirehub/model';
import { readDrawingMeta, readPhoto, type DrawingStore } from './drawings.ts';
import type { DesignStore } from './designs.ts';
import { handleWireLibraryRequest, WIRE_LIBRARY_ROUTES, type WireLibraryStore } from './wire-library.ts';
import { checkIfMatch, contentETag, staleWriteResponse } from './etag.ts';
import { refuseTakenDesignNumber } from './part-number-guard.ts';
import { refuseLifecycleMove } from './lifecycle-guard.ts';
import { WEBHOOK_ROUTES, handleWebhooksRequest, isWebhooksPath } from './webhooks/api.ts';
import { clip, lifecycleEvent, packEventOf, pnAssignedEvent } from './webhooks/derive.ts';
import type { DomainEvent } from './webhooks/events.ts';
import { integrationEvents } from './webhooks/integration.ts';
import type { WebhookEmitter } from './webhooks/emitter.ts';
import { RULES_ROUTES, handleRulesRequest, isRulesPath } from './rules-settings.ts';
import { PROCESSES_ROUTES, handleProcessesRequest, isProcessesPath } from './processes-settings.ts';
import { ITEM_ROUTES, handleItemsRequest, isItemsPath } from './items-api.ts';
import { RESOLVER_ROUTES, handleResolverRequest, isResolverPath } from './resolver.ts';
import { PRODUCT_ROUTES, handleProductsRequest, isProductsPath } from './products.ts';
import { REVISION_ROUTES, handleRevisionsRequest, isRevisionsPath } from './revisions.ts';
import { ADOPT_ROUTES, handleAdoptRequest, isAdoptPath } from './adopt.ts';
import { PINNED_ROUTES, handlePinnedRequest, handleRegroup, isPinnedPath, isRegroupPath } from './pinned-items.ts';
import { DESIGN_TAG_ROUTES, handleDesignTagsRequest, isDesignTagsPath } from './design-tags.ts';
import { PROPOSAL_ROUTES, handleProposalsRequest, isProposalsPath } from './proposals.ts';
import { EXPLORE_ROUTES, handleExploreRequest, isExplorePath } from './explore.ts';
import { REPRESENTATION_ROUTES, handleRepresentationRequest } from './representations.ts';
import { isCommissionDocPath } from './firmware/paths.ts';
import { FIRMWARE_ROUTES, handleFirmwareCompile, handleFirmwareRequest, isFirmwareCompilePath } from './firmware/api.ts';
import { KNOWLEDGE_ROUTES, handleKnowledgeRequest } from './knowledge.ts';
import { ENCLOSURE_ROUTES, handleEnclosureRequest, isEnclosurePath } from './enclosures/api.ts';
import { DEVICE_ROUTES, isDevicePath } from './devices/routes.ts';
import { handlePrintRequest, isPrintPath, PRINT_ROUTES } from './print/api.ts';
import { PN_SETTINGS_ROUTES, handlePartNumberSettings, isPnSettingsPath } from './pn-settings.ts';
import { handleStoreSourcesQuery, isStoreSourcesQueryPath } from './store-settings.ts';
import { SETTINGS_ROUTES, effectiveTestDefaults, handleSettingsRequest } from './settings.ts';
import { MODULE_SETTINGS_ROUTES, handleModuleSecret, handleModuleSettingsRequest, isModuleSecretPath, moduleSettingsFor } from './module-settings.ts';
import { RUNTIME_SETTINGS_ROUTES, handleRuntimeSettingsRequest, handleSettingsAdopt, handleSettingsRotate, handleSettingsSecret, isSettingsAdoptPath, isSettingsRotatePath, isSettingsSecretPath } from './runtime-settings-api.ts';
import { isOwnerOnlySettingsPath } from './runtime-settings.ts';
import { runtimeEnv, type RuntimeSettings } from './runtime-settings.ts';
import { VOCAB_ROUTES, handleVocabRequest } from './vocab.ts';
import { VERSION_ROUTES, handleVersionRequest, workingStatus, type VersionStore } from './versions.ts';
import { LOCAL_FALLBACK, ME_ROUTES, type StudioUser } from './me.ts';
import { PREFS_ROUTES, parsePrefsPatch, prefsUserKey, type UserPrefsStore } from './user-prefs.ts';
import { INVENTORY_ROUTES, handleInventoryRequest, isInventoryPath } from './inventory/api.ts';
import { designRenamesOf, followDesignRenames, inventoryRecordsOf } from './inventory/design-ids.ts';
import type { InventoryStore } from './inventory/store.ts';
import { UNIT_ROUTES, handleUnitsRequest, isUnitsPath } from './units/api.ts';
import { HOME_ROUTES, handleHomeRequest } from './home.ts';
import { recoverInterruptedGroups } from './atomic-write.ts';
import { CHANGE_ROUTES, handleChangesRequest, isChangesPath } from './changes/api.ts';
import type { ChangeStore } from './changes/types.ts';
import type { UnitTestStore } from './units/store.ts';
import type { OfferStore } from './sourcing/offers.ts';
import { BACKUP_DISABLED, type BackupControl } from './backup/status.ts';
import type { TagStore, VocabStore } from './vocab-store.ts';
import { LOCK_ROUTES } from './locks/lock-api.ts';
import type { LockStore } from './locks/lock-store.ts';
import type { DerivedStore } from './derived.ts';
import { CommitRefusedError, ReadOnlyBackendError, StaleRecordError, type Awaitable, type ChangeSet, type CommitResult, type DerivedKind } from './storage/change-set.ts';
import { UnitOfWork } from './storage/unit-of-work.ts';
import { memoised } from './storage/read-memo.ts';
import { commitUnit, publishCatalog } from './catalog-commit.ts';

// moved out of this file so feature modules need no runtime import of the router; kept importable from here
export { commitUnit, publishCatalog } from './catalog-commit.ts';
import { withWriteLock } from './storage/write-lock.ts';
import { handleSetupRequest, isSetupPath, type SetupDeps } from './setup.ts';
import { packOwnerOf, packRecordRefusal } from './pack-guard.ts';
import { PACKS_ROUTES, handlePacksRequest, isPacksPath } from './packs.ts';
import { CODE_MODULE_ROUTES, handleCodeModulesRequest, isCodeModulesPath } from './code-modules/api.ts';
import type { CodeModuleHost } from './code-modules/host.ts';
import type { SystemControl } from './system.ts';
import { STORE_ROUTES, handleStoreRequest, isStorePath, storeIndexesFromEnv, type StoreDeps } from './store.ts';
import { isWriteMethod } from './request-guard.ts';
import type { CatalogExport } from './pg/export.ts';
import { DEPICTION_ROUTES, type DepictionDeps, type DepictionStore } from './depictions.ts';
import { matchRoute, openApiDocument, routeTable, type RouteSpec } from './api-routes.ts';
import { pageListResponse } from './pagination.ts';
import { handleSearchRequest, type SearchIndex } from './search.ts';
import { withIdempotency, type IdempotencyStore } from './idempotency.ts';
import { isDocPath, type CatalogFileStore, type DocStore } from './storage/doc-store.ts';
import { moduleJobsFor } from './jobs/module-queues.ts';
import { deriveContinuityExport, type TestParameters } from '@wirehub/docs';
import { handleDocumentRequest, DOCUMENT_ROUTES } from './documents.ts';
import { CUTAWAY_ROUTES, handleCutawayRequest } from './cutaway-art.ts';
import type { DocumentCache } from './document-cache.ts';
import { handleDocumentManifest } from './document-manifest.ts';
import type { PdfEngine } from './render/browser-pdf.ts';
import { ImportExtrasRefused, parseModuleIoPath, proposalOf, runExporter, runImporter, stageImportExtras, type ModuleIoPath } from './module-io.ts';
import { batchItemRequest, dryRunAnswer, isDryRun, readBatch, type BatchRequestItem } from './batch.ts';
import { routedApiPath, withoutApiVersion } from './canonical-path.ts';
import { honoursDryRun, isDryRunAnswer } from './dry-run-routes.ts';
import type { JobService } from './jobs/types.ts';
import { handleJobRequest, isJobPath, JOB_ROUTES, startImportJob } from './jobs/api.ts';
import { BOARD_OUTPUT_ROUTES, handleToolOutputsRequest, isToolOutputsPath } from './jobs/board-outputs.ts';
import { REPRO_ROUTES, handleReproRequest, isReproPath } from './repro/api.ts';
import type { ToolOutputStore } from './tools/outputs.ts';
import type { EventHub } from './events.ts';
import { handleHistoryRequest, HISTORY_ROUTES } from './history/api.ts';
import { ASSEMBLY_ROUTES, designUse, handleAssemblyRequest, usedAsSubassemblyRefusal, withDesignLibrary } from './assemblies.ts';
import { DRAFT_SCOPE, isDraftWrite } from './auth/draft-grant.ts';
import { readCadReceipt } from './cad-receipt.ts';
import { CAD_PUBLISH_ROUTES, handleCadPublish, isCadPublishPath } from './cad-publish.ts';
import { FIT_CONTEXT_ROUTES, handleFitRequest, isFitPath } from './fit-context.ts';
import type { HistorySource } from './history/source.ts';

/* ------------------------------------------------------------------ *
 * Transport-shaped, transport-free
 * ------------------------------------------------------------------ */

export interface ApiRequest {
  method: string;
  /** the path as requested, `/api` prefix included */
  path: string;
  /** the parsed JSON body, when the request carried one */
  body?: unknown;
  /**
   * Request headers this router reads, lower-cased keys: `if-match` (the
   * stale-write guard), `if-none-match` (a released render) and `x-edit-lock`
   * (the lease tokens a route writing several designs checks itself) — everything else
   * an adapter receives from the socket stops at the adapter.
   */
  headers?: Record<string, string>;
  /**
   * The signed-in person, when the host has a login and a session.
   * Absent → `deps.localUser`.
   */
  user?: StudioUser;
}

export interface ApiResponse {
  status: number;
  body: unknown;
  /**
   * Raw bytes instead of JSON (a stored file, `GET /api/assets/:id`) — the
   * adapters send these as they are, with `contentType`.
   */
  bytes?: Uint8Array;
  contentType?: string;
  /**
   * Response headers an adapter should forward verbatim — today just `ETag`,
   * the version a caller echoes back as `If-Match` on its next write.
   */
  headers?: Record<string, string>;
  /**
   * What a design save changed, as change-log lines (`designChangeLines`:
   * joints added / removed / moved with the note a re-pin cleared, parts
   * added / removed / changed). Server-side only — never sent to the
   * client; the backup commit lists them under its subject.
   */
  changes?: string[];
  /**
   * What happened, for the outbound webhooks (`webhooks/`): set by a handler,
   * emitted by `handleWorkbenchRequest` once the change set has committed.
   * Server-side only, like `changes`.
   */
  events?: DomainEvent[];
}

export interface WorkbenchDeps {
  designs: DesignStore;
  /** the definition library every candidate is validated against */
  loadDb: () => Awaitable<Db>;
  /** Database-only ledger readiness; never executes SQL or imports runtime entries. */
  moduleMigrationStatus?: (id: string, files: readonly { path: string; sha256: string }[]) => Promise<string[]>;
  /**
   * A token that changes whenever the stored catalog does (storage seams).
   * Given one, the unit of work loads `loadDb()` once
   * per catalog version instead of once per request. Absent: every request
   * loads its own.
   */
  catalogVersion?: () => Awaitable<string | undefined>;
  /**
   * A token that changes whenever anything the catalog holds changes (every record, document and
   * saved version). Given one, derived list results are kept per token (`storage/read-memo.ts`).
   */
  snapshotVersion?: () => Promise<string>;
  /**
   * The structure lines the backend keeps (Postgres: `structure_line`, `pg/structure.ts`): where
   * used, and a parent's stored lines. Each answers undefined while the lines are not current;
   * absent (the file backend), every read asks the model.
   */
  structure?: StructureSource;
  /**
   * The attribute index the backend keeps (Postgres: `item_attr`, `pg/item-attrs.ts`): the records
   * (`<entity kind>\0<slug>`) passing every filter, undefined while the index is not current;
   * absent (the file backend), `/api/items` filters from the records.
   */
  itemAttrs?: { match(filters: readonly AttributeFilter[]): Promise<Set<string> | undefined> };
  /**
   * Server search over the backend's indexes (Postgres: `pg/search.ts`), for `GET /api/search`;
   * absent (the file backend), that route answers 501 and the app filters what it holds.
   */
  search?: SearchIndex;
  /** Stored answers of POSTs sent with an `Idempotency-Key` (Postgres: `pg/idempotency.ts`); absent, the header is ignored. */
  idempotency?: IdempotencyStore;
  /**
   * Bytes by content address (`GET /api/blobs/:sha`, plan §5.3): any blob the
   * catalog names — uploads, saved artwork, depiction files. Absent → 501.
   */
  blob?: (sha256: string) => Promise<{ bytes: Uint8Array; mediaType: string; /** the file's own name, when the backend knows it (a pack's PDF) */ filename?: string } | undefined>;
  /**
   * The bytes stored under a content hash, whether or not the catalog names
   * them any more — a restore from the history brings an earlier photo back
   * (`history/api.ts`). Absent: photos are not restored.
   */
  blobByHash?: (sha256: string) => Promise<Uint8Array | undefined>;
  /**
   * The on-demand export (`GET /api/export`): the catalog as file text, the
   * same on every backend (`pg/export.ts`). Absent → 501.
   */
  exportCatalog?: () => Promise<CatalogExport>;
  /**
   * Commit a request's change set in the backend's own transaction (the
   * Postgres backend, `pg/`). Absent: `commitChangeSet` applies it through
   * the stores above (the file backend).
   */
  commit?: (set: ChangeSet, derive: ReadonlySet<DerivedKind>) => Promise<CommitResult>;
  /**
   * The derived records the commit recomputes when a save changes their inputs
   * (a module's reports and exports — `derived.ts`). Absent: none.
   */
  derived?: DerivedStore;
  /**
   * The four editable catalog files, when this host lets definitions be
   * edited. Optional so a read-only host — or a test that only cares about
   * designs — can leave it out; `/api/definitions` then says so in words.
   */
  definitions?: DefinitionStore;
  /** drawing-sheet sidecars; optional so a design-only host can leave it out */
  drawings?: DrawingStore;
  /**
   * The part-number configuration as stored, unparsed (the catalog's
   * `part-numbers.json`) — for `GET /api/part-numbers`, so the browser's PN
   * suggest reads today's file.
   */
  loadPartNumberFiles?: () => Awaitable<PartNumberFiles>;
  /** the organisation's default continuity test parameters (`WIREHUB_TEST_DEFAULTS`) */
  testDefaults?: TestParameters;
  /** the browser engine the HTML sheets are printed to PDF with (`WIREHUB_PDF_ENGINE_URL`, `render/browser-pdf.ts`); absent: the headless PDFs */
  pdfEngine?: PdfEngine;
  /**
   * The shared, content-addressed image asset store
   * — what the drawing photo picker lists and dedupes against. Optional so a
   * design-only host can leave it out; `GET /api/assets` then says so.
   */
  assets?: AssetStore;
  /** where records, versions and history name assets (`asset-remove.ts`); absent: no asset is ever removed */
  assetReferences?: AssetReferenceFinder;
  /**
   * Which stored 3D model each Library record shows (
   * `data/models.json`); the bytes are in `assets`. Optional like the rest —
   * absent, `/api/models` says so.
   */
  modelLinks?: ModelLinkStore;
  /** native tool-pack runs and their outputs (`tools/outputs.ts`; the database backend). Absent: board outputs are not offered */
  toolOutputs?: ToolOutputStore;
  /**
   * The generated cache of imported models (`models/cache.ts`,
   * `data/.model-cache/`, gitignored): `GET /api/assets/:id` serves from it
   * what the asset store does not hold.
   */
  modelCache?: ModelCache;
  /** photo thumbnails (`thumbnails.ts`): derived, rebuilt from the photo on a miss; absent → drawn per request */
  thumbnails?: ThumbnailCache;
  /** released revision renders by render key (`document-cache.ts`, `docs/document-manifest.md`); absent → rendered per request */
  documentCache?: DocumentCache;
  /** STL/STEP/GLB → the stored GLB; injectable for tests (the real one forks the STEP child) */
  convertModel?: (bytes: Uint8Array, name: string) => Promise<ConvertedModel>;
  /** the controlled lists (`data/vocab/*.json`); optional so a read-only host can leave it out */
  vocab?: VocabStore;
  /**
   * The generated tag table and the review file it is built from
   * (`data/tags/*`). Given one, every definition write rebuilds the table, so
   * it never goes stale behind a Library save.
   */
  tags?: TagStore;
  /** the wire parts library and stock recipes; optional like the rest */
  wireLibrary?: WireLibraryStore;
  /** the board build files (`data/builds/*.json`); optional like the rest */
  builds?: BuildsStore;
  /**
   * The artwork store (`depictions.ts`). Given here, artwork writes are
   * staged and commit with the rest of a change set (B7); the artwork routes
   * themselves still answer through `DepictionDeps`.
   */
  depictions?: DepictionStore;
  /** catalog documents by path (`storage/doc-store.ts`): the `doc` change-set kind */
  docs?: DocStore;
  /** binary catalog files by path (`data/art/…`, a pack's art): the `catalog-file` change-set kind */
  files?: CatalogFileStore;
  /** today, YYYY-MM-DD, for a record's date (injected by tests) */
  today?: () => string;
  /**
   * Saved, locked design versions (
   * `data/designs/_versions/`); optional like the rest.
   */
  versions?: VersionStore;
  /** now, as an ISO time stamp, for a version's `savedAt` (injected by tests) */
  now?: () => string;
  /** who is using a studio without a login (`WIREHUB_LOCAL_USER`, else git's user.name) */
  localUser?: StudioUser;
  /** Opaque local recovery namespace. Never return the catalog path or raw organisation id. */
  draftScope?: (user: StudioUser) => string | undefined;
  /**
   * The optional git export (`WIREHUB_GIT_AUTOCOMMIT=true` on the standalone
   * server). Absent → `GET /api/backup` answers "off".
   */
  backup?: BackupControl;
  /**
   * Edit locks: the lease table the transports'
   * lock layer (`locks/lock-api.ts`) reads before a request reaches this
   * router. Absent → no locks; writes are guarded by If-Match alone.
   */
  locks?: LockStore;
  /** per-person UI preferences (`GET`/`PUT /api/me/prefs`, `user-prefs.ts`); absent → the routes answer 404 and the browser keeps its own */
  userPrefs?: UserPrefsStore;
  /** workshop inventory (`/api/inventory/…`, `inventory/`); absent → the routes answer 501 */
  inventory?: InventoryStore;
  /** test results on built units (`/api/units/…`, `units/`); absent → results cannot be recorded */
  unitTests?: UnitTestStore;
  /** dated supplier offers (`/api/inventory/offers`, `sourcing/offers.ts`); absent → those routes answer 501 */
  offers?: OfferStore;
  /** change orders and deviations (`/api/changes/…`, `changes/`); absent → the routes answer 501 */
  changes?: ChangeStore;
  /** set only inside a change order's release (`changes/release.ts`): the release steps record it and accept it for an approval */
  changeRelease?: { number: string };
  /** now, epoch ms, for lease times (injected by tests) */
  lockClock?: () => number;
  /** what changed, for `GET /api/events` (`events.ts`); absent → no stream */
  events?: EventHub;
  /**
   * What the browser shows about this instance (`GET /api/me`): a development
   * instance's banner (§8.7), and whether people, invitations and API tokens
   * exist (the database backend with sign-in on).
   */
  instance?: { env?: 'dev' | 'prod'; accounts?: boolean };
  /**
   * True while the hub has no organisation yet (the database backend before
   * first-run setup, plan §9.1): every route but `/api/setup` answers 503.
   */
  setupMode?: () => boolean;
  /**
   * The deployment's modules (`modules.config.ts`, `docs/modules.md`): their
   * validation rules run with `validateDesign`, their integrations answer
   * under `/api/modules/<id>/…`. Absent → none.
   */
  modules?: ModuleRegistry;
  /**
   * Runtime code modules (`code-modules/`, `specs/runtime-modules.md`): the host
   * that loads the installed ones into `modules` (a live registry). Absent → a
   * pack that carries code is refused and `/api/code-modules` answers 501.
   */
  codeModules?: CodeModuleHost;
  /** Restarting from the UI (`system.ts`): the boot id and the drain. Absent → `/api/system/restart` answers 501. */
  system?: SystemControl;
  /**
   * First-run setup (`setup.ts`): where domain modules' packs are installed
   * and the selection is kept. Absent → `/api/setup` answers 501.
   */
  setup?: SetupDeps;
  /**
   * The installed catalog packs (`packs.json`, layers and merged): which records came
   * from a pack. Those are read-only through the definition routes (fork to edit).
   */
  installedPacks?: () => Awaitable<InstalledPacks>;
  /**
   * The store indexes this deployment trusts (`store.ts`): absent → read from
   * `WIREHUB_STORE_INDEXES` on each request.
   */
  store?: StoreDeps;
  /**
   * Jobs (`jobs/`, plan §2): module imports, model conversion and builds, and
   * the worker's housekeeping — run in this process (files) or by the worker
   * (pg). Absent → `/api/jobs` answers 501.
   */
  jobs?: JobService;
  /** Called after every committed change set (the model-cache trigger, §5.5). Never fails the request. */
  afterCommit?: (set: ChangeSet) => void | Promise<void>;
  /**
   * Change history (`history/`, cs-5k1.4): the database's change sets, or the
   * git log of a file catalog. Absent → `/api/history` answers 501.
   */
  history?: HistorySource;
  /**
   * The runtime settings (`runtime-settings.ts`): the environment as the server
   * reads it, with what was saved in Settings under it, kept current on every
   * catalog change. Absent → the process environment, and `/api/settings/runtime`
   * answers 501.
   */
  runtimeSettings?: RuntimeSettings;
  /**
   * Outbound event webhooks (`webhooks/`): queues a delivery per matching subscription.
   * Absent: no events are sent.
   */
  webhooks?: WebhookEmitter;
  /** `fetch` for webhook deliveries; injected by tests */
  webhookFetch?: typeof fetch;
}

/** `GET /api/part-numbers`' file half; `designs` and `drawings` come from the stores. */
export interface PartNumberFiles {
  /** `part-numbers.json`, or absent (the scheme's defaults) */
  scheme?: unknown;
}

/** The error body every failing endpoint returns. */
export interface ApiError {
  error: string;
  hint?: string;
  /** the validator's own findings — 422 only */
  issues?: Issue[];
}

function fail(status: number, error: string, hint?: string, issues?: Issue[]): ApiResponse {
  const body: ApiError = { error, ...(hint === undefined ? {} : { hint }) };
  if (issues !== undefined) body.issues = issues;
  return { status, body };
}

function ok(body: unknown, status = 200, headers?: Record<string, string>): ApiResponse {
  return { status, body, ...(headers === undefined ? {} : { headers }) };
}

/* ------------------------------------------------------------------ *
 * Shared checks
 * ------------------------------------------------------------------ */

const ID_RULE =
  'Ids are lowercase words joined by hyphens, like `rj45-patch-t568b` — no spaces, capitals, dots or slashes.';

function badId(value: unknown, what: string): ApiResponse {
  return fail(
    400,
    `${JSON.stringify(String(value))} cannot be used as ${what}.`,
    ID_RULE,
  );
}

function notFound(id: string): ApiResponse {
  return fail(
    404,
    `There is no design called '${id}'.`,
    'Pick one from the design list, or make a new one with New.',
  );
}

function alreadyExists(id: string): ApiResponse {
  return fail(
    409,
    `A design called '${id}' already exists.`,
    `Choose a different id, or open '${id}' and edit it instead.`,
  );
}

/**
 * The structural gate an untrusted body passes before the validator sees it.
 *
 * `validateDesign` answers "is this cable buildable"; it assumes it was handed
 * a design. This answers "is this a design at all", in the same plain voice —
 * a truncated upload or a pasted definition file should say so, not throw.
 */
export function readDesignBody(value: unknown): { ok: true; design: CableDesign } | { ok: false; response: ApiResponse } {
  const say = (error: string, hint: string): { ok: false; response: ApiResponse } => ({
    ok: false,
    response: fail(400, error, hint),
  });

  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return say(
      'That is not a cable design document.',
      'The body of this request has to be a single design object.',
    );
  }
  const candidate = value as Partial<CableDesign>;
  if (!isReadableSchemaVersion(candidate.schemaVersion)) {
    return say(
      `This document says it is schema version ${JSON.stringify(candidate.schemaVersion)}, and this hub reads versions 1 to ${MAX_SCHEMA_VERSION}.`,
      'It was probably written by a different (or much older) version of the tool.',
    );
  }
  if (!isDesignId(candidate.id)) {
    return say(
      `${JSON.stringify(String(candidate.id))} cannot be used as this design's id.`,
      ID_RULE,
    );
  }
  if (typeof candidate.label !== 'string' || candidate.label.trim() === '') {
    return say(
      'This design has no name.',
      'Give it a label — the sentence a builder would read at the top of the build sheet.',
    );
  }
  // provenance is advisory on a working copy (a `missing-src` finding); only its shape is checked
  if (candidate.src !== undefined && typeof candidate.src !== 'string') {
    return say(
      'This design\'s source note is not text.',
      'src is a sentence saying where the information comes from — or leave it empty for now.',
    );
  }
  const instances = candidate.instances;
  if (
    typeof instances !== 'object' ||
    instances === null ||
    !Array.isArray(instances.connectors) ||
    !Array.isArray(instances.segments) ||
    !Array.isArray(instances.components) ||
    !Array.isArray(instances.pcbas)
  ) {
    return say(
      'This design is missing its parts list.',
      'A design needs connectors, segments, components and pcbas lists, even when some of them are empty.',
    );
  }
  if (instances.subassemblies !== undefined && !Array.isArray(instances.subassemblies)) {
    return say('This design\'s sub-assemblies are not a list.', 'instances.subassemblies is a list of { id, def, rev? } — or leave it out.');
  }
  if (!Array.isArray(candidate.joints)) {
    return say(
      'This design is missing its joints list.',
      'A design with nothing soldered yet still needs an empty joints list.',
    );
  }
  // an older document (a tab opened before the migration, an imported file)
  // is stored at the one current version (migrate-schema.ts)
  const design = candidate.src === undefined ? { ...(value as CableDesign), src: '' } : (value as CableDesign);
  return { ok: true, design: upgradeDesignSchema(design).design };
}

/**
 * Rule 1, in one place: saving preserves work, it does not certify it
 * (`save-policy.ts`). Only a finding that makes the document unrepresentable
 * (two parts with one id, a sub-assembly placing itself, a malformed field)
 * refuses the save; every other error and warning is saved with the design
 * and handed back as `findings`. A deliberate release still refuses on errors.
 */
async function validated(deps: WorkbenchDeps, design: CableDesign): Promise<{ refusal: ApiResponse } | { findings: Issue[] }> {
  // a design placing sub-assemblies is checked against the designs it places
  const db = await withDesignLibrary(deps, design, await deps.loadDb());
  const modules = deps.modules;
  const issues = [...validateDesign(design, db), ...(modules?.validate(design, db) ?? [])];
  const blocking = integrityIssues(issues);
  if (blocking.length === 0) return { findings: issues };
  return {
    refusal: fail(
      422,
      blocking.length === 1
        ? `'${design.id}' cannot be stored as it stands.`
        : `'${design.id}' has ${blocking.length} things that stop it being stored.`,
      'Nothing was written — the stored design is untouched. These make the document ambiguous (not a design judgement); fix them and save again.',
      blocking,
    ),
  };
}

/**
 * What a save kept as findings, as a response header (`X-WireHub-Findings:
 * 2 problems, 1 warning to look at`) — the body stays the stored design. The
 * full list is `GET /api/designs/:id/issues`; the editor computes its own.
 */
function findingsHeader(findings: Issue[]): Record<string, string> {
  const line = savedWithFindings(findings);
  return line === undefined ? {} : { 'X-WireHub-Findings': line };
}

/**
 * `GET /api/designs/:id/issues`: what the stored working copy's checks find —
 * errors, warnings and notes, the save's own validation (`validated`) without
 * a save. For scripts and agents; the editor checks as it edits.
 */
async function designIssues(deps: WorkbenchDeps, id: DesignId): Promise<ApiResponse> {
  const design = await deps.designs.read(id);
  if (design === undefined) return notFound(id);
  const db = await withDesignLibrary(deps, design, await deps.loadDb());
  const issues = [...validateDesign(design, db), ...(deps.modules?.validate(design, db) ?? [])];
  const count = (severity: string): number => issues.filter((i) => i.severity === severity).length;
  return ok({ id, errors: count('error'), warnings: count('warning'), issues }, 200, { ETag: contentETag(design) });
}

/** `{ newId, newLabel }`, the body duplicate and rename share. */
function readMoveBody(
  value: unknown,
  action: string,
): { ok: true; newId: DesignId; newLabel: string | undefined } | { ok: false; response: ApiResponse } {
  const body = (typeof value === 'object' && value !== null ? value : {}) as {
    newId?: unknown;
    newLabel?: unknown;
  };
  if (!isDesignId(body.newId)) {
    return {
      ok: false,
      response: fail(
        400,
        `${JSON.stringify(String(body.newId))} cannot be used as the new id.`,
        `${ID_RULE} Pick a name for the ${action} and try again.`,
      ),
    };
  }
  if (body.newLabel !== undefined && (typeof body.newLabel !== 'string' || body.newLabel.trim() === '')) {
    return {
      ok: false,
      response: fail(
        400,
        'The new name is empty.',
        'Give the design a label — the sentence a builder would read at the top of the build sheet.',
      ),
    };
  }
  return {
    ok: true,
    newId: body.newId,
    newLabel: typeof body.newLabel === 'string' ? body.newLabel : undefined,
  };
}

/* ------------------------------------------------------------------ *
 * Endpoints
 * ------------------------------------------------------------------ */

/**
 * The cable list needs more than `DesignStore.list()`'s id+label — see
 * `cable-list.ts`. Reading each design back is one extra file read per design
 * (`list()` already read every one once, for its label); at the catalog's
 * current and near-future size that is cheaper than teaching `DesignStore` a
 * second, richer listing shape for one caller.
 */
async function getDesigns(deps: WorkbenchDeps): Promise<ApiResponse> {
  return memoised(deps, 'designs', () => designList(deps));
}

async function designList(deps: WorkbenchDeps): Promise<ApiResponse> {
  const db = await deps.loadDb();
  let wireVendors: Record<string, string> | undefined;
  try {
    const recipes = (await deps.wireLibrary?.read())?.recipes;
    // one db read for the whole list (was one per recipe)
    const makers = new Map((db.vocab?.manufacturers?.entries ?? []).map((e) => [e.id, e.label] as const));
    wireVendors = recipes === undefined ? undefined : Object.fromEntries(recipes.flatMap((r) => (r.manufacturer === undefined ? [] : [[r.id, makers.get(r.manufacturer) ?? r.manufacturer]])));
  } catch {
    wireVendors = undefined;
  }
  const listContext: CableListContext = wireVendors === undefined ? {} : { wireVendors };
  const designs: CableListEntry[] = [];
  const summaries = await deps.designs.list();
  // where used: the designs that place each one as a sub-assembly
  const all: CableDesign[] = [];
  for (const summary of summaries) {
    const design = await deps.designs.read(summary.id);
    if (design !== undefined) all.push(design);
  }
  const placing = all.filter((design) => (design.instances.subassemblies ?? []).length > 0);
  for (const summary of summaries) {
    const row = await listRow(summary);
    const used = usedInFeature(subassemblyParents(placing, summary.id));
    designs.push(used === undefined ? row : { ...row, features: [...row.features, used] });
  }
  return ok({ designs });

  async function listRow(summary: { id: string; label: string }): Promise<CableListEntry> {
    const design = await deps.designs.read(summary.id);
    // gone between the list() read and this one (a concurrent delete) — a
    // plain fallback row beats dropping it from the count silently
    if (design === undefined) {
      return {
        id: summary.id,
        label: summary.label,
        status: 'active',
        source: summary.label,
        destination: '',
        destinationMain: '',
        destinationShort: '',
        wires: [],
        features: [],
        wireLabels: [],
        boardLabels: [],
        partCount: 0,
        jointCount: 0,
        partNumbers: [],
        partNumber: { basis: 'none', note: 'No part number assigned yet' },
      };
    }
    // the drawing's PN and lengths and the parts' PNs make the row findable by part number
    let drawing: CableListPnContext['drawing'];
    try {
      drawing = (await deps.drawings?.read(summary.id))?.meta;
    } catch {
      drawing = undefined;
    }
    const entry = cableListEntry(design, db, {
      ...listContext,
      ...(drawing === undefined ? {} : { drawing }),
    });
    if (deps.versions === undefined) return entry;
    // the release chip: current saved rev + unreleased changes
    const release = await workingStatus(deps, summary.id, design, { db });
    return {
      ...entry,
      ...(release.basedOnRev === undefined ? {} : { rev: release.basedOnRev }),
      ...(release.basedOnLabel === undefined ? {} : { revLabel: release.basedOnLabel }),
      ...(release.basedOnReleased === undefined ? {} : { revReleased: release.basedOnReleased }),
      ...(release.releasedLabel === undefined ? {} : { releasedLabel: release.releasedLabel }),
      unreleased: release.unreleased,
    };
  }
}

async function getDesign(deps: WorkbenchDeps, id: DesignId): Promise<ApiResponse> {
  const design = await deps.designs.read(id);
  return design === undefined ? notFound(id) : ok(design, 200, { ETag: contentETag(design) });
}

/**
 * Validate-then-write. The id in the path is the one that counts.
 *
 * Stale-write guard ( absorbing): a
 * caller that sends `If-Match` is asking "is this still the version I loaded?"
 * — read the version on disk *right now*, before validating or writing
 * anything, and refuse with 409 the moment it disagrees. A caller that sends
 * nothing is refused with 428: it cannot know what it would overwrite.
 */
async function putDesign(deps: WorkbenchDeps, id: DesignId, body: unknown, ifMatch: string | undefined, user?: StudioUser): Promise<ApiResponse> {
  // a design a pack ships is the pack's: fork (duplicate) to edit
  const origin = await packOwnerOf(deps, `designs/${id}.json`, id);
  if (origin !== undefined) return packRecordRefusal('design', id, origin, `POST /api/designs/${id}/duplicate copies it under a new id of your own.`);
  const parsed = readDesignBody(body);
  if (!parsed.ok) return parsed.response;
  if (parsed.design.id !== id) {
    return fail(
      400,
      `This save is for '${id}', but the document says its id is '${parsed.design.id}'.`,
      "Use Rename to change a design's id — saving cannot move it.",
    );
  }
  const current = await deps.designs.read(id);
  if (current === undefined) return notFound(id);
  const guard = checkIfMatch(ifMatch, contentETag(current), 'design', id);
  if (guard !== undefined) return guard;
  const move = refuseLifecycleMove(`The design '${id}'`, current, parsed.design, user);
  if (move !== undefined) return move;

  const checked = await validated(deps, parsed.design);
  if ('refusal' in checked) return checked.refusal;
  const taken = await refuseTakenDesignNumber(deps, id, 'productRef', parsed.design.productRef, current.productRef);
  if (taken !== undefined) return taken;

  await deps.designs.write(id, parsed.design);
  const stored = await deps.designs.read(id);
  const changes = designChangeLines(current, stored ?? parsed.design);
  const saved = stored ?? parsed.design;
  const subject = { kind: 'design', id, label: saved.label };
  const pn = pnAssignedEvent(subject, 'productRef', current.productRef, saved.productRef);
  const moved = lifecycleEvent(subject, current, saved);
  return {
    ...ok(stored, 200, stored === undefined ? undefined : { ETag: contentETag(stored), ...findingsHeader(checked.findings) }),
    ...(changes.length === 0 ? {} : { changes }),
    events: [{ type: 'design.saved', subject, summary: { action: 'updated', changes: clip(changes), instances: instanceCounts(saved), joints: saved.joints.length } }, ...(pn === undefined ? [] : [pn]), ...(moved === undefined ? [] : [moved])],
  };
}

/** What a design holds, as counts, for an event's summary. */
function instanceCounts(design: CableDesign): Record<string, number> {
  const i = design.instances;
  return { connectors: i.connectors.length, segments: i.segments.length, components: i.components.length, pcbas: i.pcbas.length, mechanical: (i.mechanical ?? []).length };
}

async function postDesign(deps: WorkbenchDeps, body: unknown): Promise<ApiResponse> {
  const parsed = readDesignBody(body);
  if (!parsed.ok) return parsed.response;
  const id = parsed.design.id;
  if (await deps.designs.has(id)) return alreadyExists(id);

  const checked = await validated(deps, parsed.design);
  if ('refusal' in checked) return checked.refusal;

  await deps.designs.write(id, parsed.design);
  const created = await deps.designs.read(id);
  const made = created ?? parsed.design;
  const subject = { kind: 'design', id, label: made.label };
  const pn = pnAssignedEvent(subject, 'productRef', undefined, made.productRef);
  return { ...ok(created, 201, created === undefined ? undefined : { ETag: contentETag(created), ...findingsHeader(checked.findings) }), events: [{ type: 'design.saved', subject, summary: { action: 'created', instances: instanceCounts(made), joints: made.joints.length } }, ...(pn === undefined ? [] : [pn])] };
}

async function duplicateDesign(deps: WorkbenchDeps, id: DesignId, body: unknown): Promise<ApiResponse> {
  const source = await deps.designs.read(id);
  if (source === undefined) return notFound(id);
  const move = readMoveBody(body, 'copy');
  if (!move.ok) return move.response;
  if (await deps.designs.has(move.newId)) return alreadyExists(move.newId);

  // a copy is a new part: it does not inherit the original's product reference (a number is never reused)
  const { productRef: _original, ...inherited } = source;
  const copy: CableDesign = {
    ...inherited,
    id: move.newId,
    label: move.newLabel ?? `${source.label} (copy)`,
    // provenance travels with the facts: the copy states its own descent so a
    // reader is never left guessing where the numbers came from
    src: `${source.src} — duplicated from design '${id}' in WireHub.`,
  };
  const checked = await validated(deps, copy);
  if ('refusal' in checked) return checked.refusal;

  await deps.designs.write(move.newId, copy);
  const created = await deps.designs.read(move.newId);
  return { ...ok(created, 201, created === undefined ? undefined : { ETag: contentETag(created) }), events: [{ type: 'design.saved', subject: { kind: 'design', id: move.newId, label: (created ?? copy).label }, summary: { action: 'duplicated', from: id } }] };
}

/**
 * Rename = write the new file, then remove the old one, in that order: an
 * interruption between the two leaves both copies rather than none.
 */
async function renameDesign(deps: WorkbenchDeps, id: DesignId, body: unknown, ifMatch: string | undefined): Promise<ApiResponse> {
  const source = await deps.designs.read(id);
  if (source === undefined) return notFound(id);
  const origin = await packOwnerOf(deps, `designs/${id}.json`, id);
  if (origin !== undefined) return packRecordRefusal('design', id, origin, `POST /api/designs/${id}/duplicate copies it under the new id.`);
  const guard = checkIfMatch(ifMatch, contentETag(source), 'design', id);
  if (guard !== undefined) return guard;
  const move = readMoveBody(body, 'design');
  if (!move.ok) return move.response;
  if (move.newId !== id && await deps.designs.has(move.newId)) return alreadyExists(move.newId);
  // the designs placing it name it by id
  if (move.newId !== id) {
    const used = usedAsSubassemblyRefusal(id, await designUse(deps, id), 'renamed');
    if (used !== undefined) return used;
  }

  const renamed: CableDesign = {
    ...source,
    id: move.newId,
    ...(move.newLabel === undefined ? {} : { label: move.newLabel }),
  };
  const checked = await validated(deps, renamed);
  if ('refusal' in checked) return checked.refusal;

  if (move.newId !== id && ((await deps.versions?.revisions(move.newId))?.length ?? 0) > 0) {
    return fail(409, `'${move.newId}' still has saved versions from an earlier design.`, 'Choose a different id.');
  }
  // the inventory follows the rename once it has committed (`inventory/design-ids.ts`); it never merges two designs' stock
  const held = move.newId === id ? undefined : await inventoryRecordsOf(deps, move.newId);
  if (held !== undefined) return fail(409, `The inventory still has ${held} under '${move.newId}' from an earlier design.`, 'Choose a different id.');
  await deps.designs.write(move.newId, renamed);
  if (move.newId !== id) {
    await deps.designs.remove(id);
    // the drawing details belong to the cable, whatever it is called now
    await deps.drawings?.move(id, move.newId);
    // …and so do its released revisions
    await deps.versions?.move(id, move.newId);
  }
  const stored = await deps.designs.read(move.newId);
  return { ...ok(stored, 200, stored === undefined ? undefined : { ETag: contentETag(stored) }), events: [{ type: 'design.saved', subject: { kind: 'design', id: move.newId, label: (stored ?? renamed).label }, summary: { action: move.newId === id ? 'relabelled' : 'renamed', ...(move.newId === id ? {} : { previousId: id }) } }] };
}

/**
 * Rule 3: a delete carries the id back as a confirm token, so a stray request
 * — a double-click, a replayed fetch, a script with the wrong variable — cannot
 * remove a design on its own.
 *
 * A design placed as a sub-assembly in another is refused, naming the
 * designs (and saved versions) that place it (`assemblies.ts`).
 */
async function deleteDesign(deps: WorkbenchDeps, id: DesignId, body: unknown): Promise<ApiResponse> {
  if (!await deps.designs.has(id)) return notFound(id);
  const origin = await packOwnerOf(deps, `designs/${id}.json`, id);
  if (origin !== undefined) return packRecordRefusal('design', id, origin, `to keep a changed copy, POST /api/designs/${id}/duplicate; the pack's own designs go with the pack (Library, Packs, Disable).`);
  const confirm = (typeof body === 'object' && body !== null ? (body as { confirm?: unknown }).confirm : undefined);
  if (confirm !== id) {
    return fail(
      400,
      `Deleting '${id}' has to be confirmed.`,
      `Nothing was deleted. Confirm by sending the design's own id ('${id}') back as the confirmation.`,
    );
  }
  const used = usedAsSubassemblyRefusal(id, await designUse(deps, id), 'deleted');
  if (used !== undefined) return used;
  const released = await deps.versions?.revisions(id) ?? [];
  if (released.length > 0) {
    return fail(
      409,
      `'${id}' has ${released.length === 1 ? 'a saved version' : `${released.length} saved versions`} (Rev ${released.join(', ')}), so it cannot be deleted.`,
      "Released revisions are kept for good. Set the cable's status to Retired instead.",
    );
  }
  // stock, builds and batches name the design for good, like its saved revisions
  const stocked = await inventoryRecordsOf(deps, id);
  if (stocked !== undefined) return fail(409, `'${id}' has ${stocked} in the inventory, so it cannot be deleted.`, "Inventory records are kept for good. Set the cable's status to Retired instead.");
  await deps.designs.remove(id);
  await deps.drawings?.remove(id);
  return { ...ok({ deleted: id }), events: [{ type: 'design.deleted', subject: { kind: 'design', id }, summary: {} }] };
}

/* ------------------------------------------------------------------ *
 * Drawing sidecars
 * ------------------------------------------------------------------ */

async function drawingRequest(
  method: string,
  id: string,
  action: string | undefined,
  rest: string[],
  body: unknown,
  deps: WorkbenchDeps,
  ifMatch: string | undefined,
): Promise<ApiResponse> {
  if (!isDesignId(id)) return badId(id, 'a design id');
  if (deps.drawings === undefined) {
    return fail(501, 'This hub does not keep drawing details.', 'The drawing sheet still renders; its title block just cannot be saved here.');
  }
  if (!await deps.designs.has(id)) {
    return fail(404, `There is no design called '${id}' to keep drawing details for.`, 'Save the design first, then its drawing details.');
  }
  const drawings = deps.drawings;
  // one version per sidecar (meta + photo): either save must quote it
  const tagOf = async (): Promise<Record<string, string>> => ({ ETag: contentETag(await drawings.read(id)) });
  if (action === undefined) {
    if (method === 'GET') {
      const orgDefaults = await effectiveTestDefaults(deps);
      return ok({ ...(await drawings.read(id)), ...(orgDefaults === undefined ? {} : { testDefaults: orgDefaults }) }, 200, await tagOf());
    }
    if (method !== 'PUT') return methodNotAllowed(method, ['GET', 'PUT']);
    const guard = checkIfMatch(ifMatch, contentETag(await drawings.read(id)), 'drawing', id);
    if (guard !== undefined) return guard;
    const parsed = readDrawingMeta(body);
    if (!parsed.ok) {
      return fail(422, 'Those drawing details could not be saved.', `Nothing was changed. ${parsed.problems.join(' ')}`);
    }
    const previousPn = (await drawings.read(id)).meta.partNumber;
    const taken = await refuseTakenDesignNumber(deps, id, 'drawing', parsed.meta.partNumber, previousPn);
    if (taken !== undefined) return taken;
    await drawings.writeMeta(id, parsed.meta);
    const pn = pnAssignedEvent({ kind: 'design', id }, 'drawing', previousPn, parsed.meta.partNumber);
    return { ...ok(parsed.meta, 200, await tagOf()), ...(pn === undefined ? {} : { events: [pn] }) };
  }
  if (action === 'photo' && rest.length === 0) {
    if (method !== 'PUT') return methodNotAllowed(method, ['PUT']);
    const guard = checkIfMatch(ifMatch, contentETag(await drawings.read(id)), 'drawing', id);
    if (guard !== undefined) return guard;
    const parsed = readPhoto(body);
    if (!parsed.ok) return fail(422, 'That photo could not be saved.', `Nothing was changed. ${parsed.problem}`);
    await drawings.writePhoto(id, parsed.photo);
    const stored = await drawings.read(id);
    return ok(stored.photo === undefined ? {} : { photo: stored.photo }, 200, await tagOf());
  }
  return fail(404, `/api/drawings/${id}/${action} is not part of the server API.`, `Try one of: ${ROUTES.join('; ')}.`);
}

/* ------------------------------------------------------------------ *
 * Part-number data — what the PN suggest and the title blocks read, live
 * ------------------------------------------------------------------ */

async function getPartNumbers(deps: WorkbenchDeps): Promise<ApiResponse> {
  if (deps.loadPartNumberFiles === undefined) {
    return fail(501, 'This hub does not keep part-number data.', 'Part numbers still print from the drawings.');
  }
  const files = await deps.loadPartNumberFiles();
  const designs: CableDesign[] = [];
  for (const summary of await deps.designs.list()) {
    const design = await deps.designs.read(summary.id);
    if (design !== undefined) designs.push(design);
  }
  const drawings: Record<string, unknown> = {};
  for (const design of designs) {
    try {
      const meta = (await deps.drawings?.read(design.id))?.meta;
      if (meta !== undefined && Object.keys(meta).length > 0) drawings[design.id] = meta;
    } catch {
      // an unreadable sidecar just has no PN to offer
    }
  }
  return ok({ ...files, designs, drawings });
}

/* ------------------------------------------------------------------ *
 * Catalog reads
 * ------------------------------------------------------------------ */

/** Every design's drawing details (title-block PN, lengths) — photos left out. */
async function getDrawingIndex(deps: WorkbenchDeps): Promise<ApiResponse> {
  if (deps.drawings === undefined) {
    return fail(501, 'This hub does not keep drawing details.', 'The drawing sheet still renders; its title block just has nothing saved.');
  }
  const drawings: Record<string, unknown> = {};
  for (const summary of await deps.designs.list()) {
    try {
      const meta = (await deps.drawings.read(summary.id)).meta;
      if (Object.keys(meta).length > 0) drawings[summary.id] = meta;
    } catch {
      // an unreadable sidecar has nothing to show
    }
  }
  return ok({ drawings });
}

/* ------------------------------------------------------------------ *
 * The shared asset store — list only; a photo is added to it by saving one
 * through `/api/drawings/:id/photo`, which dedups automatically.
 * ------------------------------------------------------------------ */

async function getAssets(deps: WorkbenchDeps): Promise<ApiResponse> {
  if (deps.assets === undefined) {
    return fail(501, 'This hub does not keep a shared asset library.', 'Uploaded photos still work; there is just nothing to pick from.');
  }
  // the picker's whole list, thumbnails included — the internal tool's own
  // scale (a few dozen photos at most) makes this simpler than a second,
  // per-asset byte-fetching round trip for every thumbnail
  const assets = deps.assets;
  // the photo picker's list: images only (a vendor's PDF is not a photo)
  const list = [];
  for (const summary of (await assets.list()).filter(isImageAsset)) list.push((await assetSummaryWithDataUri(assets, summary.id)) ?? summary);
  return ok({ assets: list });
}

/** Every stored file, bytes left out — what a wire stock's vendor documents link to. */
async function getAssetIndex(deps: WorkbenchDeps): Promise<ApiResponse> {
  if (deps.assets === undefined) {
    return fail(501, 'This hub does not keep a shared asset library.', 'There are no stored files to link.');
  }
  // models are listed by `/api/models`: a GLB is not a vendor document
  return ok({ assets: (await deps.assets.list()).filter((asset) => !isModelAsset(asset) && !isFontAsset(asset)) });
}

const ASSET_ID = /^[0-9a-f]{64}$/;

/** One stored file's bytes, as its own type — so a PDF datasheet opens in the browser. */
async function getAssetFile(deps: WorkbenchDeps, id: string): Promise<ApiResponse> {
  if (deps.assets === undefined) {
    return fail(501, 'This hub does not keep a shared asset library.', 'There are no stored files to open.');
  }
  if (!ASSET_ID.test(id)) return badId(id, 'an asset id (64 hex characters)');
  const found = await deps.assets.get(id);
  if (found === undefined) {
    // an imported 3D model lives in the generated cache, not the asset store
    const model = await cachedModelFile(modelDepsOf(deps), id);
    if (model !== undefined) return model;
    // a vendor PDF a data pack shipped (`docs/`, `assets/`) is held by content address, not in the asset library: it opens in the app the same way
    const packed = deps.blob === undefined ? undefined : await deps.blob(id);
    if (packed?.mediaType === 'application/pdf') return { status: 200, body: null, bytes: packed.bytes, contentType: 'application/pdf', headers: { 'x-content-type-options': 'nosniff' } };
    return fail(404, `No stored file ${id}.`, 'It may have been removed from data/assets/.');
  }
  return { status: 200, body: null, bytes: new Uint8Array(found.bytes), contentType: found.record.mime };
}

/* ------------------------------------------------------------------ *
 * The router
 * ------------------------------------------------------------------ */

/**
 * Every route, for the `/api` index, the 404's hint and the route table (`api-routes.ts`: the
 * OpenAPI document, pages, idempotent retries). A new route goes into its module's `*_ROUTES`;
 * `api-routes.server.test.ts` fails on a route a handler documents but this index leaves out.
 */
export const ROUTES = [
  'GET    /api/openapi.json',
  'GET    /api/search?q=&type=&lifecycle=&limit=&cursor=',
  'GET    /api/designs',
  'GET    /api/designs/:id',
  'GET    /api/designs/:id/issues',
  'PUT    /api/designs/:id',
  'POST   /api/designs',
  'POST   /api/designs/:id/duplicate',
  'POST   /api/designs/:id/rename',
  'DELETE /api/designs/:id',
  ...DESIGN_TAG_ROUTES,
  ...ASSEMBLY_ROUTES,
  'GET    /api/db',
  'GET    /api/structure/:type/:id',
  'GET    /api/structure/:type/:id/compare',
  'GET    /api/export',
  'GET    /api/blobs/:sha',
  'POST   /api/batch',
  'GET    /api/docs/*path',
  'PUT    /api/docs/*path',
  'DELETE /api/docs/*path',
  'GET    /api/part-numbers',
  ...HOME_ROUTES,
  ...CHANGE_ROUTES,
  ...DOCUMENT_ROUTES,
  ...CUTAWAY_ROUTES,
  'GET    /api/drawings',
  'GET    /api/drawings/:id',
  'PUT    /api/drawings/:id',
  'PUT    /api/drawings/:id/photo',
  'GET    /api/assets',
  'GET    /api/assets/index',
  'GET    /api/assets/:id',
  ...DEFINITION_ROUTES,
  ...MODEL_ROUTES,
  ...SETTINGS_ROUTES,
  ...PN_SETTINGS_ROUTES,
  ...RULES_ROUTES,
  ...PROCESSES_ROUTES,
  ...ITEM_ROUTES,
  ...RESOLVER_ROUTES,
  ...PRODUCT_ROUTES,
  ...REVISION_ROUTES,
  ...ADOPT_ROUTES,
  ...PINNED_ROUTES,
  ...PROPOSAL_ROUTES,
  ...EXPLORE_ROUTES,
  ...REPRESENTATION_ROUTES,
  ...FIRMWARE_ROUTES,
  ...KNOWLEDGE_ROUTES,
  ...ENCLOSURE_ROUTES,
  ...DEVICE_ROUTES,
  ...PRINT_ROUTES,
  ...WEBHOOK_ROUTES,
  ...RUNTIME_SETTINGS_ROUTES,
  ...MODULE_SETTINGS_ROUTES,
  ...VOCAB_ROUTES,
  ...WIRE_LIBRARY_ROUTES,
  ...BUILDS_ROUTES,
  ...ME_ROUTES,
  ...PREFS_ROUTES,
  ...INVENTORY_ROUTES,
  ...UNIT_ROUTES,
  'GET    /api/backup',
  'POST   /api/backup/retry',
  ...HISTORY_ROUTES,
  ...JOB_ROUTES,
  ...BOARD_OUTPUT_ROUTES,
  ...REPRO_ROUTES,
  ...CAD_PUBLISH_ROUTES,
  ...FIT_CONTEXT_ROUTES,
  'ANY    /api/modules/:module/…',
  'POST   /api/modules/:module/_import/:importer',
  'GET    /api/modules/:module/_export/:exporter',
  'GET    /api/setup',
  'POST   /api/setup',
  ...PACKS_ROUTES,
  ...CODE_MODULE_ROUTES,
  ...STORE_ROUTES,
  ...VERSION_ROUTES,
  ...LOCK_ROUTES,
  // answered ahead of this router (hono-adapter.ts, auth/gate.ts) or by a handler without its own list
  ...DEPICTION_ROUTES,
  'GET    /api/events',
  'GET    /api/people/directory',
  'GET    /api/settings/stores/preview?url=&key=',
  'GET    /api/settings/stores/key?url=',
  'GET    /api/settings/stores/check?url=',
  'GET    /api/settings/branding/fonts',
  'POST   /api/settings/branding/fonts',
  'GET    /api/structure/:type/:id/where-used',
  'GET    /api/structure/:type/:id/rollup?rev=',
  'GET    /api/structure/:type/:id/bom?rev=&format=',
  'PUT    /api/modules/:module/_import/:importer?fileName=',
  'PUT    /api/revisions/:kind/:id',
] as const;

/**
 * Percent-decode one path segment. A malformed escape decodes to itself,
 * which then fails the id check — the point is that `%2e%2e%2f` can never
 * become `../` *after* the check has run.
 */
function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function methodNotAllowed(method: string, allowed: string[]): ApiResponse {
  return fail(
    405,
    `${method} is not something this address accepts.`,
    `It answers ${allowed.join(' and ')}.`,
  );
}

/**
 * A module integration's route for `request` (`/api/modules/<module>/<path>`),
 * ready to run, or `undefined` when the path is not one.
 */
function findModuleRoute(request: ApiRequest, modules: ModuleRegistry | undefined, jobs?: WorkbenchDeps['jobs'], runtimeSettings?: () => WorkbenchDeps['runtimeSettings']): { writes?: boolean; run: () => Promise<ApiResponse> } | undefined {
  const [pathPart, query = ''] = request.path.split('?');
  const parts = (pathPart ?? '').split('/').filter((p) => p !== '').map(decodeSegment);
  if (parts[0] !== 'api' || parts[1] !== 'modules' || parts[2] === undefined) return undefined;
  const moduleId = parts[2];
  const sub = parts.slice(3).join('/');
  const method = request.method.toUpperCase();
  const integration = modules?.integrations().find((i) => i.module === moduleId && (i.routes ?? []).some((r) => r.method === method && r.path === sub));
  const route = integration?.routes?.find((r) => r.method === method && r.path === sub);
  if (route === undefined) {
    return { run: async () => fail(404, `${pathPart ?? ''} is not a route any module answers.`, 'Check the deployment\'s modules.config.ts.') };
  }
  const moduleJobs = moduleJobsFor(moduleId, jobs, modules, request.user);
  return {
    ...(route.writes === undefined ? {} : { writes: route.writes }),
    run: async () => {
      const out = await route.handle({
        ...(request.body === undefined ? {} : { body: request.body }),
        query: new URLSearchParams(query),
        ...(request.user === undefined ? {} : { user: request.user }),
        ...(moduleJobs === undefined ? {} : { jobs: moduleJobs }),
        // its declared settings (module API 1.5): the server's variable, else what an owner saved in Settings
        settings: moduleSettingsFor(moduleId, () => modules, runtimeSettings ?? (() => undefined)),
      });
      return { status: out.status, body: out.body };
    },
  };
}

/** `/api/modules/<module>/_import/<id>` and `_export/<id>` (`module-io.ts`). */
async function handleModuleIo(request: ApiRequest, io: ModuleIoPath, deps: WorkbenchDeps): Promise<ApiResponse> {
  const method = request.method.toUpperCase();
  if (io.kind === 'export') {
    if (method !== 'GET') return methodNotAllowed(method, ['GET']);
    const query = new URLSearchParams(request.path.split('?')[1] ?? '');
    return runExporter(deps.modules, io, query, async (id) => (isDesignId(id) ? deps.designs.read(id) : undefined), await deps.loadDb(), async (design, db) => {
      const parameters = (await deps.drawings?.read(design.id))?.meta.test;
      const defaults = await effectiveTestDefaults(deps);
      return deriveContinuityExport(design, db, {
        ...(parameters === undefined ? {} : { parameters }),
        ...(defaults === undefined ? {} : { defaults }),
      });
    });
  }
  if (method !== 'POST') return methodNotAllowed(method, ['POST']);
  // `job: true`: the importer runs as a job (the worker on Postgres) and keeps a plan to publish (§7.5)
  if ((request.body as { job?: unknown } | undefined)?.job === true) return startImportJob(request, io, deps);
  const db = await deps.loadDb();
  const ran = await runImporter(deps.modules, io, request.body, db);
  if (!ran.ok) return ran.response;
  const ids = new Set((await deps.designs.list()).map((d) => d.id));
  const { proposal, requests, extras } = proposalOf(ran.result, db, ids);
  if (!ran.accept) return ok({ accepted: false, proposal });
  const hasExtras = extras.boardParts.length > 0 || extras.depictions.length > 0;
  if (requests.length === 0 && !hasExtras) return fail(409, 'There is nothing new to add.', 'Every record in the proposal is already in the library.');
  const message = `Import ${(request.body as { fileName?: string }).fileName ?? 'a file'} with ${io.module}/${io.id}`;
  if (!hasExtras) {
    const done = await withWriteLock(() => runBatch({ ...request, body: { message, requests } }, deps));
    if (done.status >= 400) return done;
    return { ...done, body: { accepted: true, proposal } };
  }
  // placed parts and artwork stage beside the records, in the same change set
  return withWriteLock(async () => {
    const uow = new UnitOfWork(deps);
    for (const [i, item] of requests.entries()) {
      const answer = await routeWorkbenchRequest(batchItemRequest(item, request), uow.deps);
      if (answer.status >= 400) return { status: answer.status, body: { committed: false, failed: i, error: `Request ${i} was refused, so nothing was written.`, result: answer.body } };
    }
    try {
      const { keptDepictions } = await stageImportExtras(uow.deps, extras);
      for (const id of keptDepictions) proposal.existing.push(`depictions/${id}`);
      if (proposal.depictions !== undefined) proposal.depictions = proposal.depictions.filter((id) => !keptDepictions.includes(id));
    } catch (error) {
      if (error instanceof ImportExtrasRefused) return fail(422, error.message, 'Nothing was written.');
      throw error;
    }
    if (uow.changes.length === 0) return fail(409, 'There is nothing new to add.', 'Every record in the proposal is already in the library.');
    const committed = await commitUnit(uow, { method: 'POST', path: request.path, body: { message }, ...(request.user === undefined ? {} : { user: request.user }) }, { status: 200, body: { accepted: true, proposal } });
    if (committed.status < 400) await publishCatalog(deps);
    return committed;
  });
}

/** The store's deps: the deployment's indexes, and where the stores added in Settings are kept. */
export function storeDepsOf(deps: WorkbenchDeps): StoreDeps {
  return { ...(deps.store ?? storeIndexesFromEnv(runtimeEnv(deps))), ...(deps.docs === undefined ? {} : { docs: deps.docs }) };
}

/**
 * The whole API surface, one request in a unit of work (storage seams):
 * the router runs against staged stores, and what it
 * staged is committed in one step once it has answered < 400 — a refusal
 * never writes. Mutating requests run one at a time (`withWriteLock`), so the
 * If-Match check and the write it guards cannot interleave with another
 * request's; a record that changed underneath anyway (another process, a hand
 * edit) fails the commit's precondition and answers 409, nothing written.
 *
 * This is the thin adapter every host calls; request guards (auth, locks)
 * belong in front of `routeWorkbenchRequest`, here.
 */
let table: RouteSpec[] | undefined;
/** The route table (`api-routes.ts`), built once from the index. */
export function apiRouteTable(): RouteSpec[] {
  return (table ??= routeTable(ROUTES));
}

export async function handleWorkbenchRequest(asked: ApiRequest, deps: WorkbenchDeps): Promise<ApiResponse> {
  recoverInterruptedGroups();
  // `/api/v1/…` is `/api/…` (canonical-path.ts): one spelling for every rule below
  const request = asked.path.startsWith('/api/v1') ? { ...asked, path: withoutApiVersion(asked.path) } : asked;
  // a POST with an Idempotency-Key: a retry answers the first answer (idempotency.ts)
  if (request.method.toUpperCase() === 'POST' && request.headers?.['idempotency-key'] !== undefined && !isDryRun(request.path)) {
    return withIdempotency(request, deps, () => answerWorkbenchRequest(request, deps));
  }
  return answerWorkbenchRequest(request, deps);
}

async function answerWorkbenchRequest(request: ApiRequest, deps: WorkbenchDeps): Promise<ApiResponse> {
  // `?dryRun=1` on a write that cannot preview: refused, never silently written (dry-run-routes.ts)
  const askedDryRun = isWriteMethod(request.method) && isDryRun(request.path);
  if (askedDryRun && !honoursDryRun(request.method, request.path)) {
    return fail(400, `${request.method.toUpperCase()} ${request.path.split('?')[0] ?? ''} cannot be dry-run.`, 'Nothing was written. Send it without dryRun=1.');
  }
  let response = await dispatchWorkbenchRequest(request, deps);
  // a list asked for a page (`?limit=&cursor=`, pagination.ts); without either it answers whole
  if (request.method.toUpperCase() === 'GET' && /[?&](limit|cursor)=/.test(request.path)) {
    const list = matchRoute(apiRouteTable(), 'GET', request.path)?.list;
    const [rawPath = '', query = ''] = request.path.split('?');
    if (list !== undefined && !['/api/items', '/api/search'].includes(routedApiPath(rawPath))) response = pageListResponse(response, list, new URLSearchParams(query));
  }
  const previewed = askedDryRun && isDryRunAnswer(response.body);
  if (askedDryRun && !previewed && response.status < 400) console.error(`dry-run-routes.ts lists ${request.method} ${request.path} but it answered as a real write`);
  // a committed design rename: the inventory's records follow the new id (its own store, so after the commit)
  if (response.status < 400 && isWriteMethod(request.method) && !previewed && designRenamesOf(response.events).length > 0) {
    const user = request.user ?? deps.localUser ?? LOCAL_FALLBACK;
    try {
      await followDesignRenames(deps, response.events, user.email ?? user.name);
    } catch (error) {
      // the catalog has committed: say so, and that the inventory still names the old id
      console.error('inventory did not follow a design rename', error);
      response = { ...response, headers: { ...(response.headers ?? {}), 'x-wirehub-warning': 'The design was renamed, but its inventory records still name the old id.' } };
    }
  }
  // outbound webhooks: what the request did, once its change set has committed (never fails the request);
  // a dry run's answer sends none (a listed route that wrote anyway is announced)
  if (deps.webhooks !== undefined && response.status < 400 && isWriteMethod(request.method) && !previewed) {
    const path = request.path.split('?')[0] ?? '';
    const pack = isPacksPath(path) || isStorePath(path, request.method) ? packEventOf(request.method.toUpperCase(), path, response.body) : undefined;
    // items named by type and part number, and structure.changed on a structured release (webhooks/integration.ts)
    const events = await integrationEvents([...(response.events ?? []), ...(pack === undefined ? [] : [pack])], deps, routeWorkbenchRequest);
    if (events.length > 0) await deps.webhooks.emit(events, { user: request.user ?? deps.localUser ?? LOCAL_FALLBACK }).catch(() => undefined);
  }
  return response;
}

async function handlePrefsRequest(request: ApiRequest, deps: WorkbenchDeps): Promise<ApiResponse> {
  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'PUT') return methodNotAllowed(method, ['GET', 'PUT']);
  if (deps.userPrefs === undefined) return fail(404, 'This hub keeps no per-user preferences.', 'The browser keeps them on this device.');
  const key = prefsUserKey(request.user ?? deps.localUser ?? LOCAL_FALLBACK);
  const current = await deps.userPrefs.get(key);
  if (method === 'GET') return ok({ prefs: current });
  const parsed = parsePrefsPatch(request.body, current);
  if (!parsed.ok) return fail(400, parsed.error);
  return ok({ prefs: await deps.userPrefs.merge(key, parsed.patch) });
}

async function dispatchWorkbenchRequest(request: ApiRequest, deps: WorkbenchDeps): Promise<ApiResponse> {
  // 3D models keep their own write discipline: a STEP conversion
  // takes seconds and must not hold every other save behind the write lock,
  // so the handler takes the lock itself around the link write only
  // module integrations answer for themselves; a route that writes takes the lock
  if (deps.setupMode?.() === true && !isSetupPath(request.path) && !['/api', '/api/me'].includes((request.path.split('?')[0] ?? '').replace(/\/+$/, ''))) {
    return { status: 503, body: { state: 'setup', error: 'This hub is not set up yet.', hint: 'Open /setup to create the organisation, its catalog and the admin.' } };
  }
  // a person's own UI preferences: not catalog data, so no unit of work, no history, and every role may write them
  if ((request.path.split('?')[0] ?? '').replace(/\/+$/, '') === '/api/me/prefs') return handlePrefsRequest(request, deps);
  // the hub's member list for the reviewer picker: with sign-in the gate answers it (auth/gate.ts); a hub without sign-in has none
  if ((request.path.split('?')[0] ?? '').replace(/\/+$/, '') === '/api/people/directory') {
    return request.method === 'GET' ? { status: 200, body: { people: [] } } : { status: 405, body: { error: `${request.method} is not something this address accepts.`, hint: 'It answers GET.' } };
  }
  // workshop inventory: its own transactions, not catalog data (no unit of work, no change set)
  if (isInventoryPath(request.path)) return handleInventoryRequest(request, deps, request.user ?? deps.localUser ?? LOCAL_FALLBACK);
  if (isUnitsPath(request.path)) return handleUnitsRequest(request, deps, request.user ?? deps.localUser ?? LOCAL_FALLBACK);
  // change orders and deviations: their own rows; a release runs its revisions' release steps in one unit of work (changes/release.ts)
  if (isChangesPath(request.path)) {
    const handle = () => handleChangesRequest(request, deps, routeWorkbenchRequest);
    return isWriteMethod(request.method) ? withWriteLock(handle) : handle();
  }
  // jobs: a job's state, an import's plan published (§7.5)
  if (isJobPath(request.path)) return handleJobRequest(request, deps);
  // native tool outputs of a board: the run pins the source and enqueues a job (docs/jobs-and-tool-packs.md)
  if (isToolOutputsPath(request.path)) return handleToolOutputsRequest(request, deps);
  // re-run and compare a tool run; portable packages with an offline verifier (repro/api.ts)
  if (isReproPath(request.path)) return handleReproRequest(request, deps);
  // a CAD publish: each item its own unit of work, under the write lock (cad-publish.ts)
  if (request.path.startsWith('/api/imports/cad/receipts/')) return readCadReceipt(request, deps);
  if (isCadPublishPath(request.path)) return handleCadPublish(request, deps, routeWorkbenchRequest);
  const io = parseModuleIoPath(request.path);
  if (io !== undefined) return handleModuleIo(request, io, deps);
  const moduleRoute = findModuleRoute(request, deps.modules, deps.jobs, () => deps.runtimeSettings);
  if (moduleRoute !== undefined) return moduleRoute.writes === true ? withWriteLock(moduleRoute.run) : moduleRoute.run();
  // first-run setup installs packs straight into the catalog (journaled by
  // the installer), outside the unit of work, under the write lock
  if (isSetupPath(request.path)) {
    const run = (): Promise<ApiResponse> => handleSetupRequest(request, deps.setup, deps.modules);
    return isWriteMethod(request.method) ? withWriteLock(run) : run();
  }
  // store sources: fetch-and-verify checks for the Settings page (no write, no lock)
  if (isStoreSourcesQueryPath(request.path, request.method)) return handleStoreSourcesQuery(request, { ...(deps.docs === undefined ? {} : { docs: deps.docs }), store: storeDepsOf(deps), ...(deps.setup === undefined ? {} : { setup: deps.setup }) });
  // the store: verified indexes, and install through the pack lifecycle below
  if (isStorePath(request.path, request.method)) {
    const user = request.user ?? deps.localUser;
    const run = (): Promise<ApiResponse> => handleStoreRequest(request, deps.setup, deps.modules, storeDepsOf(deps), user, deps.codeModules);
    return isWriteMethod(request.method) ? withWriteLock(() => afterCodeChange(run, deps)) : run();
  }
  // the pack lifecycle: the same direct-write handler shape, on files and (through `setup.transact`) on Postgres
  if (isPacksPath(request.path)) {
    const user = request.user ?? deps.localUser;
    const run = (): Promise<ApiResponse> => handlePacksRequest({ ...request, ...(user === undefined ? {} : { user }) }, deps.setup, deps.modules, { ...(deps.codeModules === undefined ? {} : { code: deps.codeModules }) });
    return isWriteMethod(request.method) ? withWriteLock(() => afterCodeChange(run, deps)) : run();
  }
  // runtime code modules and restarting from the UI (specs/runtime-modules.md)
  if (isCodeModulesPath(request.path)) {
    const user = request.user ?? deps.localUser;
    const run = (): Promise<ApiResponse> => handleCodeModulesRequest({ ...request, ...(user === undefined ? {} : { user }) }, deps);
    return isWriteMethod(request.method) && !request.path.startsWith('/api/system/') ? withWriteLock(run) : run();
  }
  // print preparation of generated parts: a slicer job; profiles and variants commit as change sets
  if (isPrintPath(request.path)) {
    return handlePrintRequest(request, deps, {
      transact: (write) =>
        withWriteLock(async () => {
          const uow = new UnitOfWork(deps);
          const answered = await write(uow.deps);
          const response = await commitUnit(uow, request, answered);
          if (response.status < 400 && uow.changes.length > 0) await publishCatalog(deps);
          return response;
        }),
    });
  }
  // generated enclosures: a job runs the pack; its outputs commit as one change set (enclosures/job.ts)
  if (isEnclosurePath(request.path)) {
    return handleEnclosureRequest(request, deps);
  }
  // device exports: the whole device through the enclosure pack (devices/api.ts)
  if (isDevicePath(request.path)) {
    return (await import('./devices/api.ts')).handleDeviceRequest(request, deps);
  }
  if (isModelPath(request.path)) {
    const ifMatch = request.headers?.['if-match'];
    return handleModelRequest(
      { method: request.method, path: request.path, ...(request.body === undefined ? {} : { body: request.body }), ...(ifMatch === undefined ? {} : { ifMatch }) },
      {
        ...modelDepsOf(deps, request.user),
        // the link (and an upload's bytes) commit as one change set (B0)
        transact: (write) =>
          withWriteLock(async () => {
            const uow = new UnitOfWork(deps);
            const answered = await write(modelDepsOf(uow.deps, request.user));
            if (isDryRun(request.path)) return dryRunAnswer(uow, answered);
            const response = await commitUnit(uow, request, answered);
            if (response.status < 400 && uow.changes.length > 0) await publishCatalog(deps);
            return response;
          }),
      },
    );
  }
  // a secret entered in Settings: encrypted into its own store, its document's marker committed without the body
  if (isSettingsSecretPath(request.path)) {
    return withWriteLock(() =>
      handleSettingsSecret(request, deps, async (uow, context, answered) => {
        const response = await commitUnit(uow, context, answered);
        if (response.status < 400 && uow.changes.length > 0) await publishCatalog(deps);
        return response;
      }),
    );
  }
  // a module's declared secret (module API 1.5): the same encrypted store, the same marker-only change set
  if (isModuleSecretPath(request.path)) {
    return withWriteLock(() =>
      handleModuleSecret(request, deps, async (uow, context, answered) => {
        const response = await commitUnit(uow, context, answered);
        if (response.status < 400 && uow.changes.length > 0) await publishCatalog(deps);
        return response;
      }),
    );
  }
  // "adopt the server's values": the environment's runtime settings copied into Settings, one change set
  if (isSettingsAdoptPath(request.path)) {
    return withWriteLock(() =>
      handleSettingsAdopt(request, deps, async (uow, context, answered) => {
        const response = await commitUnit(uow, context, answered);
        if (response.status < 400 && uow.changes.length > 0) await publishCatalog(deps);
        return response;
      }),
    );
  }
  // "rotate key": every stored secret re-encrypted under the current settings key (no catalog change)
  if (isSettingsRotatePath(request.path)) return withWriteLock(() => handleSettingsRotate(request, deps));
  if ((request.path.split('?')[0] ?? '') === '/api/batch') {
    if (request.method.toUpperCase() !== 'POST') return methodNotAllowed(request.method.toUpperCase(), ['POST']);
    return withWriteLock(() => runBatch(request, deps));
  }
  // the photo-metadata rewrite commits its repoint, then drops the pre-strip copies nothing names any more
  if ((request.path.split('?')[0] ?? '') === '/api/knowledge/strip-photo-metadata' && request.method.toUpperCase() === 'POST' && !isDryRun(request.path)) {
    const { handlePhotoRewriteCommitted } = await import('./photo-metadata-rewrite.ts');
    return handlePhotoRewriteCommitted(request, deps);
  }
  // old library revision histories onto the revision engine: one change set, under its own write lock
  if ((request.path.split('?')[0] ?? '') === '/api/admin/convert-revisions') {
    const { handleConvertRevisions } = await import('./item-revisions.ts');
    return handleConvertRevisions(request, deps);
  }
  // boards regrouped into items with revisions: dry run, apply, undo, confirm — one change set, under its own write lock
  if (isRegroupPath(request.path)) return handleRegroup(request, deps);
  // a firmware compile writes its build record in units of work of its own (it finishes later)
  if (isFirmwareCompilePath(request.path, request.method)) return handleFirmwareCompile(request, deps);
  const run = async (): Promise<ApiResponse> => {
    const uow = new UnitOfWork(deps);
    const answered = await routeWorkbenchRequest(request, uow.deps);
    // a dry run: everything up to the commit, then nothing (§4.5)
    if (isDryRun(request.path) && isWriteMethod(request.method)) return dryRunAnswer(uow, answered);
    const response = await commitUnit(uow, request, answered);
    if (response.status < 400 && uow.changes.length > 0) {
      await publishCatalog(deps);
      // a settings save applies before its answer is sent (other processes follow the notification)
      if (/^\/api\/settings\/(?:runtime|modules)\//.test(request.path.split('?')[0] ?? '')) await deps.runtimeSettings?.refresh();
      return await withStoredVersion(request, response, deps);
    }
    return response;
  };
  return isWriteMethod(request.method) ? withWriteLock(run) : run();
}

/**
 * A design or definition write answers with the version the next save quotes
 * (`ETag`). The handler computed it from the record as the request staged it,
 * but the backend may keep the same facts in another key order (the file
 * store formats a design its own way), and a GET then reports another version
 * — so the next save of that record would be refused as a stale write. After
 * the commit, answer with what a GET reads now, when it holds the same facts.
 */
async function withStoredVersion(request: ApiRequest, response: ApiResponse, deps: WorkbenchDeps): Promise<ApiResponse> {
  if (response.status < 300 && isDesignTagsPath(request.path.split('?')[0]?.split('/').filter((p) => p !== '') ?? [])) return await tagsWithStoredVersions(request, response, deps);
  if (response.status >= 300 || response.headers?.['ETag'] === undefined) return response;
  const id = (response.body as { id?: unknown } | null)?.id;
  const where = /^\/api\/(designs|definitions\/[a-z-]+)(?:\/[^/]+(?:\/(?:duplicate|rename|fork))?)?$/.exec(request.path.split('?')[0] ?? '');
  if (typeof id !== 'string' || where === null) return response;
  const { body: _sent, ...rest } = request;
  const fresh = await routeWorkbenchRequest({ ...rest, method: 'GET', path: `/api/${where[1]}/${encodeURIComponent(id)}` }, deps);
  const etag = fresh.headers?.['ETag'];
  if (fresh.status !== 200 || etag === undefined || !isDeepStrictEqual(fresh.body, response.body)) return response;
  return { ...response, body: fresh.body, headers: { ...response.headers, ETag: etag } };
}

/**
 * Bulk tagging answers each changed design's new version — computed, like a
 * design PUT's, from the staged copy. After the commit, a design whose stored
 * tags are the ones answered reports the version a GET reads now.
 */
async function tagsWithStoredVersions(request: ApiRequest, response: ApiResponse, deps: WorkbenchDeps): Promise<ApiResponse> {
  const body = response.body as { results?: { id: string; outcome: string; tags?: string[]; etag?: string }[] } | null;
  if (!Array.isArray(body?.results) || !body.results.some((r) => r.outcome === 'changed' && r.etag !== undefined)) return response;
  const { body: _sent, ...rest } = request;
  const results = await Promise.all(body.results.map(async (result) => {
    if (result.outcome !== 'changed' || result.etag === undefined) return result;
    const fresh = await routeWorkbenchRequest({ ...rest, method: 'GET', path: `/api/designs/${encodeURIComponent(result.id)}` }, deps);
    const etag = fresh.headers?.['ETag'];
    if (fresh.status !== 200 || etag === undefined || !isDeepStrictEqual((fresh.body as { tags?: string[] } | null)?.tags ?? [], result.tags ?? [])) return result;
    return { ...result, etag };
  }));
  return { ...response, body: { ...body, results } };
}

/**
 * A batch answers each write's version as its unit of work staged it; after
 * the commit each design or definition write reports what a GET reads now
 * (`withStoredVersion`, per item — an item a later one rewrote keeps its own).
 */
async function batchWithStoredVersions(batch: { requests: BatchRequestItem[] }, request: ApiRequest, results: { status: number; body: unknown; etag?: string }[], deps: WorkbenchDeps): Promise<{ status: number; body: unknown; etag?: string }[]> {
  return Promise.all(results.map(async (result, i) => {
    const item = batch.requests[i];
    if (result.etag === undefined || item === undefined) return result;
    const answer = await withStoredVersion(batchItemRequest(item, request), { status: result.status, body: result.body, headers: { ETag: result.etag } }, deps);
    const etag = answer.headers?.['ETag'];
    return etag === undefined || etag === result.etag ? result : { ...result, body: answer.body, etag };
  }));
}

/**
 * A pack install, update or removal that touched a code module: the host loads
 * the new set before the answer is sent, so the page that asked sees it at once,
 * and the answer says what became of the module (on files the catalog event is
 * published here; on Postgres the commit's NOTIFY does it).
 */
async function afterCodeChange(run: () => Promise<ApiResponse>, deps: WorkbenchDeps): Promise<ApiResponse> {
  const answer = await run();
  const body = answer.body as { installed?: unknown; code?: { module?: { id?: string } }; module?: { id?: string; removed?: boolean } } | null;
  if (answer.status >= 400 || body === null || typeof body !== 'object') return answer;
  const touched = (body.installed === true && body.code?.module?.id) || (body.module?.removed === true && body.module.id) || undefined;
  if (touched === undefined || deps.codeModules === undefined) return answer;
  if (deps.setup?.transact === undefined) await publishCatalog(deps);
  await deps.codeModules.sync();
  const status = deps.codeModules.status().find((s) => s.id === touched);
  return { ...answer, body: { ...body, ...(status === undefined ? {} : { moduleStatus: status }) } };
}

/**
 * Artwork writes in a unit of work over `workbench` (B7): the depiction
 * store is staged with everything else, and the change set commits through
 * the backend (`commitUnit`). The host calls this with its workbench deps.
 */
export function transactingDepictionDeps(deps: DepictionDeps, workbench: WorkbenchDeps, user?: StudioUser, dryRun = false): DepictionDeps {
  return {
    ...deps,
    transact: async (run) => {
      // the artwork deps' store is the authority; board maps go through the
      // workbench's doc store only when both describe the same catalog tree
      const probe = (store: DepictionStore | undefined): string | undefined => store?.dirFor('probe');
      const sameTree = workbench.depictions === deps.store || (probe(deps.store) !== undefined && probe(deps.store) === probe(workbench.depictions));
      const { docs, ...rest } = workbench;
      const { modelLinks: _own, ...bare } = deps;
      const uow = new UnitOfWork({ ...rest, depictions: deps.store, ...(sameTree && docs !== undefined ? { docs } : {}) });
      const staged = uow.deps.depictions as DepictionStore;
      const response = await run({ ...bare, store: staged, loadDb: uow.deps.loadDb, ...(uow.deps.modelLinks === undefined ? {} : { modelLinks: uow.deps.modelLinks }) });
      if (dryRun) {
        const answer = await dryRunAnswer(uow, 'body' in response ? { status: response.status, body: response.body } : { status: response.status, body: null });
        return { status: answer.status, body: answer.body };
      }
      const committed = await commitUnit(uow, { method: 'POST', path: '/api/depictions', ...(user === undefined ? {} : { user }) }, 'body' in response ? { status: response.status, body: response.body } : { status: response.status, body: null });
      if (committed.status < 400 && uow.changes.length > 0) await publishCatalog(workbench);
      return committed.status === response.status ? response : { status: committed.status, body: committed.body };
    },
  };
}

/** `POST /api/batch`: every request in one unit of work; one change set, or nothing (§4.5). The caller holds the write lock. */
async function runBatch(request: ApiRequest, deps: WorkbenchDeps): Promise<ApiResponse> {
  const batch = readBatch(request.body);
  if (!batch.ok) return fail(400, batch.error, 'Nothing was written.');
  const scopes = request.user?.apiTokenScopes;
  if (scopes !== undefined && !scopes.includes('imports') && batch.requests.some((r) => routedApiPath(r.path.split('?')[0] ?? '').startsWith('/api/docs/'))) {
    return fail(403, 'The token lacks scope imports.', 'Nothing was written.');
  }
  // a draft-work grant: every request in the batch must be a draft write too
  const draftOnly = scopes !== undefined && !scopes.includes('catalog:write') && scopes.includes(DRAFT_SCOPE);
  const outside = draftOnly ? batch.requests.findIndex((r) => !isDraftWrite(r.method, r.path) || routedApiPath(r.path.split('?')[0] ?? '').startsWith('/api/batch')) : -1;
  if (outside >= 0) return fail(403, `Request ${outside} is not draft work, and the token is a draft-work grant (drafts:write).`, 'Nothing was written. It creates and edits designs and library items only.');
  const uow = new UnitOfWork(deps);
  const results: { status: number; body: unknown; etag?: string }[] = [];
  const events: DomainEvent[] = [];
  for (const [i, item] of batch.requests.entries()) {
    const answer = await routeWorkbenchRequest(batchItemRequest(item, request), uow.deps);
    const etag = answer.headers?.ETag;
    results.push({ status: answer.status, body: answer.body, ...(etag === undefined ? {} : { etag }) });
    events.push(...(answer.events ?? []));
    if (answer.status >= 400) {
      return { status: answer.status, body: { committed: false, failed: i, error: `Request ${i} was refused, so nothing was written.`, results } };
    }
  }
  if (batch.dryRun || isDryRun(request.path)) return dryRunAnswer(uow, { status: 200, body: { results } }, { results });
  const committed = await commitUnit(uow, { method: 'POST', path: '/api/batch', body: { message: batch.message ?? `Batch of ${batch.requests.length} requests` }, ...(request.user === undefined ? {} : { user: request.user }) }, { status: 200, body: { committed: true, results } });
  if (committed.status >= 400) return { status: committed.status, body: { ...(committed.body as object), committed: false, results } };
  if (uow.changes.length > 0) await publishCatalog(deps);
  const stored = uow.changes.length === 0 ? committed : { ...committed, body: { ...(committed.body as object), results: await batchWithStoredVersions(batch, request, results, deps) } };
  return events.length === 0 ? stored : { ...stored, events };
}

/**
 * `/api/docs/*path` (§4.5): a module's imported documents and reports, read
 * and written by path. Only paths a module declares (`documents`) may be
 * written; truth files keep their own routes and derived files are never
 * written. A write quotes the version it read (If-Match).
 */
async function docRequest(method: string, path: string, body: unknown, deps: WorkbenchDeps, ifMatch: string | undefined): Promise<ApiResponse> {
  if (deps.docs === undefined) return fail(501, 'This hub does not keep catalog documents by path.');
  if (!isDocPath(path)) return fail(400, `${JSON.stringify(path)} is not a catalog document path.`, 'A document lives under data/ and ends in .json, .md or .txt.');
  if (method === 'GET') {
    const value = await deps.docs.read(path);
    return value === undefined ? fail(404, `There is no document ${path}.`) : ok(value, 200, { ETag: contentETag(value) });
  }
  if (method !== 'PUT' && method !== 'DELETE') return methodNotAllowed(method, ['GET', 'PUT', 'DELETE']);
  const owner = deps.modules?.documentFor(path);
  if (owner === undefined) return fail(403, `${path} is not a document any module imports or reports.`, 'Truth files have their own routes; derived files are never written by hand.');
  const current = await deps.docs.read(path);
  const guard = checkIfMatch(ifMatch, contentETag(current ?? null), 'document', path);
  if (guard !== undefined) return guard;
  if (method === 'DELETE') {
    if (current === undefined) return fail(404, `There is no document ${path}.`);
    await deps.docs.remove(path);
    return ok({ removed: path }, 200, { ETag: contentETag(null) });
  }
  if (!path.endsWith('.json') && typeof body !== 'string') return fail(400, `${path} is a text document; send its text as a JSON string.`);
  if (body === undefined) return fail(400, 'Send the document as the body.');
  await deps.docs.write(path, body);
  return ok({ path, module: owner.module }, 200, { ETag: contentETag(body) });
}

/**
 * The router. `request.path` may carry a query string; only module routes
 * read it — every other endpoint ignores it.
 */
/**
 * Headers that make a stored file safe to serve from the app's own origin. An SVG is sandboxed. A
 * document or a font (a vendor PDF, a pack's font) is an attachment — saved, not rendered in
 * the page — with no sniffing and an empty content policy, so nothing in it can run here.
 * Images stay as they are.
 */
export function blobSafetyHeaders(mediaType: string, sha256: string, filename?: string): Record<string, string> {
  if (mediaType === 'image/svg+xml') return { 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" };
  if (mediaType === 'application/pdf' || mediaType.startsWith('font/') || mediaType === 'application/zip' || mediaType === 'application/octet-stream') {
    const ext = mediaType === 'application/pdf' ? 'pdf' : mediaType === 'font/ttf' ? 'ttf' : mediaType === 'font/otf' ? 'otf' : mediaType === 'font/woff2' ? 'woff2' : mediaType === 'application/zip' ? 'zip' : 'bin';
    const safe = (filename ?? `${sha256.slice(0, 12)}.${ext}`).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120) || `${sha256.slice(0, 12)}.${ext}`;
    return {
      'content-disposition': `attachment; filename="${safe}"`,
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      'cross-origin-resource-policy': 'same-origin',
    };
  }
  return { 'x-content-type-options': 'nosniff' };
}

export async function routeWorkbenchRequest(asked: ApiRequest, deps: WorkbenchDeps): Promise<ApiResponse> {
  recoverInterruptedGroups();
  // `/api/v1/…` is `/api/…` (canonical-path.ts): a batch's requests and in-process callers too
  const request = asked.path.startsWith('/api/v1') ? { ...asked, path: withoutApiVersion(asked.path) } : asked;
  const method = request.method.toUpperCase();
  const path = request.path.split('?')[0] ?? '';
  const parts = path.split('/').filter((part) => part !== '').map(decodeSegment);
  if (parts[0] !== 'api') {
    return fail(404, `${path} is not part of the server API.`, `Try one of: ${ROUTES.join('; ')}.`);
  }
  const [, head, id, action, ...rest] = parts;

  if (head === undefined) {
    return method === 'GET'
      ? ok({ workbench: 'wirehub', routes: ROUTES })
      : methodNotAllowed(method, ['GET']);
  }

  if (head === 'openapi.json' && id === undefined) {
    return method === 'GET' ? ok(openApiDocument(apiRouteTable(), (runtimeEnv(deps)['WIREHUB_VERSION'] ?? '') === '' ? {} : { version: runtimeEnv(deps)['WIREHUB_VERSION'] as string })) : methodNotAllowed(method, ['GET']);
  }
  if (head === 'search' && id === undefined) return method === 'GET' ? await handleSearchRequest(request, deps) : methodNotAllowed(method, ['GET']);

  const user = request.user ?? deps.localUser ?? LOCAL_FALLBACK;
  if (head === 'representations') return handleRepresentationRequest(request, parts, deps);
  if (head === 'firmware') return handleFirmwareRequest(request, parts, deps);
  if (head === 'knowledge') return handleKnowledgeRequest(request, parts, deps);
  if (head === 'me' && id === undefined) {
    // Keep the standard identity response independent of the storage backend.
    const query = new URLSearchParams(request.path.split('?')[1] ?? '');
    const draftScope = query.get('draftScope') === '1' ? deps.draftScope?.(user) : undefined;
    return method === 'GET' ? ok({ user, ...(draftScope === undefined ? {} : { draftScope }), ...(deps.instance === undefined ? {} : { instance: deps.instance }) }) : methodNotAllowed(method, ['GET']);
  }

  if (head === 'backup') {
    if (id === undefined) return method === 'GET' ? ok((await deps.backup?.status()) ?? BACKUP_DISABLED) : methodNotAllowed(method, ['GET']);
    if (id === 'retry' && action === undefined) {
      if (method !== 'POST') return methodNotAllowed(method, ['POST']);
      const current = (await deps.backup?.status()) ?? BACKUP_DISABLED;
      if (current.state === 'database') return fail(404, 'Not used with the database backend.', 'Its saves are the database itself; backups are database dumps.');
      deps.backup?.retry();
      return ok((await deps.backup?.status()) ?? BACKUP_DISABLED);
    }
  }

  if (head === 'blobs' && id !== undefined && action === undefined) {
    if (method !== 'GET') return methodNotAllowed(method, ['GET']);
    if (!/^[0-9a-f]{64}$/.test(id)) return fail(400, `${JSON.stringify(id)} is not a content address.`, 'A blob is named by the sha256 of its bytes: 64 lowercase hex digits.');
    if (deps.blob === undefined) return fail(501, 'This hub does not serve blobs by content address.', 'Use /api/assets/:id for uploaded files.');
    // a tool run's output is served by its content address too (it is not a catalog blob)
    const found = (await deps.blob(id)) ?? (await deps.toolOutputs?.file(id));
    if (found === undefined) return fail(404, `There is no blob ${id}.`, 'It may never have been uploaded, or it was removed after nothing used it.');
    return {
      status: 200,
      body: null,
      bytes: found.bytes,
      contentType: found.mediaType,
      headers: {
        ETag: `"${id}"`,
        'cache-control': 'private, max-age=31536000, immutable',
        ...blobSafetyHeaders(found.mediaType, id, found.filename),
      },
    };
  }

  if (head === 'docs' && id !== undefined) {
    // an owner-only settings group's document is shown to owners only, like its page
    const docPath = parts.slice(2).join('/');
    if (isOwnerOnlySettingsPath(docPath) && !(user.role === undefined || user.role === 'owner')) return fail(403, `${docPath} is shown to owners.`);
    // commissioning is authorised separately from other writes (firmware/commission.ts)
    if (method !== 'GET' && isCommissionDocPath(docPath)) return fail(403, 'Commissioning records are added through POST /api/firmware/:id/commissions.');
    return await docRequest(method, docPath, request.body, deps, request.headers?.['if-match']);
  }

  if (head === 'export' && id === undefined) {
    if (method !== 'GET') return methodNotAllowed(method, ['GET']);
    if (deps.exportCatalog === undefined) return fail(501, 'This hub does not offer a catalog export.', 'Export the catalog files from the host instead.');
    const full = await deps.exportCatalog();
    const ownerOnly = Object.keys(full.files).filter(isOwnerOnlySettingsPath);
    if (ownerOnly.length === 0) return ok(full);
    // sign-in, notifications and integrations settings: an owner's export has them, marked; nobody else's does
    if (user.role === undefined || user.role === 'owner') return ok({ ...full, owner_only: ownerOnly });
    return ok({ ...full, files: Object.fromEntries(Object.entries(full.files).filter(([path]) => !isOwnerOnlySettingsPath(path))) });
  }

  if (head === 'db' && id === undefined) {
    return method === 'GET' ? ok(await deps.loadDb()) : methodNotAllowed(method, ['GET']);
  }

  if ((head === 'designs' && action === 'cutaway') || (head === 'definitions' && id === 'wires' && parts[4] === 'cutaway')) {
    const cutaway = await handleCutawayRequest(method, parts, new URLSearchParams(request.path.split('?')[1] ?? ''), deps);
    if (cutaway !== undefined) return cutaway;
  }

  if ((head === 'exports' && id === undefined) || (head === 'designs' && (action === 'documents' || action === 'exports')) || (head === 'definitions' && id === 'wires' && parts[4] === 'wire-spec')) {
    const documents = await handleDocumentRequest(method, parts, new URLSearchParams(request.path.split('?')[1] ?? ''), deps, request.headers);
    if (documents !== undefined) return documents;
  }

  if (head === 'assemblies' || (head === 'designs' && action === 'used-in')) {
    const assemblies = await handleAssemblyRequest(method, parts, new URLSearchParams(request.path.split('?')[1] ?? ''), deps);
    if (assemblies !== undefined) return assemblies;
  }

  if (head === 'home' && id === undefined) return await handleHomeRequest(method, deps);
  if (head === 'part-numbers' && id === undefined) {
    return method === 'GET' ? await getPartNumbers(deps) : methodNotAllowed(method, ['GET']);
  }
  if (head === 'drawings' && id === undefined) {
    return method === 'GET' ? await getDrawingIndex(deps) : methodNotAllowed(method, ['GET']);
  }

  // change history, and restoring a record to an earlier state through the routes below
  if (head === 'history') {
    const history = await handleHistoryRequest(request, deps, routeWorkbenchRequest);
    if (history !== undefined) return history;
  }

  const ifMatch = request.headers?.['if-match'];

  // the definition editors live in their own module and answer `undefined`
  // for anything that is not theirs
  const definitions = await handleDefinitionRequest(method, parts, request.body, deps, ifMatch, request.user);
  if (definitions !== undefined) {
    // a new pin or a changed label changes what the tag generator proposes:
    // the commit rebuilds the table with the save (unit-of-work.ts, derivedFor)
    return definitions;
  }

  const runtime = await handleRuntimeSettingsRequest(method, parts, request.body, deps, ifMatch, request.user ?? deps.localUser);
  if (runtime !== undefined) return runtime;
  const moduleSettings = await handleModuleSettingsRequest(method, request.path, request.body, deps, ifMatch, request.user ?? deps.localUser);
  if (moduleSettings !== undefined) return moduleSettings;

  if (isWebhooksPath(parts)) return await handleWebhooksRequest(method, parts, request.path, request.body, deps, ifMatch, request.user ?? deps.localUser);
  if (isRulesPath(parts)) return await handleRulesRequest(method, parts, request.body, deps, ifMatch);
  if (isProcessesPath(parts)) return await handleProcessesRequest(method, parts, request.body, deps, ifMatch);
  if (isItemsPath(parts)) return await handleItemsRequest(request, parts, deps, routeWorkbenchRequest);
  if (isResolverPath(parts)) return await handleResolverRequest(method, parts, request.path, request.body, deps, ifMatch);
  if (isProductsPath(parts)) return await handleProductsRequest(method, parts, request.path, request.body, deps, ifMatch);
  if (isRevisionsPath(parts)) return await handleRevisionsRequest(method, parts, request.body, deps, ifMatch, request.user);
  if (isAdoptPath(parts)) return await handleAdoptRequest(request, parts, deps, routeWorkbenchRequest);
  if (isPinnedPath(parts)) return await handlePinnedRequest(request, parts, deps, routeWorkbenchRequest);
  if (isDesignTagsPath(parts)) return await handleDesignTagsRequest(request, deps, routeWorkbenchRequest);
  if (isProposalsPath(parts)) return await handleProposalsRequest(method, parts, request.path, request.body, deps, request.user);
  if (isExplorePath(parts)) return await handleExploreRequest(method, parts, request.path, request.body, deps, ifMatch, request.user ?? deps.localUser, routeWorkbenchRequest, request);
  if (isPnSettingsPath(parts)) return await handlePartNumberSettings(method, parts, request.body, deps, ifMatch, request.user ?? deps.localUser);

  const settings = await handleSettingsRequest(method, parts, request.body, { ...deps, store: storeDepsOf(deps) }, ifMatch, request.user ?? deps.localUser);
  if (settings !== undefined) return settings;

  const vocab = await handleVocabRequest(method, parts, request.body, deps, ifMatch);
  if (vocab !== undefined) return vocab;

  const wireLibrary = await handleWireLibraryRequest(method, parts, request.body, deps, ifMatch);
  if (wireLibrary !== undefined) return wireLibrary;

  const builds = await handleBuildsRequest(method, parts, request.body, deps, ifMatch);
  if (builds !== undefined) return builds;

  // what one part has to fit, read from a saved revision, and the parts bound to its slots (fit-context.ts)
  if (isFitPath(parts)) return await handleFitRequest(request, parts, deps, routeWorkbenchRequest);
  // the indented BOM and compare (structure.ts)
  if (isStructurePath(parts)) return await handleStructureRequest(method, parts, new URLSearchParams(request.path.split('?')[1] ?? ''), deps);
  // the released document manifest of a saved revision (document-manifest.ts)
  if (head === 'designs' && action === 'versions' && rest.length === 2 && rest[1] === 'documents') return await handleDocumentManifest(method, id as string, rest[0] as string, deps);
  const versions = await handleVersionRequest(method, parts, request.body, deps, user, request.headers ?? {});
  if (versions !== undefined) return versions;

  if (head === 'drawings' && id !== undefined) return await drawingRequest(method, id, action, rest, request.body, deps, ifMatch);

  if (head === 'assets' && id === undefined) {
    return method === 'GET' ? await getAssets(deps) : methodNotAllowed(method, ['GET']);
  }
  if (head === 'assets' && action === undefined) {
    if (method !== 'GET') return methodNotAllowed(method, ['GET']);
    return id === 'index' ? await getAssetIndex(deps) : await getAssetFile(deps, id!);
  }

  if (head === 'designs') {
    if (id === undefined) {
      if (method === 'GET') return await getDesigns(deps);
      if (method === 'POST') return await postDesign(deps, request.body);
      return methodNotAllowed(method, ['GET', 'POST']);
    }
    // rule 2: the id is checked before it can reach anything that opens a file
    if (!isDesignId(id)) return badId(id, 'a design id');

    if (action === undefined) {
      if (method === 'GET') return await getDesign(deps, id);
      if (method === 'PUT') return await putDesign(deps, id, request.body, ifMatch, request.user);
      if (method === 'DELETE') return await deleteDesign(deps, id, request.body);
      return methodNotAllowed(method, ['GET', 'PUT', 'DELETE']);
    }
    if (rest.length === 0 && action === 'issues') return method === 'GET' ? await designIssues(deps, id) : methodNotAllowed(method, ['GET']);
    if (rest.length === 0 && (action === 'duplicate' || action === 'rename')) {
      if (method !== 'POST') return methodNotAllowed(method, ['POST']);
      return action === 'duplicate'
        ? await duplicateDesign(deps, id, request.body)
        : await renameDesign(deps, id, request.body, ifMatch);
    }
  }

  return fail(404, `${path} is not part of the server API.`, `Try one of: ${ROUTES.join('; ')}.`);
}
