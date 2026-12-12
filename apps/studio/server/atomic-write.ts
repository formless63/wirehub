/**
 * Every store's one way to write a file (review fix, 2026-09-26): the bytes go
 * to a temp file in the same directory, are fsynced, and are renamed over the
 * target — a rename within one filesystem is atomic, so a crash or a full
 * disk mid-write leaves either the old file or the new one, never a truncated
 * `connectors.json`. The directory is fsynced too, best effort, so the rename
 * itself survives a power cut.
 *
 * The temp name starts with `.` and ends `.tmp`, so no store's directory
 * listing (`*.json`) ever mistakes one for a record.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, closeSync, fsyncSync, openSync, renameSync, rmSync, writeSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';

import { recordWrite } from './write-journal.ts';

export function writeFileAtomic(path: string, data: string | Uint8Array, _encoding?: 'utf8'): void {
  writeAtomic(path, data, true);
}

function writeAtomic(path: string, data: string | Uint8Array, report: boolean): void {
  const dir = dirname(path);
  const temp = join(dir, `.${basename(path)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  const bytes = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
  const fd = openSync(temp, 'wx', 0o644);
  try {
    let written = 0;
    while (written < bytes.byteLength) written += writeSync(fd, bytes, written, bytes.byteLength - written);
    fsyncSync(fd);
  } catch (error) {
    closeSync(fd);
    rmSync(temp, { force: true });
    throw error;
  }
  closeSync(fd);
  const group = staging.getStore();
  if (group !== undefined) {
    const previous = group.get(path);
    if (previous !== undefined) rmSync(previous.temp, { force: true });
    group.set(path, { temp, sha: digest(bytes) });
    syncDir(dir);
    return;
  }
  try {
    renameSync(temp, path);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
  // the backup's auto-commit stages exactly what a request reported
  if (report) recordWrite(path);
  syncDir(dir);
}

function syncDir(dir: string): void {
  try {
    const dirFd = openSync(dir, 'r');
    try {
      fsyncSync(dirFd);
    } finally {
      closeSync(dirFd);
    }
  } catch {
    // not every platform lets a directory be fsynced; the rename already happened
  }
}

// The process can survive an I/O error between renames. Retry before serving another request
// and when a queued writer acquires the lock, so a pending release never overwrites a later edit.
const interrupted = new Set<string>();
export function recoverInterruptedGroups(): void {
  for (const journal of interrupted) recoverFileGroup(journal);
}

const staging = new AsyncLocalStorage<Map<string, { temp: string; sha: string }>>();
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
interface FileEntry { path: string; temp: string; sha: string }

/** A durable list of prepared same-directory renames is the commit point. A restart finishes
 * any remaining renames before serving requests. Replaying a completed rename checks the hash. */
export function recoverFileGroup(journal: string): void {
  if (!existsSync(journal)) {
    if (interrupted.has(journal)) throw new Error('Missing release recovery journal');
    return;
  }
  interrupted.add(journal);
  const root = resolve(dirname(journal), '..');
  const entries = JSON.parse(readFileSync(journal, 'utf8')) as FileEntry[];
  for (const entry of entries) {
    const path = resolve(root, entry.path);
    if (!path.startsWith(root + sep) || basename(entry.temp) !== entry.temp || !entry.temp.startsWith('.' + basename(path) + '.') || !entry.temp.endsWith('.tmp')) {
      throw new Error('Invalid release journal entry');
    }
    const temp = join(dirname(path), entry.temp);
    const pending = existsSync(temp);
    if (digest(readFileSync(pending ? temp : path)) !== entry.sha) throw new Error('Release recovery found unexpected file contents');
    if (pending) renameSync(temp, path);
    recordWrite(path);
    syncDir(dirname(path));
  }
  rmSync(journal);
  interrupted.delete(journal);
  syncDir(dirname(journal));
}

/** Only replacement writes participate. The file backend's single writer holds the lock, and
 * the final renames run synchronously so readers see no intermediate state. */
export async function withFileGroup<T>(journal: string, run: () => Promise<T>): Promise<T> {
  recoverFileGroup(journal);
  const staged = new Map<string, { temp: string; sha: string }>();
  const root = resolve(dirname(journal), '..');
  let result: T;
  try {
    result = await staging.run(staged, run);
    const entries = [...staged].map(([path, { temp, sha }]): FileEntry => {
      if (!resolve(path).startsWith(root + sep)) throw new Error('Release file outside catalog');
      return { path: relative(root, path), temp: basename(temp), sha };
    });
    writeAtomic(journal, JSON.stringify(entries), false);
  } catch (error) {
    for (const { temp } of staged.values()) rmSync(temp, { force: true });
    throw error;
  }
  recoverFileGroup(journal);
  return result;
}
