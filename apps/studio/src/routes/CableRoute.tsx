/**
 * `/cables/$id?view=&sel=` — the cable workspace: `CableEditor`, controlled by
 * the URL. `view` maps onto the editor's own `view` (`build` → `canvas`,
 * `schematic` → `schematic`, `documents` → `documents` —);
 * `sel` rides along for later.
 *
 * The design itself is *not* fetched here — `useStudio().openCable(id)` does
 * that (see `studio-context.tsx`), so the same load survives this route
 * remounting (a `key`-less `CableEditor` would otherwise reset on every
 * render) and so the shell (breadcrumb, status bar) can read the same state
 * without prop-drilling through this component.
 */

import { StructurePanel } from '../structure/StructurePanel.tsx';
import { withDesignFirmware } from '../FirmwareLinks.tsx';
import { SubassemblyRepin, withNewerRevisions } from '../adopt/AdoptRevision.tsx';
import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CableEditor, type PartStoreSource, type CatalogChange, type DocumentRelease, type DocumentReport, type EditorView } from '@wirehub/editor-react';
import { versionDb, type CableDesign } from '@wirehub/model';
import { toast } from 'sonner';

import { cableRoute, type CableSearch, type CableView } from '../router.tsx';
import { DraftReview } from '../design-draft-review.tsx';
import { useStudio } from '../studio-context.tsx';
import { designKey, designsKey, type DesignsQueryData } from '../queries.ts';
import { NotFoundView } from '../shell/NotFoundView.tsx';
import { documentFactsFor, offlineCopyFrom } from '../catalog.browser.ts';
import { PLAIN_BUTTON } from '../versions/shared.tsx';
import { useEditorChrome } from '../shell/editor-chrome.tsx';
import { depictionDefsOf } from '../depictions.browser.ts';
import { approvalsOf, getVersion, listVersions, loadVersionArt, revisionRow } from '../versions.browser.ts';
import { versionDepictionSource } from '../depictions.browser.ts';
import { useVersionListing } from '../versions/shared.tsx';
import { revisionSidecar } from '../versions/frozen-drawing.ts';
import { VersionsPanel } from '../versions/VersionsPanel.tsx';
import { VersionView } from '../versions/VersionView.tsx';
import { EditLockScope } from '../locks/EditLockScope.tsx';
import { designRecord } from '../locks/records.ts';
import { NotesPanel } from '../knowledge/NotesPanel.tsx';
import { workbenchWireLibrary } from '../wire-library.browser.ts';
import { fetchDesignUse, withAssemblyLibrary, workbenchAssemblies } from '../persistence.browser.ts';
import { listStore, type StorePackView } from '../packs.browser.ts';
import { useModules } from '../modules/ModulesContext.tsx';
import { editorExtensions } from '../modules/slots.tsx';
import { useIsNarrow } from '../hooks/useIsNarrow.ts';
import { PhoneDesignSummary } from './PhoneDesignSummary.tsx';
import { BuildPanel } from '../inventory/BuildPanel.tsx';
import { allOffersKey, fetchAllOffers } from '../sourcing.browser.ts';
import { pricingFromOffers } from '../../server/sourcing/pricing.ts';
import { DesignCoverAction } from '../DesignCover.tsx';
import { DevicePane } from '../devices/DevicePane.tsx';
import { DesignGoneBanner } from './DesignGoneBanner.tsx';

function editorViewOf(routeView: CableView): EditorView {
  if (routeView === 'documents') return 'documents';
  if (routeView === 'schematic') return 'schematic';
  if (routeView === 'device') return 'device';
  if (routeView === 'structure') return 'structure';
  return 'canvas';
}

/**
 * "Used in": the designs (and saved versions) that place this cable as a
 * sub-assembly — one line under the header, absent when nothing does.
 */
export function UsedInPanel({ id, inline = false }: { id: string; inline?: boolean }): JSX.Element | null {
  const query = useQuery({
    queryKey: ['studio', 'used-in', id],
    queryFn: async () => {
      const out = await fetchDesignUse(id);
      return out.ok ? out.value : undefined;
    },
  });
  const use = query.data;
  if (use === undefined || (use.designs.length === 0 && use.versions.length === 0)) return null;
  return (
    <div
      data-testid="used-in"
      className={inline ? 'flex flex-wrap items-center gap-x-2 gap-y-1 border-l border-line pl-3 text-xs text-dim' : 'flex min-h-8 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-line bg-raised px-3 py-1 text-xs text-dim'}
    >
      <span className="font-medium text-ink">Used in</span>
      {use.designs.map((d) => (
        <span key={d.id} className="flex min-w-0 items-center gap-0.5">
          <Link
            to="/cables/$id"
            params={{ id: d.id }}
            search={{ view: 'build' }}
            title={`${d.label} — as ${d.instances.join(', ')}`}
            className="max-w-72 truncate rounded-sm border border-line2 px-1.5 text-2xs text-ink no-underline hover:bg-hover"
          >
            {d.label}
          </Link>
          <SubassemblyRepin id={id} parent={d.id} />
        </span>
      ))}
      {use.versions.map((v) => (
        <Link
          key={`${v.design}@${v.rev}`}
          to="/cables/$id"
          params={{ id: v.design }}
          search={{ view: 'build', rev: String(v.rev) }}
          title={`saved Rev ${v.rev} of ${v.design} — as ${v.instances.join(', ')}${v.pinned === undefined ? '' : `, pinned to Rev ${v.pinned}`}`}
          className="max-w-72 truncate rounded-sm border border-dashed border-line2 px-1.5 text-2xs text-dim no-underline hover:bg-hover"
        >
          {use.designs.find((d) => d.id === v.design)?.label ?? v.design} Rev {v.rev}
        </Link>
      ))}
    </div>
  );
}

export function CableRoute(): JSX.Element {
  const { id } = cableRoute.useParams();
  const search = cableRoute.useSearch();
  const navigate = useNavigate();
  const studio = useStudio();
  const queryClient = useQueryClient();
  const chrome = useEditorChrome();
  const modules = useModules();
  const phone = useIsNarrow();
  const openModuleRoute = useCallback((module: string, path: string): void => { void navigate({ to: '/m/$module/$', params: { module, _splat: path } }); }, [navigate]);
  const notesReadOnly = phone || studio.me?.role === 'viewer';
  // the firmware linked to each board placement joins the inspector (FirmwareLinks.tsx); the design's notes and
  // decisions (specs/knowledge.md) close the inspector column, after any module panels
  const extensions = useMemo(() => {
    const base = withNewerRevisions(withDesignFirmware(editorExtensions(modules, openModuleRoute)));
    // the knowledge notes join the Notes tab only, so the other tabs keep their height
    return { ...base, inspector: (c: Parameters<NonNullable<typeof base['inspector']>>[0]) => <>{base.inspector?.(c)}{c.inspectorTab !== undefined && c.inspectorTab !== 'notes' ? null : <div className="px-3"><NotesPanel key={id} record={designRecord(id)} readOnly={notesReadOnly} title="Notes & decisions" /></div>}</> };
  }, [modules, openModuleRoute, id, notesReadOnly]);
  // sub-assemblies: where the designs a cable places come from, and opening one in its own editor
  const assemblies = useMemo(() => workbenchAssemblies(), []);
  // the device view: boards, enclosure, hardware and cables in one scene (devices/DevicePane.tsx)
  const enclosureHint = search.enclosure;
  // the Structure view: the design's indented BOM and version compare (structure/StructurePanel.tsx)
  const versionList = useQuery({ queryKey: ['studio', 'structure-versions', id], queryFn: async () => { const out = await listVersions(id); return out.ok ? out.value : undefined; }, enabled: search.view === 'structure' });
  const structurePane = useCallback((design: CableDesign) => (
    <div className="min-h-0 flex-1 overflow-auto p-4"><StructurePanel type={design.kind ?? 'cable'} id={design.id} versions={(versionList.data?.revisions ?? []).map((v) => ({ rev: v.rev, ...(v.label === undefined ? {} : { label: v.label }) }))} /></div>
  ), [versionList.data]);
  const devicePane = useCallback((c: Parameters<typeof DevicePane>[0]) => <DevicePane {...c} {...(enclosureHint === undefined ? {} : { enclosureHint })} />, [enclosureHint]);
  // Documents' saves, copies and exports report as toasts, not as text beside the toolbar
  const onDocumentReport = useCallback((report: DocumentReport): void => {
    if (report.kind === 'success') toast.success(report.message, report.detail === undefined ? {} : { description: report.detail });
    else toast.error(report.message, report.detail === undefined ? {} : { description: report.detail });
  }, []);
  const openDesign = useCallback(
    (target: string): void => {
      void navigate({ to: '/cables/$id', params: { id: target }, search: { view: 'build' } });
    },
    [navigate],
  );

  // the node creator's "From the store" row: installable packs matching the query; picking one opens its install drawer
  const partStore = useMemo<PartStoreSource>(() => {
    let packs: Promise<StorePackView[]> | undefined;
    const load = (): Promise<StorePackView[]> => (packs ??= listStore().then((a) => (a.ok ? ((a.body['packs'] as StorePackView[] | undefined) ?? []) : [])));
    return {
      search: async (query) => {
        const words = query.toLowerCase().split(/\s+/).filter((w) => w !== '');
        return (await load())
          .filter((p) => (p.action === 'install' || p.action === 'update') && words.every((w) => `${p.id} ${p.name} ${p.description ?? ''} ${p.domain}`.toLowerCase().includes(w)))
          .map((p) => ({ id: p.id, label: p.name, detail: p.domain }));
      },
      open: (match) => void navigate({ to: '/extensions', search: { tab: 'browse', pack: match.id } }),
    };
  }, [navigate]);

  // "Place in…" from the cable list lands here with `place=<design>`: put it
  // in as a sub-assembly once the editor is up, then drop the parameter so a
  // reload does not place it again
  const placeId = search.place;
  const editorReady = studio.cableId === id && studio.design !== undefined && search.rev === undefined && chrome.handle !== null;
  useEffect(() => {
    if (placeId === undefined || !editorReady) return;
    chrome.handle?.placeSubassembly(placeId);
    void navigate({ to: cableRoute.id, params: { id }, search: (prev: CableSearch) => ({ view: prev.view }), replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placeId, editorReady]);

  // An unsaved draft of this design stays in the tab after leaving it, so its edit lock stays
  // too (EditLockScope `keepsDraft`; the studio gives it back when the draft goes). Say so once.
  const dirtyNow = useRef(studio.dirtyIds);
  dirtyNow.current = studio.dirtyIds;
  const keepsDraft = useCallback((record: string): boolean => dirtyNow.current.some((d) => designRecord(d) === record), []);
  const labelNow = useRef(studio.design?.label);
  if (studio.cableId === id) labelNow.current = studio.design?.label;
  useEffect(() => () => {
    if (!dirtyNow.current.includes(id)) return;
    toast.info(`Unsaved changes to ${labelNow.current ?? id} are kept in this tab`, {
      id: `kept-draft-${id}`,
      description: 'You keep its edit lock until you save or close the tab; others see it as being edited and can take it over.',
    });
  }, [id]);

  useEffect(() => {
    studio.openCable(id);
    // `openCable` is stable across a given `persistence`; only `id` should
    // re-trigger the load
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // the design's board artwork, fetched before the editor mounts so its first
  // auto-layout sees real board sizes; later additions load on use
  const [artReady, setArtReady] = useState<string>();
  const draft = studio.cableId === id ? studio.design : undefined;
  // `undefined` until the draft arrives, so a design with no parts of its own (only placed designs) still loads
  const partsKey = draft === undefined ? undefined : depictionDefsOf(draft).join(' ');
  useEffect(() => {
    if (draft === undefined) return;
    let live = true;
    void studio.loadDepictionsFor(draft).then(() => {
      if (live) setArtReady(id);
    });
    return () => {
      live = false;
    };
    // keyed on the parts the design names, not on every edit
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, partsKey]);

  const onCatalogChange = useCallback(
    (change: CatalogChange): void => {
      void (async () => {
        switch (change.kind) {
          case 'saved':
            // the save mutation (studio-context.tsx) already invalidated the
            // designs list and updated this id's query cache — only the
            // local draft bookkeeping is left to do here
            studio.commitSaved(change.design);
            return;
          case 'created':
          case 'duplicated':
            await navigate({ to: '/cables/$id', params: { id: change.design.id }, search: { view: 'build' } });
            return;
          case 'renamed':
            studio.dropDraft(change.from);
            await navigate({ to: '/cables/$id', params: { id: change.design.id }, search: { view: 'build' } });
            return;
          case 'deleted': {
            studio.dropDraft(change.id);
            // the delete mutation awaited its own list invalidation before
            // resolving, so the cache read here is already fresh
            const listed = queryClient.getQueryData<DesignsQueryData>(designsKey)?.designs ?? [];
            const next = listed.find((summary) => summary.id !== change.id) ?? listed[0];
            if (next !== undefined) {
              await navigate({ to: '/cables/$id', params: { id: next.id }, search: { view: 'build' } });
            } else {
              await navigate({ to: '/cables' });
            }
            return;
          }
        }
      })();
    },
    [studio, navigate, queryClient],
  );

  const onViewChange = useCallback(
    (next: EditorView): void => {
      const nextRouteView: CableView =
        next === 'documents' ? 'documents' : next === 'schematic' ? 'schematic' : next === 'device' ? 'device' : next === 'structure' ? 'structure' : 'build';
      void navigate({
        to: cableRoute.id,
        params: { id },
        search: (prev: CableSearch) => ({ ...prev, view: nextRouteView }),
      });
    },
    [navigate, id, search.view],
  );

  // the workspace header's Save/undo-redo/menus drive the editor through this
  // instead of a button row of its own — see shell/editor-chrome.tsx
  const onEditRejected = useCallback((message: string): void => {
    toast.error('Edit rejected', { description: message });
  }, []);

  // saved revisions: Documents print the latest saved
  // one by default; the working copy prints marked UNRELEASED
  const { listing } = useVersionListing(id);
  const db = studio.db;
  // the build sheet's and BOM's title-block short names, by the cable list's rule
  const documentFacts = useMemo(() => documentFactsFor(), []);
  // planning prices for the Documents tab's BOM: the hub's offers (none when it keeps none)
  const offers = useQuery({ queryKey: allOffersKey, queryFn: async () => { const out = await fetchAllOffers(); return out.ok ? out.value.offers : []; }, staleTime: 60_000, enabled: search.view === 'documents' });
  const pricing = useMemo(() => pricingFromOffers(offers.data ?? [], new Date().toISOString().slice(0, 10)), [offers.data]);
  // the bench's strip steps: a segment's 3D view in the Inspector strips by them
  const stripPractice = useMemo(() => workbenchWireLibrary().practice, []);
  const release = useMemo<DocumentRelease | undefined>(
    () =>
      listing === undefined
        ? undefined
        : {
            revisions: listing.revisions.map((r) => r.rev),
            rows: listing.revisions.map(revisionRow),
            ...approvalsOf(listing),
            showing: {
              kind: 'working',
              unreleased: listing.working.unreleased,
              ...(listing.working.basedOnRev === undefined ? {} : { basedOnRev: listing.working.basedOnRev }),
            },
            load: async (rev) => {
              const out = await getVersion(id, rev);
              if (!out.ok) return undefined;
              // a saved revision prints with the artwork it was saved with
              const [art, drawing] = await Promise.all([loadVersionArt(id, out.value), revisionSidecar(out.value)]);
              return {
                design: out.value.design,
                drawing,
                // the designs it places, pinned to their own saved versions
                db: await withAssemblyLibrary(versionDb(out.value.definitions, db), out.value.design),
                depictions: versionDepictionSource(art.own, art.covered, studio.depictions),
              };
            },
          },
    [listing, id, db, studio.depictions],
  );

  if (search.rev !== undefined) {
    return <VersionView key={`${id}@${search.rev}`} id={id} rev={Number(search.rev)} view={editorViewOf(search.view)} onViewChange={onViewChange} />;
  }

  if (studio.notFoundId === id) {
    return <NotFoundView message="This design is unavailable." />;
  }

  // the workbench could not answer: never an editable copy — a retry, and
  // the build-time copy read-only under a banner that says what it is
  if (studio.cableId === id && studio.loadError !== undefined) {
    const copy = studio.offlineCopy;
    return (
      <div className="flex h-full min-h-0 flex-col">
        <h1 className="cs-ui-sr">{copy?.label ?? 'Design'}</h1>
        <div
          role="status"
          data-testid="offline-banner"
          className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-warn bg-raised px-3 py-1 text-xs"
        >
          <span className="min-w-0 flex-1 truncate text-warn" title={studio.loadError}>
            {copy === undefined ? 'Could not load this design' : `Offline copy from ${offlineCopyFrom()} — read only`}
          </span>
          <button type="button" className={PLAIN_BUTTON} onClick={studio.retryOpen}>
            Retry
          </button>
        </div>
        {copy === undefined ? null : (
          <div className="min-h-0 flex-1">
            <CableEditor
              key={`${id}@offline`}
              ref={chrome.setHandle}
              chrome="host"
              onChromeStateChange={chrome.setState}
              design={copy}
              db={studio.db}
              readOnly
              depictionSource={studio.depictions}
              {...(studio.partNumbers === undefined ? {} : { partNumbers: studio.partNumbers })}
              documentFacts={documentFacts}
              {...(extensions === undefined ? {} : { extensions })}
              onDocumentReport={onDocumentReport}
              layout={studio.layout}
              view={editorViewOf(search.view)}
              onViewChange={onViewChange}
            />
          </div>
        )}
      </div>
    );
  }

  if (studio.cableId !== id || studio.design === undefined || studio.stored === undefined || artReady !== id || !studio.dbReady) {
    // still loading — `openCable` above is already in flight
    return <div className="flex h-full items-center justify-center text-sm text-faint"><h1 className="cs-ui-sr">Design</h1>Loading…</div>;
  }

  const review = phone || studio.me?.role === 'viewer' || !studio.draftReview ? null : (
    <DraftReview key={id} onDiscardGone={() => {
      queryClient.removeQueries({ queryKey: designKey(id) });
      void navigate({ to: '/cables' });
    }} />
  );
  if (review && studio.draftReview?.pending) return review;

  // edit locks: the cable, its drawing and its documents are one record
  return (
    <EditLockScope record={designRecord(id)} keepsDraft={keepsDraft}>
    <div className="flex h-full min-h-0 flex-col">
    <h1 className="cs-ui-sr">{studio.design.label}</h1>
    {review}
    {search.panel && <VersionsPanel key={search.panel} id={id} open section={search.panel} onOpenChange={(open) => {
      if (!open) void navigate({ to: '/cables/$id', params: { id }, search: { ...search, panel: undefined }, replace: true });
    }} />}
    {studio.gone ? (
      <DesignGoneBanner
        design={studio.design}
        canSave={!phone && studio.me?.role !== 'viewer'}
        onSaveAsNew={studio.restoreGone}
        onDiscard={() => {
          studio.dropDraft(id);
          queryClient.removeQueries({ queryKey: designKey(id) });
          void navigate({ to: '/cables' });
        }}
      />
    ) : null}
    {/* one strip above the canvas: Build (expands), Used in, and the cover at the end */}
    {search.invalidPlan ? <div role="alert" className="px-3 py-1 text-xs text-warn">
      Incomplete build link. <Link to="/products" search={{ tab: 'lineup' }} className="underline">Choose the variant again</Link>
    </div> : <BuildPanel key={`${id}:${search.planQty}:${search.planRev}:${search.planProduct}:${search.planVariant}`} design={id} planQty={search.planQty} planRev={search.planRev}
      planProduct={search.planProduct} planVariant={search.planVariant}
      dirty={studio.dirtyIds.includes(id)} readOnly={phone || studio.me?.role === 'viewer'}
      lead={<UsedInPanel id={id} inline />}
      end={phone || (search.view !== 'build' && search.view !== 'schematic') ? undefined : <DesignCoverAction id={id} label={studio.design.label} dirty={studio.dirtyIds.includes(id)} canEdit={studio.me?.role !== 'viewer'} inline />} />}
    <div className="min-h-0 flex-1">
    {phone && search.view === 'build' ? (
      <PhoneDesignSummary design={studio.design} db={studio.db} id={id} />
    ) : (
    <CableEditor
      key={id}
      ref={chrome.setHandle}
      chrome="host"
      owner={studio.me?.role === undefined || studio.me.role === 'owner'}
      onChromeStateChange={chrome.setState}
      onEditRejected={onEditRejected}
      design={studio.design}
      db={studio.db}
      partStore={partStore}
      // the schematic preview draws the real board artwork, bundled from the
      // catalog's committed tree; the canvas stays abstract on purpose
      depictionSource={studio.depictions}
      savedDesign={studio.stored}
      persistence={studio.persistence}
      drawings={studio.drawings}
      assets={studio.assets}
      // the drawing form's part-number Suggest and the BOM's proposals —
      // live from the workbench
      {...(studio.partNumbers === undefined ? {} : { partNumbers: studio.partNumbers })}
      // the BOM's cost at planning prices: the hub's dated offers first (as the server's documents)
      pricing={pricing}
      // the build sheet's and BOM's title block: the cable list's short names
      documentFacts={documentFacts}
      {...(stripPractice === undefined ? {} : { stripPractice })}
      {...(release === undefined ? {} : { release })}
      {...(extensions === undefined ? {} : { extensions })}
      onDocumentReport={onDocumentReport}
      definitions={studio.definitions}
      onDefinitionsChange={studio.onDefinitionsChange}
      // artwork uploaded or re-anchored here is layered over `depictions` by
      // the editor, so the schematic redraws without a page reload
      artwork={studio.artwork}
      designs={studio.designs}
      // sub-assemblies: the designs this cable places, fetched as it places them
      assemblies={assemblies}
      onOpenDesign={openDesign}
      // where this browser remembers the arrangement and the pane sizes
      layout={studio.layout}
      onCatalogChange={onCatalogChange}
      onDesignChange={studio.onDesignChange}
      view={editorViewOf(search.view)}
      onViewChange={onViewChange}
      onStatusChange={studio.setEditorStatus}
      devicePane={devicePane}
      structurePane={structurePane}
      {...(phone ? { readOnly: true } : {})}
    />
    )}
    </div>
    </div>
    </EditLockScope>
  );
}
