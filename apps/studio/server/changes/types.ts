/**
 * Change orders and deviations (`specs/change-orders.md`): the records, their store seam, and the
 * pure rules of their lifecycle. Not catalog data: Postgres rows (migration 0043, `pg/changes.ts`)
 * or a file beside the catalog (`store.ts`).
 */

export type ChangeKind = 'order' | 'deviation';
export const CHANGE_KINDS: readonly ChangeKind[] = ['order', 'deviation'];
export type ChangeStatus = 'draft' | 'review' | 'approved' | 'released' | 'rejected' | 'cancelled';
export const CHANGE_STATUSES: readonly ChangeStatus[] = ['draft', 'review', 'approved', 'released', 'rejected', 'cancelled'];
export type Disposition = 'use-as-is' | 'rework' | 'scrap' | 'none';
export const DISPOSITIONS: readonly Disposition[] = ['use-as-is', 'rework', 'scrap', 'none'];
export type ChangeAction = 'created' | 'edited' | 'submitted' | 'approved' | 'rejected' | 'withdrawn' | 'reopened' | 'released' | 'cancelled' | 'comment';

export interface Person {
  name: string;
  email?: string;
}

export interface ChangeItem {
  /** `design:<id>` or `definition:<kind>:<id>` (the record key of notes and history) */
  record: string;
  fromRev?: number;
  /** absent: the working copy, to be saved before release */
  toRev?: number;
  disposition?: Disposition;
  note?: string;
  /** the content hash of `toRev` when the order was submitted */
  toHash?: string;
}

export interface DeviationScope {
  qty?: number;
  /** inventory batch ids */
  batches?: string[];
  serials?: string[];
  /** YYYY-MM-DD */
  until?: string;
}

export interface ChangeEvent {
  at: string;
  by: Person;
  action: ChangeAction;
  comment?: string;
}

export interface ChangeRecord {
  id: string;
  kind: ChangeKind;
  number: string;
  title: string;
  reason: string;
  status: ChangeStatus;
  items: ChangeItem[];
  reviewers: Person[];
  scope?: DeviationScope;
  /** YYYY-MM-DD */
  expires?: string;
  createdBy: Person;
  createdAt: string;
  updatedAt: string;
  releasedAt?: string;
  version: number;
  events: ChangeEvent[];
}

export class ChangeError extends Error {
  readonly status: number;
  readonly hint: string | undefined;
  constructor(status: number, message: string, hint?: string) {
    super(message);
    this.status = status;
    this.hint = hint;
  }
}

/** A compare-and-swap committed with the revisions, never a follow-up save. */
export interface OrderRelease {
  order: ChangeRecord;
  event: ChangeEvent;
}

export interface ChangeStore {
  /** Stage the catalog files and state.json under one recoverable commit. */
  atomicRelease?<T>(transition: OrderRelease, run: () => Promise<T>): Promise<T>;
  readonly backend: 'pg' | 'files' | 'memory';
  list(): Promise<ChangeRecord[]>;
  get(number: string): Promise<ChangeRecord | undefined>;
  /**
   * Write `record` (insert when `expected` is undefined, else only over that `version`; a stale one
   * throws a 409 `ChangeError`) and append `events` to its thread. Answers the stored record.
   */
  save(record: Omit<ChangeRecord, 'events'>, expected: number | undefined, events: ChangeEvent[]): Promise<ChangeRecord>;
}

/** One person is another: by email when both have one, else by name. */
export function samePerson(a: Person | undefined, b: Person | undefined): boolean {
  if (a === undefined || b === undefined) return false;
  if (a.email !== undefined && b.email !== undefined) return a.email.toLowerCase() === b.email.toLowerCase();
  return a.name === b.name;
}

/** The events since the order was last submitted (approvals before a withdrawal no longer count). */
export function currentRound(record: Pick<ChangeRecord, 'events'>): ChangeEvent[] {
  let start = -1;
  record.events.forEach((e, i) => { if (e.action === 'submitted') start = i; });
  return start < 0 ? [] : record.events.slice(start + 1);
}

export interface ReviewState {
  reviewer: Person;
  state: 'waiting' | 'approved' | 'rejected';
  at?: string;
  comment?: string;
}

/** Where each named reviewer stands in the current round (no reviewers named: whoever acted). */
export function reviewStates(record: Pick<ChangeRecord, 'events' | 'reviewers' | 'status'>): ReviewState[] {
  const round = record.status === 'draft' ? [] : currentRound(record);
  const acted = (p: Person): ChangeEvent | undefined => [...round].reverse().find((e) => (e.action === 'approved' || e.action === 'rejected') && samePerson(e.by, p));
  const people = record.reviewers.length > 0 ? record.reviewers : round.filter((e) => e.action === 'approved' || e.action === 'rejected').map((e) => e.by);
  return people.map((reviewer) => {
    const e = acted(reviewer);
    return { reviewer, state: e === undefined ? 'waiting' : e.action === 'approved' ? 'approved' : 'rejected', ...(e === undefined ? {} : { at: e.at, ...(e.comment === undefined ? {} : { comment: e.comment }) }) };
  });
}

/** Whether a deviation that is approved has run out (its expiry or its scope's until date is past `today`). */
export function deviationExpired(record: Pick<ChangeRecord, 'kind' | 'status' | 'expires' | 'scope'>, today: string): boolean {
  if (record.kind !== 'deviation' || record.status !== 'approved') return false;
  const end = [record.expires, record.scope?.until].filter((d): d is string => d !== undefined).sort()[0];
  return end !== undefined && end < today;
}

/** The record key's parts: a design, or a library definition of a list kind. */
export function parseRecordKey(record: string): { type: 'design'; id: string } | { type: 'definition'; kind: string; id: string } | undefined {
  const parts = record.split(':');
  if (parts[0] === 'design' && parts.length === 2 && parts[1] !== '') return { type: 'design', id: parts[1]! };
  if (parts[0] === 'definition' && parts.length === 3 && parts[1] !== '' && parts[2] !== '') return { type: 'definition', kind: parts[1]!, id: parts[2]! };
  return undefined;
}
