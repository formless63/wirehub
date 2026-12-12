/**
 * A design's Build / shortages strip: build quantity and cut allowance in, per item needed vs free
 * vs held, short, and the make/buy hint; Reserve, then finish units (some now, the rest later, with
 * serials and a batch code), return a cut-off or release from the open reservations; the batches
 * made so far. Collapsed it is one line under the header.
 */

import { variantLabel } from '../inventory/variant.ts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Button, Checkbox, ConfirmDialog, Drawer, NumberInput, SegmentedControl, Select } from '@wirehub/editor-react';
import { IconChevronRight } from '@tabler/icons-react';
import { useState, type JSX, type ReactNode } from 'react';
import { toast } from 'sonner';

import { useSuspendShortcuts } from '../commands/registry.tsx';
import { localDateTime } from '../when.ts';
import { SupplyRows } from './PurchasingTab.tsx';
import { money } from '../sourcing.browser.ts';
import { shortLines, buildKey, consumeUnits, fetchBuild, unwrap, formatQty, inventoryKey, releaseReservation, reserveBuild, type Allowance, type Reservation } from '../inventory.browser.ts';
import { ItemLink, Qty } from '../routes/InventoryRoute.tsx';
import { RouteChip } from '../shell/RouteChip.tsx';
import { BatchList, CompleteDialog, ReceiveBatchDialog } from './batches.tsx';
import { RevName, useRevName, useVersionListing } from '../versions/shared.tsx';
import { kindLabel } from './dialogs.tsx';
import { DesignUnits } from './units.tsx';
import { ReturnDialog } from './ReturnLeftover.tsx';
import { costTitle, SourcingFoot, wasteTitle } from './sourcing.tsx';

/**
 * `lead` and `end` share the strip's one row (the design editor puts Used in and the cover there), so
 * the canvas keeps the height; without inventory the row still carries them.
 */
export function BuildPanel({ design, readOnly, lead, end, planQty, planRev, planProduct, planVariant, dirty, dismiss }: {
  design: string; readOnly: boolean; lead?: ReactNode; end?: ReactNode;
  planProduct?: string; planVariant?: string; planQty?: number; planRev?: number | 'working'; dirty?: boolean; dismiss?: () => void;
}): JSX.Element {
  const client = useQueryClient();
  const [open, setOpen] = useState(planQty !== undefined || planRev !== undefined);
  const [section, setSection] = useState('parts');
  const [qty, setQty] = useState<number | null>(planQty ?? 1);
  const [action, setAction] = useState<{ title: string; message: string; run: () => Promise<void> }>();
  useSuspendShortcuts(open);
  const [allowance, setAllowance] = useState<Allowance>({ perCutMm: 0, pct: 0 });
  const [returning, setReturning] = useState<Reservation>();
  const [finishing, setFinishing] = useState<Reservation>();
  const [receiving, setReceiving] = useState(false);
  // list the parts of placed sub-assemblies instead of one line each (build them here, not from stock)
  const [explode, setExplode] = useState(false);
  const [busy, setBusy] = useState(false);
  // the saved revision the build is made to: the latest save by default, or the working copy
  const [revChoice, setRevChoice] = useState<number | 'working' | undefined>(planRev);
  const [repeat, setRepeat] = useState<string>();
  const [repeatVariant, setRepeatVariant] = useState<Reservation['buildVariant']>();
  const product = repeatVariant?.product ?? planProduct;
  const variant = repeatVariant?.variant ?? planVariant;
  const { listing, error: listingError } = useVersionListing(design);
  const released = listing?.working?.releasedRev;
  const [latestSaved, setLatestSaved] = useState<number>();
  const buildQty = qty === null || qty < 1 ? 1 : Math.round(qty);
  const rev = revChoice === 'working' ? undefined : (revChoice ?? latestSaved);
  const query = useQuery({ queryKey: buildKey(design, buildQty, allowance, explode, rev, product, variant), queryFn: () => unwrap(fetchBuild(design, buildQty, allowance, explode, rev, product, variant)), retry: false, placeholderData: (prev) => prev });
  const view = query.data?.buildVariant?.product === product && query.data?.buildVariant?.variant === variant ? query.data : undefined;
  const selected = view?.buildVariant;
  const revName = useRevName(design);
  const revisions = view?.revisions ?? listing?.revisions.map(r => r.rev) ?? [];
  // the first answer (the working copy) names the revisions; the build then reads the latest save
  if (revisions.at(-1) !== latestSaved && revisions.length > 0) setLatestSaved(revisions.at(-1));
  const name = (r: number): string => revName(r) === `Rev ${r}` ? revName(r) : `${revName(r)} (#${r})`;
  const previous = (view?.batches ?? []).filter(b => b.rev !== undefined && revisions.includes(b.rev) && (!planProduct || (b.buildVariant?.product === planProduct && b.buildVariant?.variant === planVariant)));
  const prior = previous.find(b => b.id === repeat);
  const changed = repeat !== undefined && (!prior || prior.buildVariant?.hash !== selected?.hash || !view?.changedAt || Date.parse(view.changedAt) > Date.parse(prior.at));
  const revOptions = [
    ...previous.map(b => ({ value: b.id, label: `Repeat ${b.batchCode ?? localDateTime(b.at)} · ${variantLabel(b.buildVariant)} ${name(b.rev!)} × ${b.units}` })),
    ...[...revisions].reverse().map(r => ({ value: String(r), label: `${listing?.revisions.find(s => s.rev === r)?.released ? 'Build' : listing ? 'Prototype' : 'Saved'} · ${name(r)}${r === revisions.at(-1) ? ' (latest)' : ''}` })),
    { value: 'working', label: 'Prototype · working draft' },
  ];
  function selectBuild(value: string): void {
    const batch = previous.find(b => b.id === value);
    setRepeat(batch?.id);
    setRepeatVariant(batch?.buildVariant);
    setRevChoice(batch?.rev ?? (value === 'working' ? 'working' : Number(value)));
    if (batch) setQty(Math.max(1, batch.units));
  }
  const refresh = (): void => void client.invalidateQueries({ queryKey: inventoryKey });
  const lines = view?.lines ?? [];
  const shortCount = lines.filter((l) => (l.short ?? 0) > 0 || l.unknown !== undefined || l.noFit !== undefined).length;
  // optional: cost from lot costs and offers, where cut stock goes; a column only once anything is priced
  const sourcing = new Map((view?.sourcing?.lines ?? []).map((s) => [s.key, s]));
  const suppliers = new Map(view?.sources?.map(s => [`${s.item.kind}:${s.item.id}`, s.supplier]));
  const priced = (view?.sourcing?.lines ?? []).some((s) => s.cost !== undefined);
  const open_ = view?.reservations ?? [];
  const act = async (what: string, run: () => Promise<{ ok: boolean; message?: string; hint?: string }>): Promise<void> => {
    setBusy(true);
    const out = await run();
    setBusy(false);
    if (!out.ok) toast.error(out.message ?? 'Refused.', { description: out.hint });
    else toast.success(what);
    refresh();
  };
  // shortages only mean something once stock is tracked: before that the strip is just its toggle
  const tracked = open_.length > 0 || lines.some((l) => l.free > 0 || l.reservedHere > 0 || l.consumedHere > 0);
  const summary = view === undefined || (!tracked && !open) ? '' : `${view.feasible ?? 0}/${view.buildQty} feasible${shortCount > 0 ? ` · ${shortCount} ${shortCount === 1 ? 'line' : 'lines'} short` : ''}`;
  const selection = rev === undefined ? 'Working draft' : name(rev);
  const preview = `${design}${selected ? ' · ' + variantLabel(selected) : ''} · ${selection} × ${buildQty}`;
  const reserve = () => act(`${shortCount ? 'Partially reserved' : 'Reserved'} ${preview}.`, () =>
    reserveBuild(design, buildQty, allowance, explode, prior ? `Repeat ${prior.batchCode ?? prior.id}` : undefined, rev, shortCount > 0, {
      product, variant, previewHash: view?.previewHash, repeatBatch: repeat, draft: rev === undefined,
    }));
  const ten = (): void => { setQty(10); setSection('parts'); setOpen(true); };
  const pending = query.isPlaceholderData || query.isFetching;
  const draftDirty = rev === undefined && dirty;
  return (
    <>
    {dismiss ? null : <div data-testid="build-panel" className="shrink-0 border-b border-line bg-raised text-xs">
      <div data-testid="design-strip" className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="inline-flex items-center gap-1 font-medium text-ink" title={open ? 'Hide the build sheet' : 'Quantities, stock, shortages, reserve'}>
          <IconChevronRight size={12} aria-hidden className={open ? 'rotate-90 text-faint' : 'text-faint'} /> Build
        </button>
        <Button variant="ghost" size="xs" onClick={ten}>Plan 10</Button>
        {summary === '' ? null : <span className={shortCount > 0 ? 'text-warn' : 'text-dim'}>{selection} · {summary}</span>}
        {open_.length === 0 ? null : <span className="text-dim">{open_.length} open reservation{open_.length === 1 ? '' : 's'}</span>}
        {lead}
        <span className="flex-1" />
        {end}
      </div>
    </div>}
    <Drawer open={open} modal title={`Plan build · ${view?.label ?? design}`} testId="build-drawer" width={1040} onClose={dismiss ?? (() => setOpen(false))}>
      <div className="flex flex-col gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">Build to</span>
            <Select className="w-72 max-w-full" aria-label="Build to revision" size="xs" value={repeat ?? (rev === undefined ? 'working' : String(rev))} onValueChange={selectBuild} options={revOptions} />
            <span className="text-dim">Released · {listingError ? 'unavailable' : !listing ? '…' : released === undefined ? 'none' : name(released)}</span>
            {rev !== undefined && listing?.working?.unreleased ? <span className="text-warn">Draft differs</span> : null}
            {changed && !query.isPlaceholderData ? <span role="alert" className="text-warn">Save or variant changed. Choose a new plan and review before reserving.</span> : null}
            <label className="flex items-center gap-1 text-dim">Qty <NumberInput aria-label="Build quantity" value={qty} onChange={setQty} min={1} step={1} precision={0} size="xs" className="w-16" /></label>
            <Button size="xs" variant="ghost" onClick={ten}>× 10</Button>
            <label className="flex items-center gap-1 text-dim" title="Extra length cut per wire piece: strip, trim, service">+ per cut <NumberInput aria-label="Allowance per cut" value={allowance.perCutMm} onChange={(v) => setAllowance({ ...allowance, perCutMm: v ?? 0 })} min={0} unit="mm" size="xs" className="w-20" /></label>
            <label className="flex items-center gap-1 text-dim" title="Scrap on cut or weighed stock (never on counted parts)">scrap <NumberInput aria-label="Scrap percent" value={allowance.pct} onChange={(v) => setAllowance({ ...allowance, pct: v ?? 0 })} min={0} max={200} unit="%" size="xs" className="w-16" /></label>
            {lines.some((l) => l.item.kind === 'designs') || explode ? <Checkbox checked={explode} onCheckedChange={setExplode} label="sub-assembly parts" /> : null}
        </div>
        {selected ? <div className="text-dim">
          <strong className="text-ink">{variantLabel(selected)}</strong> · Trunk {selected.trunkMm} mm · other runs unchanged
        </div> : null}
        {draftDirty ? <span role="alert" className="text-warn">This preview uses the stored draft. Save your edits before reserving from it.</span> : null}
        {open_.some(r => r.rev !== rev || r.buildVariant?.hash !== selected?.hash) ? <button type="button" className="text-left text-warn underline" onClick={() => setSection('holds')}>
          Also in progress · {[...new Set(open_.filter(r => r.rev !== rev || r.buildVariant?.hash !== selected?.hash).map(r => [r.rev === undefined ? 'Working draft' : name(r.rev), variantLabel(r.buildVariant)].filter(Boolean).join(' · ')))].join(', ')}
        </button> : null}
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl aria-label="Build section" value={section} onValueChange={setSection} options={[
            { value: 'parts', label: 'Parts' }, { value: 'source', label: `Source (${shortCount})` },
            { value: 'holds', label: `Reservations (${open_.length})` }, { value: 'made', label: 'Made & tests' },
          ]} />
          <Link to="/inventory" search={{ tab: 'units', design, rev, product, variant }} className="underline">Test queue</Link>
          <span role="status" className="ml-auto">{pending ? 'Updating…' : summary}</span>
          {readOnly || (section !== 'parts' && section !== 'source') ? null : (
              <Button size="xs" variant="primary" disabled={busy || !view || pending || changed || !lines.length || draftDirty || !qty || qty < 1 || query.isError}
                onClick={() => shortCount ? setAction({ title: 'Reserve partial', message: `${preview} · ${shortCount} ${shortCount === 1 ? 'line' : 'lines'} short. Only available material will be held.`, run: reserve }) : void reserve()}>
                {shortCount ? 'Reserve partial' : 'Reserve'}
              </Button>
            )}
            {readOnly || product ? null : (
              <Button size="xs" disabled={busy || view === undefined || pending || query.isError} title="Finished units made elsewhere (a contract maker): built to a saved revision, no parts taken" onClick={() => setReceiving(true)}>
                Receive batch…
              </Button>
            )}
        </div>
        {query.isError ? <div role="alert">{query.error.message} <Button size="xs" onClick={() => void query.refetch()}>Retry</Button></div> : null}
        {view?.offersUnavailable ? <div className="text-warn">Supplier offers unavailable · catalog hints only.</div> : null}
        {view?.gaps.length ? <details className="text-warn">
          <summary className="cursor-pointer">{view.gaps.length} BOM {view.gaps.length === 1 ? 'gap' : 'gaps'} · review before sourcing</summary>
          <ul className="ml-4 list-disc">{view.gaps.map((gap, i) => <li key={i}>{gap}</li>)}</ul>
        </details> : null}
        {view && section === 'source' ? <>
          <div className="flex flex-wrap items-center gap-2 text-dim">Preview · {preview} · free stock only
            <Link to="/inventory" search={{ tab: 'purchasing' }} className="underline">Purchasing for reservations</Link>
          </div>
          {pending || query.isError ? null : view.sources?.length ? <SupplyRows lines={view.sources} preview={preview} /> : <span>{shortCount ? 'Supplier breakdown unavailable.' : 'No uncovered parts.'}</span>}
        </> : null}
        {view && section === 'parts' ? <>
          <div className="overflow-x-auto">
          <table className="w-full tabular-nums [&_th]:whitespace-nowrap [&_th]:px-1.5 [&_th]:py-1 [&_td]:px-1.5 [&_td]:py-1 [&_td.text-right]:whitespace-nowrap" data-testid="build-lines">
            <thead className="text-2xs text-faint">
              <tr>
                <th className="text-left font-normal">Item</th>
                <th className="text-left font-normal">Kind</th>
                <th className="text-right font-normal">Per unit</th>
                <th className="text-right font-normal">Needed</th>
                <th className="text-right font-normal">Free</th>
                <th className="text-right font-normal" title="Already committed to other builds of this design">Held</th>
                <th className="text-right font-normal" title="Issued to other builds of this design">Used</th>
                <th className="text-right font-normal">Short</th>
                {priced ? <th className="text-right font-normal" title="What this build costs from the lots it takes (their own cost), the rest at the planning price">Stock cost</th> : null}
                <th className="pl-3 text-left font-normal">Source</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const src = sourcing.get(`${l.item.kind}:${l.item.id}`);
                const short = l.short ?? 0;
                return (
                  <tr key={`${l.item.kind}:${l.item.id}`} data-item={`${l.item.kind}:${l.item.id}`} className="border-t border-line">
                    <td className="min-w-44 wrap-anywhere"><ItemLink item={l.item} label={l.label} />{l.partNumber === undefined || l.label.includes(l.partNumber) ? null : <span className="ml-1 font-mono text-2xs text-faint">{l.partNumber}</span>}</td>
                    <td className="pr-2 text-dim">{kindLabel(l.item.kind)}</td>
                    <td className="text-right text-dim" title={l.pieces === undefined ? undefined : `cuts: ${l.pieces.map((p) => formatQty(p, 'length')).join(', ')}`}>{formatQty(l.perUnit, l.dim)}{l.pieces === undefined || l.pieces.length < 2 ? '' : ` (${l.pieces.length} cuts)`}</td>
                    <td className="text-right" title={src?.waste === undefined ? undefined : wasteTitle(src.waste)}>{l.needed !== undefined ? <Qty value={l.needed} dim={l.dim} /> : <span className="text-warn" title={(l.missing ?? [l.unknown ?? '']).join('\n')}>{l.neededAtLeast === undefined ? 'unknown' : `≥ ${formatQty(l.neededAtLeast, l.dim)}`}</span>}</td>
                    <td className="text-right"><Qty value={l.free} dim={l.dim} tone={l.free === 0 ? 'dim' : undefined} /></td>
                    <td className="text-right">{l.reservedHere === 0 ? '' : <Qty value={l.reservedHere} dim={l.dim} />}</td>
                    <td className="text-right">{l.consumedHere === 0 ? '' : <Qty value={l.consumedHere} dim={l.dim} tone="dim" />}</td>
                    <td className="text-right">{l.short === undefined ? (l.shortAtLeast === undefined || l.shortAtLeast === 0 ? '' : <span className="text-err" title="At least: some runs have no length yet">≥ {formatQty(l.shortAtLeast, l.dim)}</span>) : short === 0 ? <span className="text-ok">0</span> : l.shortAtMost === true ? <span className="text-err" title="At most: lots counted another way may cover part of it">≤ {formatQty(short, l.dim)}</span> : <Qty value={short} dim={l.dim} tone="err" />}</td>
                    {priced ? <td className="whitespace-nowrap text-right" title={src?.cost === undefined ? undefined : costTitle(src.cost, l.dim)}>{src?.cost === undefined ? '' : src.cost.amount === undefined ? <span className="text-faint">—</span> : `${src.cost.atLeast === true ? '≥ ' : ''}${money(src.cost.amount, src.cost.currency)}`}</td> : null}
                    <td className="min-w-32">
                      <span className="flex items-center gap-1" title={l.route.assumed ? 'Default route for this kind of item' : undefined}>
                        {short > 0 || l.needed === undefined ? <RouteChip route={l.route.route} maker={l.route.maker} /> : null}
                        <span className="text-dim">
                          {short > 0 && l.route.route !== 'make' ? suppliers.get(`${l.item.kind}:${l.item.id}`) ?? l.route.supplier ?? <span title="Missing supplier">—</span> : null}
                          {l.noFit === undefined ? null : <span className="whitespace-nowrap text-warn"> Cut {formatQty(l.noFit, 'length')}</span>}
                          {short > 0 && src?.waste?.packs !== undefined ? <span> · {src.waste.packs} × {formatQty(src.waste.pack!, 'length')}</span> : null}
                          {l.otherDim === undefined ? null : <span className="text-faint"> · {l.otherDim} lot(s) counted another way</span>}
                        </span>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
          {lines.map(line => line.cutPlan ? (
            <details key={line.item.id} className="py-1 text-dim">
              <summary className="cursor-pointer">{line.label} · {line.cutPlan.cuts.length} {line.cutPlan.cuts.length === 1 ? 'cut' : 'cuts'} · {line.cutPlan.cuts.filter(c => !c.lot).length} unfilled</summary>
              <CutRows cuts={line.cutPlan.cuts} />
              {line.cutPlan.reels.filter(reel => reel.used > 0).map(reel => <div key={reel.lot}>{reel.lot} · {formatQty(reel.remaining, 'length')} left</div>)}
            </details>
          ) : null)}
          {view.sourcing === undefined ? null : <SourcingFoot sourcing={view.sourcing} buildQty={view.buildQty} />}
        </> : null}
        {section !== 'holds' || !view ? null : open_.length === 0 ? <span>No open reservations.</span> : (
            <div className="mt-2 flex flex-col gap-1" data-testid="build-reservations">
              {open_.map((r) => {
                const short = shortLines(r);
                const used = r.lines.some((l) => l.allocations.some((a) => a.consumed > 0));
                return (
                  <div key={r.id} className="flex flex-wrap items-center gap-2 rounded-sm border border-line px-2 py-1" data-reservation={r.id} title="Build reservation">
                    <span>{variantLabel(r.buildVariant)} × {r.buildQty}{r.label === undefined ? '' : ` · ${r.label}`}</span>
                    <span className="font-mono text-2xs text-dim" title={r.rev === undefined ? 'Reserved against the working copy at the time' : 'The saved revision this build is made to'}>{r.rev === undefined ? 'working copy' : <RevName design={design} rev={r.rev} />}</span>
                    <span className={(r.unitsDone ?? 0) > 0 ? 'text-ok' : 'text-dim'} data-testid="units-done">{r.unitsDone ?? 0}/{r.buildQty} done</span>
                    <span className={short > 0 ? 'text-warn' : 'text-dim'}>{short > 0 ? `${short} short` : 'all held'}{r.allowance.perCutMm > 0 || r.allowance.pct > 0 ? <span className="text-dim"> · +{r.allowance.perCutMm} mm/cut, {r.allowance.pct}% scrap</span> : ''}</span>
                    <Link className="underline" to="/inventory" search={{ tab: 'purchasing', reservation: r.id }}>Details</Link>
                    <span className="flex-1" />
                    {readOnly ? null : (
                      <>
                        {r.lines.some(l => !l.released && l.allocations.some(a => a.qty > a.consumed)) ? (
                          <Button size="xs" disabled={busy} onClick={() => setAction({ title: 'Issue for 1', message: 'Debit held material for one unit. Finish will credit it once.', run: () => act('Issued held material.', () => consumeUnits(r, 1)) })}>Issue for 1</Button>
                        ) : null}
                        <Button size="xs" variant="primary" disabled={busy} onClick={() => setFinishing(r)}>Finish units…</Button>
                        {used ? <Button size="xs" disabled={busy} onClick={() => setReturning(r)}>Return…</Button> : null}
                        <Button size="xs" variant="ghost" disabled={busy} onClick={() => setAction({ title: 'Release', message: 'Close this reservation and free its remaining holds.', run: () => act('Released.', () => releaseReservation(r)) })}>Release</Button>
                      </>
                    )}
                    {r.lines.map(line => line.cuts?.length ? (
                      <details className="basis-full text-dim" key={line.item.id}>
                        <summary className="cursor-pointer">{line.label} · reserved cuts</summary>
                        <CutRows cuts={line.cuts} />
                      </details>
                    ) : null)}
                  </div>
                );
              })}
            </div>
          )}
        {view && section === 'made' ? <>
          {view.batches === undefined || view.batches.length === 0 ? null : (
            <div className="mt-2 flex flex-col gap-1" data-testid="build-batches">
              <div className="text-2xs font-medium uppercase tracking-wide text-faint">Made</div>
              <BatchList batches={view.batches} canReturn={!readOnly} />
            </div>
          )}
          <DesignUnits design={design} readOnly={readOnly} product={product} variant={variant} />
        </> : null}
      </div>
      {action ? <ConfirmDialog open destructive title={action.title} confirmLabel={action.title} busy={busy} onConfirm={() => void action.run().finally(() => setAction(undefined))} onCancel={() => setAction(undefined)}>{action.message}</ConfirmDialog> : null}
      {finishing === undefined ? null : <CompleteDialog reservation={finishing} label={view?.label ?? 'design'} locations={view?.locations ?? []} onClose={() => setFinishing(undefined)} onDone={(b) => { refresh(); toast.success(`Recorded ${b.units} unit(s)${b.failed > 0 ? `, ${b.failed} failed` : ''}.`); }} />}
      {!receiving || view === undefined ? null : <ReceiveBatchDialog design={design} initialRev={rev} label={view.label} revisions={view.revisions ?? []} locations={view.locations} onClose={() => setReceiving(false)} onDone={(b) => { refresh(); toast.success(`Received ${b.units} unit(s) built to ${b.rev === undefined ? 'a revision' : revName(b.rev)}.`); }} />}
      {returning === undefined ? null : <ReturnDialog reservation={returning} onClose={() => setReturning(undefined)} onDone={() => { refresh(); toast.success('Returned.'); }} />}
    </Drawer>
    </>
  );
}

function CutRows({ cuts }: { cuts: NonNullable<Reservation['lines'][number]['cuts']> }): JSX.Element {
  const [page, setPage] = useState(0);
  const start = Math.min(page * 20, Math.max(0, Math.floor((cuts.length - 1) / 20) * 20));
  return (
    <div className="pl-3 tabular-nums">
      {cuts.slice(start, start + 20).map(c => (
        <div key={c.id} className={c.lot ? 'text-dim' : 'text-warn'}>
          {c.failed ? 'Failed' : 'Unit'} {c.unit} · cut {c.id} · {formatQty(c.qty, 'length')} · {c.lot ?? 'unfilled'} · {formatQty(c.issued, 'length')} issued{c.returned ? ` · ${formatQty(c.returned, 'length')} returned` : ''}
        </div>
      ))}
      {cuts.length > 20 ? (
        <div className="flex items-center gap-1">
          <Button size="xs" disabled={start === 0} onClick={() => setPage(start / 20 - 1)}>Previous</Button>
          {start + 1}–{Math.min(start + 20, cuts.length)} of {cuts.length}
          <Button size="xs" disabled={start + 20 >= cuts.length} onClick={() => setPage(start / 20 + 1)}>Next</Button>
        </div>
      ) : null}
    </div>
  );
}
