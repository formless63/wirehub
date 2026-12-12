/**
 * The studio's shared state, as a context every route reads through.
 *
 * This is what used to be `App.tsx` before the router: which cable is open,
 * its unsaved draft buffer, the parts library, and the adapters that reach the
 * workbench API. The router now decides *which* cable id is asked for — the
 * URL is the source of truth for that — but the rest of the deal is
 * unchanged:
 *
 * - **The unsaved buffers.** A buffer exists exactly while the draft says
 *   something the stored design does not: `commitSaved` clears it (what was
 *   saved becomes the new baseline) and so does re-opening the same id with
 *   nothing changed. That is why a dirty dot anywhere in the shell — the
 *   breadcrumb, the cables list, the status bar — can never disagree; all of
 *   them read `dirtyIds`.
 * - **Where designs live.** The workbench API, through `workbenchPersistence`,
 *   reached only from here and from `LibraryRoute`'s definitions adapter — now
 *   wrapped in TanStack Query mutations so a save/create/duplicate/rename/
 *   delete invalidates exactly the queries it affects instead of this file
 *   hand-rolling `refreshList`/`fetchDb` calls after each one.
 *
 * Route components call `openCable(id)` when their `$id` param changes and
 * read `cableId` / `design` / `stored` back to know when it has landed (or
 * not: `notFoundId` is how a route tells an unknown id apart from "still
 * loading", without crashing — see `CableRoute.tsx`).
 *
 * **Why `design` (the draft) is never derived from the query cache.** A save
 * writes the *stored* baseline (`designKey(id)`'s query data) but must never
 * touch the draft the editor is showing — replacing that object would look
 * like a fresh document to the editor and throw away the undo history of the
 * work that was just saved (`DesignActions.tsx` in editor-react makes the
 * same promise on its side). So `design` stays a plain `useState`, seeded
 * from the draft buffer or the freshly-loaded stored design exactly once per
 * `openCable`, and never overwritten by a background refetch of the same id.
 */

import { displayName } from './display.ts';
import { findingsToast } from './save-findings.ts';
import {
  isDirty,
  problemOf,
  useUnsavedChangesGuard,
  type DefinitionsAdapter,
  type DesignSummary,
  type EditorStatus,
  type Outcome,
  type PersistenceAdapter,
  type PartNumberData,
} from '@wirehub/editor-react';
import type { CableDesign, Db } from '@wirehub/model';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type JSX,
  type ReactNode,
} from 'react';
import { toast } from 'sonner';
import { IntegrationDetailsContext, notify, usePref } from '@wirehub/editor-react';

import { useSetupMode } from './setup-mode.ts';

import { EMPTY_DB, type DesignId } from './catalog.browser.ts';
import { loadPartNumberData, partNumbersKey } from './part-numbers.browser.ts';
import { designDrafts, type LocalDraft } from './design-drafts.ts';
import { loadMe, meKey, type StudioUser } from './me.browser.ts';
import { browserDepictions, depictionDefsOf } from './depictions.browser.ts';
import type { DepictionSource } from '@wirehub/editor-react';
import { workbenchArtwork } from './artwork.browser.ts';
import { workbenchDefinitions } from './definitions.browser.ts';
import { workbenchVocab } from './vocab.browser.ts';
import { localLayoutStore } from './layout.browser.ts';
import { workbenchAssets, workbenchDrawings, workbenchPersistence } from './persistence.browser.ts';
import { cableListKey, dbKey, designKey, designsKey, dropDesignFromLists, loadDb, loadDesign, loadDesigns, type DesignQueryData } from './queries.ts';
import { applyTheme, initialTheme, isThemeChoice, persistTheme, resolveTheme, storedChoice, watchSystemTheme, type Theme, type ThemeChoice } from './theme.ts';
import { hydratePrefs, useIntegrationPreference } from './prefs.browser.ts';
import { useLockClient } from './locks/lock-context.tsx';
import { designRecord } from './locks/records.ts';
import { captureDesign, restoreDesign } from './design-undo.ts';

export interface StudioApi {
  theme: Theme;
  /** light, dark, or follow the system (the default) */
  themeChoice: ThemeChoice;
  setIntegrationDetails: (show: boolean) => void;
  toggleTheme: () => void;
  setThemeChoice: (choice: ThemeChoice) => void;

  /** the parts library every view reads through */
  db: Db;
  /**
   * `db` has been answered by the workbench (or it could not be
   * reached and it is this browser's last copy) — an editor waits for this
   * rather than starting from the empty first-paint placeholders
   */
  dbReady: boolean;
  /** the part-number data (scheme, drawings, designs) — live; undefined while loading */
  partNumbers: PartNumberData | undefined;
  /** who is signed in (or the local user), for records that say who — `GET /api/me` */
  user: string;
  me: StudioUser | undefined;
  /** This identity's preferences have settled, including an offline fallback. */
  prefsReady: boolean;
  /** the board artwork loaded so far — a new identity whenever more lands */
  depictions: DepictionSource;
  /** fetch the artwork a design's parts need; resolves once it is in `depictions` */
  loadDepictionsFor: (design: CableDesign) => Promise<void>;
  persistence: PersistenceAdapter;
  drawings: ReturnType<typeof workbenchDrawings>;
  /** the shared, reusable image library */
  assets: ReturnType<typeof workbenchAssets>;
  artwork: ReturnType<typeof workbenchArtwork>;
  definitions: ReturnType<typeof workbenchDefinitions>;
  /** the controlled lists and the tag side table (data model v2 §5) */
  vocab: ReturnType<typeof workbenchVocab>;
  layout: ReturnType<typeof localLayoutStore>;
  onDefinitionsChange: () => void;

  designs: DesignSummary[];
  /** the workbench API could not be reached — the list above is the bundled fallback */
  apiOffline: boolean;
  /** design ids with an unsaved draft */
  dirtyIds: string[];
  recoverable: LocalDraft[];
  draftReview: { draft: LocalDraft; pending: boolean; conflict: boolean } | undefined;
  resolveDraft: (keep: boolean) => void;
  clearLocalDrafts: () => void;

  /** the id `openCable` most recently resolved, found or not */
  cableId: string | undefined;
  /** set when `cableId` was looked up and does not exist anywhere */
  notFoundId: string | undefined;
  /**
   * Set when `cableId` could not be loaded from the workbench (unreachable,
   * 5xx). `design`/`stored` stay undefined: the editor never starts from a
   * copy it cannot save against. `offlineCopy` is the build-time copy, for a
   * read-only view.
   */
  loadError: string | undefined;
  offlineCopy: CableDesign | undefined;
  /** ask the workbench for `cableId` again */
  retryOpen: () => void;
  /**
   * The open design was deleted or renamed elsewhere while it was open: the
   * draft (and `stored`, the last copy) stay, but nothing saves in place —
   * `restoreGone` saves the draft as a new design under its id.
   */
  gone: boolean;
  restoreGone: () => Promise<boolean>;
  /** the open cable's draft (what the editor shows) */
  design: CableDesign | undefined;
  /** the open cable as stored — the Save baseline and the Documents label */
  stored: CableDesign | undefined;
  openCable: (id: DesignId) => void;
  onDesignChange: (design: CableDesign) => void;
  /** a design was saved: it is now the baseline, and its draft is spent */
  commitSaved: (design: CableDesign) => void;
  /** a design's draft no longer applies (renamed away from, deleted, …) */
  dropDraft: (id: string) => void;
  /**
   * The server replaced the working copy (a new version from an old revision,
   * a restored draft —): make it the baseline *and* the
   * draft the editor shows, dropping any unsaved buffer.
   */
  reloadCable: (design: CableDesign) => void;
  /** the stored version (ETag) the open draft of `id` is based on — what a Save version quotes */
  designTag?: (id: string) => string | undefined;

  editorStatus: EditorStatus | undefined;
  setEditorStatus: (status: EditorStatus) => void;

  /** the New cable wizard — shared so both the cables list's own button and
   * the quick-open "New cable" command (`commands/AppCommands.tsx`, runnable
   * from anywhere) open the same modal, hosted once at the shell
   * (`shell/NewCableWizardHost.tsx`) rather than per-route */
  newCableOpen: boolean;
  openNewCableWizard: () => void;
  closeNewCableWizard: () => void;
}

const StudioContext = createContext<StudioApi | undefined>(undefined);

/** The studio, or `undefined` outside a provider (a panel mounted by a test or another host). */
export function useOptionalStudio(): StudioApi | undefined {
  return useContext(StudioContext);
}

export function useStudio(): StudioApi {
  const value = useContext(StudioContext);
  if (value === undefined) throw new Error('useStudio() must be used inside <StudioProvider>');
  return value;
}

/** The server's first blocking-issue line, for a compact toast — the rest stays in the in-canvas Problem panel. */
function firstIssueLine(outcome: Extract<Outcome<unknown>, { ok: false }>): string {
  const problem = problemOf(outcome);
  return problem.details[0] ?? problem.hint ?? problem.message;
}

/**
 * The stale-write guard's marker: the workbench's 409
 * carries `issues[0].code === 'stale-write'` — set by `server/etag.ts`, sent
 * unchanged through `persistence.browser.ts` / `definitions.browser.ts` — so
 * this is told apart from a validator refusal (422) or any other failure
 * without reading English out of `message`.
 */
function isStaleWrite(outcome: Extract<Outcome<unknown>, { ok: false }>): boolean {
  return (outcome.issues ?? []).some((issue) => issue.code === 'stale-write');
}

const STALE_WRITE_DESCRIPTION =
  'Someone else saved this (or it changed on disk) while you had it open. Your changes are still here — reload to see the new version, then reapply them.';

export function StudioProvider({ children }: { children: ReactNode }): JSX.Element {
  const queryClient = useQueryClient();

  /**
   * `designsKey` (pickers, taken-id checks) and `cableListKey` (`/cables`'
   * table — richer rows over the same `GET /api/designs`, see
   * `cable-list.ts`) both answer "what designs exist"; every mutation and
   * navigation that invalidates one invalidates the other, so the table is
   * never left showing a design that was just renamed away or deleted.
   */
  const invalidateDesignLists = useCallback(
    (): Promise<unknown> =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: designsKey }),
        queryClient.invalidateQueries({ queryKey: cableListKey }),
      ]),
    [queryClient],
  );

  const lazyDepictions = useMemo(() => browserDepictions(), []);
  useEffect(() => { void lazyDepictions.refresh(); }, [lazyDepictions]);
  const depictions = useSyncExternalStore(lazyDepictions.subscribe, lazyDepictions.current);
  const loadDepictionsFor = useCallback((d: CableDesign) => lazyDepictions.load(depictionDefsOf(d)), [lazyDepictions]);
  const meQuery = useQuery({ queryKey: meKey, queryFn: () => loadMe(), staleTime: Infinity });
  const me = meQuery.data;
  const [showDetails, setIntegrationDetails] = useIntegrationPreference(me);
  const scope = me?.role === 'viewer' ? undefined : me?.draftScope;
  const local = useMemo(() => designDrafts(scope, (message) => toast.warning(message, { id: 'draft-storage' })), [scope]);
  const rawPersistence = useMemo(() => workbenchPersistence(), []);
  const drawings = useMemo(() => workbenchDrawings(), []);
  const assets = useMemo(() => workbenchAssets(), []);
  const artwork = useMemo(() => workbenchArtwork(), []);
  const rawDefinitions = useMemo(() => workbenchDefinitions(), []);
  const vocab = useMemo(() => workbenchVocab(), []);
  /**
   * `save` wrapped for the stale-write guard's toast:
   * `Library` (`editor-react`) already keeps the draft on any failed save (its
   * own Revert button is the only thing that discards it), so this only has to
   * notice the 409 and say so — everything else passes through unchanged.
   */
  const definitions = useMemo<DefinitionsAdapter>(
    () => ({
      ...rawDefinitions,
      save: async (kind, record, base) => {
        const outcome = await rawDefinitions.save(kind, record, base);
        if (!outcome.ok && isStaleWrite(outcome)) {
          toast.error('Changed on disk', { description: STALE_WRITE_DESCRIPTION });
        }
        return outcome;
      },
    }),
    [rawDefinitions],
  );
  /** where this browser remembers the arrangement and the pane sizes */
  const layout = useMemo(() => localLayoutStore(), []);

  /** Light/dark. `main.tsx` already applied the initial value before this
   * component ever rendered, so this state starts in sync with the DOM. */
  const [theme, setTheme] = useState<Theme>(() => initialTheme());
  const [themeChoice, setChoice] = useState<ThemeChoice>(() => storedChoice());
  useEffect(() => {
    applyTheme(theme);
  }, [theme]);
  // system follows prefers-color-scheme live, while the page is open
  useEffect(() => watchSystemTheme(setTheme), []);
  // the theme the person chose lives with their account: adopt it when the hub's preferences arrive;
  // an account with none saved (a new one) follows the system
  const [savedTheme, saveTheme] = usePref<ThemeChoice | undefined>('theme', undefined, (v): v is ThemeChoice | undefined => isThemeChoice(v));
  const [hydration, setHydration] = useState<{ user: StudioUser; answered: boolean }>();
  const prefsReady = me !== undefined && hydration?.user === me;
  const prefsLoaded = prefsReady && hydration?.answered === true;
  const adoptTheme = useCallback((choice: ThemeChoice): void => {
    persistTheme(choice);
    setChoice(choice);
    setTheme(resolveTheme(choice));
  }, []);
  useEffect(() => {
    if (savedTheme !== undefined) adoptTheme(savedTheme);
    else if (prefsLoaded) adoptTheme('system');
  }, [savedTheme, prefsLoaded, adoptTheme]);
  const setThemeChoice = useCallback((choice: ThemeChoice): void => {
    adoptTheme(choice);
    saveTheme(choice);
  }, [adoptTheme, saveTheme]);
  const toggleTheme = useCallback((): void => setThemeChoice(theme === 'dark' ? 'light' : 'dark'), [theme, setThemeChoice]);

  /* ------------------------------------------------------------------ *
   * The designs list and the definitions db — plain queries, each with a
   * bundled fallback baked into the query function so a dead dev server
   * degrades to "read-only, built-time data" instead of a blank screen.
   * ------------------------------------------------------------------ */

  // no bundled first paint: the list is the workbench's (or, when it cannot
  // be reached, the build-time copy flagged `offline`)
  const settingUp = useSetupMode();
  const designsQuery = useQuery({
    queryKey: designsKey,
    queryFn: () => loadDesigns(rawPersistence),
    // first-run setup probes nothing: there is nothing to list yet
    enabled: !settingUp,
  });
  const designs = useMemo(() => designsQuery.data?.designs ?? [], [designsQuery.data]);
  const apiOffline = !settingUp && (designsQuery.data?.offline ?? false);

  const dbQuery = useQuery({
    queryKey: dbKey,
    queryFn: () => loadDb(),
    // the shell paints from an empty library (the bundle carries no catalog
    // data); it is marked stale at once, and editors
    // wait for `dbReady` (the workbench's answer)
    initialData: () => ({ db: EMPTY_DB, live: false }),
    initialDataUpdatedAt: 0,
  });
  const db = dbQuery.data.db;
  const dbReady = dbQuery.isFetched;

  const partNumbersQuery = useQuery({ queryKey: partNumbersKey, queryFn: () => loadPartNumberData() });
  const partNumbers = partNumbersQuery.data?.data;

  /** surface "the workbench is unreachable" once per transition, compactly — no banner paragraph */
  const wasOffline = useRef(false);
  useEffect(() => {
    if (apiOffline && !wasOffline.current) {
      toast.warning('Server unreachable', {
        description: 'Showing the last copy this browser fetched.',
      });
    }
    wasOffline.current = apiOffline;
  }, [apiOffline]);

  const onDefinitionsChange = useCallback((): void => {
    void lazyDepictions.refresh();
    void queryClient.invalidateQueries({ queryKey: dbKey });
    void queryClient.invalidateQueries({ queryKey: partNumbersKey });
  }, [queryClient, lazyDepictions]);

  /* ------------------------------------------------------------------ *
   * Design lifecycle mutations. `editor-react` calls these adapter methods
   * directly (`DesignActions.tsx`) and never learns they are queries — the
   * adapter shape (`PersistenceAdapter`) is exactly what it was, only the
   * implementation behind `save`/`create`/`duplicate`/`rename`/`remove` now
   * updates the query cache and toasts instead of leaving that to whoever
   * reacts to `onCatalogChange`.
   * ------------------------------------------------------------------ */

  /** per design, the draft its save in flight sent — `commitSaved` tells later edits apart by it */
  const sentDrafts = useRef(new Map<string, { sent: CableDesign; edited?: CableDesign }>());
  const saveMutation = useMutation({
    mutationFn: (design: CableDesign) => rawPersistence.save(design),
    onSuccess: (outcome, design) => {
      if (outcome.ok) {
        queryClient.setQueryData(designKey(outcome.value.id), { design: outcome.value });
        void invalidateDesignLists();
        void queryClient.invalidateQueries({ queryKey: partNumbersKey });
        // the release chip's "unreleased changes" follows the stored working copy
        void queryClient.invalidateQueries({ queryKey: ['studio', 'versions', outcome.value.id] });
        toast.success(`Saved ${outcome.value.label}`, findingsToast(outcome));
      } else if (outcome.status === 404) {
        // deleted or renamed elsewhere: a read marks it gone and the editor offers Save as new
        toast.error('This design no longer exists', { id: `design-gone-${design.id}`, description: 'It was deleted or renamed elsewhere. Your changes are still here.' });
        void queryClient.invalidateQueries({ queryKey: designKey(design.id) });
      } else if (isStaleWrite(outcome)) {
        // the draft is deliberately left exactly as it was — only the stored
        // baseline is invalidated, so a refetch (or reopening the cable)
        // picks up the version that was saved elsewhere
        toast.error('Changed on disk', { description: 'Your draft is intact. Compare it with the latest save.' });
        void queryClient.invalidateQueries({ queryKey: designKey(design.id) });
      } else if ((outcome.issues ?? []).length === 0) {
        // a refusal without an issue list (a pack's design, say): the server's own sentence and its way out
        toast.error(outcome.message, outcome.hint === undefined ? undefined : { description: outcome.hint });
      } else {
        toast.error('Save rejected', { description: firstIssueLine(outcome) });
      }
    },
  });

  const createMutation = useMutation({
    mutationFn: (design: CableDesign) => rawPersistence.create(design),
    onSuccess: (outcome) => {
      if (!outcome.ok) return;
      queryClient.setQueryData(designKey(outcome.value.id), { design: outcome.value });
      void invalidateDesignLists();
      toast.success(`Created ${outcome.value.label}`, findingsToast(outcome));
    },
  });

  const duplicateMutation = useMutation({
    mutationFn: (args: { id: string; newId: string; newLabel: string }) =>
      rawPersistence.duplicate(args.id, args.newId, args.newLabel),
    onSuccess: (outcome) => {
      if (!outcome.ok) return;
      queryClient.setQueryData(designKey(outcome.value.id), { design: outcome.value });
      void invalidateDesignLists();
      toast.success(`Duplicated as ${outcome.value.label}`);
    },
  });

  const renameMutation = useMutation({
    mutationFn: (args: { id: string; newId: string; newLabel: string }) =>
      rawPersistence.rename(args.id, args.newId, args.newLabel),
    onSuccess: (outcome, variables) => {
      if (!outcome.ok) return;
      if (variables.id !== outcome.value.id) {
        queryClient.removeQueries({ queryKey: designKey(variables.id) });
      }
      queryClient.setQueryData(designKey(outcome.value.id), { design: outcome.value });
      void invalidateDesignLists();
      toast.success(`Renamed to ${outcome.value.label}`);
    },
  });

  const removeMutation = useMutation({
    mutationFn: async (args: { id: string; confirm: string }): Promise<Outcome<{ id: string }>> => {
      // what is about to go, kept for Undo: the design and its drawing details (a deleted design has no released
      // revision, and an upload is never removed, so these two are all there was)
      const before = await captureDesign(rawPersistence, workbenchDrawings(), args.id);
      if (before === undefined) return { ok: false, message: 'Could not read the design and drawing for Undo. Retry the delete.' };
      const putBack = dropDesignFromLists(queryClient, args.id);
      const outcome = await rawPersistence.remove(args.id, args.confirm).catch((error: unknown): Outcome<{ id: string }> => ({ ok: false, message: error instanceof Error ? error.message : String(error) }));
      if (!outcome.ok) putBack();
      if (outcome.ok) {
        queryClient.removeQueries({ queryKey: designKey(args.id) });
        // awaited so a caller reading the cache right after (CableRoute's
        // delete handler, picking what to open next) sees the fresh list
        await invalidateDesignLists();
        const label = displayName(before.design.label, 'design');
        notify.undoable(`Deleted ${label}`, () => {
          const restore = async (attempt: () => ReturnType<typeof restoreDesign>): Promise<void> => {
            const back = await attempt();
            const restored = back.ok ? back.value : back.restored;
            if (restored !== undefined) {
              queryClient.setQueryData(designKey(restored.id), { design: restored });
              await invalidateDesignLists();
            }
            if (back.ok) notify.success(`Restored ${label}`);
            else {
              const retry = back.retry ?? attempt;
              toast.error(back.restored ? `Restored ${label} · drawing incomplete` : `Could not restore ${label}`, {
                description: back.message, duration: Infinity,
                action: { label: 'Retry', onClick: () => void restore(retry) },
              });
            }
          };
          void restore(() => restoreDesign(before, rawPersistence, workbenchDrawings()));
        });
      }
      return outcome;
    },
  });

  /** the adapter handed to `<CableEditor persistence={…} />` — same shape, Query-backed */
  const persistence = useMemo<PersistenceAdapter>(
    () => ({
      list: rawPersistence.list,
      load: rawPersistence.load,
      save: async (design) => {
        const current = queryClient.getQueryData<DesignQueryData>(designKey(design.id));
        const base = rawPersistence.baseOf(design.id);
        if (local.pending.has(design.id) || (current?.etag !== undefined && base !== current.etag && !rawPersistence.superseded(current.etag))) {
          const message = 'Review the saved changes before saving this draft.';
          toast.warning(message, { id: 'draft-conflict' });
          return { ok: false, message };
        }
        // One writer per id. Other open cables can save in any order.
        if (sentDrafts.current.has(design.id)) return { ok: false, message: 'Save already in progress.' };
        sentDrafts.current.set(design.id, { sent: design });
        try {
          const outcome = await saveMutation.mutateAsync(design);
          if (!outcome.ok) sentDrafts.current.delete(design.id);
          return outcome;
        } catch (error) {
          sentDrafts.current.delete(design.id);
          throw error;
        }
      },
      create: (design) => createMutation.mutateAsync(design),
      duplicate: (id, newId, newLabel) => duplicateMutation.mutateAsync({ id, newId, newLabel }),
      rename: (id, newId, newLabel) => renameMutation.mutateAsync({ id, newId, newLabel }),
      remove: (id, confirm) => removeMutation.mutateAsync({ id, confirm }),
      ...(rawPersistence.savedVersions === undefined ? {} : { savedVersions: rawPersistence.savedVersions }),
    }),
    [
      rawPersistence,
      queryClient,
      local,
      saveMutation.mutateAsync,
      createMutation.mutateAsync,
      duplicateMutation.mutateAsync,
      renameMutation.mutateAsync,
      removeMutation.mutateAsync,
    ],
  );

  /* ------------------------------------------------------------------ *
   * The open cable: which id, its stored document (query-backed) and its
   * draft (plain state — see the file header for why it stays that way).
   * ------------------------------------------------------------------ */

  const [requestedId, setRequestedId] = useState<string | undefined>(undefined);
  const [cableId, setCableId] = useState<string | undefined>(undefined);
  const [notFoundId, setNotFoundId] = useState<string | undefined>(undefined);
  const [design, setDesign] = useState<CableDesign | undefined>(undefined);
  /** the open draft as of the last edit — what a save that finishes later compares against */
  const latestDraft = useRef<CableDesign | undefined>(undefined);
  latestDraft.current = design;
  /** unsaved buffers, per design id; a design is in here only while it differs */
  const drafts = useRef(new Map<string, CableDesign>());
  const [dirtyIds, setDirtyIds] = useState<string[]>([]);
  // A design left with unsaved changes keeps its edit lock (EditLockScope `keepsDraft`): when that
  // draft goes while the design is not on screen (deleted, renamed, reloaded), its lock goes too.
  const lockClient = useLockClient();
  const dirtyBefore = useRef<string[]>([]);
  const openIdNow = useRef<string | undefined>(undefined);
  openIdNow.current = requestedId;
  useEffect(() => {
    for (const id of dirtyBefore.current) {
      if (!dirtyIds.includes(id) && id !== openIdNow.current) void lockClient?.release(designRecord(id));
    }
    dirtyBefore.current = dirtyIds;
  }, [dirtyIds, lockClient]);
  // an unsaved draft of any cable (open or not) makes a reload ask first
  useUnsavedChangesGuard(dirtyIds.length > 0);
  /** which id's draft has already been seeded for the *current* open — guards
   * a background refetch of the same id from clobbering an in-progress edit */
  const openedFor = useRef<string | undefined>(undefined);

  const [editorStatus, setEditorStatus] = useState<EditorStatus | undefined>(undefined);

  const designQuery = useQuery({
    queryKey: designKey(requestedId ?? ''),
    queryFn: async (): Promise<DesignQueryData> => {
      const id = requestedId as string;
      const next = await loadDesign(rawPersistence, id);
      // A background refetch that failed (offline for a moment, a 5xx) is not a reason to swap the
      // open editor for the read-only offline view: keep what was loaded, say so once, and let the
      // next refetch (or Save) find the server again. Only a first load shows the error view.
      const before = queryClient.getQueryData<DesignQueryData>(designKey(id));
      // Gone (404) while open, or while an unsaved draft of it waits in this tab: deleted or renamed
      // elsewhere. Dropping the stored copy would leave a draft whose edits go nowhere; keep the last
      // copy as the baseline, marked `gone`, so the editor says so and the draft can still be recovered.
      // (Reopened later with only the draft left in this tab, the draft is its own last copy.)
      const lastCopy = before?.design ?? drafts.current.get(id) ?? local.pending.get(id)?.design;
      if (next.design === undefined && next.loadError === undefined && lastCopy !== undefined && (openedFor.current === id || drafts.current.has(id) || local.pending.has(id))) {
        return { ...(before ?? {}), design: lastCopy, gone: true };
      }
      if (next.loadError !== undefined && before?.design !== undefined && openedFor.current === id) {
        toast.warning('Could not refresh this design', {
          id: `design-refresh-${id}`,
          description: `${next.loadError} You can keep editing; your changes stay in this tab.`,
        });
        return before;
      }
      return next;
    },
    enabled: requestedId !== undefined && !meQuery.isPending,
  });
  // keyed by `requestedId`, not `cableId`: while a new id is still loading,
  // `cableId` deliberately has not advanced yet (see the effect below) and
  // every reader of `stored` gates on `cableId === id` first, so this window
  // is never shown — it only has to not throw.
  const stored = requestedId === undefined ? undefined : designQuery.data?.design;

  const openCable = useCallback((next: DesignId): void => {
    setEditorStatus(undefined);
    setRequestedId(next);
    // a navigation is also a good moment to notice the workbench came back
    // (or went away) — recovering from offline should not require a manual retry
    void invalidateDesignLists();
  }, [invalidateDesignLists]);

  useEffect(() => {
    if (requestedId === undefined || meQuery.isPending) return;
    if (designQuery.isPending) return; // still loading this id
    if (openedFor.current === requestedId) return; // already initialised this open
    openedFor.current = requestedId;
    setCableId(requestedId);
    const storedNow = designQuery.data?.design;
    const failed = designQuery.data?.loadError !== undefined;
    // a failed load is not "initialised": a retry that succeeds seeds the draft
    if (failed) openedFor.current = undefined;
    setNotFoundId(storedNow === undefined && !failed ? requestedId : undefined);
    const kept = drafts.current.get(requestedId);
    const pending = local.pending.get(requestedId);
    if (pending !== undefined && storedNow !== undefined && !designQuery.data?.gone && !isDirty(pending.design, storedNow)) {
      // The save reached the hub before this tab closed.
      local.update(requestedId);
      setDirtyIds([...drafts.current.keys()]);
    }
    // a draft seeded from this read saves against this read's version; a draft
    // kept from an earlier open keeps the version it was made from
    if (kept === undefined && designQuery.data?.etag !== undefined) rawPersistence.adopt(requestedId, designQuery.data.etag);
    setDesign(storedNow === undefined ? undefined : (kept ?? storedNow));
  }, [requestedId, designQuery.isPending, designQuery.data, rawPersistence, meQuery.isPending, local]);

  // A later read (a background refetch on focus or a live event) found a
  // version other than the one the draft is based on — someone else saved.
  // An untouched draft follows it; one with edits stays as it is, still based
  // on the old version, so its Save comes back as the stale-write conflict
  // instead of silently reverting the other person's work.
  const dirtyOpen = requestedId !== undefined && dirtyIds.includes(requestedId);
  useEffect(() => {
    if (requestedId === undefined || openedFor.current !== requestedId || dirtyOpen) return;
    const data = designQuery.data;
    if (data?.design === undefined || data.etag === undefined || data.etag === rawPersistence.baseOf(requestedId)) return;
    if (rawPersistence.superseded(data.etag)) return; // a read that left before this browser's own save landed
    rawPersistence.adopt(requestedId, data.etag);
    setDesign(data.design);
  }, [requestedId, designQuery.data, dirtyOpen, rawPersistence]);

  const loadError = requestedId === undefined ? undefined : designQuery.data?.loadError;
  const gone = requestedId !== undefined && designQuery.data?.gone === true;
  const offlineCopy = requestedId === undefined ? undefined : designQuery.data?.offlineCopy;
  const refetchDesign = designQuery.refetch;
  const retryOpen = useCallback((): void => {
    void refetchDesign();
    void invalidateDesignLists();
  }, [refetchDesign, invalidateDesignLists]);

  /** every accepted edit; the buffer exists only while it says something new */
  const onDesignChange = useCallback(
    (next: CableDesign): void => {
      const id = cableId;
      if (id === undefined || stored?.id !== id || next.id !== id) return;
      const saving = sentDrafts.current.get(id);
      if (saving !== undefined) saving.edited = next; // even an undo back to the old baseline
      setDesign(next);
      latestDraft.current = next;
      if (isDirty(next, stored)) drafts.current.set(id, next);
      else drafts.current.delete(id);
      local.update(id, drafts.current.get(id), rawPersistence.baseOf(id));
      setDirtyIds([...drafts.current.keys()]);
    },
    [cableId, stored, local, rawPersistence],
  );

  const commitSaved = useCallback(
    (next: CableDesign): void => {
      // `design` (the draft) is deliberately left alone: replacing it would
      // look like a fresh document to the editor and throw away the undo
      // history of the work that was just saved. Only the stored baseline
      // moves — via the query cache, so it is what the next read sees too.
      queryClient.setQueryData(designKey(next.id), { design: next });
      // edits made while the save was out are not in `next`: the draft that holds them stays
      // (dirty against the new baseline) instead of being dropped as if it had been saved
      const saving = sentDrafts.current.get(next.id);
      const sent = saving?.sent ?? next;
      sentDrafts.current.delete(next.id);
      const now = saving?.edited ?? drafts.current.get(next.id);
      if (now?.id === next.id && isDirty(now, sent) && isDirty(now, next)) drafts.current.set(next.id, now);
      else drafts.current.delete(next.id);
      local.update(next.id, drafts.current.get(next.id), rawPersistence.baseOf(next.id));
      setDirtyIds([...drafts.current.keys()]);
    },
    [queryClient, local, rawPersistence],
  );

  /** the open design is gone elsewhere: save the draft as a new design under its id */
  const restoreGone = useCallback(async (): Promise<boolean> => {
    const id = cableId;
    const draft = latestDraft.current;
    if (id === undefined || draft === undefined || draft.id !== id) return false;
    const outcome = await createMutation.mutateAsync(draft).catch((error: unknown): Outcome<CableDesign> => ({ ok: false, message: error instanceof Error ? error.message : String(error) }));
    if (!outcome.ok) {
      toast.error(`Could not save ${displayName(draft.label, 'design')} as new`, { description: outcome.hint ?? outcome.message });
      return false;
    }
    // the created design is the new baseline (and its version the save base); the draft stays on screen
    commitSaved(outcome.value);
    void queryClient.invalidateQueries({ queryKey: designKey(id) });
    return true;
  }, [cableId, createMutation, commitSaved, queryClient]);

  const dropDraft = useCallback((id: string): void => {
    drafts.current.delete(id);
    local.update(id);
    setDirtyIds([...drafts.current.keys()]);
  }, [local]);

  const reloadCable = useCallback(
    (next: CableDesign): void => {
      dropDraft(next.id);
      // the open effect re-seeds the draft from the new stored design
      openedFor.current = undefined;
      queryClient.setQueryData(designKey(next.id), { design: next });
      // the write that produced `next` did not go through this adapter: a read
      // brings its version, which the (now clean) draft adopts
      void queryClient.invalidateQueries({ queryKey: designKey(next.id) });
      void invalidateDesignLists();
    },
    [queryClient, invalidateDesignLists, dropDraft],
  );

  const recoverable = useMemo(() => [...local.pending.values()], [local, dirtyIds]);
  const pending = cableId === undefined ? undefined : local.pending.get(cableId);
  const etag = designQuery.data?.etag;
  const draftReview = useMemo(() => {
    if (cableId === undefined || cableId !== requestedId || stored === undefined) return undefined;
    if (pending !== undefined) return { draft: pending, pending: true, conflict: !gone && pending.base !== etag };
    const base = rawPersistence.baseOf(cableId);
    if (gone || !dirtyOpen || design === undefined || etag === undefined || base === etag || rawPersistence.superseded(etag)) return undefined;
    return { draft: { design, base: base ?? '', at: '' }, pending: false, conflict: true };
  }, [cableId, requestedId, stored, pending, gone, dirtyOpen, design, etag, rawPersistence, dirtyIds]);

  const resolveDraft = useCallback((keep: boolean): void => {
    if (!draftReview || !stored || !cableId || sentDrafts.current.has(cableId)) return;
    const current = queryClient.getQueryData<DesignQueryData>(designKey(cableId));
    if (current?.design !== stored || current.etag !== etag || Boolean(current.gone) !== gone || (keep && !gone && etag === undefined)) {
      toast.warning('Check the latest saved copy first.');
      retryOpen();
      return;
    }
    // A changed baseline is accepted only by the explicit comparison action.
    if (etag !== undefined) rawPersistence.adopt(cableId, etag);
    const next = keep ? draftReview.draft.design : stored;
    latestDraft.current = next;
    setDesign(next);
    if (keep && (gone || isDirty(next, stored))) {
      drafts.current.set(cableId, next);
      local.update(cableId, next, etag ?? draftReview.draft.base);
      setDirtyIds([...drafts.current.keys()]);
    } else dropDraft(cableId);
  }, [draftReview, stored, cableId, queryClient, etag, gone, retryOpen, rawPersistence, local, dropDraft]);

  const user = me?.name ?? 'local';
  // a viewer reads: the lock client never asks for a lease on their behalf (the hub would answer 403)
  useEffect(() => { lockClient?.setReadOnly(me?.role === 'viewer'); }, [lockClient, me?.role]);
  // this person's preferences from the hub (pins, theme, column choices); this browser's copy answers until then
  useEffect(() => {
    if (me === undefined) return;
    let current = true;
    void hydratePrefs(me.name).catch(() => false).then((answered) => {
      if (current) setHydration({ user: me, answered });
    });
    return () => { current = false; };
  }, [me]);
  const [newCableOpen, setNewCableOpen] = useState(false);
  const openNewCableWizard = useCallback((): void => setNewCableOpen(true), []);
  const closeNewCableWizard = useCallback((): void => setNewCableOpen(false), []);

  const value = useMemo<StudioApi>(
    () => ({
      theme,
      toggleTheme,
      themeChoice,
      setIntegrationDetails,
      setThemeChoice,
      db,
      dbReady,
      partNumbers,
      user,
      me,
      prefsReady,
      depictions,
      loadDepictionsFor,
      persistence,
      drawings,
      assets,
      artwork,
      definitions,
      vocab,
      layout,
      onDefinitionsChange,
      designs,
      apiOffline,
      dirtyIds,
      recoverable,
      draftReview,
      resolveDraft,
      clearLocalDrafts: local.clear,
      cableId,
      notFoundId,
      loadError,
      offlineCopy,
      retryOpen,
      gone,
      restoreGone,
      design,
      stored,
      openCable,
      onDesignChange,
      commitSaved,
      dropDraft,
      reloadCable,
      designTag: rawPersistence.baseOf,
      editorStatus,
      setEditorStatus,
      newCableOpen,
      openNewCableWizard,
      closeNewCableWizard,
    }),
    [
      theme,
      toggleTheme,
      themeChoice,
      setIntegrationDetails,
      setThemeChoice,
      db,
      dbReady,
      partNumbers,
      user,
      me,
      prefsReady,
      depictions,
      loadDepictionsFor,
      persistence,
      drawings,
      assets,
      artwork,
      definitions,
      vocab,
      layout,
      onDefinitionsChange,
      designs,
      apiOffline,
      dirtyIds,
      recoverable,
      draftReview,
      resolveDraft,
      local,
      cableId,
      notFoundId,
      loadError,
      offlineCopy,
      retryOpen,
      gone,
      restoreGone,
      design,
      stored,
      openCable,
      onDesignChange,
      commitSaved,
      dropDraft,
      reloadCable,
      rawPersistence,
      editorStatus,
      newCableOpen,
      openNewCableWizard,
      closeNewCableWizard,
    ],
  );

  return <StudioContext.Provider value={value}>
    <IntegrationDetailsContext.Provider value={showDetails}>{children}</IntegrationDetailsContext.Provider>
  </StudioContext.Provider>;
}
