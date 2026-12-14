/**
 * Postgres backend scale benchmark (`specs/postgres-backend.md`, S4/S5, risk R2).
 *
 * Seeds a synthetic catalog at 1x, 3x and 10x the size of the largest real hub
 * (1x = 125 designs, 850 library records, ~275 saved versions, 200 notes, 60 products),
 * made by cloning the starter catalog's records under new ids, into a throwaway
 * Postgres 18 database, then measures through the real server code path
 * (`handleWorkbenchRequest` over `pgWorkbenchDeps`, so commits are `pgCommit`):
 *
 *   a) single saves: design, library record, note, version
 *   b) cold snapshot load, reload after one change (and the first read after it)
 *   c) process memory after load (RSS and heap, a fresh process per scale)
 *   d) throughput with 4 concurrent writers (one shared cache, and 4 caches = 4 processes' worth of reloads)
 *   e) list endpoints: GET designs, GET definitions/<kind>, products, lineup, where-used of a popular connector
 *   f) a breakdown of a commit and of a reload (rows, render, tree, explode, write)
 *
 * Needs a throwaway Postgres superuser URL (never a real hub's):
 *
 *   docker run -d --name wf-bench-pg -p 127.0.0.1:5540:5432 -e POSTGRES_PASSWORD=dev postgres:18.7-bookworm
 *   cd apps/studio
 *   WIREHUB_BENCH_PG_URL=postgres://postgres:dev@127.0.0.1:5540/postgres \
 *     node --experimental-strip-types --expose-gc scripts/pg-bench.ts all --scales 1,3,10 --out /tmp/pg-bench.json
 *
 * Modes: `all` (seed + run each scale in its own process, then print the table), `seed --scale N`,
 * `run --scale N [--out file]`, `table <file>`, `profile-summary <file.cpuprofile>`.
 * `run --scale 10 --profile` is meant to be started with `node --cpu-prof` (see `all --cpu-prof`).
 */

import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import pg from 'pg';
import { sql } from 'kysely';
import { createCatalog, dataPath, fsCatalogSource } from '@wirehub/catalog';
import { explode } from '@wirehub/catalog/src/codec/index.ts';
import { readCatalogTree } from '@wirehub/catalog/src/codec/tree.ts';
import { createVersion, formatVersionJson, type CableDesign } from '@wirehub/model';
import { createRegistry } from '@wirehub/modules';

import { handleWorkbenchRequest, type WorkbenchDeps } from '../server/api.ts';
import { fsBlobStore } from '../server/blobs.ts';
import { bootstrapDatabase } from '../server/pg/bootstrap.ts';
import { inOrg, openPg, type PgHandle } from '../server/pg/db.ts';
import { pgWorkbenchDeps } from '../server/pg/deps.ts';
import { importCatalog } from '../server/pg/import.ts';
import { migrateToLatest } from '../server/pg/migrate.ts';
import { readRows } from '../server/pg/rows.ts';
import { pgSetupDeps } from '../server/pg/setup.ts';
import { SnapshotCache, loadSnapshot, snapshotOf } from '../server/pg/snapshot.ts';
import { CatalogTree } from '../server/pg/tree.ts';

const ADMIN_URL = process.env.WIREHUB_BENCH_PG_URL ?? 'postgres://postgres:dev@127.0.0.1:5540/postgres';
// roles of the throwaway server only
const PASSWORDS = { owner: 'bench-owner', app: 'bench-app', ro: 'bench-ro' } as const;
const WORK = process.env.WIREHUB_BENCH_DIR ?? join(tmpdir(), 'wirehub-pg-bench');

/** 1x = about the largest real hub */
const BASE = { designs: 125, definitions: 850, versions: 275, notes: 200, products: 60 };
const KIND_SHARE: Record<string, number> = { components: 0.35, connectors: 0.25, wires: 0.1, bodies: 0.1, mechanicals: 0.08, interfaces: 0.05, pcbas: 0.05, kits: 0.02 };

const dbName = (scale: number): string => `bench_x${scale}`;
const urlFor = (database: string, user?: 'owner' | 'app'): string => {
  const url = new URL(ADMIN_URL);
  url.pathname = `/${database}`;
  if (user !== undefined) {
    url.username = `studio_${user}`;
    url.password = PASSWORDS[user];
  }
  return url.toString();
};

/* ------------------------------------------------------------------ seeding */

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
function write(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

/** The synthetic catalog of `scale` x the base size, under `root/data`. Returns its counts. */
function generateCatalog(root: string, scale: number): Record<string, number> {
  const data = join(root, 'data');
  const src = dataPath('');
  const starter = createCatalog(fsCatalogSource(src));
  const db = starter.loadDb();
  const baseDesigns = starter.loadDesigns();
  // copy the starter tree (data/ and its siblings such as depictions/), then add to it
  mkdirSync(root, { recursive: true });
  for (const name of ['data', 'depictions']) cpSync(join(src, '..', name), join(root, name), { recursive: true });

  // designs: clones of the starter's under new ids
  const target = { designs: BASE.designs * scale, definitions: BASE.definitions * scale, versions: BASE.versions * scale, notes: BASE.notes * scale, products: BASE.products * scale };
  const designs: CableDesign[] = [...baseDesigns];
  for (let i = 1; designs.length < target.designs; i += 1) {
    for (const base of baseDesigns) {
      if (designs.length >= target.designs) break;
      const copy: CableDesign = { ...structuredClone(base), id: `${base.id}-s${i}`, label: `${base.label} (copy ${i})` };
      write(join(data, 'designs', `${copy.id}.json`), json(copy));
      designs.push(copy);
    }
  }

  // definitions: clones of the starter's records of each kind, in the proportions of a real library
  let definitions = 0;
  for (const [kind, share] of Object.entries(KIND_SHARE)) {
    const file = join(data, `${kind}.json`);
    const records = JSON.parse(readFileSync(file, 'utf8')) as { id: string; label?: string }[];
    const want = Math.round(target.definitions * share);
    const out = [...records];
    for (let i = 1; out.length < want; i += 1) {
      for (const r of records) {
        if (out.length >= want) break;
        out.push({ ...structuredClone(r), id: `${r.id}-s${i}`, ...(r.label === undefined ? {} : { label: `${r.label} (copy ${i})` }) });
      }
    }
    write(file, json(out));
    definitions += out.length;
  }

  // saved versions: rev 1 for every design, rev 2/3 for some, until the target
  let versions = 0;
  for (let k = 0; k < designs.length && versions < target.versions; k += 1) {
    const design = designs[k] as CableDesign;
    const revs = k % 5 === 0 ? 3 : 2;
    for (let rev = 1; rev <= revs && versions < target.versions; rev += 1) {
      const file = createVersion({ design, db, rev, at: `2026-01-${String(rev).padStart(2, '0')}T00:00:00.000Z`, by: 'Bench', note: `synthetic version ${rev} of ${design.id}`, ...(rev > 1 ? { basedOnRev: rev - 1 } : {}), depictions: {} });
      write(join(data, 'designs/_versions', design.id, `${rev}.json`), formatVersionJson(file));
      versions += 1;
    }
  }

  // notes (knowledge documents + the index), linking designs and definitions
  const connectorIds = (JSON.parse(readFileSync(join(data, 'connectors.json'), 'utf8')) as { id: string }[]).map((c) => c.id);
  const index: { notes: unknown[]; projects: unknown[] } = { notes: [], projects: [] };
  for (let n = 0; n < target.notes; n += 1) {
    const design = designs[n % designs.length] as CableDesign;
    const links = [`design:${design.id}`, `definition:connectors:${connectorIds[n % connectorIds.length]}`];
    const body = `Synthetic note ${n}.\n\n${'The pigtail is crimped and then checked against the build sheet before it ships. '.repeat(18)}\n`;
    const id = `bench-note-${n}`;
    const at = `2026-02-${String((n % 27) + 1).padStart(2, '0')}T10:00:00.000Z`;
    write(join(data, 'knowledge/notes', `${id}.json`), json({ id, kind: 'note', title: `Bench note ${n}`, body, links: links.map((record) => ({ record })), attachments: [], createdAt: at, updatedAt: at }));
    index.notes.push({ id, kind: 'note', title: `Bench note ${n}`, links, photos: [], files: 0, text: body.replace(/\s+/g, ' ').slice(0, 280), updatedAt: at });
  }
  write(join(data, 'knowledge/index.json'), json(index));

  // products: families of two variants, each naming a design
  const products = Array.from({ length: target.products }, (_, p) => ({
    id: `bench-product-${p}`,
    label: `Bench product ${p}`,
    status: 'active',
    variants: [0, 1].map((v) => ({ id: `v${v}`, label: `Variant ${v}`, design: (designs[(p * 2 + v) % designs.length] as CableDesign).id })),
    src: 'synthetic benchmark data',
  }));
  write(join(data, 'products.json'), json(products));
  return { designs: designs.length, definitions, versions, notes: target.notes, products: products.length };
}

async function seed(scale: number): Promise<void> {
  const root = join(WORK, `cat-x${scale}`);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  const counts = generateCatalog(root, scale);
  const name = dbName(scale);
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await admin.end();
  await bootstrapDatabase(ADMIN_URL, { database: name, passwords: PASSWORDS });
  const owner = openPg(urlFor(name, 'owner'), { max: 1 });
  try {
    await migrateToLatest(owner.db);
  } finally {
    await owner.close();
  }
  const app = openPg(urlFor(name, 'app'), { max: 2 });
  const started = performance.now();
  try {
    const report = await importCatalog(app.db, { org: { slug: 'bench', create: true }, files: readCatalogTree(root), blobs: fsBlobStore(join(WORK, `blobs-x${scale}`)) });
    console.log(`seeded x${scale}: ${JSON.stringify(counts)} in ${((performance.now() - started) / 1000).toFixed(1)} s, version ${report.version}`);
  } finally {
    await app.close();
  }
  // a freshly imported database has no planner statistics (a real hub has had autovacuum): without this the cold load is misleading
  const analyze = new pg.Client({ connectionString: urlFor(name) });
  await analyze.connect();
  await analyze.query('ANALYZE');
  await analyze.end();
  writeFileSync(join(WORK, `counts-x${scale}.json`), JSON.stringify(counts));
}

/* ------------------------------------------------------------------ measuring */

interface Stat {
  n: number;
  median: number;
  p95: number;
  min: number;
  max: number;
}
const stat = (times: number[]): Stat => {
  const s = [...times].sort((a, b) => a - b);
  const at = (q: number): number => s[Math.min(s.length - 1, Math.max(0, Math.ceil(s.length * q) - 1))] as number;
  return { n: s.length, median: round(at(0.5)), p95: round(at(0.95)), min: round(s[0] as number), max: round(s[s.length - 1] as number) };
};
const round = (x: number): number => Math.round(x * 10) / 10;
async function time<T>(fn: () => Promise<T>): Promise<[number, T]> {
  const started = performance.now();
  const value = await fn();
  return [performance.now() - started, value];
}
async function repeat(n: number, fn: (i: number) => Promise<unknown>): Promise<Stat> {
  const times: number[] = [];
  for (let i = 0; i < n; i += 1) times.push((await time(() => fn(i)))[0]);
  return stat(times);
}

interface Ctx {
  pgh: PgHandle;
  orgId: string;
  blobs: ReturnType<typeof fsBlobStore>;
}
function makeDeps(ctx: Ctx, cache: SnapshotCache): WorkbenchDeps {
  const deps = pgWorkbenchDeps({ cache, db: ctx.pgh.db, blobs: ctx.blobs });
  deps.setup = pgSetupDeps(deps, cache, { prompt: false, now: () => '2026-10-05T12:00:00.000Z' });
  deps.modules = createRegistry([]);
  return deps;
}
type Call = (method: string, path: string, body?: unknown, headers?: Record<string, string>) => Promise<{ status: number; body: unknown; headers?: Record<string, string> }>;
const caller = (deps: WorkbenchDeps): Call => async (method, path, body, headers) =>
  (await handleWorkbenchRequest({ method, path, ...(headers === undefined ? {} : { headers }), ...(body === undefined ? {} : { body }) }, deps)) as never;

/** makes every run's edits differ from the last run's, so none is a no-op */
const RUN = Date.now().toString(36);
const mb = (bytes: number): number => round(bytes / 1048576);

async function run(scale: number, outFile: string | undefined): Promise<void> {
  const counts = JSON.parse(readFileSync(join(WORK, `counts-x${scale}.json`), 'utf8')) as Record<string, number>;
  const result: Record<string, unknown> = { scale, counts };
  const gc = (globalThis as { gc?: () => void }).gc;
  gc?.();
  const baseline = process.memoryUsage();
  const pgh = openPg(urlFor(dbName(scale), 'app'), { max: 12 });
  try {
    const orgId = (await pgh.pool.query(`SELECT id::text FROM studio.org WHERE slug = 'bench'`).catch(() => undefined))?.rows[0]?.id as string | undefined;
    const org = orgId ?? (await (await import('../server/pg/db.ts')).resolveOrgId(pgh.db, 'bench'))!;
    const ctx: Ctx = { pgh, orgId: org, blobs: fsBlobStore(join(WORK, `blobs-x${scale}`)) };

    // (b) cold load, with its parts; then memory (c)
    const cold: number[] = [];
    for (let i = 0; i < 5; i += 1) cold.push((await time(() => loadSnapshot(pgh.db, org)))[0]);
    result.coldLoad = stat(cold);
    const parts = { rows: [] as number[], render: [] as number[], parse: [] as number[] };
    for (let i = 0; i < 5; i += 1) {
      const [rowsMs, got] = await time(() => inOrg(pgh.db, org, async (tx) => readRows(tx), { snapshot: true, statementTimeoutMs: 60_000 }));
      parts.rows.push(rowsMs);
      const [renderMs, snap] = await time(async () => snapshotOf('1', got));
      parts.render.push(renderMs);
      // the lazily parsed catalog: what the first read of a new snapshot pays on top
      parts.parse.push((await time(async () => void (snap.catalog.loadDb(), snap.catalog.loadDesigns())))[0]);
    }
    result.loadParts = { readRows: stat(parts.rows), renderAndCatalog: stat(parts.render), firstParse: stat(parts.parse) };
    const rowCount = (await inOrg(pgh.db, org, async (tx) => (await sql<Record<string, string>>`SELECT (SELECT count(*) FROM studio.record) AS records, (SELECT count(*) FROM studio.design_revision) AS revisions, (SELECT count(*) FROM studio.catalog_doc) AS docs, (SELECT count(*) FROM studio.derived_doc) AS derived, (SELECT count(*) FROM studio.change) AS changes, (SELECT sum(length(body::text)) FROM studio.record) AS record_bytes`.execute(tx)).rows[0]));
    result.rowCounts = rowCount;

    const cache = new SnapshotCache(pgh.db, org, { reuseMs: 50 });
    const deps = makeDeps(ctx, cache);
    const call = caller(deps);
    const first = await time(() => cache.get());
    result.firstGet = round(first[0]);
    gc?.();
    const after = process.memoryUsage();
    result.memory = { rssMb: mb(after.rss), heapUsedMb: mb(after.heapUsed), externalMb: mb(after.external), rssGrowthMb: mb(after.rss - baseline.rss), heapGrowthMb: mb(after.heapUsed - baseline.heapUsed), snapshotFilesMb: mb([...first[1].files.values()].reduce((n: number, f) => n + (typeof f === 'string' ? f.length : 0), 0)) };

    // ids to work with
    const designsBody = (await call('GET', '/api/designs')).body as { id: string }[] | { designs: { id: string }[] };
    const designIds = (Array.isArray(designsBody) ? designsBody : designsBody.designs).map((d) => d.id);
    const connectorIds = ((await call('GET', '/api/definitions/connectors')).body as { records: { id: string }[] }).records.map((c) => c.id);
    const popular = connectorIds[0] as string;
    const pick = (list: string[], i: number): string => list[(i * 7) % list.length] as string;

    // warm one commit so the derived documents are in their steady state
    const saveDesign = async (c: Call, id: string, label: string): Promise<void> => {
      const read = await c('GET', `/api/designs/${id}`);
      const r = await c('PUT', `/api/designs/${id}`, { ...(read.body as object), label: `${label} ${RUN}` }, { 'if-match': read.headers?.ETag ?? '' });
      if (r.status !== 200) throw new Error(`design save ${id}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
    };
    await saveDesign(call, pick(designIds, 0), 'warm-up');

    // `--only design|library|reload` (for profiling one operation with `node --cpu-prof`): run just that loop
    const only = opt('only');
    if (only !== undefined) {
      const iterations = Number(opt('n') ?? 10);
      const other2 = new SnapshotCache(pgh.db, org, { reuseMs: 0 });
      const otherCall2 = caller(makeDeps(ctx, other2));
      const stats = await repeat(iterations, async (i) => {
        if (only === 'design') await saveDesign(call, pick(designIds, i + 1), `Bench only ${i}`);
        else if (only === 'library') {
          const id = connectorIds[i % connectorIds.length] as string;
          const read = await call('GET', `/api/definitions/connectors/${id}`);
          const r = await call('PUT', `/api/definitions/connectors/${id}`, { ...(read.body as object), label: `Bench only ${i} ${RUN}` }, { 'if-match': read.headers?.ETag ?? '' });
          if (r.status !== 200) throw new Error(`library save: ${r.status}`);
        } else if (only === 'reload') {
          await saveDesign(otherCall2, pick(designIds, i + 200), `Bench only ${i}`);
          cache.invalidate();
          await cache.get();
        } else throw new Error(`unknown --only ${only}`);
      });
      console.log(`only ${only} x${scale}: ${JSON.stringify(stats)}`);
      return;
    }

    // (a) single saves
    const N = scale >= 10 ? 15 : 25;
    const saves: Record<string, Stat> = {};
    saves.design = await repeat(N, async (i) => { const t0 = performance.now(); await saveDesign(call, pick(designIds, i + 1), `Bench save ${i}`); void t0; });
    saves.library = await repeat(N, async (i) => {
      const id = connectorIds[i % connectorIds.length] as string;
      const read = await call('GET', `/api/definitions/connectors/${id}`);
      const r = await call('PUT', `/api/definitions/connectors/${id}`, { ...(read.body as object), label: `Bench connector ${i} ${RUN}` }, { 'if-match': read.headers?.ETag ?? '' });
      if (r.status !== 200) throw new Error(`library save ${id}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
    });
    saves.note = await repeat(N, async (i) => {
      const id = `bench-note-${(i * 3) % counts.notes!}`;
      const read = await call('GET', `/api/knowledge/notes/${id}`);
      const note = read.body as { title: string; body: string; links: { record: string }[]; attachments: unknown[]; kind: string };
      const r = await call('PUT', `/api/knowledge/notes/${id}`, { kind: note.kind, title: note.title, body: `${note.body}\nedit ${i}`, links: note.links, attachments: note.attachments }, { 'if-match': read.headers?.ETag ?? '' });
      if (r.status !== 200) throw new Error(`note save ${id}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
    });
    const versionTimes: number[] = [];
    for (let i = 0; i < N; i += 1) {
      const id = pick(designIds, i + 100);
      await saveDesign(call, id, `Bench version ${i}`); // a changed working copy to capture
      const read = await call('GET', `/api/designs/${id}`);
      const [ms, r] = await time(() => call('POST', `/api/designs/${id}/versions`, { note: `bench ${i}` }, { 'if-match': read.headers?.ETag ?? '' }));
      if (r.status >= 300) throw new Error(`version save ${id}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
      versionTimes.push(ms);
    }
    saves.version = stat(versionTimes);
    result.saves = saves;

    // (b) reload after one change made by another process: a second cache commits, this one catches up
    const other = new SnapshotCache(pgh.db, org, { reuseMs: 0 });
    const otherCall = caller(makeDeps(ctx, other));
    await cache.get();
    const reloadTimes: number[] = [];
    const firstReadTimes: number[] = [];
    for (let i = 0; i < N; i += 1) {
      await saveDesign(otherCall, pick(designIds, i + 200), `Bench reload ${i}`);
      cache.invalidate();
      reloadTimes.push((await time(() => cache.get()))[0]);
      // and the first list read on the new snapshot (parses the files lazily)
      other.invalidate();
      await saveDesign(otherCall, pick(designIds, i + 300), `Bench reload b${i}`);
      cache.invalidate();
      firstReadTimes.push((await time(() => call('GET', '/api/designs')))[0]);
    }
    result.reload = stat(reloadTimes);
    result.firstReadAfterChange = stat(firstReadTimes);

    // (e) read endpoints on a warm snapshot (and on a fresh one for the first read)
    const reads: Record<string, Stat> = {};
    const R = scale >= 10 ? 15 : 30;
    for (const [name, path] of [
      ['GET /api/designs', '/api/designs'],
      ['GET /api/definitions/connectors', '/api/definitions/connectors'],
      ['GET /api/definitions/components', '/api/definitions/components'],
      ['GET /api/products', '/api/products'],
      ['GET /api/lineup', '/api/lineup'],
      ['GET connector usage (where-used)', `/api/definitions/connectors/${popular}/usage`],
      ['GET /api/home', '/api/home'],
    ] as const) {
      const warm = await call('GET', path);
      if (warm.status !== 200) throw new Error(`${path}: ${warm.status} ${JSON.stringify(warm.body).slice(0, 200)}`);
      reads[name] = await repeat(R, () => call('GET', path));
    }
    result.reads = reads;

    // (d) four concurrent writers: one process (shared cache), and four processes (a cache each)
    const W = scale >= 10 ? 6 : 10;
    const writers = async (callers: Call[], offset: number): Promise<{ commitsPerSec: number; latency: Stat }> => {
      const times: number[] = [];
      const started = performance.now();
      await Promise.all(
        callers.map(async (c, w) => {
          for (let i = 0; i < W; i += 1) {
            for (let attempt = 0; ; attempt += 1) {
              const t = performance.now();
              try {
                await saveDesign(c, pick(designIds, offset + w * 31 + i), `Bench writer ${w}.${i}`);
                times.push(performance.now() - t);
                break;
              } catch (error) {
                // "another save is in progress" (lock timeout): the person would retry
                if (attempt >= 5) throw error;
              }
            }
          }
        }),
      );
      return { commitsPerSec: round((callers.length * W) / ((performance.now() - started) / 1000)), latency: stat(times) };
    };
    result.writersOneProcess = await writers([call, call, call, call], 400);
    result.writersFourProcesses = await writers([0, 1, 2, 3].map(() => caller(makeDeps(ctx, new SnapshotCache(pgh.db, org, { reuseMs: 0 })))), 800);

    // (f) where a commit's time goes: the in-process steps measured on their own at this size
    const snapshot = await cache.get();
    const tree = await repeat(5, async () => void CatalogTree.fromSnapshot(snapshot));
    const treeNow = CatalogTree.fromSnapshot(snapshot);
    const exploded = await repeat(5, async () => void explode(treeNow.contents()));
    const contents = await repeat(5, async () => void treeNow.contents());
    const lock = await (async () => {
      // the writers' mutex alone: BEGIN; SELECT … FOR UPDATE; COMMIT
      return repeat(10, () => inOrg(pgh.db, org, async (tx) => void (await tx.selectNoFrom((eb) => eb.val(1).as('x')).execute()), { statementTimeoutMs: 5000 }));
    })();
    result.commitParts = { treeFromSnapshot: tree, treeContents: contents, explode: exploded, emptyTransaction: lock };
    const commitMs = saves.design.median;
    result.commitBreakdown = {
      designSaveMedianMs: commitMs,
      cpuSteps: round(tree.median + contents.median + exploded.median + (result.loadParts as { renderAndCatalog: Stat }).renderAndCatalog.median),
      note: 'cpuSteps = treeFromSnapshot + contents + explode + render of the new snapshot (cache.prime); the rest of a save is the change-set apply, the diff, SQL writes and the lock',
    };
  } finally {
    await pgh.close();
  }
  console.log(JSON.stringify(result, null, 1));
  if (outFile !== undefined) {
    let all: Record<string, unknown> = {};
    try {
      all = JSON.parse(readFileSync(outFile, 'utf8'));
    } catch {
      // first run
    }
    all[`x${scale}`] = result;
    writeFileSync(outFile, JSON.stringify(all, null, 1));
  }
}

/* ------------------------------------------------------------------ report */

function table(file: string): void {
  const all = JSON.parse(readFileSync(file, 'utf8')) as Record<string, Record<string, unknown>>;
  const scales = Object.keys(all);
  const cell = (s: Stat | undefined): string => (s === undefined ? '-' : `${s.median} / ${s.p95}`);
  const row = (label: string, pick: (r: Record<string, unknown>) => Stat | undefined): string => `| ${label} | ${scales.map((k) => cell(pick(all[k] as Record<string, unknown>))).join(' | ')} |`;
  const lines = [`| operation (median / p95 ms) | ${scales.join(' | ')} |`, `|---|${scales.map(() => '---').join('|')}|`];
  const g = (r: Record<string, unknown>, ...path: string[]): Stat | undefined => path.reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], r) as Stat | undefined;
  lines.push(row('save design', (r) => g(r, 'saves', 'design')));
  lines.push(row('save library record', (r) => g(r, 'saves', 'library')));
  lines.push(row('save note', (r) => g(r, 'saves', 'note')));
  lines.push(row('save version', (r) => g(r, 'saves', 'version')));
  lines.push(row('cold snapshot load', (r) => g(r, 'coldLoad')));
  lines.push(row('  of which readRows', (r) => g(r, 'loadParts', 'readRows')));
  lines.push(row('  of which render + catalog', (r) => g(r, 'loadParts', 'renderAndCatalog')));
  lines.push(row('  first parse of the new snapshot', (r) => g(r, 'loadParts', 'firstParse')));
  lines.push(row('reload after another process\'s commit', (r) => g(r, 'reload')));
  lines.push(row('first GET designs after a change', (r) => g(r, 'firstReadAfterChange')));
  for (const name of Object.keys((all[scales[0] as string] as { reads: object }).reads)) lines.push(row(name, (r) => g(r, 'reads', name)));
  lines.push(`| 4 writers, one process (commits/s; per-save median / p95) | ${scales.map((k) => { const w = (all[k] as Record<string, { commitsPerSec: number; latency: Stat }>).writersOneProcess!; return `${w.commitsPerSec}/s; ${cell(w.latency)}`; }).join(' | ')} |`);
  lines.push(`| 4 writers, four caches | ${scales.map((k) => { const w = (all[k] as Record<string, { commitsPerSec: number; latency: Stat }>).writersFourProcesses!; return `${w.commitsPerSec}/s; ${cell(w.latency)}`; }).join(' | ')} |`);
  lines.push(`| RSS after load / heap (MiB) | ${scales.map((k) => { const m = (all[k] as { memory: { rssMb: number; heapUsedMb: number } }).memory; return `${m.rssMb} / ${m.heapUsedMb}`; }).join(' | ')} |`);
  console.log(lines.join('\n'));
}

/** Inclusive CPU time per function name of a `--cpu-prof` profile, for the steps of a commit and a reload. */
function profileSummary(file: string): void {
  const prof = JSON.parse(readFileSync(file, 'utf8')) as { nodes: { id: number; callFrame: { functionName: string; url: string; lineNumber: number }; children?: number[] }[]; samples: number[]; timeDeltas: number[] };
  const byId = new Map(prof.nodes.map((n) => [n.id, n] as const));
  const parent = new Map<number, number>();
  for (const n of prof.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const incl = new Map<string, number>();
  const self = new Map<string, number>();
  let total = 0;
  prof.samples.forEach((id, i) => {
    const dt = (prof.timeDeltas[i] ?? 0) / 1000;
    total += dt;
    const seen = new Set<string>();
    for (let cur: number | undefined = id; cur !== undefined; cur = parent.get(cur)) {
      const f = (byId.get(cur) as (typeof prof.nodes)[number]).callFrame;
      const name = `${f.functionName || '(anon)'} ${f.url.replace(/^.*\/(apps|packages)\//, '$1/')}:${f.lineNumber + 1}`;
      if (!seen.has(name)) {
        seen.add(name);
        incl.set(name, (incl.get(name) ?? 0) + dt);
      }
    }
    const f = (byId.get(id) as (typeof prof.nodes)[number]).callFrame;
    const sname = `${f.functionName || '(anon)'} ${f.url.replace(/^.*\/(apps|packages)\//, '$1/')}:${f.lineNumber + 1}`;
    self.set(sname, (self.get(sname) ?? 0) + dt);
  });
  const top = (m: Map<string, number>, n: number, filter: (k: string) => boolean): string =>
    [...m.entries()].filter(([k]) => filter(k)).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${v.toFixed(0).padStart(8)} ms  ${k}`).join('\n');
  console.log(`total sampled ${total.toFixed(0)} ms\n\ninclusive (project code):\n${top(incl, 45, (k) => /apps\/studio|packages\//.test(k))}\n\nself:\n${top(self, 25, () => true)}`);
}

/* ------------------------------------------------------------------ main */

const [mode = 'all', ...rest] = process.argv.slice(2);
const opt = (name: string): string | undefined => {
  const i = rest.indexOf(`--${name}`);
  return i < 0 ? undefined : rest[i + 1];
};
mkdirSync(WORK, { recursive: true });

if (mode === 'seed') await seed(Number(opt('scale') ?? 1));
else if (mode === 'run') await run(Number(opt('scale') ?? 1), opt('out'));
else if (mode === 'table') table(rest[0] as string);
else if (mode === 'profile-summary') profileSummary(rest[0] as string);
else if (mode === 'all') {
  const scales = (opt('scales') ?? '1,3,10').split(',').map(Number);
  const out = opt('out') ?? join(WORK, 'results.json');
  rmSync(out, { force: true });
  const self = process.argv[1] as string;
  for (const scale of scales) {
    const base = ['--experimental-strip-types', '--expose-gc'];
    for (const args of [[self, 'seed', '--scale', String(scale)], [self, 'run', '--scale', String(scale), '--out', out]]) {
      const r = spawnSync(process.execPath, [...base, ...args], { stdio: ['ignore', 'inherit', 'inherit'], env: process.env });
      if (r.status !== 0) throw new Error(`${args.slice(1).join(' ')} failed (${r.status})`);
    }
  }
  table(out);
} else throw new Error(`unknown mode ${mode}`);
