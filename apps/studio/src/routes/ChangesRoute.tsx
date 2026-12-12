/**
 * `/changes` and `/changes/$number` (`specs/change-orders.md`): change orders and deviations. The list
 * is the shared list pattern; one change is a record page: its items with from → to revisions, where
 * they are used and what stock they touch, the review, the thread, and after release the adopt step.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useMemo, useState, type JSX } from 'react';
import { toast } from 'sonner';
import {
  Button, Chip, Combobox, DataTable, Dialog, Field, FilterChip, Input, KeyValues, Page, PageBody, SearchBox, SegmentedControl, Section, Select, Textarea, Toolbar, type DataColumn,
} from '@wirehub/editor-react';

import {
  DISPOSITION_LABEL, STATUS_LABEL, changeAction, changeKey, changesKey, createChange, directoryKey, fetchDirectory, fetchChange, fetchChanges, fetchImpact, getJson, inboxKey, postJson, recordLink, saveChange, statusLabel, statusTone,
  type Answer, type ChangeKind, type ChangeStatus, type ChangeSummary, type ChangeView, type Disposition, type ImpactItem, type Person,
} from '../changes.browser.ts';
import { DesignActions } from '../changes/DesignActions.tsx';
import { versionsKey } from '../versions.browser.ts';
import { useItemRefs } from '../knowledge/refs.tsx';
import { EmptyState } from '../shell/EmptyState.tsx';
import { RouteHeader } from '../shell/RouteHeader.tsx';
import { useStudio } from '../studio-context.tsx';
import { localDate, localDateTime } from '../when.ts';

const KINDS: readonly ChangeKind[] = ['order', 'deviation'];
const KIND_LABEL: Readonly<Record<ChangeKind, string>> = { order: 'Change order', deviation: 'Deviation' };
const STATUSES: readonly ChangeStatus[] = ['draft', 'review', 'approved', 'released', 'rejected', 'cancelled'];
const ACTION_LABEL: Readonly<Record<string, string>> = { created: 'created', edited: 'edited', submitted: 'submitted', approved: 'approved', rejected: 'rejected', withdrawn: 'withdrew', reopened: 'reopened', released: 'released', cancelled: 'cancelled', comment: 'commented' };

export function StatusChip({ change }: { change: Pick<ChangeSummary, 'kind' | 'status' | 'expired'> }): JSX.Element {
  return <Chip tone={statusTone(change) === 'accent' ? 'selected' : (statusTone(change) as 'ok' | 'warn' | 'err' | 'neutral')} data-testid="change-status">{statusLabel(change)}</Chip>;
}

/** The new-change dialog: a title and a kind; items are added on its page (or come from the record it was started on). */
export function NewChangeDialog(props: { open: boolean; onOpenChange: (open: boolean) => void; kind?: ChangeKind; record?: string; recordLabel?: string }): JSX.Element {
  const navigate = useNavigate();
  const client = useQueryClient();
  const [kind, setKind] = useState<ChangeKind>(props.kind ?? 'order');
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const create = async (): Promise<void> => {
    setBusy(true);
    const out = await createChange({ kind, ...(title.trim() === '' ? {} : { title: title.trim() }), ...(props.record === undefined ? {} : { items: [{ record: props.record }] }) });
    setBusy(false);
    if (!out.ok || out.value === undefined) { toast.error(out.error ?? 'Refused.', { description: out.hint }); return; }
    void client.invalidateQueries({ queryKey: changesKey });
    props.onOpenChange(false);
    void navigate({ to: '/changes/$number', params: { number: out.value.number } });
  };
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange} title={props.record === undefined ? 'New change' : `Start change: ${props.recordLabel ?? ''}`} testId="new-change"
      footer={<><Button onClick={() => props.onOpenChange(false)}>Cancel</Button><Button variant="primary" disabled={busy || (props.record === undefined && title.trim() === '')} onClick={() => void create()}>Create draft</Button></>}>
      <div className="flex flex-col gap-2">
        <SegmentedControl aria-label="Kind" value={kind} onValueChange={(v) => setKind(v as ChangeKind)} options={KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))} />
        <Field label={kind === 'deviation' ? 'What deviates' : 'Title'}><Input autoFocus value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder={props.record === undefined ? 'Glow-wire grade housing' : 'From the record when left empty'} onKeyDown={(e) => { if (e.key === 'Enter') void create(); }} /></Field>
      </div>
    </Dialog>
  );
}

export function ChangesRoute(): JSX.Element {
  const { me } = useStudio();
  const readOnly = me?.role === 'viewer';
  const navigate = useNavigate();
  const query = useQuery({ queryKey: changesKey, queryFn: () => fetchChanges(), retry: false });
  const [filter, setFilter] = useState('');
  const [kinds, setKinds] = useState<string[]>([]);
  const [statuses, setStatuses] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const rows = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (query.data?.changes ?? [])
      .filter((c) => (kinds.length === 0 || kinds.includes(c.kind)) && (statuses.length === 0 || statuses.includes(c.status)))
      .filter((c) => q === '' || [c.number, c.title, c.reason, c.createdBy.name, ...c.items.map((i) => i.record)].some((t) => t.toLowerCase().includes(q)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [query.data, filter, kinds, statuses]);
  const refs = useItemRefs();
  const columns = useMemo((): DataColumn<ChangeSummary>[] => [
    { id: 'number', header: 'Number', width: 110, fixed: true, mono: true, sortValue: (c) => c.number, cell: (c) => <Link to="/changes/$number" params={{ number: c.number }} className="font-semibold underline">{c.number}</Link> },
    { id: 'title', header: 'Title', width: 280, sortValue: (c) => c.title, cell: (c) => c.title },
    { id: 'kind', header: 'Kind', width: 110, sortValue: (c) => c.kind, cell: (c) => KIND_LABEL[c.kind] },
    { id: 'status', header: 'Status', width: 100, sortValue: (c) => c.status, cell: (c) => <StatusChip change={c} /> },
    { id: 'items', header: 'Items', width: 260, cell: (c) => <span className="truncate text-dim">{c.items.map((i) => refs.resolve(i.record).label).join(', ')}</span> },
    { id: 'reviewers', header: 'Reviewers', width: 160, cell: (c) => c.reviews.map((r) => `${r.reviewer.name}${r.state === 'waiting' ? '' : r.state === 'approved' ? ' ✓' : ' ✗'}`).join(', ') || <span className="text-faint">any approver</span> },
    { id: 'by', header: 'Started by', width: 130, sortValue: (c) => c.createdBy.name, cell: (c) => c.createdBy.name },
    { id: 'updated', header: 'Updated', width: 110, sortValue: (c) => c.updatedAt, cell: (c) => localDate(c.updatedAt) },
  ], [refs]);
  const total = query.data?.changes.length;
  return (
    <Page testId="changes">
      <RouteHeader title="Changes" count={total === undefined ? undefined : `${total} ${total === 1 ? 'change' : 'changes'}`}
        primary={readOnly ? undefined : <Button variant="primary" onClick={() => setCreating(true)}>New change…</Button>} />
      <Toolbar label="Change filters">
        <SearchBox label="Filter changes" value={filter} onChange={setFilter} />
        <FilterChip group={{ label: 'Kind', options: [...KINDS], selected: kinds, onChange: setKinds, optionLabel: (k) => KIND_LABEL[k as ChangeKind] }} />
        <FilterChip group={{ label: 'Status', options: [...STATUSES], selected: statuses, onChange: setStatuses, optionLabel: (s) => STATUS_LABEL[s as ChangeStatus] }} />
      </Toolbar>
      <PageBody>
        {query.isError ? <div className="px-4 py-3 text-faint">{query.error.message}</div> : (
          <DataTable loading={query.data === undefined} label="Changes" testId="change-list" rows={rows} columns={columns} getRowId={(c) => c.id} columnsKey="changes"
            onActivate={(c) => void navigate({ to: '/changes/$number', params: { number: c.number } })}
            empty={<EmptyState topic="overview">No change orders or deviations yet.</EmptyState>} />
        )}
      </PageBody>
      <NewChangeDialog open={creating} onOpenChange={setCreating} />
    </Page>
  );
}

/* ------------------------------------------------------------------ *
 * One change
 * ------------------------------------------------------------------ */

function RecordName({ item }: { item: { record: string; label?: string; partNumber?: string; missing?: boolean } }): JSX.Element {
  const to = recordLink(item.record);
  const text = <>{item.partNumber === undefined ? null : <span className="mr-1.5 font-mono text-xs">{item.partNumber}</span>}{item.label ?? item.record}</>;
  if (to === undefined || item.missing === true) return <span>{text}</span>;
  return <Link to={to.to as never} params={to.params as never} className="underline">{text}</Link>;
}

function parsePeople(text: string): Person[] {
  return text.split(',').map((t) => t.trim()).filter((t) => t !== '').map((t) => {
    const m = /^(.*?)\s*<([^>]+)>$/.exec(t);
    if (m !== null) return { name: m[1]!.trim() || m[2]!, email: m[2]!.trim() };
    return t.includes('@') ? { name: t, email: t } : { name: t };
  });
}
/**
 * Reviewers (or a deviation's one approver) picked from the hub's members; a hub without sign-in
 * has no member list, so they are typed (`Name <email>`, comma-separated).
 */
function ReviewerPicker(props: { value: string; onChange: (value: string) => void; single: boolean }): JSX.Element {
  const directory = useQuery({ queryKey: directoryKey, queryFn: fetchDirectory, retry: false, staleTime: 60_000 });
  const label = props.single ? 'Approver' : 'Reviewers';
  const members = directory.data ?? [];
  if (members.length === 0) {
    return <Field label={label} hint="Name <email>, comma-separated; empty: any approver"><Input value={props.value} onChange={(e) => props.onChange(e.target.value)} /></Field>;
  }
  const chosen = parsePeople(props.value);
  const same = (a: Person, b: Person): boolean => (a.email !== undefined && b.email !== undefined ? a.email.toLowerCase() === b.email.toLowerCase() : a.name === b.name);
  const options = members.filter((p) => !chosen.some((c) => same(c, p))).map((p) => ({ value: p.email ?? p.name, label: p.name, hint: p.email === undefined ? p.role : `${p.email} · ${p.role}` }));
  return (
    <Field label={label} hint="Empty: any approver">
      <div className="flex flex-wrap items-center gap-1">
        {chosen.map((p) => <Chip key={p.email ?? p.name} title={p.email} onRemove={() => props.onChange(showPeople(chosen.filter((c) => !same(c, p))))} removeLabel={`Remove ${p.name}`}>{p.name}</Chip>)}
        {props.single && chosen.length >= 1 ? null : (
          <Combobox size="xs" aria-label={props.single ? 'Choose the approver' : 'Add a reviewer'} placeholder={props.single ? 'Choose…' : 'Add a reviewer…'} value={null} options={options}
            onValueChange={(v) => { const p = members.find((d) => (d.email ?? d.name) === v); if (p !== undefined) props.onChange(showPeople([...chosen, { name: p.name, ...(p.email === undefined ? {} : { email: p.email }) }])); }} />
        )}
      </div>
    </Field>
  );
}

const showPeople = (people: readonly Person[]): string => people.map((p) => (p.email === undefined || p.email === p.name ? p.name : `${p.name} <${p.email}>`)).join(', ');

function ImpactCell({ impact }: { impact: ImpactItem | undefined }): JSX.Element {
  if (impact === undefined) return <span className="text-faint">…</span>;
  const used = impact.whereUsed.released.length;
  const working = impact.whereUsed.working.length;
  const assemblies = impact.whereUsed.assemblies ?? [];
  const inSaved = assemblies.filter((a) => a.rev !== undefined).length;
  const inWorking = assemblies.length - inSaved;
  const title = [
    ...impact.whereUsed.released.map((u) => `${u.label} ${u.revLabel ?? `v${u.rev}`}${u.released === false ? '' : ' (released)'}`),
    ...impact.whereUsed.working.map((u) => `${u.label} (working copy)`),
    ...assemblies.map((a) => `${a.partNumber ?? a.label} ${a.rev === undefined ? '(working copy)' : a.revLabel ?? `rev ${a.rev}`}`),
  ].join('\n');
  const saved = used + inSaved;
  const open = working + inWorking;
  return <span title={title || 'Not used'} className={saved + open === 0 ? 'text-faint' : ''}>{saved + open === 0 ? 'not used' : [saved === 0 ? '' : `${saved} saved`, open === 0 ? '' : `${open} working`].filter(Boolean).join(' · ')}</span>;
}

function StockCell({ impact }: { impact: ImpactItem | undefined }): JSX.Element {
  if (impact === undefined) return <span className="text-faint">…</span>;
  const parts: string[] = [];
  if (impact.stock !== undefined) parts.push(`${impact.stock.onHand} ${impact.stock.unit} on hand${impact.stock.reserved > 0 ? `, ${impact.stock.reserved} reserved` : ''}`);
  if (impact.reservations.length > 0) parts.push(`${impact.reservations.length} open ${impact.reservations.length === 1 ? 'build' : 'builds'}`);
  if (impact.batches.length > 0) parts.push(`${impact.batches.length} ${impact.batches.length === 1 ? 'batch' : 'batches'}`);
  const tip = impact.stock !== undefined && !impact.stock.perRevision ? 'Lots are kept per item, not per revision' : undefined;
  return <span title={tip} className={parts.length === 0 ? 'text-faint' : impact.stockAffected ? 'text-warn' : ''}>{parts.length === 0 ? 'none' : parts.join(' · ')}</span>;
}

interface AdoptView { impacts: { design: string; label: string; from: number | string; to: number | string; etag: string }[]; to?: number | { id: string } }

function AdoptSection({ change }: { change: ChangeView }): JSX.Element | null {
  const client = useQueryClient();
  const items = change.items.filter((i) => i.record.startsWith('design:') || i.record.startsWith('definition:pcbas:') || i.record.startsWith('definition:mechanicals:'));
  const views = useQuery({
    queryKey: ['studio', 'changes', 'adopt', change.number, change.version],
    enabled: change.status === 'released' && items.length > 0,
    queryFn: async () => Promise.all(items.map(async (i) => {
      const [type, a, b] = i.record.split(':');
      const path = type === 'design' ? `/api/adopt/designs/${encodeURIComponent(a!)}` : `/api/adopt/${a}/${encodeURIComponent(b!)}`;
      return { item: i, path, view: await getJson<AdoptView>(path) };
    })),
  });
  if (change.status !== 'released' || items.length === 0) return null;
  const rows = (views.data ?? []).flatMap((v) => v.view.impacts.map((imp) => ({ ...imp, item: v.item, path: v.path, toAll: v.view.to })));
  const adopt = async (list: typeof rows): Promise<void> => {
    const byPath = new Map<string, typeof rows>();
    for (const r of list) byPath.set(r.path, [...(byPath.get(r.path) ?? []), r]);
    for (const [path, group] of byPath) {
      const to = group[0]!.item.record.startsWith('design:') ? group[0]!.to : (group[0]!.toAll as { id: string } | undefined)?.id ?? group[0]!.to;
      const out = await postJson<{ adopted: string[]; refused: { id: string; error: string }[] }>(path, { to, designs: group.map((r) => ({ id: r.design, from: r.from, etag: r.etag })) });
      if (!out.ok) toast.error(out.error ?? 'Refused.', { description: out.hint });
      else toast.success(`Adopted in ${out.value?.adopted.length ?? 0} ${(out.value?.adopted.length ?? 0) === 1 ? 'design' : 'designs'}.`);
    }
    void client.invalidateQueries({ queryKey: ['studio', 'changes', 'adopt', change.number] });
  };
  return (
    <Section id="change-adopt" title="Adopt" summary={views.data === undefined ? '…' : rows.length === 0 ? 'nothing on an older revision' : `${rows.length} on an older revision`} testId="change-adopt"
      actions={rows.length > 1 ? <Button size="xs" variant="primary" onClick={() => void adopt(rows)}>Adopt in all</Button> : undefined}>
      {rows.length === 0 ? null : (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {rows.map((r) => (
            <li key={`${r.path}/${r.design}`} className="flex items-center gap-2 text-sm" data-adopt={r.design}>
              <Link to="/cables/$id" params={{ id: r.design }} className="underline">{r.label}</Link>
              <span className="text-dim">places {r.item.label}</span>
              <span className="grow" />
              <Button size="xs" onClick={() => void adopt([r])}>Adopt</Button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

export function ChangeRoute(): JSX.Element {
  const { number } = useParams({ strict: false }) as { number: string };
  const client = useQueryClient();
  const refs = useItemRefs();
  const page = useQuery({ queryKey: changeKey(number), queryFn: () => fetchChange(number), retry: false });
  const impact = useQuery({ queryKey: [...changeKey(number), 'impact', page.data?.version], queryFn: () => fetchImpact(number), enabled: page.data !== undefined, retry: false });
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [ack, setAck] = useState<{ items: { label: string; issues: { message?: string }[] }[] }>();
  const [editing, setEditing] = useState<{ title: string; reason: string; reviewers: string; until: string; expires: string; qty: string; batches: string; serials: string }>();
  const c = page.data;

  const after = async (out: Answer<ChangeView>, done?: string): Promise<boolean> => {
    if (!out.ok || out.value === undefined) {
      toast.error(out.error ?? 'Refused.', { description: out.hint });
      if (out.status === 409) void page.refetch();
      return false;
    }
    client.setQueryData(changeKey(number), out.value);
    void client.invalidateQueries({ queryKey: changesKey });
    void client.invalidateQueries({ queryKey: inboxKey });
    if (done !== undefined) toast.success(done);
    return true;
  };
  const act = async (action: string, extra: Record<string, unknown> = {}, done?: string): Promise<void> => {
    if (c === undefined) return;
    setBusy(true);
    const out = await changeAction(number, action, { ...(comment.trim() === '' ? {} : { comment: comment.trim() }), ...extra }, c.etag);
    setBusy(false);
    if (action === 'release' && !out.ok && out.body?.['needsAcknowledgement'] === true) {
      setAck({ items: (out.body['items'] as { label: string; issues: { message?: string }[] }[] | undefined) ?? [] });
      return;
    }
    if (!await after(out, done)) return;
    setComment('');
    if (action === 'release') {
      for (const item of c.items) {
        if (!item.record.startsWith('design:')) continue;
        const id = item.record.slice('design:'.length);
        void client.invalidateQueries({ queryKey: versionsKey(id) });
        void client.invalidateQueries({ queryKey: ['studio', 'version', id] });
      }
    }
  };
  const save = async (patch: Record<string, unknown>, done?: string): Promise<boolean> => {
    if (c === undefined) return false;
    return after(await saveChange(number, patch, c.etag), done);
  };

  if (page.isError) return <Page testId="change"><RouteHeader title="Change" /><div className="px-4 py-3 text-faint">{page.error.message} <Link to="/changes" className="underline">All changes</Link></div></Page>;
  if (c === undefined) return <Page testId="change"><RouteHeader title="Change" /><div className="px-4 py-3 text-faint">Loading…</div></Page>;

  const draft = c.status === 'draft';
  const impactOf = (record: string): ImpactItem | undefined => impact.data?.items.find((i) => i.record === record);
  const itemsPatch = (next: typeof c.items): Record<string, unknown> => ({ items: next.map((i) => ({ record: i.record, ...(i.fromRev === undefined ? {} : { fromRev: i.fromRev }), ...(i.toRev === undefined ? {} : { toRev: i.toRev }), ...(i.disposition === undefined ? {} : { disposition: i.disposition }), ...(i.note === undefined ? {} : { note: i.note }) })) });
  const setItem = (record: string, change: Partial<(typeof c.items)[number]>): void => {
    const next = c.items.map((i) => {
      if (i.record !== record) return i;
      const merged = { ...i, ...change };
      for (const k of Object.keys(change) as (keyof typeof merged)[]) if (merged[k] === undefined) delete merged[k];
      return merged;
    });
    void save(itemsPatch(next));
  };
  const revOptions = (item: (typeof c.items)[number], after?: number): { value: string; label: string }[] => [
    ...(item.revisions ?? []).filter((r) => after === undefined || r.rev > after).map((r) => ({ value: String(r.rev), label: r.label })),
  ];
  const deviation = c.kind === 'deviation';
  const addOptions = refs.options.filter((o) => (o.value.startsWith('design:') || o.value.startsWith('definition:')) && !c.items.some((i) => i.record === o.value));

  const columns: DataColumn<(typeof c.items)[number]>[] = [
    { id: 'item', header: 'Item', width: 300, fixed: true, cell: (i) => <RecordName item={i} /> },
    { id: 'from', header: deviation ? 'Revision' : 'From', width: 100, cell: (i) => draft
      ? <Select size="xs" aria-label="From revision" value={i.fromRev === undefined ? '' : String(i.fromRev)} placeholder="none" onValueChange={(v) => setItem(i.record, { fromRev: Number(v) })} options={revOptions(i).filter((o) => deviation || (i.revisions ?? []).find((r) => String(r.rev) === o.value)?.released === true)} />
      : <span>{i.fromLabel ?? '—'}</span> },
    ...(deviation ? [] : [{ id: 'to', header: 'To', width: 120, cell: (i: (typeof c.items)[number]) => draft
      ? <Select size="xs" aria-label="To revision" value={i.toRev === undefined ? '' : String(i.toRev)} placeholder="working copy" onValueChange={(v) => setItem(i.record, { toRev: Number(v) })} options={revOptions(i, i.fromRev).filter((o) => (i.revisions ?? []).find((r) => String(r.rev) === o.value)?.released !== true || i.toRev === Number(o.value))} />
      : <span title={i.supersedes === undefined ? undefined : `Supersedes ${i.supersedes.join(', ')}`}>{i.toLabel ?? 'working copy'}{i.toState === 'released' || i.toState === 'superseded' ? ' ✓' : ''}</span> } satisfies DataColumn<(typeof c.items)[number]>]),
    { id: 'used', header: 'Where used', width: 150, cell: (i) => <ImpactCell impact={impactOf(i.record)} /> },
    { id: 'stock', header: 'Stock', width: 170, cell: (i) => <StockCell impact={impactOf(i.record)} /> },
    ...(deviation ? [] : [{ id: 'disposition', header: 'Disposition', width: 150, cell: (i: (typeof c.items)[number]) => draft
      ? <Select size="xs" aria-label="Disposition" value={i.disposition} placeholder={impactOf(i.record)?.stockAffected === false ? 'No stock affected' : 'Choose…'} onValueChange={(v) => setItem(i.record, { disposition: v as Disposition })} options={(Object.keys(DISPOSITION_LABEL) as Disposition[]).map((d) => ({ value: d, label: DISPOSITION_LABEL[d] }))} />
      : <span>{i.disposition === undefined ? <span className="text-faint">—</span> : DISPOSITION_LABEL[i.disposition]}</span> } satisfies DataColumn<(typeof c.items)[number]>]),
    ...(draft ? [{ id: 'remove', header: 'Remove', hideHeader: true, width: 70, cell: (i: (typeof c.items)[number]) => <Button size="xs" variant="ghost" onClick={() => void save(itemsPatch(c.items.filter((x) => x.record !== i.record)))}>Remove</Button> } satisfies DataColumn<(typeof c.items)[number]>] : []),
  ];

  const scopeText = [
    c.scope?.qty === undefined ? undefined : `${c.scope.qty} units`,
    c.scope?.batches === undefined ? undefined : `batches ${c.scope.batches.join(', ')}`,
    c.scope?.serials === undefined ? undefined : `serials ${c.scope.serials.join(', ')}`,
    c.scope?.until === undefined ? undefined : `until ${c.scope.until}`,
  ].filter(Boolean).join(' · ');
  const startEdit = (): void => setEditing({ title: c.title, reason: c.reason, reviewers: showPeople(c.reviewers), until: c.scope?.until ?? '', expires: c.expires ?? '', qty: c.scope?.qty === undefined ? '' : String(c.scope.qty), batches: (c.scope?.batches ?? []).join(', '), serials: (c.scope?.serials ?? []).join(', ') });
  const saveEdit = async (): Promise<void> => {
    if (editing === undefined) return;
    const list = (t: string): string[] | undefined => { const v = t.split(',').map((x) => x.trim()).filter(Boolean); return v.length === 0 ? undefined : v; };
    const scope = deviation ? { ...(editing.qty.trim() === '' ? {} : { qty: Number(editing.qty) }), ...(list(editing.batches) === undefined ? {} : { batches: list(editing.batches) }), ...(list(editing.serials) === undefined ? {} : { serials: list(editing.serials) }), ...(editing.until === '' ? {} : { until: editing.until }) } : undefined;
    const done = await save({ title: editing.title, reason: editing.reason, reviewers: parsePeople(editing.reviewers), ...(deviation ? { scope: Object.keys(scope!).length === 0 ? null : scope, expires: editing.expires === '' ? null : editing.expires } : {}) }, 'Saved.');
    if (done) setEditing(undefined);
  };

  return (
    <Page testId="change">
      <RouteHeader title={`${c.number} · ${c.title}`} count={<StatusChip change={c} />}
        secondary={<>
          <Link to="/changes" className="cs-ui-btn no-underline">All changes</Link>
          {c.can.withdraw ? <Button disabled={busy} onClick={() => void act('withdraw', {}, 'Back to draft.')}>Withdraw</Button> : null}
          {c.can.reopen ? <Button disabled={busy} onClick={() => void act('reopen', {}, 'Back to draft.')}>Reopen</Button> : null}
          {c.can.cancel ? <Button variant="ghost" disabled={busy} onClick={() => void act('cancel', {}, 'Cancelled.')}>Cancel {deviation ? 'deviation' : 'change'}</Button> : null}
        </>}
        primary={c.can.submit ? <Button variant="primary" disabled={busy || c.items.length === 0} onClick={() => void act('submit', {}, 'Submitted for review.')}>Submit for review</Button>
          : c.can.release ? <Button variant="primary" disabled={busy} onClick={() => void act('release', {}, 'Released.')} data-testid="release-change">Release {c.items.length} {c.items.length === 1 ? 'revision' : 'revisions'}</Button>
            : undefined} />
      <PageBody>
        <div className="grid gap-4 px-4 py-3 xl:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="flex min-w-0 flex-col gap-3">
            <Section id="change-summary" title="Summary" actions={draft && editing === undefined ? <Button size="xs" variant="ghost" onClick={startEdit}>Edit</Button> : undefined}>
              {editing === undefined ? (
                <KeyValues items={[
                  ['Kind', KIND_LABEL[c.kind]],
                  ...(deviation ? [['What deviates', c.title] as const] : []),
                  ['Reason', c.reason === '' ? <span className="text-faint">—</span> : <span className="whitespace-pre-wrap">{c.reason}</span>],
                  ...(deviation ? [['Scope', scopeText === '' ? <span className="text-faint">—</span> : scopeText] as const, ['Expires', c.expires ?? <span className="text-faint">—</span>] as const] : []),
                  [deviation ? 'Approver' : 'Reviewers', c.reviewers.length === 0 ? <span className="text-faint" title="Anyone who may approve releases, other than the submitter">any approver</span> : showPeople(c.reviewers)],
                  ['Started', `${c.createdBy.name} · ${localDateTime(c.createdAt)}`],
                  ...(c.releasedAt === undefined ? [] : [['Released', localDateTime(c.releasedAt)] as const]),
                ]} />
              ) : (
                <form className="flex max-w-2xl flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void saveEdit(); }}>
                  <Field label={deviation ? 'What deviates' : 'Title'}><Input value={editing.title} maxLength={200} onChange={(e) => setEditing({ ...editing, title: e.target.value })} /></Field>
                  <Field label="Reason"><Textarea rows={3} value={editing.reason} onChange={(e) => setEditing({ ...editing, reason: e.target.value })} /></Field>
                  <ReviewerPicker single={deviation} value={editing.reviewers} onChange={(reviewers) => setEditing({ ...editing, reviewers })} />
                  {deviation ? <div className="grid grid-cols-2 gap-2">
                    <Field label="Quantity"><Input value={editing.qty} inputMode="numeric" onChange={(e) => setEditing({ ...editing, qty: e.target.value })} /></Field>
                    <Field label="Until"><Input type="date" value={editing.until} onChange={(e) => setEditing({ ...editing, until: e.target.value })} /></Field>
                    <Field label="Batches"><Input value={editing.batches} onChange={(e) => setEditing({ ...editing, batches: e.target.value })} placeholder="bat-…, comma-separated" /></Field>
                    <Field label="Serials"><Input value={editing.serials} onChange={(e) => setEditing({ ...editing, serials: e.target.value })} /></Field>
                    <Field label="Expires"><Input type="date" value={editing.expires} onChange={(e) => setEditing({ ...editing, expires: e.target.value })} /></Field>
                  </div> : null}
                  <div className="flex gap-2"><Button type="submit" size="xs" variant="primary" disabled={editing.title.trim() === ''}>Save</Button><Button size="xs" onClick={() => setEditing(undefined)}>Cancel</Button></div>
                </form>
              )}
            </Section>
            <Section id="change-items" title={deviation ? 'Item' : 'Items'} summary={`${c.items.length}`} testId="change-items">
              <DataTable label="Affected items" testId="change-item-list" rows={c.items} columns={columns} getRowId={(i) => i.record} rowAttrs={(i) => ({ 'data-record': i.record })} empty={<span className="text-faint">No items yet.</span>} />
              {c.items.map(item => <DesignActions key={item.record} item={item} deviation={deviation} />)}
              {draft && !(deviation && c.items.length >= 1) ? <div className="mt-1.5 max-w-md"><Combobox aria-label="Add an item" placeholder="Add a design or library record…" value={null} options={addOptions}
                onValueChange={(record) => void save({ items: [...(itemsPatch(c.items).items as unknown[]), { record }] })} /></div> : null}
            </Section>
            <AdoptSection change={c} />
          </div>
          <div className="flex min-w-0 flex-col gap-3">
            <Section id="change-review" title="Review" summary={c.reviews.length === 0 ? (c.status === 'review' ? 'waiting' : undefined) : `${c.reviews.filter((r) => r.state === 'approved').length} of ${c.reviewers.length || c.reviews.length} approved`} testId="change-review">
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {c.reviews.map((r) => (
                  <li key={r.reviewer.email ?? r.reviewer.name} className="flex items-baseline gap-2 text-sm">
                    <span className="whitespace-nowrap font-medium">{r.reviewer.name}</span>
                    {c.status === 'draft' ? null : <Chip tone={r.state === 'approved' ? 'ok' : r.state === 'rejected' ? 'err' : 'neutral'}>{r.state === 'waiting' ? 'Waiting' : r.state === 'approved' ? 'Approved' : 'Rejected'}</Chip>}
                    {r.at === undefined ? null : <span className="whitespace-nowrap text-xs text-faint">{localDateTime(r.at)}</span>}
                  </li>
                ))}
              </ul>
              {c.can.approve ? (
                <div className="mt-2 flex flex-col gap-1.5" data-testid="review-actions">
                  <Textarea aria-label="Review comment" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Comment (required to reject)" />
                  <div className="flex gap-2">
                    <Button size="xs" variant="primary" disabled={busy} onClick={() => void act('approve', {}, 'Approved.')}>Approve</Button>
                    <Button size="xs" disabled={busy || comment.trim() === ''} onClick={() => void act('reject', {}, 'Rejected.')}>Reject</Button>
                  </div>
                </div>
              ) : null}
            </Section>
            <Section id="change-thread" title="Thread" summary={`${c.events.length}`} testId="change-thread">
              <ol className="m-0 flex list-none flex-col gap-1.5 p-0">
                {c.events.map((e, n) => (
                  <li key={n} className="text-sm">
                    <span className="font-medium">{e.by.name}</span> <span className="text-dim">{ACTION_LABEL[e.action] ?? e.action}</span> <span className="text-xs text-faint">{localDateTime(e.at)}</span>
                    {e.comment === undefined ? null : <p className="m-0 whitespace-pre-wrap text-dim">{e.comment}</p>}
                  </li>
                ))}
              </ol>
              {c.can.comment && !c.can.approve ? (
                <form className="mt-2 flex flex-col gap-1.5" onSubmit={(e) => { e.preventDefault(); void act('comment'); }}>
                  <Textarea aria-label="Comment" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Comment" />
                  <div><Button type="submit" size="xs" disabled={busy || comment.trim() === ''}>Comment</Button></div>
                </form>
              ) : null}
            </Section>
          </div>
        </div>
      </PageBody>
      <Dialog open={ack !== undefined} onOpenChange={(open) => { if (!open) setAck(undefined); }} title="Release with open items?" size="md" testId="release-ack"
        footer={<><Button onClick={() => setAck(undefined)}>Cancel</Button><Button variant="primary" disabled={busy} onClick={() => { setAck(undefined); void act('release', { acknowledge: true }, 'Released.'); }}>Release anyway</Button></>}>
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-sm">
          {(ack?.items ?? []).map((i) => <li key={i.label}><span className="font-medium">{i.label}</span><ul className="m-0 pl-4 text-dim">{i.issues.map((x, n) => <li key={n}>{x.message}</li>)}</ul></li>)}
        </ul>
      </Dialog>
    </Page>
  );
}
