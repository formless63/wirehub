/**
 * Where unit test results live (`src/units.ts`): written once, read by unit or design. In memory,
 * on files beside the inventory (`data/.inventory/unit-tests.jsonl`, append-only), or on Postgres
 * (`pg/unit-tests.ts`, migration 0034).
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { writeFileAtomic } from '../atomic-write.ts';

import type { UnitTest } from '../../src/units.ts';

export interface UnitTestFilter {
  unit?: string;
  units?: ReadonlySet<string>;
  design?: string;
}

export interface UnitTestStore {
  /** newest first */
  list(filter: UnitTestFilter): Promise<UnitTest[]>;
  add(test: UnitTest): Promise<void>;
  /** a design renamed in the catalog: its results follow it (on Postgres the inventory's `renameDesign` carries them) */
  renameDesign?(from: string, to: string): Promise<void>;
}

const matches = (t: UnitTest, f: UnitTestFilter): boolean => (f.units === undefined || f.units.has(t.unit)) && (f.unit === undefined || t.unit === f.unit) && (f.design === undefined || t.design === f.design);
const newestFirst = (a: UnitTest, b: UnitTest): number => b.at.localeCompare(a.at) || b.id.localeCompare(a.id);

export function memoryUnitTestStore(): UnitTestStore {
  const all: UnitTest[] = [];
  return {
    list: async (f) => structuredClone(all.filter((t) => matches(t, f)).sort(newestFirst)),
    add: async (t) => {
      if (all.some((x) => x.id === t.id)) throw new Error(`test ${t.id} already recorded`);
      all.push(structuredClone(t));
    },
    renameDesign: async (from, to) => {
      for (const t of all) if (t.design === from) t.design = to;
    },
  };
}

/** One JSON line per result; a torn last line (a crash mid-write) is skipped. */
export function fileUnitTestStore(dir: string): UnitTestStore {
  const path = join(dir, 'unit-tests.jsonl');
  const load = (): UnitTest[] => {
    if (!existsSync(path)) return [];
    const out: UnitTest[] = [];
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      if (line.trim() === '') continue;
      try {
        out.push(JSON.parse(line) as UnitTest);
      } catch {
        // not committed
      }
    }
    return out;
  };
  // appends and the rename rewrite run one at a time, so a result appended while a rename
  // rewrites the file is never lost under the rewritten copy
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T,>(fn: () => T): Promise<T> => {
    const run = queue.then(fn);
    queue = run.catch(() => undefined);
    return run;
  };
  return {
    list: async (f) => load().filter((t) => matches(t, f)).sort(newestFirst),
    add: (t) =>
      serial(() => {
        mkdirSync(dir, { recursive: true });
        appendFileSync(path, `${JSON.stringify(t)}\n`);
      }),
    renameDesign: (from, to) =>
      serial(() => {
        const all = load();
        if (!all.some((t) => t.design === from)) return;
        writeFileAtomic(path, all.map((t) => `${JSON.stringify(t.design === from ? { ...t, design: to } : t)}\n`).join(''));
      }),
  };
}
