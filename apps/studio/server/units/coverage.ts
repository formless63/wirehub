/**
 * What a unit test covers, and whether it still applies (the idea of a subject test whose
 * applicability is derived on read, never stored): a result keeps a fingerprint of the content it
 * covered at the design state the unit was built to; on read it is compared with the same
 * fingerprint of the design's latest saved version.
 *
 * - continuity: the derived continuity spec, as the set of checks a meter makes — nets by their
 *   ports, paths by their ends and whether DC reads through, isolation pairs, deliberate opens and
 *   pigtail landings. Wording, labels and net names are not part of it: a renamed pin label does
 *   not make a continuity result stale, a moved wire does.
 * - bench: the whole design (its label aside).
 */

import { createHash } from 'node:crypto';

import { deriveTestSpec, resolveTestParameters, type TestParameters, type TestSpec } from '@wirehub/docs';
import { designChangeSummary, stableJson, versionDb, type CableDesign, type Db } from '@wirehub/model';

import type { Applicability, UnitCoverage, UnitTest, UnitTestKind, UnitTestView } from '../../src/units.ts';
import { withDesignLibrary, type AssemblyDeps } from '../assemblies.ts';
import { effectiveTestDefaults } from '../settings.ts';
import { resolveVariant, variantDesign } from '../inventory/variant.ts';
import type { BuildVariant } from '../inventory/types.ts';
import type { DrawingStore } from '../drawings.ts';
import type { Awaitable } from '../storage/change-set.ts';

export interface CoverageDeps extends AssemblyDeps {
  loadDb: () => Awaitable<Db>;
  drawings?: DrawingStore;
  testDefaults?: TestParameters;
  /** Created per list response only. */
  coverageCache?: Map<string, Covered>;
  latestCache?: Map<string, number | undefined>;
}

interface DesignState {
  live: Db;
  lengths?: unknown;
  design: CableDesign;
  db: Db;
  criteria: Record<string, number>;
}

interface Covered {
  sha: string;
  /** continuity: one line per check */
  lines?: string[];
  criteria?: Record<string, number>;
  design: CableDesign;
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/** The checks of a continuity spec, as words that only change when what a meter does changes. */
export function continuityLines(spec: TestSpec): string[] {
  const pair = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const lines = [
    ...spec.netChecks.map((c) => `net ${c.ports.map((p) => p.key).sort().join(' ')}`),
    ...spec.pathChecks.map((c) => `path ${pair(c.from.key, c.to.key)} ${stableJson({
      verdict: c.behaviour.verdict, ohms: c.behaviour.ohms,
      elements: c.behaviour.elements.map(({ role, dc, value, ohms }) => ({ role, dc, value, ohms })),
    })}`),
    ...spec.commoned.map((c) => `commoned ${pair(c.a.key, c.b.key)}`),
    ...spec.isolationChecks.map((c) => `isolation ${pair(c.a.key, c.b.key)}${c.violated ? ' violated' : ''}${c.commoned === undefined ? '' : ' commoned'}`),
    ...spec.openChecks.map((c) => `open ${c.openKind} ${c.key} ${(c.contacts ?? []).join(' ')}`.trim()),
    ...spec.groundLandings.map((c) => `landing ${c.key} ${c.landing} ${c.pad ?? ''}`.trim()),
  ];
  return [...new Set(lines)].sort();
}

function cover(kind: UnitTestKind, state: DesignState): Covered | undefined {
  if (kind === 'continuity') {
    const criteria = state.criteria;
    const spec = deriveTestSpec(state.design, state.db, { continuityOhmsMax: criteria.continuityOhmsMax });
    if (spec.issues.some((i) => i.code.startsWith('trace-declared-') || i.code === 'probe-unresolved')) return undefined;
    const lines = continuityLines(spec);
    return { sha: sha256(stableJson({ criteria, lines })), criteria, lines, design: state.design };
  }
  const { label: _label, ...rest } = state.design;
  return { sha: sha256(stableJson(rest)), design: state.design };
}

async function stateOf(deps: CoverageDeps, id: string, rev: number | undefined, kind: UnitTestKind, checkDrawing: boolean): Promise<DesignState | undefined> {
  const file = rev === undefined ? undefined : await deps.versions?.read(id, rev);
  if (rev !== undefined && file === undefined) return undefined;
  const design = file === undefined ? await deps.designs.read(id) : { ...file.design, id };
  if (design === undefined) return undefined;
  const live = await deps.loadDb();
  const db = await withDesignLibrary(deps, design, file === undefined ? live : versionDb(file.definitions, live));
  const drawing = (kind === 'continuity' || checkDrawing) && !file ? await deps.drawings?.read(id) : file?.drawing;
  let criteria: Record<string, number> = {};
  if (kind === 'continuity') {
    const frozen = file?.testCriteria ?? file?.release?.archive?.testCriteria ?? file?.approval?.archive?.testCriteria;
    if (frozen !== undefined) criteria = { ...resolveTestParameters(frozen) };
    else {
      const criteriaDrawing = drawing ?? await deps.drawings?.read(id);
      criteria = { ...resolveTestParameters(criteriaDrawing?.meta.test as TestParameters | undefined, await effectiveTestDefaults(deps)) };
    }
  }
  return { design, db, criteria, live, lengths: drawing?.meta.lengths };
}

async function covered(deps: CoverageDeps, id: string, rev: number | undefined, kind: UnitTestKind, variant?: BuildVariant, current = false): Promise<Covered | undefined> {
  const key = `${id}@${rev}:${kind}:${variant?.hash ?? ''}:${!!variant && current}`;
  const hit = deps.coverageCache?.get(key);
  if (hit !== undefined) return hit;
  const state = await stateOf(deps, id, rev, kind, !!variant && current);
  if (state === undefined) return undefined;
  try {
    if (variant) {
      if (current && resolveVariant(state.live, state.design, variant, state.lengths, state.db).hash !== variant.hash) return;
      state.design = variantDesign(state.design, variant);
    }
    const out = cover(kind, state);
    if (out && variant) out.sha = sha256(stableJson({ plan: out.sha, variant: variant.hash }));
    if (out !== undefined) deps.coverageCache?.set(key, out);
    return out;
  } catch {
    return undefined;
  }
}

/** The design's latest saved revision, if any. */
export async function latestRev(deps: CoverageDeps, id: string): Promise<number | undefined> {
  if (deps.latestCache?.has(id)) return deps.latestCache.get(id);
  const revs = (await deps.versions?.revisions(id)) ?? [];
  deps.latestCache?.set(id, revs.at(-1));
  return revs[revs.length - 1];
}

/**
 * The coverage a new result records. The unit's revision when its batch names one; otherwise (a
 * unit built from the working copy) today's working copy, credited to the latest saved revision
 * when that covers the same content.
 */
export async function coverageFor(deps: CoverageDeps, design: string, builtRev: number | undefined, kind: UnitTestKind, variant?: BuildVariant, current = false): Promise<UnitCoverage | undefined> {
  const at = await covered(deps, design, builtRev, kind, variant, current);
  if (at === undefined) return undefined;
  let rev = builtRev;
  if (rev === undefined) {
    const last = await latestRev(deps, design);
    if (last !== undefined && (await covered(deps, design, last, kind, variant, true))?.sha === at.sha) rev = last;
  }
  return { sha: at.sha, ...(variant && { buildVariant: variant }), ...(rev === undefined ? {} : { rev }), ...(at.lines === undefined ? {} : { checks: at.lines.length, criteria: at.criteria }) };
}

const plural = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** Each result with whether it applies to the latest saved state (the working copy when nothing is saved). */
export async function withApplicability(deps: CoverageDeps, design: string, tests: readonly UnitTest[]): Promise<UnitTestView[]> {
  const last = await latestRev(deps, design);
  const now = new Map<string, Covered | undefined>();
  const out: UnitTestView[] = [];
  for (const t of tests) {
    const variant = t.coverage?.buildVariant;
    const key = t.kind + ':' + (variant?.hash ?? '');
    if (!now.has(key)) now.set(key, await covered(deps, design, last, t.kind, variant, true));
    const current = now.get(key);
    const against = last === undefined ? {} : { against: last };
    if (variant && !current) {
      out.push({ ...t, applies: 'stale', ...against, change: 'Variant or test plan changed or unavailable. Review SKU, lengths and revision.' });
      continue;
    }
    if (t.coverage === undefined || current === undefined) {
      out.push({ ...t, applies: 'unknown', ...against });
      continue;
    }
    if (t.coverage.sha === current.sha) {
      const applies: Applicability = t.coverage.rev !== undefined && last !== undefined && last > t.coverage.rev ? 'carried' : 'current';
      out.push({ ...t, applies, ...against });
      continue;
    }
    out.push({ ...t, applies: 'stale', ...against, change: await changeText(deps, design, t, current, last) });
  }
  return out;
}

async function changeText(deps: CoverageDeps, design: string, t: UnitTest, current: Covered, last: number | undefined): Promise<string> {
  const where = last === undefined ? 'The working copy' : `Rev ${last}`;
  if (t.kind === 'continuity' && stableJson(t.coverage?.criteria ?? {}) !== stableJson(current.criteria ?? {})) {
    return t.coverage?.criteria === undefined ? 'Previous test limits unknown. Retest required.' : 'Test limits changed. Retest required.';
  }
  const previous = t.coverage?.rev === undefined ? undefined : await covered(deps, design, t.coverage.rev, t.kind, t.coverage.buildVariant);
  const then = previous?.sha === t.coverage?.sha ? previous : undefined;
  if (t.kind === 'continuity') {
    if (then?.lines !== undefined && current.lines !== undefined) {
      const before = new Set(then.lines);
      const after = new Set(current.lines);
      const added = current.lines.filter((l) => !before.has(l)).length;
      const removed = then.lines.filter((l) => !after.has(l)).length;
      return `${where}: ${[added === 0 ? '' : `${plural(added, 'check')} added`, removed === 0 ? '' : `${plural(removed, 'check')} removed`].filter((s) => s !== '').join(', ') || 'checks changed'}`;
    }
    return `${where}: continuity checks changed${t.coverage?.checks === undefined || current.lines === undefined ? '' : ` (${t.coverage.checks} → ${current.lines.length})`}`;
  }
  const summary = then === undefined ? undefined : designChangeSummary(then.design, current.design);
  return `${where}: ${summary ?? 'design changed'}`;
}
