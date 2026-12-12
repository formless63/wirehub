/**
 * `pgWorkbenchDeps` — `defaultWorkbenchDeps()` on Postgres
 * (`specs/postgres-backend.md` §4). Picked by `WIREHUB_BACKEND=pg`
 * (`default-deps.ts`); the handlers, the model and the browser do not change.
 *
 * Phase A: every read is the database's (through the snapshot); writes
 * answer 503 until Phase B. Still on the file side, by design for now: the
 * converted-model cache (gitignored, rebuilt — B10 moves it to derived
 * blobs), edit locks in memory (B6), depictions in the file tree (B7).
 */

import { pgToolOutputStore } from './tool-outputs.ts';
import { pendingPinnedMigrations } from './module-migrations.ts';
import { sql } from 'kysely';
import type { InstalledPacks } from '@wirehub/catalog';
import { CURRENT_SCHEMA_VERSION } from '@wirehub/model';

import type { WorkbenchDeps } from '../api.ts';
import { ASSET_REPLACED_DOC, replacementOf } from '../assets.ts';
import { pgAssetReferences } from './asset-refs.ts';
import type { BlobStore } from '../blobs.ts';
import type { BackupControl, BackupStatus } from '../backup/status.ts';
import type { DepictionDeps, DepictionStore } from '../depictions.ts';
import { memoryLockStore } from '../locks/lock-store.ts';
import { localStudioUser } from '../me.ts';
import { fileModelCache } from '../models/cache.ts';
import type { ModuleRegistry } from '@wirehub/modules';
import { registry } from '../modules.ts';
import { PgConfigError, pgAppConfigFromEnv, redactUrl } from './config.ts';
import { inOrg, openPg, orgCount, resolveOrgId, type Db, type PgHandle } from './db.ts';
import { migrationFiles, MIGRATION_SCHEMA } from './migrate.ts';
import { exportSnapshot } from './export.ts';
import { pgCommit } from './commit.ts';
import { pgHistorySource } from '../history/pg.ts';
import { gitMirrorConfigFromEnv, mirrorIntervalMs } from '../history/mirror.ts';
import { pgThumbnailCache } from './thumbnails.ts';
import { fileThumbnailCache } from '../thumbnails.ts';
import { pgDocumentCache } from './document-cache.ts';
import { fileDocumentCache } from '../document-cache.ts';
import { pgModelCache } from './model-cache.ts';
import { pgSetupDeps } from './setup.ts';
import { claimSetupDeps, emptyDepictionStore, ownerCount, setupModeDeps } from './setup-mode.ts';
import { authRequested } from '../auth/config.ts';
import type { StudioAuth } from '../auth/studio-auth.ts';
import { parseSuggestedModules } from '../setup.ts';
import { pgLockStore } from './locks.ts';
import { pgPrefsStore } from './user-prefs.ts';
import { memoryPrefsStore } from '../user-prefs.ts';
import { pgInventoryStore } from './inventory.ts';
import { pgChangeStore } from './changes.ts';
import { memoryChangeStore } from '../changes/store.ts';
import { memoryInventoryStore } from '../inventory/store.ts';
import { pgUnitTestStore } from './unit-tests.ts';
import { memoryUnitTestStore } from '../units/store.ts';
import { memoryOfferStore } from '../sourcing/offers.ts';
import { pgOfferStore } from './offers.ts';
import type { PgBoss } from 'pg-boss';
import { remoteConvert } from '../jobs/convert.ts';
import { stageImportInput } from '../jobs/import.ts';
import { modelCacheTrigger } from '../jobs/model-cache.ts';
import { liveNotifier, notifierFromEnv } from '../notify.ts';
import { createJobService, inlineJobRunner } from '../jobs/service.ts';
import { jobInputCapture } from '../effective-inputs.ts';
import { createWebhookEmitter } from '../webhooks/emitter.ts';
import { JOB_KINDS } from '../jobs/types.ts';
import { moduleJobKinds } from '../jobs/module-queues.ts';
import { bossJobRunner, lastBeat, pgJobHandlers, pgJobStore, startBoss } from './jobs.ts';
import { deliveredEventHub, type EventHub } from '../events.ts';
import { blobObjectKey } from './keys.ts';
import { nextDailyRun, readPendingCleanup } from './gc.ts';
import { SnapshotCache, loadSnapshot, type Snapshot } from './snapshot.ts';
import { pgSearchIndex } from './search.ts';
import { pgIdempotencyStore } from './idempotency.ts';
import { ensureItemAttrs, matchItemAttrs } from './item-attrs.ts';
import { WORKING, ensureLines, storedLines, whereUsedDesigns } from './structure.ts';
import type { RuntimeSettings } from '../runtime-settings.ts';
import {
  pgAssetStore,
  pgBuildsStore,
  pgCommitReadOnly,
  pgDefinitionStore,
  pgDepictionStore,
  pgDocStore,
  pgFileStore,
  pgDesignStore,
  pgDrawingStore,
  pgModelLinkStore,
  pgTagStore,
  pgVersionStore,
  pgVocabStore,
  pgWireLibraryStore,
  type PgReadContext,
} from './stores.ts';

/** Where the snapshot stores read: the pg cache, or (the gate's file side) a snapshot of a directory. */
export interface SnapshotSource {
  readonly orgId: string;
  get(): Promise<Snapshot>;
  version(): Promise<string>;
}

export interface PgDepsOptions {
  cache: SnapshotSource;
  /** the database: given (with a SnapshotCache), the studio writes; absent, it is read-only */
  db?: Db;
  /** the event stream, fed by LISTEN (`SnapshotCache.listen`) */
  events?: EventHub;
  blobs?: BlobStore;
  /** the module registry; default: the build's own (`modules.config.ts`) */
  modules?: ModuleRegistry;
  /** where today's depiction artwork lives (the file tree until B7); absent → versions copy none */
  depictionsDir?: string;
}

export function pgWorkbenchDeps(options: PgDepsOptions): WorkbenchDeps {
  const { cache } = options;
  const context: PgReadContext = { snapshot: () => cache.get(), blobs: options.blobs, orgId: cache.orgId };
  const assets = pgAssetStore(context);
  /** an asset a cleaned copy replaced reads as that copy (`assets.ts`, ASSET_REPLACED_DOC) */
  const replaced = async (sha: string): Promise<string> => {
    const text = (await cache.get()).source.read(ASSET_REPLACED_DOC);
    return (text === undefined ? undefined : replacementOf(JSON.parse(text) as Record<string, string>, sha)) ?? sha;
  };
  return {
    designs: pgDesignStore(context),
    definitions: pgDefinitionStore(context),
    drawings: pgDrawingStore(context, assets),
    assets,
    modelLinks: pgModelLinkStore(context),
    ...(options.db === undefined ? {} : { assetReferences: pgAssetReferences(options.db, cache.orgId) }),
    // native tool-pack runs (migration 0026): rows plus derived blobs
    ...(options.db === undefined ? {} : { toolOutputs: pgToolOutputStore(options.db, cache.orgId, options.blobs) }),
    // converted models: derived blobs in the database when it has one (B10), else the gitignored file cache
    modelCache: options.db !== undefined ? pgModelCache(options.db, cache.orgId, options.blobs) : fileModelCache(),
    // photo thumbnails: derived blobs when there is a database, else the gitignored file cache
    thumbnails: options.db !== undefined ? pgThumbnailCache(options.db, cache.orgId, options.blobs) : fileThumbnailCache(),
    // released revision renders: derived blobs when there is a database and a blob store, else the gitignored file cache
    documentCache: options.db !== undefined && options.blobs !== undefined ? pgDocumentCache(options.db, cache.orgId, options.blobs) : fileDocumentCache(),
    vocab: pgVocabStore(context),
    tags: pgTagStore(context),
    wireLibrary: pgWireLibraryStore(context),
    builds: pgBuildsStore(context),
    versions: pgVersionStore(context, options.depictionsDir),
    ...(options.db === undefined ? {} : { moduleMigrationStatus: (id: string, files: readonly { path: string; sha256: string }[]) => pendingPinnedMigrations(options.db!, id, files.map((f) => ({ name: f.path.split('/').at(-1)!.slice(0, -4), sha256: f.sha256 }))) }),
    loadDb: async () => (await cache.get()).catalog.loadDb(),
    catalogVersion: () => cache.version(),
    // every change set moves the head version: the snapshot holds the whole catalog
    snapshotVersion: () => cache.version(),
    // which records came from a pack: the install record (packs.json) the database holds beside the catalog
    installedPacks: async () => {
      const text = (await cache.get()).source.read('packs.json');
      return text === undefined ? { src: 'installed catalog packs', packs: [] } : (JSON.parse(text) as InstalledPacks);
    },
    loadPartNumberFiles: async () => {
      const text = (await cache.get()).source.read('part-numbers.json');
      return text === undefined ? {} : { scheme: JSON.parse(text) as unknown };
    },
    depictions: pgDepictionStore(context),
    docs: pgDocStore(context),
    files: pgFileStore(context),
    commit:
      options.db !== undefined && cache instanceof SnapshotCache
        ? pgCommit({ db: options.db, cache, modules: options.modules ?? registry, ...(options.blobs === undefined ? {} : { blobs: options.blobs }), verify: process.env.WIREHUB_BLOB_VERIFY !== 'off' })
        : pgCommitReadOnly,
    exportCatalog: async () => exportSnapshot(await cache.get()),
    // the indicator: the database is the history (plan §7.6, D6) — its last change set
    ...(options.db === undefined ? {} : { backup: databaseBackupControl(options.db, cache.orgId) }),
    // change history: the change sets themselves (cs-5k1.4)
    ...(options.db === undefined ? {} : { history: pgHistorySource(options.db, cache.orgId) }),
    // by hash alone: an earlier photo, no longer named by the catalog, is still in the store until swept
    blobByHash: async (sha) => {
      const bytes = options.blobs === undefined ? undefined : await options.blobs.get(blobObjectKey(cache.orgId, await replaced(sha)));
      return bytes === undefined ? undefined : new Uint8Array(bytes);
    },
    blob: async (asked) => {
      const sha = await replaced(asked);
      const rows = (await cache.get()).rows;
      // Issued packages are downloaded through the version route, with integrity verification.
      if (rows?.artwork.some((a) => a.name === sha + '.zip')) return undefined;
      const row = rows?.blobs.find((b) => b.sha256 === sha);
      if (row === undefined || options.blobs === undefined) return undefined;
      const bytes = await options.blobs.get(blobObjectKey(cache.orgId, sha));
      return bytes === undefined ? undefined : { bytes: new Uint8Array(bytes), mediaType: row.mediaType };
    },
    localUser: localStudioUser(process.env),
    // one lease table for every process when there is a database (B6)
    locks: options.db !== undefined ? pgLockStore(options.db, cache.orgId) : memoryLockStore(),
    userPrefs: options.db !== undefined ? pgPrefsStore(options.db, cache.orgId) : memoryPrefsStore(),
    inventory: options.db !== undefined ? pgInventoryStore(options.db, cache.orgId) : memoryInventoryStore(),
    unitTests: options.db !== undefined ? pgUnitTestStore(options.db, cache.orgId) : memoryUnitTestStore(),
    offers: options.db !== undefined ? pgOfferStore(options.db, cache.orgId) : memoryOfferStore(),
    changes: options.db !== undefined ? pgChangeStore(options.db, cache.orgId) : memoryChangeStore(),
    // where used and stored structure lines, from the 0041 projection while it is current at the read's version
    ...(options.db === undefined
      ? {}
      : {
          structure: {
            whereUsed: async (kind: string, id: string) => whereUsedDesigns(options.db!, cache.orgId, kind, id, await cache.version()),
            lines: async (kind: string, id: string, rev?: number) => storedLines(options.db!, cache.orgId, kind as never, id, rev ?? WORKING, await cache.version()),
          },
          // attribute filters, from the 0042 index while it is current at the read's version
          itemAttrs: { match: async (filters) => matchItemAttrs(options.db!, cache.orgId, filters, await cache.version()) },
          // GET /api/search over the record indexes (search.ts)
          search: pgSearchIndex(options.db, cache.orgId),
          // stored answers of retried POSTs (idempotency.ts)
          idempotency: pgIdempotencyStore(options.db, cache.orgId),
        }),
    ...(options.events === undefined ? {} : { events: options.events }),
    modules: options.modules ?? registry,
  };
}

/** Refuse to serve a database whose schema is behind the code, or whose catalog is ahead of the model. */
export async function checkDatabase(db: Db, orgId: string | undefined): Promise<void> {
  let applied: string[];
  try {
    applied = (await sql<{ name: string }>`SELECT name FROM ${sql.table(`${MIGRATION_SCHEMA}.kysely_migration`)}`.execute(db)).rows.map((r) => r.name);
  } catch {
    throw new PgConfigError('The database has no migrations applied. Run `pnpm --filter studio db:migrate` first.');
  }
  const pending = migrationFiles()
    .map((m) => m.name)
    .filter((name) => !applied.includes(name));
  if (pending.length > 0) throw new PgConfigError(`The database is missing migration(s) ${pending.join(', ')}. Run \`pnpm --filter studio db:migrate\` first.`);
  if (orgId === undefined) return;
  const schema = await inOrg(db, orgId, async (tx) => (await sql<{ schema_version: number }>`SELECT schema_version FROM studio.catalog_head`.execute(tx)).rows[0]?.schema_version);
  if (schema !== undefined && schema > CURRENT_SCHEMA_VERSION) {
    throw new PgConfigError(`The catalog is at design schema ${schema}; this hub reads up to ${CURRENT_SCHEMA_VERSION}. Upgrade WireHub.`);
  }
}

export interface PgBackend {
  handle: PgHandle;
  /** the org's snapshot cache (throws while the hub is in first-run setup) */
  readonly cache: SnapshotCache;
  /** the workbench deps: one object, filled in place when first-run setup creates the org */
  deps: WorkbenchDeps;
  /** the artwork routes' deps, over the same stores (B7) */
  depictionDeps: DepictionDeps;
  /** the org id, once there is one */
  orgId(): string | undefined;
  /** true until first-run setup created the org (plan §9.1) */
  setupMode(): boolean;
  /** the sign-in, for the admin account first-run setup makes */
  attachAuth(auth: StudioAuth | undefined): void;
  close(): Promise<void>;
}

export interface OpenPgOptions {
  blobs?: BlobStore;
  /**
   * Who runs jobs: the worker process through pg-boss (`worker`, the
   * default), or this process (`inline`, `WIREHUB_WORKER=off`: no worker
   * service; STEP uploads then convert in the studio, as on files).
   */
  jobs?: 'worker' | 'inline';
  /** with `jobs: 'inline'` and a git mirror: set false to leave the in-process schedule off (tests) */
  mirrorTimer?: boolean;
  /** the in-process mirror schedule's period, ms (default: what `WIREHUB_GIT_MIRROR_CRON` stands for); tests shorten it */
  mirrorEveryMs?: number;
  depictionsDir?: string;
  listen?: boolean;
  setupCode?: string;
  /** the live settings (`runtime-settings.ts`): the webhook, the git mirror and the job settings are read from them at each use */
  runtimeSettings?: RuntimeSettings;
}

/**
 * Open the Postgres backend from the environment: connect, check, warm the
 * snapshot, listen. A database with no org yet starts in **setup mode**
 * (plan §9.1): every API route but `/api/setup` answers 503, and `/setup`
 * creates the org, its catalog and the admin, then the same deps object is
 * filled with the org's stores — no restart.
 */
export async function openPgBackend(env: Record<string, string | undefined>, options: OpenPgOptions = {}): Promise<PgBackend> {
  const config = pgAppConfigFromEnv(env);
  const handle = openPg(config.url, { applicationName: 'wirehub-studio' });
  const caches: SnapshotCache[] = [];
  try {
    await checkDatabase(handle.db, undefined);
    let orgId = await resolveOrgId(handle.db, config.org);
    if (orgId === undefined && config.org !== undefined) throw new PgConfigError(`${redactUrl(config.url)} has no org '${config.org}'.`);
    // no org at all: first-run setup; several and none named: refuse
    if (orgId === undefined && (await orgCount(handle.db)) > 0) {
      throw new PgConfigError(`${redactUrl(config.url)} holds more than one org; set WIREHUB_ORG to the one this hub serves.`);
    }
    await checkDatabase(handle.db, orgId);
    const deps = {} as WorkbenchDeps;
    const depictionDeps = {} as DepictionDeps;
    const events = deliveredEventHub();
    // a settings save in any process reaches this one through the catalog's NOTIFY
    const unfollow = options.runtimeSettings?.follow(events);
    let current: SnapshotCache | undefined;
    let boss: Promise<PgBoss> | undefined;
    let closing = false;
    const timers: ReturnType<typeof setInterval>[] = [];
    let claimPending = false;
    let auth: StudioAuth | undefined;
    const suggested = parseSuggestedModules(env.WIREHUB_SUGGESTED_MODULES);

    const activate = async (id: string): Promise<void> => {
      const cache = new SnapshotCache(handle.db, id);
      caches.push(cache);
      const snapshot = await cache.get();
      if (options.blobs === undefined && snapshot.rows.blobs.length > 0) {
        throw new PgConfigError(`The catalog holds ${snapshot.rows.blobs.length} binary file(s) in the blob store; set WIREHUB_BLOBS (s3 or fs:<dir>) to serve them.`);
      }
      if (options.listen !== false) await cache.listen(config.url, events).catch((error: unknown) => console.warn(`[pg] LISTEN unavailable: ${error instanceof Error ? error.message : String(error)}`));
      // structure lines (0041): built once for a hub that has none current; until then where-used asks the model
      void ensureLines(handle.db, id, async (version) => ((await cache.get()).version === version ? (await cache.get()).catalog : (await loadSnapshot(handle.db, id)).catalog))
        .then((done) => {
          if (done === 'built') console.log('[pg] structure lines built');
        })
        .catch((error: unknown) => console.warn(`[pg] structure lines not built: ${error instanceof Error ? error.message : String(error)}`));
      // the attribute index (0042): built once for a hub that has none current; until then filters read the records
      void ensureItemAttrs(handle.db, id)
        .then((done) => {
          if (done === 'built') console.log('[pg] attribute index built');
        })
        .catch((error: unknown) => console.warn(`[pg] attribute index not built: ${error instanceof Error ? error.message : String(error)}`));
      const real = pgWorkbenchDeps({ cache, db: handle.db, events, ...(options.blobs === undefined ? {} : { blobs: options.blobs }), ...(options.depictionsDir === undefined ? {} : { depictionsDir: options.depictionsDir }) });
      // jobs (Phase C): recorded in job_run; run by the worker through pg-boss, or here
      const store = pgJobStore(handle.db, id);
      const jobMode = options.jobs ?? (env.WIREHUB_WORKER === 'off' ? 'inline' : 'worker');
      const liveEnv = (): Record<string, string | undefined> => ({ ...(options.runtimeSettings?.env() ?? env) });
      const notify = options.runtimeSettings === undefined ? notifierFromEnv(env) : liveNotifier(() => options.runtimeSettings!.env());
      const runner =
        jobMode === 'worker'
          ? bossJobRunner(() => {
              // a job submitted while the backend closes must not open a queue connection nobody will stop
              if (closing) return Promise.reject(new Error('WireHub is shutting down'));
              return (boss ??= startBoss(config.url, 'studio', undefined, moduleJobKinds(real.modules)));
            }, () => id)
          : inlineJobRunner(store, () => pgJobHandlers({ deps: real, db: handle.db, orgId: id, cache, ...(options.blobs === undefined ? {} : { blobs: options.blobs }), env, liveEnv, notify }), undefined, (job) => real.webhooks?.jobFinished(job));
      // git-mirror is always a kind: it may be set up in Settings at any time (a run without one skips)
      // the module kinds follow the (live) registry: a runtime code module's queue counts once it is loaded
      const kinds = () => [...JOB_KINDS.filter((k) => k !== 'convert' || (jobMode === 'worker' && options.blobs !== undefined)), ...moduleJobKinds(real.modules)];
      // one process runs every job (WIREHUB_WORKER=off): a row it left running when it last stopped is interrupted
      // (at start, and each minute: a lease that ran out after a quick restart is found on the next look)
      if (jobMode === 'inline' && store.reconcile !== undefined) {
        void store.reconcile().catch(() => undefined);
        setInterval(() => void store.reconcile!().catch(() => undefined), 60_000).unref?.();
      }
      real.jobs = createJobService({
        store,
        runner,
        kinds,
        ...(jobMode === 'worker' ? { worker: () => lastBeat(handle.db, id) } : {}),
        cleanup: async () => {
          const pending = await readPendingCleanup(handle.db, id);
          const next = nextDailyRun(liveEnv().WIREHUB_GC_CRON ?? '30 4 * * *', new Date(), liveEnv().TZ ?? 'UTC');
          return { ...pending, ...(next === undefined ? {} : { nextRunAt: next.toISOString() }) };
        },
        stageInput: async (bytes) => ({ ...(await stageImportInput(bytes, options.blobs, id)) }),
        // a job naming a design records the exact inputs it starts from
        captureInputs: jobInputCapture(() => real),
      });
      // with no worker the cron has no owner: the git mirror runs on a timer here (cs-5k1.26). The
      // timer looks every minute (or `mirrorEveryMs`) and runs the mirror when it is configured and its
      // schedule's interval has passed, so a mirror set up or rescheduled in Settings needs no restart
      if (jobMode === 'inline' && options.mirrorTimer !== false) {
        const mirrorNow = (): ReturnType<typeof gitMirrorConfigFromEnv> => {
          try {
            return gitMirrorConfigFromEnv(liveEnv());
          } catch {
            return undefined;
          }
        };
        let last: string | undefined;
        let lastAt = -Infinity;
        const tick = async (): Promise<void> => {
          if (closing) return;
          const mirror = mirrorNow();
          if (mirror === undefined) return;
          const every = options.mirrorEveryMs ?? mirrorIntervalMs(mirror.cron);
          if (Date.now() - lastAt < every - 1000) return;
          const before = last === undefined ? undefined : await store.get(last);
          if (before !== undefined && (before.status === 'queued' || before.status === 'running')) return;
          lastAt = Date.now();
          last = (await real.jobs!.enqueue('git-mirror', { reason: 'schedule' })).id;
        };
        const timer = setInterval(() => void tick().catch((error: unknown) => console.warn(`[git-mirror] ${error instanceof Error ? error.message : String(error)}`)), Math.min(options.mirrorEveryMs ?? 60_000, 60_000));
        timer.unref?.();
        timers.push(timer);
        void tick().catch(() => undefined);
      }
      // outbound event webhooks: the live settings hold the signing secrets; the emitter queues deliveries as jobs
      if (options.runtimeSettings !== undefined) real.runtimeSettings = options.runtimeSettings;
      real.webhooks = createWebhookEmitter({ docs: () => real.docs, jobs: () => real.jobs, env: liveEnv });
      const trigger = modelCacheTrigger(() => deps.jobs);
      real.afterCommit = async (set) => {
        await trigger(set);
        await real.webhooks?.catalogChanged(set);
      };
      // a STEP upload converts in the worker, whose memory budget is sized for it (S6)
      if (jobMode === 'worker' && options.blobs !== undefined) real.convertModel = remoteConvert({ jobs: real.jobs, blobs: options.blobs, orgId: () => id });
      // first-run setup installs the domain modules' packs into the database (WIREHUB_SETUP_PROMPT as on files)
      const stored = snapshot.source.read('setup.json');
      const completed = stored !== undefined && (JSON.parse(stored) as { completed?: boolean }).completed === true;
      real.setup = pgSetupDeps(real, cache, {
        // a hub whose setup completed never prompts again (and the boot banner stays quiet)
        prompt: env.WIREHUB_SETUP_PROMPT === '1' && !completed,
        now: () => new Date().toISOString(),
        ...(options.setupCode === undefined ? {} : { code: options.setupCode }),
        ...(suggested === undefined ? {} : { suggested }),
      });
      // an org nobody owns yet (a file deployment the migrate step adopted) with sign-in on: the first
      // admin is claimed at /setup with the setup code; until then the hub stays in setup mode
      if (authRequested(env) && (await ownerCount(handle.db, id)) === 0) {
        claimPending = true;
        const realSetup = real.setup;
        real.setupMode = () => claimPending;
        real.setup = claimSetupDeps({
          db: handle.db,
          orgId: id,
          base: realSetup,
          ...(options.setupCode === undefined ? {} : { code: options.setupCode }),
          auth: () => auth,
          done: () => {
            claimPending = false;
            delete deps.setupMode;
            deps.setup = realSetup;
          },
        });
      }
      // the host may have set what the browser shows about the instance (and its code modules, its restart): it stays
      const instance = deps.instance;
      const kept = { ...(instance === undefined ? {} : { instance }), ...(deps.runtimeSettings === undefined ? {} : { runtimeSettings: deps.runtimeSettings }), ...(deps.testDefaults === undefined ? {} : { testDefaults: deps.testDefaults }), ...(deps.pdfEngine === undefined ? {} : { pdfEngine: deps.pdfEngine }), ...(deps.codeModules === undefined ? {} : { codeModules: deps.codeModules }), ...(deps.system === undefined ? {} : { system: deps.system }) };
      for (const key of Object.keys(deps)) delete (deps as unknown as Record<string, unknown>)[key];
      Object.assign(deps, real, kept);
      Object.assign(depictionDeps, { store: real.depictions as DepictionStore, loadDb: real.loadDb, loadDesigns: async () => (await cache.get()).catalog.loadDesigns() });
      current = cache;
      orgId = id;
      // the org's saved settings and secrets now exist to be read
      void options.runtimeSettings?.refresh().catch((error: unknown) => console.warn(`[settings] ${error instanceof Error ? error.message : String(error)}`));
    };

    if (orgId !== undefined) await activate(orgId);
    else {
      Object.assign(
        deps,
        setupModeDeps({
          db: handle.db,
          ...(options.blobs === undefined ? {} : { blobs: options.blobs }),
          ...(options.setupCode === undefined ? {} : { code: options.setupCode }),
          ...(suggested === undefined ? {} : { suggested }),
          auth: () => auth,
          activate: async (id) => {
            await activate(id);
            return deps;
          },
        }),
      );
      Object.assign(depictionDeps, { store: emptyDepictionStore(), loadDb: () => deps.loadDb() });
    }
    return {
      handle,
      get cache(): SnapshotCache {
        if (current === undefined) throw new Error('this hub has no organisation yet: finish first-run setup');
        return current;
      },
      deps,
      depictionDeps,
      orgId: () => orgId,
      setupMode: () => current === undefined || claimPending,
      attachAuth: (value) => {
        auth = value;
      },
      close: async () => {
        closing = true;
        unfollow?.();
        for (const timer of timers) clearInterval(timer);
        if (boss !== undefined) await (await boss.catch(() => undefined))?.stop({ graceful: false }).catch(() => undefined);
        for (const cache of caches) await cache.close();
        await handle.close();
      },
    };
  } catch (error) {
    for (const cache of caches) await cache.close();
    await handle.close();
    throw error;
  }
}

/** `GET /api/backup` on the database backend: `{ state: 'database', lastChangeSet }` (plan §7.6). */
export function databaseBackupControl(db: Db, orgId: string): BackupControl {
  return {
    async status(): Promise<BackupStatus> {
      const last = await inOrg(db, orgId, async (tx) =>
        (await sql<{ version: string; at: Date; by: string }>`SELECT catalog_version::text AS version, created_at AS at, actor_label AS by FROM studio.change_set ORDER BY id DESC LIMIT 1`.execute(tx)).rows[0],
      );
      return {
        enabled: true,
        state: 'database',
        message: 'Every save is a change set in the database; backups are database dumps.',
        lastCommit: null,
        lastPush: null,
        pendingCommits: 0,
        remote: '',
        branch: '',
        nextAttemptAt: null,
        lastChangeSet: last === undefined ? null : { version: last.version, at: last.at.toISOString(), by: last.by },
      };
    },
    retry() {},
  };
}
