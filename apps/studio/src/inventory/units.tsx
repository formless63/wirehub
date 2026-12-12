/**
 * Built units and their test results (`src/units.ts`, `docs/inventory.md` § Units and test results):
 * the units of a design under its Build panel, the inventory's Units tab, one unit's drawer (its
 * results and firmware commissioning) and the Result dialog. Results are optional; a stale one
 * only says so.
 */

import { variantLabel } from '../inventory/variant.ts';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { authorLabel, useIntegrationDetails, Button, Chip, DataTable, Drawer, Field, FilterChip, Input, SearchBox, Select, Toolbar, KeyValues, SegmentedControl, type DataColumn } from '@wirehub/editor-react';
import { useMemo, useState, type JSX } from 'react';
import { toast } from 'sonner';

import { RESULT_LABEL, type CommissionResult } from '../firmware-commission.ts';
import { inventoryKey, unwrap } from '../inventory.browser.ts';
import { UNIT_TEST_KIND_COVERS, UNIT_TEST_KIND_LABEL, UNIT_TEST_KINDS, unitName, queueState, type QueueFilter, type UnitTestInput, type BuiltUnit, type UnitTestKind, type UnitTestResult, type UnitTestView } from '../units.ts';
import { fetchTestTarget, fetchUnit, fetchUnitCommissions, fetchUnits, recordUnitTest, scanUnit, type UnitScope, unitCommissionsKey, unitKey, unitsKey } from '../units.browser.ts';
import { localDate, localDateTime } from '../when.ts';
import { RevName, useRevName } from '../versions/shared.tsx';
import { Shell } from './dialogs.tsx';

const revText = (design: string, rev: number | undefined): JSX.Element | string => (rev === undefined ? '—' : <RevName design={design} rev={rev} />);
const BUILT_FROM_WORKING = 'Built from the working copy, not a saved revision';

function appliesTitle(t: UnitTestView, name: (rev: number) => string): string {
  const at = t.coverage?.rev === undefined ? 'the working copy' : name(t.coverage.rev);
  if (t.applies === 'stale') return `Tested at ${at}. ${t.change ?? 'What it covers changed.'}`;
  if (t.applies === 'carried') return `Tested at ${at}; ${t.against === undefined ? 'a later version' : name(t.against)} covers the same.`;
  if (t.applies === 'unknown') return 'Coverage could not be worked out.';
  return `Tested at ${at}. ${UNIT_TEST_KIND_COVERS[t.kind]}`;
}

/** `Continuity pass`, plus `stale` when what it covered has changed since. */
export function ResultChip({ test, short, design }: { test: UnitTestView; short?: boolean; design?: string }): JSX.Element {
  const name = useRevName(design);
  const label = short === true ? test.result : `${UNIT_TEST_KIND_LABEL[test.kind]} ${test.result}`;
  return (
    <span className="inline-flex items-center gap-1" data-testid={`result-${test.kind}`} data-result={test.result} data-applies={test.applies} title={appliesTitle(test, name)}>
      <Chip tone={test.result === 'fail' ? 'err' : test.applies === 'stale' || test.applies === 'unknown' ? 'warn' : 'ok'}>{label}</Chip>
      {test.applies === 'stale' ? <Chip tone="warn">retest</Chip> : null}
      {test.applies === 'unknown' ? <Chip tone="warn">unverified</Chip> : null}
    </span>
  );
}

export function RecordResultDialog({ unit, onClose, onDone, plan }: { plan?: UnitTestKind; unit: Pick<BuiltUnit, 'id' | 'serial' | 'batchCode' | 'builtAt' | 'n' | 'rev' | 'design' | 'buildVariant'>; onClose: () => void; onDone: (t: UnitTestView) => void }): JSX.Element {
  const [kind, setKind] = useState<UnitTestKind>(plan ?? 'continuity');
  const [result, setResult] = useState<UnitTestResult>();
  const [target, setTarget] = useState<UnitTestInput['target']>();
  const latest = useQuery({
    queryKey: [...unitKey(unit.id), 'target', kind],
    queryFn: () => unwrap(fetchTestTarget(unit.id, kind)), retry: false,
  });
  const saved = latest.data?.target;
  const rev = target?.rev ?? unit.rev;
  const document = kind === 'continuity' ? 'test-spec' : 'build-sheet';
  const url = `/api/designs/${encodeURIComponent(unit.design)}/documents/${document}?format=html${rev === undefined ? '' : '&rev=' + rev}`;
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const submit = async (): Promise<void> => {
    if (!result) return setError('Choose Pass or Fail for this test.');
    setBusy(true);
    const out = await recordUnitTest(unit.id, { kind, result, target, ...(note.trim() === '' ? {} : { note: note.trim() }) });
    setBusy(false);
    if (!out.ok) return setError(`${out.message}${out.hint === undefined ? '' : ` ${out.hint}`}`);
    onDone(out.value.test);
    onClose();
  };
  return (
    <Shell open onClose={onClose} title={`Result for ${unitName(unit)}`} busy={busy} error={error} submit={() => void submit()} submitLabel="Record">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Test"><SegmentedControl aria-label="Test" value={kind} onValueChange={(v) => { setKind(v as UnitTestKind); setTarget(undefined); setResult(undefined); }} options={UNIT_TEST_KINDS.map((k) => ({ value: k, label: UNIT_TEST_KIND_LABEL[k] }))} /></Field>
        <Field label="Result"><SegmentedControl aria-label="Result" value={result ?? ''} onValueChange={(v) => setResult(v as UnitTestResult)} options={[{ value: 'pass', label: 'Pass' }, { value: 'fail', label: 'Fail' }]} /></Field>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {saved?.rev !== undefined && saved.rev !== unit.rev ? (
          <SegmentedControl aria-label="Test against" value={target ? 'latest' : 'built'} onValueChange={value => {
            setTarget(value === 'latest' ? { rev: saved.rev!, sha: saved.sha } : undefined);
            setResult(undefined);
          }} options={[{ value: 'built', label: unit.rev === undefined ? 'Draft' : `As built #${unit.rev}` }, { value: 'latest', label: `Test to Save #${saved.rev}` }]} />
        ) : null}
        {unit.buildVariant ? <span>{variantLabel(unit.buildVariant)} · trunk {unit.buildVariant.trunkMm} mm · reference below shows the base design.</span> : null}
        <a className="underline" target="_blank" rel="noreferrer" href={url}>{kind === 'continuity' ? 'Test plan' : 'Build sheet'} · {rev === undefined ? 'Draft' : `Save #${rev}`}</a>
        {latest.isError || (latest.data?.latest !== undefined && !saved) ? <span className="text-warn">Latest plan unavailable</span> : null}
      </div>
      <Field label="Note"><Input aria-label="Note" value={note} placeholder="optional" onChange={(e) => setNote(e.target.value)} /></Field>
    </Shell>
  );
}

const COMMISSION_TONE: Record<CommissionResult, 'ok' | 'warn' | 'err'> = { ok: 'ok', partial: 'warn', failed: 'err' };

/** One unit: where it came from, every result (newest first) and its firmware commissioning. */
export function UnitDrawer({ id, readOnly, onClose, plan, next }: { plan?: UnitTestKind; next?: () => void; id: string; readOnly: boolean; onClose: () => void }): JSX.Element {
  const details = useIntegrationDetails();
  const client = useQueryClient();
  const [recording, setRecording] = useState(false);
  const query = useQuery({ queryKey: unitKey(id), queryFn: () => unwrap(fetchUnit(id)), retry: false });
  const unit = query.data?.unit;
  const commissions = useQuery({ queryKey: unitCommissionsKey(id), queryFn: () => fetchUnitCommissions(unit!), enabled: unit !== undefined, retry: false });
  return (
    <Drawer open title={unit === undefined ? 'Unit details' : unitName(unit)} onClose={onClose} width={440} testId="unit-drawer" footer={<>
      {next ? <Button size="sm" onClick={next}>Next unit</Button> : null}
      {readOnly || unit === undefined ? null : <Button variant="primary" size="sm" onClick={() => setRecording(true)}>Result…</Button>}
    </>}>
      {query.isError ? <div className="text-faint">{query.error instanceof Error ? query.error.message : 'Not found.'}</div> : unit === undefined ? <div className="text-faint">…</div> : (
        <div className="flex flex-col gap-3 text-xs">
          <KeyValues
            items={[
              ['Design', <Link key="d" to="/cables/$id" params={{ id: unit.design }} search={{ view: 'build', ...(unit.buildVariant && { planQty: 1, planRev: unit.rev ?? 'working' as const, planProduct: unit.buildVariant.product, planVariant: unit.buildVariant.variant }) }} className="underline">{unit.label}</Link>],
              ...(unit.buildVariant ? [['Variant', variantLabel(unit.buildVariant)] as const] : []),
              ['Built to', <span key="r" title={unit.rev === undefined ? BUILT_FROM_WORKING : undefined}>{revText(unit.design, unit.rev)}</span>],
              ['Batch', <span key="b" title={unit.batchCode || localDateTime(unit.builtAt)}>{unit.batchCode === undefined ? "" : `${unit.batchCode} · `}#{unit.n}</span>],
              ...(unit.serial === undefined ? [] : [['Serial', <span key="s" className="font-mono">{unit.serial}</span>] as const]),
              ['Unit ID', <span key="uid" className="font-mono">{unit.id}</span>],
              ['Built', `${localDateTime(unit.builtAt)} · ${authorLabel(unit.builtBy, details)}`],
            ]}
          />
          <div className="text-2xs font-medium uppercase tracking-wide text-faint">Results</div>
          {(query.data?.tests ?? []).length === 0 ? <div className="text-faint">None</div> : (
            <ul className="flex flex-col gap-1" data-testid="unit-results">
              {query.data!.tests.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center gap-x-2" data-test={t.id}>
                  <span className="w-20 text-faint" title={`${localDateTime(t.at)} · ${authorLabel(t.by, details)}`}>{localDate(t.at)}</span>
                  <ResultChip test={t} design={unit.design} />
                  {t.coverage?.rev !== undefined ? <span className="text-dim">Tested to #{t.coverage.rev}</span> : null}
                  {t.applies === 'stale' && t.change !== undefined ? <span className="text-warn">{t.change}</span> : null}
                  {t.note === undefined ? null : <span className="min-w-0 truncate text-dim" title={t.note}>{t.note}</span>}
                </li>
              ))}
            </ul>
          )}
          <div className="text-2xs font-medium uppercase tracking-wide text-faint">Firmware</div>
          {(commissions.data ?? []).length === 0 ? <div className="text-faint">{commissions.isLoading ? '…' : 'None'}</div> : (
            <ul className="flex flex-col gap-1" data-testid="unit-commissions">
              {commissions.data!.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-x-2" title={`${c.artifact.path} · ${authorLabel(c.operator, details)}`}>
                  <span className="w-20 text-faint">{localDate(c.performedAt)}</span>
                  <Link to="/firmware/$id" params={{ id: c.project }} className="underline">{c.projectLabel ?? 'Firmware project'}</Link>
                  <Chip tone={COMMISSION_TONE[c.result]}>{RESULT_LABEL[c.result]}</Chip>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {recording && unit !== undefined ? <RecordResultDialog plan={plan} unit={unit} onClose={() => setRecording(false)} onDone={() => { void client.invalidateQueries({ queryKey: inventoryKey }); toast.success('Recorded.'); }} /> : null}
    </Drawer>
  );
}

function Latest({ unit, kind }: { unit: BuiltUnit; kind: UnitTestKind }): JSX.Element | null {
  const t = unit.latest[kind];
  return t === undefined ? null : <ResultChip test={t} design={unit.design} />;
}

/** The units of one design, under its Build panel's batches. */
export function DesignUnits({ design, readOnly, product, variant }: { product?: string; variant?: string; design: string; readOnly: boolean }): JSX.Element | null {
  const client = useQueryClient();
  const query = useQuery({ queryKey: [...unitsKey(design), product, variant], queryFn: () => unwrap(fetchUnits(design, 0, 50, undefined, undefined, undefined, { product, variant })), retry: false });
  const [open, setOpen] = useState<string>();
  const [recording, setRecording] = useState<BuiltUnit>();
  const units = query.data?.units ?? [];
  const total = query.data?.total ?? units.length;
  if (units.length === 0) return null;
  const stale = units.filter((u) => Object.values(u.latest).some((t) => t?.applies === 'stale')).length;
  return (
    <div className="mt-2 flex flex-col gap-1" data-testid="design-units">
      <div className="text-2xs font-medium uppercase tracking-wide text-faint">Units{stale === 0 ? '' : <span className="normal-case text-warn"> · {stale} stale</span>}</div>
      <ul className="flex flex-col gap-0.5">
        {units.slice(0, 50).map((u) => (
          <li key={u.id} className="flex flex-wrap items-center gap-x-2" data-unit={u.id}>
            <button type="button" className="w-32 cursor-pointer truncate border-0 bg-transparent p-0 text-left font-mono text-2xs text-accent hover:underline" title={unitName(u)} onClick={() => setOpen(u.id)}>{unitName(u)}</button>
            <span className="w-14 text-faint" title={u.rev === undefined ? BUILT_FROM_WORKING : undefined}>{revText(u.design, u.rev)}</span>
            {variantLabel(u.buildVariant)}
            <Latest unit={u} kind="continuity" />
            <Latest unit={u} kind="bench" />
            <span className="flex-1" />
            {readOnly ? null : <Button size="xs" variant="ghost" onClick={() => setRecording(u)}>Result…</Button>}
          </li>
        ))}
      </ul>
      {total > 50 ? <div className="text-faint">{total - 50} more in Inventory → Units</div> : null}
      {open === undefined ? null : <UnitDrawer id={open} readOnly={readOnly} onClose={() => setOpen(undefined)} />}
      {recording === undefined ? null : <RecordResultDialog unit={recording} onClose={() => setRecording(undefined)} onDone={() => { void client.invalidateQueries({ queryKey: inventoryKey }); toast.success('Recorded.'); }} />}
    </div>
  );
}

/** Inventory → Units: every built unit, its latest results; a row opens the unit. */
export function UnitsTab({ readOnly, design, rev, product, variant }: { product?: string; variant?: string; readOnly: boolean; design?: string; rev?: number }): JSX.Element {
  const details = useIntegrationDetails();
  const [plan, setPlan] = useState<UnitTestKind>();
  const [queue, setQueue] = useState<QueueFilter>('pending');
  const [group, setGroup] = useState<UnitScope>();
  const scope = group ?? { design, rev, product, variant };
  const [scan, setScan] = useState('');
  const [scanning, setScanning] = useState(false);
  const query = useInfiniteQuery({
    queryKey: [...unitsKey(scope.design), 'pages', scope, plan, queue], initialPageParam: 0, retry: false,
    queryFn: ({ pageParam }) => unwrap(fetchUnits(scope.design, pageParam, 500, scope.rev, plan, queue, scope)),
    getNextPageParam: (page) => page.nextOffset,
  });
  const summary = query.data?.pages[0];
  const groups = summary?.groups ?? [];
  const count = (state: QueueFilter): number => groups.reduce((sum, g) => {
    const c = g.counts;
    if (state === 'all') return sum + Object.values(c).reduce((a, b) => a + b, 0);
    return sum + (state === 'review' ? c.failed + c.stale + c.unknown : c[state]);
  }, 0);
  const filters: [QueueFilter, string][] = [['pending', 'Pending'], ['review', 'Review'], ['failed', 'Failed'], ['stale', 'Stale'], ['unknown', 'Unknown'], ['passed', 'Passed'], ['all', 'All']];
  const lookup = async (): Promise<void> => {
    if (!scan.trim() || scanning) return;
    setScanning(true);
    const result = await scanUnit(scan.trim(), scope);
    setScanning(false);
    if (!result.ok) return void toast.error(result.message);
    setScan('');
    setOpen(result.value.id);
  };
  const [open, setOpen] = useState<string>();
  const [q, setQ] = useState('');
  const [designs, setDesigns] = useState<string[]>([]);
  const all = query.data?.pages.flatMap((page) => page.units) ?? [];
  const shown = all.filter((u) => (designs.length === 0 || designs.includes(u.label)) && (q.trim() === '' || `${unitName(u)} ${u.label} ${variantLabel(u.buildVariant)} ${u.id}`.toLowerCase().includes(q.trim().toLowerCase())));
  const nextIndex = shown.findIndex(u => u.id === open) + 1;
  const next = shown[nextIndex]?.id;
  const advance = async (): Promise<void> => {
    if (next) return setOpen(next);
    const page = await query.fetchNextPage();
    if (page.isFetchNextPageError) return void toast.error('Could not load the next unit.');
    setOpen(page.data?.pages.at(-1)?.units[0]?.id);
  };
  const columns = useMemo((): DataColumn<BuiltUnit>[] => [
    { id: 'unit', header: 'Unit', width: 150, mono: true, sortValue: (u) => unitName(u), cell: (u) => <span title={unitName(u)}>{unitName(u)}</span> },
    ...(plan ? [{ id: 'status', header: 'Queue', width: 94, cell: (u: BuiltUnit) => queueState(u.latest[plan]) }] : []),
    { id: 'design', header: 'Design', width: 220, sortValue: (u) => u.label, cell: (u) => [variantLabel(u.buildVariant), u.label].filter(Boolean).join(' · ') },
    { id: 'rev', header: 'Built to', width: 80, sortValue: (u) => u.rev ?? -1, cell: (u) => <span className="text-dim" title={u.rev === undefined ? BUILT_FROM_WORKING : undefined}>{revText(u.design, u.rev)}</span> },
    { id: 'continuity', header: 'Continuity', width: 150, sortValue: (u) => u.latest.continuity?.result ?? '', cell: (u) => (u.latest.continuity === undefined ? '' : <ResultChip test={u.latest.continuity} short design={u.design} />) },
    { id: 'bench', header: 'Bench', width: 150, sortValue: (u) => u.latest.bench?.result ?? '', cell: (u) => (u.latest.bench === undefined ? '' : <ResultChip test={u.latest.bench} short design={u.design} />) },
    { id: 'built', header: 'Built', width: 110, sortValue: (u) => u.builtAt, cell: (u) => <span title={`${u.builtAt} · ${authorLabel(u.builtBy, details)}`}>{localDate(u.builtAt)}</span> },
  ], [plan, details]);
  return (
    <>
      <Toolbar label="Test queue">
        {design ? <Link className="text-xs underline" title="Clear build scope" to="/inventory" search={{ tab: 'units' }}>{design}{product ? ` · ${product} / ${variant}` : ''}{rev === undefined ? '' : ` · Save #${rev}`} ×</Link> : null}
        <SegmentedControl aria-label="Test plan" value={plan ?? 'all'} onValueChange={v => { setPlan(v === 'all' ? undefined : v as UnitTestKind); setGroup(undefined); setDesigns([]); setQ(''); }} options={[{ value: 'all', label: 'Units' }, { value: 'continuity', label: 'Continuity' }, { value: 'bench', label: 'Bench' }]} />
        {plan ? <>
          <Select aria-label="Test queue" size="sm" className="w-40" value={queue} onValueChange={v => setQueue(v as QueueFilter)} options={filters.map(([value, label]) => ({ value, label: groups.length ? `${label} (${count(value)})` : label }))} />
          <Select aria-label="Plan group" size="sm" className="w-72 max-w-full" value={group ? '0' : 'all'} onValueChange={v => {
            const g = groups[Number(v)];
            setGroup(g ? { design: g.design, rev: g.rev ?? 'draft', snapshot: g.buildVariant?.hash ?? 'base' } : undefined);
          }} options={[{ value: 'all', label: 'All plans' }, ...groups.map((g, i) => ({
            value: String(i), label: `${g.label} ${variantLabel(g.buildVariant)} · ${g.rev === undefined ? 'Draft' : `Save #${g.rev}`} · ${g.coverage ? `${g.coverage.checks === undefined ? '' : g.coverage.checks + ' checks · '}${g.coverage.sha.slice(0,8)}` : 'unverified'}`,
          }))]} />
          <Button size="sm" disabled={!next || query.isFetching} onClick={() => void advance()}>Open next</Button>
        </> : null}
      </Toolbar>
      <Toolbar label="Unit filters">
        <form className="flex items-center gap-1" onSubmit={e => { e.preventDefault(); void lookup(); }}>
          <Input aria-label="Scan unit ID or serial" placeholder="Scan unit ID or serial" value={scan} onChange={e => setScan(e.target.value)} />
          <Button type="submit" size="sm" disabled={!scan.trim() || scanning}>Open</Button>
        </form>
        <SearchBox label="Filter units" value={q} onChange={setQ} />
        {plan || design ? null : <FilterChip group={{ label: 'Design', options: [...new Set(all.map((u) => u.label))].sort(), selected: designs, onChange: setDesigns }} />}
        {query.hasNextPage ? <Button size="sm" disabled={query.isFetching} onClick={() => void query.fetchNextPage()}>Load more ({all.length} of {query.data?.pages[0]?.total})</Button> : null}
        {query.isError ? <button type="button" className="cs-link" onClick={() => void query.refetch()}>Units unavailable · Retry</button> : null}
      </Toolbar>
      <DataTable
        loading={query.data === undefined && !query.isError}
        label="Built units"
        testId="inventory-units"
        rows={shown}
        columns={columns}
        getRowId={(u) => u.id}
        selectedId={open}
        onSelect={(u) => setOpen(u.id)}
        columnsKey="inventory-units"
        empty={<div className="px-4 py-3 text-faint">{query.isError ? 'Could not load units.' : query.hasNextPage ? 'No match in loaded units.' : all.length > 0 ? 'No matching units.' : plan ? 'Queue empty.' : 'No built units.'}</div>}
      />
      {open === undefined ? null : <UnitDrawer key={open} plan={plan} next={plan && !query.isFetching && (next || (query.hasNextPage && !q.trim())) ? () => void advance() : undefined} id={open} readOnly={readOnly} onClose={() => setOpen(undefined)} />}
    </>
  );
}
