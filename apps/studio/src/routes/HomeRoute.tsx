/**
 * `/` — Home: the hub's next actions, one row each, every row one click from the page that fixes it.
 * A section with nothing in it is not drawn; a fresh hub shows only the setup rows that apply.
 *
 * Sources: `GET /api/home` (design errors, boards with setup left), the designs list (working
 * copies changed since their version, saved versions not released, by label), the part-number report, open reservations, jobs and the
 * hub history; setup rows from the documents branding, the part-number file and the domain modules.
 */

import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { Link, type LinkProps } from '@tanstack/react-router';
import { authorLabel, integrationLabel, useIntegrationDetails, Page, StatusDot, type Tone } from '@wirehub/editor-react';
import { partNumberReport } from '@wirehub/model';
import { useEffect, useMemo, useState, type JSX, type ReactNode } from 'react';

import { describeJob, kindLabel } from './JobsRoute.tsx';
import { fetchHome, homeKey, othersChanges, recentFailures, shortLines } from '../home.browser.ts';
import { fetchInbox, inboxKey, recordLink, statusLabel } from '../changes.browser.ts';
import { historySummary } from '../history/labels.ts';
import { useRecordNames } from '../history/names.ts';
import { fetchHubHistory, historyKey } from '../history.browser.ts';
import { fetchInventory, inventoryKey, unwrap } from '../inventory.browser.ts';
import { fetchJobs, jobsKey } from '../jobs.browser.ts';
import { request } from '../persistence.browser.ts';
import { loadPartNumberData, partNumbersKey } from '../part-numbers.browser.ts';
import { cableListKey, dbKey, loadCableList, loadDb } from '../queries.ts';
import { fetchBranding, brandingKey } from '../settings.browser.ts';
import { loadSetup } from '../setup.browser.ts';
import { registeredPartNumberScheme } from '../modules.browser.ts';
import { RouteHeader } from '../shell/RouteHeader.tsx';
import { useStudio } from '../studio-context.tsx';
import { localDateTime } from '../when.ts';
import { ago } from '../backup.browser.ts';

interface Row {
  key: string;
  tone: Tone;
  to: LinkProps['to'];
  params?: Record<string, string>;
  search?: Record<string, unknown>;
  /** the record's name or part number */
  name: ReactNode;
  /** what is wrong, a few words */
  what: ReactNode;
  /** a quiet detail at the end (a time, a person) */
  meta?: ReactNode;
  title?: string;
}

interface Group {
  id: string;
  title: string;
  rows: Row[];
  /** rows past the first few, folded into one "more" link */
  more?: { count: number; to: LinkProps['to']; search?: Record<string, unknown> };
}

const LIMIT = 8;
const plural = (n: number, word: string, many = `${word}s`): string => `${n} ${n === 1 ? word : many}`;

function cap(group: Group, to: LinkProps['to'], search?: Record<string, unknown>): Group {
  if (group.rows.length <= LIMIT) return group;
  return { ...group, rows: group.rows.slice(0, LIMIT), more: { count: group.rows.length - LIMIT, to, ...(search === undefined ? {} : { search }) } };
}

function WorkRow({ row }: { row: Row }): JSX.Element {
  return (
    <li>
      <Link
        to={row.to}
        {...(row.params === undefined ? {} : { params: row.params as never })}
        {...(row.search === undefined ? {} : { search: row.search as never })}
        title={row.title}
        data-testid="home-row"
        className="flex min-h-8 items-center gap-2.5 border-b border-line px-4 py-1 text-sm text-ink no-underline hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus"
      >
        <StatusDot tone={row.tone} label={row.tone === 'err' ? 'Error' : row.tone === 'warn' ? 'To look at' : 'To do'} />
        {/* side by side; on a phone, the name above what is wrong */}
        <span className="flex min-w-0 flex-1 items-baseline gap-2.5 max-sm:flex-col max-sm:items-stretch max-sm:gap-0">
          <span className="min-w-0 shrink truncate font-medium">{row.name}</span>
          <span className="min-w-0 flex-1 truncate text-dim">{row.what}</span>
        </span>
        {row.meta === undefined ? null : <span className="shrink-0 text-xs text-faint max-sm:hidden">{row.meta}</span>}
      </Link>
    </li>
  );
}

function GroupView({ group }: { group: Group }): JSX.Element {
  return (
    <section aria-labelledby={`home-${group.id}`} data-testid={`home-${group.id}`} className="mb-3">
      <h2 id={`home-${group.id}`} className="m-0 flex items-baseline gap-1.5 border-b border-line bg-raised px-4 py-1 font-mono text-2xs font-medium uppercase tracking-wide text-faint">
        {group.title}
        <span className="text-faint">{group.rows.length + (group.more?.count ?? 0)}</span>
      </h2>
      <ul className="m-0 list-none p-0">
        {group.rows.map((row) => <WorkRow key={row.key} row={row} />)}
        {group.more === undefined ? null : (
          <li>
            <Link to={group.more.to} {...(group.more.search === undefined ? {} : { search: group.more.search as never })} className="block px-4 py-1 text-xs text-dim hover:text-ink">
              {plural(group.more.count, 'more')}…
            </Link>
          </li>
        )}
      </ul>
    </section>
  );
}

export function HomeRoute(): JSX.Element {
  const studio = useStudio();
  const details = useIntegrationDetails();
  const names = useRecordNames();
  const readOnly = studio.me?.role === 'viewer';
  const home = useQuery({ queryKey: homeKey, queryFn: () => unwrap(fetchHome()), retry: false, staleTime: 30_000 });
  const list = useQuery({ queryKey: cableListKey, queryFn: loadCableList, staleTime: 30_000 });
  const inventory = useQuery({ queryKey: [...inventoryKey, false], queryFn: () => unwrap(fetchInventory(false)), retry: false, staleTime: 30_000 });
  const jobs = useQuery({
    queryKey: jobsKey,
    queryFn: async () => {
      const answer = await fetchJobs();
      if (!answer.ok) throw new Error(answer.error);
      return answer.value;
    },
    retry: false,
    staleTime: 30_000,
  });
  const history = useQuery({
    queryKey: historyKey('home'),
    queryFn: async () => {
      const answer = await fetchHubHistory({ limit: 40 });
      if (!answer.ok) throw new Error(answer.error);
      return answer.value;
    },
    retry: false,
    staleTime: 30_000,
  });
  const inbox = useQuery({ queryKey: inboxKey, queryFn: fetchInbox, retry: false, staleTime: 30_000 });
  const branding = useQuery({ queryKey: brandingKey, queryFn: () => unwrap(fetchBranding()), retry: false, staleTime: 60_000, enabled: !readOnly });
  const setup = useQuery({ queryKey: ['studio', 'setup'], queryFn: () => unwrap(loadSetup()), retry: false, staleTime: 60_000, enabled: !readOnly });
  const pnFile = useQuery({ queryKey: ['studio', 'home', 'pn-file'], queryFn: () => unwrap(request<{ scheme?: unknown }>('/api/part-numbers')), retry: false, staleTime: 60_000, enabled: !readOnly });

  // Observe the shell's shared queries too. Their offline fallbacks are useful but incomplete.
  const library = useQuery({ queryKey: dbKey, queryFn: loadDb, staleTime: 30_000 });
  const numbers = useQuery({ queryKey: partNumbersKey, queryFn: () => loadPartNumberData(), staleTime: 30_000 });

  const report = useMemo(
    () => (studio.partNumbers === undefined ? undefined : partNumberReport(studio.db, studio.partNumbers.designs ?? [], studio.partNumbers.drawings ?? {}, studio.partNumbers.scheme, studio.partNumbers.extra)),
    [studio.db, studio.partNumbers],
  );

  const groups = useMemo((): Group[] => {
    const now = Date.now();
    const out: Group[] = [];
    // change control: what waits for this person's review, and their own open changes (specs/change-orders.md)
    const kindWord = (k: string): string => (k === 'order' ? 'review the change order' : 'approve the deviation');
    const waiting: Row[] = [
      ...(inbox.data?.waiting ?? []).map((c): Row => ({
        key: `chg-${c.number}`, tone: 'warn', to: '/changes/$number', params: { number: c.number }, name: c.number,
        what: `${c.title} · ${kindWord(c.kind)}`, meta: authorLabel(c.createdBy.name, details), title: `Started by ${authorLabel(c.createdBy.name, details)}`,
      })),
      ...(inbox.data?.versions ?? []).map((v): Row => {
        const link = recordLink(v.record);
        return {
          key: `ver-${v.record}-${v.rev}`, tone: 'warn', to: (link?.to ?? '/') as LinkProps['to'], ...(link === undefined ? {} : { params: link.params }),
          name: v.partNumber ?? v.label, what: `${v.revLabel} submitted for release${v.comment === undefined ? '' : ` · ${v.comment}`}`, meta: authorLabel(v.by, details), title: `Submitted ${localDateTime(v.at, true)} by ${authorLabel(v.by, details)}`,
        };
      }),
    ];
    if (waiting.length > 0) out.push(cap({ id: 'waiting', title: 'Waiting for you', rows: waiting }, '/changes'));
    const mine = (inbox.data?.open ?? []).map((c): Row => ({
      key: `mine-${c.number}`, tone: 'neutral', to: '/changes/$number', params: { number: c.number }, name: c.number,
      what: `${c.title} · ${statusLabel(c)}`, meta: ago(c.updatedAt, new Date(now)), title: localDateTime(c.updatedAt, true),
    }));
    if (mine.length > 0) out.push(cap({ id: 'mine', title: 'Your open changes', rows: mine }, '/changes'));

    // first steps on a new hub: only those that apply
    const firstSteps: Row[] = [];
    if (branding.data !== undefined && (branding.data.organisation ?? '').trim() === '') {
      firstSteps.push({ key: 'org', tone: 'neutral', to: '/settings', search: { section: 'documents' }, name: 'Organisation', what: 'Name, logo and rights line on your documents' });
    }
    if (pnFile.data !== undefined && pnFile.data.scheme === undefined && registeredPartNumberScheme() === undefined) {
      firstSteps.push({ key: 'pn', tone: 'neutral', to: '/settings', search: { section: 'numbering' }, name: 'Part numbering', what: 'Choose how parts and designs are numbered' });
    }
    if (setup.data !== undefined && !setup.data.domains.some((d) => d.enabled)) {
      firstSteps.push({ key: 'domain', tone: 'neutral', to: '/extensions', search: { tab: 'installed' }, name: 'Parts', what: 'Enable a domain module, or add your first part' });
    }

    const pnOf = new Map((list.data?.entries ?? []).map((e) => [e.id, e.partNumber.pn] as const));
    const errors = (home.data?.designs ?? []).map((d): Row => {
      const counts = `${plural(d.errors, 'error')}${d.warnings === 0 ? '' : `, ${plural(d.warnings, 'warning')}`}`;
      const pn = pnOf.get(d.id);
      return { key: d.id, tone: 'err', to: '/cables/$id', params: { id: d.id }, search: { view: 'build' }, name: pn ?? d.label, what: pn === undefined ? counts : `${d.label} · ${counts}` };
    });
    if (errors.length > 0) out.push(cap({ id: 'errors', title: 'Designs with errors', rows: errors }, '/cables'));

    // the version a working copy is based on, by its label (`revisionLabels`), and what is released (`isReleased`, read on the server)
    const since = (e: { label: string; partNumber: { pn?: string } }, text: string): string => (e.partNumber.pn === undefined ? text : `${e.label} · ${text}`);
    const released = (e: { releasedLabel?: string }): string => (e.releasedLabel === undefined ? 'none released' : `released ${e.releasedLabel}`);
    const changed = (list.data?.entries ?? [])
      .filter((e) => e.unreleased === true && e.rev !== undefined)
      .map((e): Row => ({
        key: e.id, tone: 'warn', to: '/cables/$id', params: { id: e.id }, search: { view: 'build' },
        name: e.partNumber.pn ?? e.label, what: since(e, `changed since ${e.revLabel ?? `Rev ${e.rev}`}`),
        meta: released(e),
        title: 'The working copy has changes not saved as a version',
      }));
    if (changed.length > 0) out.push(cap({ id: 'unsaved', title: 'Not saved as a version', rows: changed }, '/cables'));

    // saved and unchanged, but that version is not released: the explicit Release step is left
    const toRelease = (list.data?.entries ?? [])
      .filter((e) => e.unreleased === false && e.rev !== undefined && e.revReleased === false)
      .map((e): Row => ({
        key: e.id, tone: 'neutral', to: '/cables/$id', params: { id: e.id }, search: { view: 'build' },
        name: e.partNumber.pn ?? e.label, what: since(e, `${e.revLabel ?? `Rev ${e.rev}`} saved, not released`),
        meta: released(e),
        title: 'Saved as a version; releasing it is a separate step',
      }));
    if (toRelease.length > 0) out.push(cap({ id: 'release', title: 'Saved, not released', rows: toRelease }, '/cables'));

    const boards = (home.data?.boards ?? []).map((b): Row => ({
      key: b.id, tone: 'warn', to: '/library/$kind/$id', params: { kind: 'boards', id: b.id },
      name: [b.partNumber, b.revision].filter(Boolean).join(' '), what: `${b.label} · left: ${b.left.join(', ')}`,
    }));
    if (boards.length > 0) out.push(cap({ id: 'boards', title: 'Board setup', rows: boards }, '/library/$kind', undefined));

    if (report !== undefined) {
      const pn: Row[] = [];
      if (report.duplicates.length > 0) pn.push({ key: 'dup', tone: 'err', to: '/part-numbers', name: 'Duplicates', what: `${plural(report.duplicates.length, 'number')} on two different parts` });
      if (report.disagreements.length > 0) pn.push({ key: 'dis', tone: 'warn', to: '/part-numbers', name: 'Disagreements', what: `${plural(report.disagreements.length, 'design')} whose product and drawing numbers differ` });
      if (report.unnumbered.length > 0) pn.push({ key: 'un', tone: 'warn', to: '/part-numbers', name: 'Unnumbered', what: `${plural(report.unnumbered.length, 'part')} without a number` });
      if (report.format.length > 0) pn.push({ key: 'fmt', tone: 'warn', to: '/part-numbers', name: 'Format', what: `${plural(report.format.length, 'number')} the scheme objects to` });
      if (pn.length > 0) out.push({ id: 'pn', title: 'Part numbers', rows: pn });
    }

    const short = (inventory.data?.reservations ?? []).filter((r) => shortLines(r) > 0).map((r): Row => ({
      key: r.id, tone: 'warn', to: '/inventory', search: { tab: 'purchasing', reservation: r.id },
      name: inventory.data?.labels[`designs:${r.design}`] ?? names.design(r.design) ?? 'Design',
      what: `× ${r.buildQty}${r.label === undefined ? '' : ` ${r.label}`} · ${shortLines(r)} of ${plural(r.lines.length, 'line')} short`,
      meta: ago(r.createdAt, new Date(now)), title: `Reserved ${localDateTime(r.createdAt, true)} by ${authorLabel(r.createdBy, details)}`,
    }));
    if (short.length > 0) out.push(cap({ id: 'stock', title: 'Short for open builds', rows: short }, '/inventory', { tab: 'purchasing' }));

    const failed = recentFailures(jobs.data?.jobs ?? [], now).map((j): Row => {
      const description = describeJob(j, { ...names, importer: () => undefined });
      const error = integrationLabel(j.error ?? `${kindLabel(j.kind)} failed`, details);
      return {
        key: j.id, tone: 'err', to: '/jobs', search: { job: j.id },
        // Preserve literal filenames and record names used for these jobs.
        name: ['import', 'board-outputs', 'firmware-compile', 'enclosure-generate', 'print-prepare'].includes(j.kind) ? description : integrationLabel(description, details),
        what: error, meta: ago(j.createdAt, new Date(now)), title: error,
      };
    });
    if (failed.length > 0) out.push(cap({ id: 'jobs', title: 'Failed jobs', rows: failed }, '/jobs'));

    const others = othersChanges(history.data?.entries ?? [], studio.me?.email, now).map((e): Row => ({
      key: e.id, tone: 'neutral', to: '/history', name: authorLabel(e.by.name, details), what: historySummary(e, names, details), meta: ago(e.at, new Date(now)), title: localDateTime(e.at, true),
    }));
    if (others.length > 0) out.push(cap({ id: 'others', title: 'Changed by others', rows: others }, '/history'));
    if (!readOnly && firstSteps.length > 0) out.push({ id: 'setup', title: 'First steps', rows: firstSteps });
    const order = ['waiting', 'errors', 'stock', 'jobs', 'unsaved', 'mine', 'release', 'boards', 'pn', 'others', 'setup'];
    return out.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  }, [details, readOnly, inbox.data, home.data, list.data, report, inventory.data, jobs.data, history.data, branding.data, setup.data, pnFile.data, studio.me?.email, names]);

  const sources: [string, UseQueryResult, boolean?][] = [
    ['Design checks', home], ['Cables', list, list.data?.offline], ['Inventory', inventory],
    ['Jobs', jobs], ['History', history], ['Changes', inbox], ['Library', library, !library.data?.live],
    ['Part numbers', numbers, !numbers.data?.live],
  ];
  if (!readOnly) sources.push(['Branding', branding], ['Setup', setup], ['Numbering', pnFile]);
  const failed = sources.filter(([, query, offline]) => query.isError || query.isPaused || (offline && !query.isPending && !query.isFetching));
  const loading = sources.some(([, query]) => !query.isPaused && (query.isPending || query.isFetching));
  const complete = !loading && failed.length === 0;
  // The oldest successful response is the last time all sections are known to cover.
  const asOf = complete ? Math.min(...sources.map(([, query]) => query.dataUpdatedAt)) : undefined;
  const [lastRefresh, setLastRefresh] = useState<number>();
  useEffect(() => { if (asOf !== undefined) setLastRefresh(asOf); }, [asOf]);
  const count = groups.filter((g) => g.id !== 'others' && g.id !== 'mine').reduce((n, g) => n + g.rows.length + (g.more?.count ?? 0), 0);
  return (
    <Page testId="home">
      <RouteHeader title="Home" help={false} secondary={
        <nav className="flex flex-wrap gap-3 text-xs" aria-label="Workshop">
          <Link className="cs-link" to="/cables">Designs</Link>
          <Link className="cs-link" to="/library">Parts</Link>
          <Link className="cs-link" to="/inventory" search={{ tab: 'purchasing' }}>Purchasing</Link>
          <Link className="cs-link" to="/inventory" search={{ tab: 'units' }}>Test queue</Link>
        </nav>
      } count={count > 0 ? `${count} to do` : complete ? 'nothing to do' : undefined} />
      <div className="min-h-0 flex-1 overflow-auto py-2" data-testid="home-worklist">
        <div role="status" className="flex flex-wrap items-center gap-2 px-4 text-xs text-faint">
          {failed.length > 0 ? <>
            <span>Unavailable · {failed.map(([label]) => label).join(', ')}</span>
            <button type="button" className="cs-link" onClick={() => failed.forEach(([, query]) => void query.refetch())}>Retry</button>
          </> : null}
          {loading ? <span>Refreshing…</span> : null}
          {lastRefresh !== undefined ? <span>Last full refresh · {localDateTime(new Date(lastRefresh).toISOString())}</span> : null}
        </div>
        {groups.map(group => group.id === 'others' || (group.id === 'setup' && list.data?.entries?.length) ? (
          <details key={group.id} className="mb-2">
            <summary className="cursor-pointer px-4 py-1 text-xs text-dim">{group.title} · {group.rows.length + (group.more?.count ?? 0)}</summary>
            <GroupView group={group} />
          </details>
        ) : <GroupView key={group.id} group={group} />)}
        {complete && groups.length === 0 ? <p className="px-4 py-3 text-sm text-faint">All clear.</p> : null}
      </div>
    </Page>
  );
}
