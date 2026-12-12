/**
 * The change store on files (`<dir>/state.json`, written atomically, one writer at a time) and in
 * memory; Postgres is `pg/changes.ts`. Same shape, same refusals.
 */

import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { recoverFileGroup, withFileGroup, writeFileAtomic } from '../atomic-write.ts';
import { ChangeError, type ChangeRecord, type ChangeStore, type OrderRelease } from './types.ts';

export const newChangeId = (): string => `chg-${randomBytes(5).toString('hex')}`;

function apply(all: ChangeRecord[], record: Omit<ChangeRecord, 'events'>, expected: number | undefined, events: ChangeRecord['events']): ChangeRecord {
  const at = all.findIndex((r) => r.number === record.number);
  if (expected === undefined) {
    if (at >= 0) throw new ChangeError(409, `${record.number} exists already.`, 'Nothing was written. Try again: a new number is drawn.');
    const next: ChangeRecord = { ...record, version: 1, events: [...events] };
    all.push(next);
    return next;
  }
  const current = all[at];
  if (current === undefined) throw new ChangeError(404, `There is no ${record.number}.`);
  if (current.version !== expected) throw new ChangeError(409, `${record.number} was changed by someone else.`, 'Nothing was written. Reload it and try again.');
  const next: ChangeRecord = { ...record, version: expected + 1, events: [...current.events, ...events] };
  all[at] = next;
  return next;
}

function release(all: ChangeRecord[], { order, event }: OrderRelease): void {
  const current = all.find((r) => r.number === order.number);
  if (current?.id !== order.id || current.status !== 'approved') throw new ChangeError(409, order.number + ' is no longer approved.');
  apply(all, { ...current, status: 'released', updatedAt: event.at, releasedAt: event.at }, order.version, [event]);
}

export function memoryChangeStore(): ChangeStore {
  const all: ChangeRecord[] = [];
  return {
    backend: 'memory',
    async atomicRelease(transition, run) {
      const staged = [...all];
      release(staged, transition);
      const result = await run();
      all.splice(0, all.length, ...staged);
      return result;
    },
    list: async () => structuredClone(all),
    get: async (number) => structuredClone(all.find((r) => r.number === number)),
    save: async (record, expected, events) => structuredClone(apply(all, record, expected, events)),
  };
}

export function fileChangeStore(dir: string): ChangeStore {
  const path = join(dir, 'state.json');
  const journal = join(dir, 'release.pending');
  recoverFileGroup(journal);
  const write = (all: ChangeRecord[]) => {
    mkdirSync(dir, { recursive: true });
    writeFileAtomic(path, `${JSON.stringify({ records: all }, null, 1)}\n`);
  };
  const load = (): ChangeRecord[] => {
    recoverFileGroup(journal);
    if (!existsSync(path)) return [];
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { records?: ChangeRecord[] };
    return Array.isArray(parsed.records) ? parsed.records : [];
  };
  let queue: Promise<unknown> = Promise.resolve();
  return {
    backend: 'files',
    atomicRelease: (transition, run) => withFileGroup(journal, async () => {
      const all = load();
      release(all, transition);
      const result = await run();
      write(all);
      return result;
    }),
    list: async () => load(),
    get: async (number) => load().find((r) => r.number === number),
    save: (record, expected, events) => {
      const run = queue.then(() => {
        const all = load();
        const out = apply(all, record, expected, events);
        write(all);
        return out;
      });
      queue = run.catch(() => undefined);
      return run;
    },
  };
}
