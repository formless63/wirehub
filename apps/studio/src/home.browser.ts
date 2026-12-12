/**
 * The Home worklist's data (`routes/HomeRoute.tsx`): `GET /api/home` (design errors, boards with
 * setup left) plus pure helpers over what other endpoints already answer, so the page logic stays
 * testable without a browser.
 */

import type { Outcome } from '@wirehub/editor-react';

import type { HistoryEntry } from './history/types.ts';
export { shortLines } from './inventory.browser.ts';
import type { JobView } from './jobs.browser.ts';
import { request } from './persistence.browser.ts';

export interface HomeView {
  designs: { id: string; label: string; errors: number; warnings: number }[];
  boards: { id: string; label: string; partNumber: string; revision?: string; left: string[] }[];
}

export const homeKey = ['studio', 'home'] as const;
export const fetchHome = (): Promise<Outcome<HomeView>> => request<HomeView>('/api/home');

const WEEK = 7 * 24 * 3600_000;

/** Failed jobs of the last week, newest first; a failure a later run of the same request fixed is left out. */
export function recentFailures(jobs: readonly JobView[], now: number): JobView[] {
  const retried = new Set(jobs.map((j) => j.request['retryOf']).filter((id): id is string => typeof id === 'string'));
  return jobs
    .filter((j) => (j.status === 'failed' || j.status === 'interrupted') && !retried.has(j.id) && now - new Date(j.createdAt).getTime() < WEEK)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Changes of the last week by a person other than `me` (an entry with no email is the system's). */
export function othersChanges(entries: readonly HistoryEntry[], me: string | undefined, now: number): HistoryEntry[] {
  const mine = me?.toLowerCase();
  return entries.filter((e) => e.by.email !== undefined && e.by.email.toLowerCase() !== mine && now - new Date(e.at).getTime() < WEEK);
}
