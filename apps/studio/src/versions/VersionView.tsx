/**
 * `/cables/$id?rev=N` — a saved revision, read-only:
 * the same canvas / schematic / documents as the working copy, resolved
 * against the definitions frozen when it was saved, under a banner that says
 * which revision it is, when, who and why.
 *
 * Unlock (an unreleased revision only) asks for a reason and makes it editable; Save & lock writes
 * the edit (recorded in the version's history with that reason) and locks it again. Release (approvals
 * off) and Mark target are recorded steps; a released revision never changes.
 * "New version from this" replaces the working copy with this revision.
 */

import { Link, useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { IconArrowLeft, IconFileZip, IconGitBranch, IconListDetails, IconLock, IconLockOpen, IconPhotoExclamation } from '@tabler/icons-react';
import { authorLabel, useIntegrationDetails, Button, CableEditor, Select, type DocumentRelease, type DocumentReport, type EditorView } from '@wirehub/editor-react';
import { DESIGN_VERSION_FORMAT, versionDb, type CableDesign, type ReleaseBump } from '@wirehub/model';
import { useCallback, useEffect, useMemo, useState, type JSX } from 'react';
import { toast } from 'sonner';

import { BuildPanel } from '../inventory/BuildPanel.tsx';
import { documentFactsFor } from '../catalog.browser.ts';
import { editorExtensions } from '../modules/slots.tsx';
import { useModules } from '../modules/ModulesContext.tsx';
import { cableRoute, type CableSearch } from '../router.tsx';
import { useEditorChrome } from '../shell/editor-chrome.tsx';
import { useStudio } from '../studio-context.tsx';
import { approvalStep, approvalsOf, branchVersion, editVersion, getVersion, loadVersionArt, lockVersion, releaseStep, revisionRow, shortTime, unlockVersion, type ApprovalStep, type VersionArt } from '../versions.browser.ts';
import { versionDepictionSource } from '../depictions.browser.ts';
import { withAssemblyLibrary, workbenchAssemblies } from '../persistence.browser.ts';
import { PLAIN_BUTTON, PRIMARY_BUTTON, TEXT_INPUT, useVersionFile, useVersionListing } from './shared.tsx';
import { InputsPanel, useVersionInputs } from './InputsPanel.tsx';
import { DevicePane } from '../devices/DevicePane.tsx';
import { versionPackageHref } from '../repro/repro.browser.ts';
import { releaseReview } from './readiness.ts';
import { VersionsPanel } from './VersionsPanel.tsx';
import { frozenDrawings, revisionSidecar } from './frozen-drawing.ts';

type Step = ApprovalStep | 'release';

type Mode =
  | { kind: 'idle' }
  | { kind: 'unlock'; reason: string }
  | { kind: 'branch' }
  | { kind: 'approval'; step: ApprovalStep; comment: string }
  // approvals off: release it, with an optional comment (and, semver, what it raises)
  | { kind: 'release'; comment: string; bump: ReleaseBump }
  // the release boundary named unresolved items: acknowledge them, or step back
  | { kind: 'acknowledge'; step: Step; comment: string; bump?: ReleaseBump; items: string[] };

const BUMP_OPTIONS = [
  { value: 'major', label: 'Major' },
  { value: 'minor', label: 'Minor' },
  { value: 'patch', label: 'Patch' },
];

export function VersionView(props: {
  id: string;
  rev: number;
  view: EditorView;
  onViewChange: (view: EditorView) => void;
}): JSX.Element {
  const { id, rev } = props;
  const studio = useStudio();
  const details = useIntegrationDetails();
  const modules = useModules();
  // the modules' panels and exporters, over the revision's own design and frozen definitions (read-only while it is locked)
  const navigate = useNavigate();
  const openModuleRoute = useCallback((module: string, path: string): void => { void navigate({ to: '/m/$module/$', params: { module, _splat: path } }); }, [navigate]);
  const extensions = useMemo(() => editorExtensions(modules, openModuleRoute), [modules, openModuleRoute]);
  // the Device view of this revision: its own layout and frozen definitions, exports made from it
  const devicePane = useCallback((c: Parameters<typeof DevicePane>[0]) => <DevicePane {...c} rev={rev} />, [rev]);
  const onDocumentReport = useCallback((report: DocumentReport): void => {
    if (report.kind === 'success') toast.success(report.message, report.detail === undefined ? {} : { description: report.detail });
    else toast.error(report.message, report.detail === undefined ? {} : { description: report.detail });
  }, []);
  const chrome = useEditorChrome();
  const queryClient = useQueryClient();
  const { listing, refresh } = useVersionListing(id);
  // what people call this version: its label (`revisionLabels`), else its number
  const revName = listing?.revisions.find((r) => r.rev === rev)?.label ?? `Rev ${rev}`;
  const { file, error } = useVersionFile(id, rev);
  // who may take an approval step (the server refuses the rest): an approver role; not the submitter unless the hub allows it
  const me = studio.me;
  const roles = listing?.working.approverRoles ?? ['owner'];
  const rejectBlocked = me?.role !== undefined && !(roles as string[]).includes(me.role) ? `Only ${roles.join(' or ')} can approve or reject a release` : undefined;
  const approveBlocked = file?.approval?.state === 'submitted' && me !== undefined && file.approval.by === me.name && !(listing?.working.selfApproval ?? me.source === 'local')
    ? 'You submitted it, so someone else approves it (Settings › Release approvals can allow self-approval)'
    : undefined;
  const [mode, setMode] = useState<Mode>({ kind: 'idle' });
  const [edited, setEdited] = useState<CableDesign>();
  const [busy, setBusy] = useState(false);
  const [artReady, setArtReady] = useState<string>();
  const [planning, setPlanning] = useState(false);
  const [inputsOpen, setInputsOpen] = useState(false);
  const [changesOpen, setChangesOpen] = useState(false);
  const checks = useVersionInputs(id, rev);
  const inputs = checks.isError ? undefined : checks.data;

  const db = useMemo(() => (file === undefined ? undefined : versionDb(file.definitions, studio.db)), [file, studio.db]);
  // the designs the revision places (pinned to their saved versions), fetched by the editor
  const assemblies = useMemo(() => workbenchAssemblies(), []);
  const documentFacts = useMemo(() => documentFactsFor(), []);
  // its drawing details as saved with it (a version saved before they were frozen reads today's)
  const frozen = file?.drawing;
  const criteria = file?.testCriteria ?? file?.release?.archive?.testCriteria ?? file?.approval?.archive?.testCriteria;
  const drawings = useMemo(() => frozenDrawings(studio.drawings, frozen, rev, criteria), [frozen, studio.drawings, rev, criteria]);
  const locked = file?.unlocked === undefined;
  const editorKey = file === undefined ? '' : `${id}@${rev}#${file.history.length}`;

  useEffect(() => setEdited(undefined), [editorKey]);
  const [art, setArt] = useState<VersionArt>();
  useEffect(() => {
    if (file === undefined) return;
    let live = true;
    // the revision's own copied artwork; today's tree only for parts it does not cover
    void Promise.all([loadVersionArt(id, file), studio.loadDepictionsFor(file.design)]).then(([own]) => {
      if (!live) return;
      setArt(own);
      setArtReady(editorKey);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per loaded version
  }, [editorKey]);

  const depictions = useMemo(
    () => (art === undefined ? studio.depictions : versionDepictionSource(art.own, art.covered, studio.depictions)),
    [art, studio.depictions],
  );

  const release = useMemo<DocumentRelease>(
    () => ({
      revisions: (listing?.revisions ?? []).map((r) => r.rev),
      rows: (listing?.revisions ?? []).map(revisionRow),
      ...approvalsOf(listing),
      showing: { kind: 'rev', rev },
      load: async (other) => {
        const out = await getVersion(id, other);
        if (!out.ok) return undefined;
        const [otherArt, drawing] = await Promise.all([loadVersionArt(id, out.value), revisionSidecar(out.value)]);
        return {
          design: out.value.design,
          drawing,
          // the designs it places, pinned to their own saved versions
          db: await withAssemblyLibrary(versionDb(out.value.definitions, studio.db), out.value.design),
          depictions: versionDepictionSource(otherArt.own, otherArt.covered, studio.depictions),
        };
      },
    }),
    [listing, rev, id, studio.db, studio.depictions],
  );

  const after = useCallback(async (): Promise<void> => {
    await refresh();
    await queryClient.invalidateQueries({ queryKey: ['studio', 'version', id, rev] });
  }, [refresh, queryClient, id, rev]);

  /** someone changed the revision since it was shown: nothing was done; reload it and say so */
  async function reloadedStale(out: { ok: boolean; issues?: { code: string }[] }): Promise<boolean> {
    if (out.ok || !(out.issues ?? []).some((issue) => issue.code === 'stale-write' || issue.code === 'if-match-required')) return false;
    toast.error(`${revName} changed since you opened it`, { description: 'Nothing was changed. It has been reloaded: look at it again.' });
    await after();
    return true;
  }

  async function onUnlock(reason: string): Promise<void> {
    setBusy(true);
    const out = await unlockVersion(id, rev, reason, file?.versionTag);
    setBusy(false);
    if (await reloadedStale(out)) return;
    if (!out.ok) {
      // released, or pinned by a released parent: named by the server
      toast.error(out.message, { description: out.hint });
      return;
    }
    setMode({ kind: 'idle' });
    toast.warning(`${revName} unlocked`, { description: 'Edits are recorded in its history. Save & lock when done.' });
    await after();
  }

  async function onSaveLock(): Promise<void> {
    setBusy(true);
    const out = edited === undefined ? await lockVersion(id, rev, file?.versionTag) : await editVersion(id, rev, edited, file?.versionTag);
    setBusy(false);
    if (await reloadedStale(out)) return;
    if (!out.ok) {
      toast.error(`${revName} not saved`, { description: out.issues?.[0]?.message ?? out.hint ?? out.message });
      return;
    }
    toast.success(edited === undefined ? `${revName} locked` : `${revName} saved and locked`);
    await after();
  }

  async function onApproval(step: ApprovalStep, comment: string, acknowledge = false): Promise<void> {
    setBusy(true);
    // the content tag of the revision on screen: approving one that changed since answers 409
    const out = await approvalStep(id, rev, step, comment, file?.versionTag, acknowledge);
    setBusy(false);
    const stale = !out.ok && (out.issues ?? []).some((issue) => issue.code === 'stale-write' || issue.code === 'if-match-required');
    if (stale) {
      toast.error(`${revName} changed since you opened it`, { description: 'Nothing was recorded. It has been reloaded: look at it again before you approve.' });
      await after();
      return;
    }
    if (!out.ok && out.status === 409 && !acknowledge && (out.issues?.length ?? 0) > 0) {
      setMode({ kind: 'acknowledge', step, comment, items: (out.issues ?? []).map((issue) => issue.message) });
      return;
    }
    if (!out.ok) {
      toast.error(`${revName}: not ${step === 'submit' ? 'submitted' : step === 'approve' ? 'approved' : 'rejected'}`, { description: out.hint ?? out.message });
      return;
    }
    setMode({ kind: 'idle' });
    toast.success(step === 'submit' ? `${revName} submitted for approval` : step === 'approve' ? `${revName} approved` : `${revName} rejected`);
    await after();
  }

  async function onRelease(step: 'release' | 'target', comment = '', bump?: ReleaseBump, acknowledge = false): Promise<void> {
    setBusy(true);
    const out = await releaseStep(id, rev, step, { ...(comment.trim() === '' ? {} : { comment }), ...(bump === undefined ? {} : { bump }), ...(acknowledge ? { acknowledge: true } : {}) }, file?.versionTag);
    setBusy(false);
    if (await reloadedStale(out)) return;
    if (!out.ok && out.status === 409 && step === 'release' && !acknowledge && (out.issues?.length ?? 0) > 0) {
      setMode({ kind: 'acknowledge', step: 'release', comment, ...(bump === undefined ? {} : { bump }), items: (out.issues ?? []).map((issue) => issue.message) });
      return;
    }
    if (!out.ok) {
      toast.error(out.message, { description: out.hint });
      return;
    }
    setMode({ kind: 'idle' });
    toast.success(step === 'release' ? `Released as ${out.value.version.label ?? `Rev ${rev}`}` : `Marked as ${out.value.version.label ?? 'a working target'}`);
    await after();
  }

  async function onBranch(): Promise<void> {
    setBusy(true);
    const out = await branchVersion(id, rev);
    setBusy(false);
    setMode({ kind: 'idle' });
    if (!out.ok) {
      toast.error('Working copy not replaced', { description: out.issues?.[0]?.message ?? out.hint ?? out.message });
      return;
    }
    studio.reloadCable(out.value.design);
    await refresh();
    toast.success(`Working copy is now based on ${revName}`, {
      ...(out.value.keptDraft === undefined ? {} : { description: `The previous working copy is kept as draft #${out.value.keptDraft}.` }),
    });
    await navigate({ to: cableRoute.id, params: { id }, search: (prev: CableSearch) => ({ view: prev.view }) });
  }

  const toWorking = (): void =>
    void navigate({ to: cableRoute.id, params: { id }, search: (prev: CableSearch) => ({ view: prev.view }) });

  if (error !== undefined) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-sm text-dim">
        <span>{error}</span>
        <button type="button" className={PLAIN_BUTTON} onClick={toWorking}>
          <IconArrowLeft size={13} /> Working copy
        </button>
      </div>
    );
  }
  if (file === undefined || db === undefined || artReady !== editorKey) {
    return <div className="flex h-full items-center justify-center text-sm text-faint">Loading {revName}…</div>;
  }

  const dirtyStudio = studio.dirtyIds.includes(id);
  const artChanged = file.artworkChanged ?? [];
  const summary = listing?.revisions.find((r) => r.rev === rev);
  const released = summary?.released === true;
  const review = releaseReview(file, listing, inputs);
  const archive = file.release?.archive ?? file.approval?.archive;
  const order = file.release?.changeOrder;
  const semver = listing?.working.labelScheme === 'semver';
  // release and working targets are recorded on versions saved since they existed; older ones keep their meaning
  const recordable = file.format === DESIGN_VERSION_FORMAT && !released && listing !== undefined;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        data-testid="version-banner"
        className={`flex min-h-9 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b px-3 py-1 text-xs ${
          locked ? 'border-line bg-accent-soft' : 'border-warn bg-raised'
        }`}
      >
        {locked ? <IconLock size={14} className="shrink-0 text-accent" /> : <IconLockOpen size={14} className="shrink-0 text-warn" />}
        <span className="shrink-0 font-mono text-xs font-semibold" title={`Saved version ${rev}`} data-testid="version-label">{summary?.label ?? `Rev ${rev}`}</span>
        {released && (listing?.working.approvals !== true || order !== undefined || file.approval?.state !== 'approved') ? (
          <span className="shrink-0 rounded-sm bg-accent-soft px-1.5 text-2xs font-semibold text-ok" title={file.release === undefined ? 'Saved before release was a recorded step: it counts as released' : `Released by ${authorLabel(file.release.by, details)} ${shortTime(file.release.at)}${file.release.comment === undefined ? '' : `: ${file.release.comment}`}`} data-testid="released-badge">
            released{order === undefined ? null : <> · <Link to="/changes/$number" params={{ number: order }} className="underline">{order}</Link></>}
          </span>
        ) : null}
        {locked ? (
          <span className="flex min-w-0 flex-1 items-center gap-1.5 text-dim">
            <span className="shrink-0">{shortTime(file.savedAt)}</span>
            <span className="shrink-0">· {authorLabel(file.savedBy, details)}</span>
            <span className="min-w-0 truncate text-ink" title={file.note}>
              · {file.note}
            </span>
            {listing?.working.approvals !== true || (released && (order !== undefined || file.approval?.state !== 'approved')) ? null : (
              <span
                data-testid="approval-badge"
                className={`shrink-0 rounded-sm px-1.5 text-2xs font-semibold ${file.approval?.state === 'approved' ? 'bg-accent-soft text-ok' : file.approval?.state === 'rejected' ? 'text-err' : 'text-warn'}`}
                title={file.approval === undefined ? 'Not submitted for approval' : `${file.approval.state} by ${authorLabel(file.approval.by, details)}: ${file.approval.comment}`}
              >
                {file.approval === undefined ? 'draft' : file.approval.state === 'approved' ? `approved by ${authorLabel(file.approval.by, details)}` : file.approval.state}
              </span>
            )}
          </span>
        ) : (
          <span className="min-w-0 flex-1 truncate text-warn" title={file.unlocked?.reason}>
            Unlocked by {authorLabel(file.unlocked?.by ?? '', details)}: {file.unlocked?.reason}
          </span>
        )}
        {artChanged.length === 0 ? null : (
          <span
            className="flex shrink-0 items-center gap-1 text-2xs text-warn"
            title={`The Library's artwork changed since ${revName} was saved: ${artChanged.join(', ')} — this revision draws its own saved copy`}
          >
            <IconPhotoExclamation size={13} /> artwork changed since
          </span>
        )}
        <button
          type="button"
          className="flex shrink-0 items-center gap-1 rounded-sm border-0 bg-transparent px-1 text-2xs text-dim hover:text-ink"
          onClick={() => setInputsOpen(true)}
          title="What this version used: library records, boards, stock and placed designs, with what changed since"
          data-testid="version-inputs-button"
        >
          <IconListDetails size={13} /> Inputs
          {released ? null : <span className="text-dim">· {checks.isPending ? 'Checking…' : review.label}</span>}
          {inputs === undefined || inputs.stale === 0 ? null : (
            <span className="rounded-sm bg-raised px-1 font-semibold text-warn" data-testid="version-stale-count">
              {inputs.stale} changed since
            </span>
          )}
          {inputs === undefined || inputs.findings.length === 0 ? null : (
            <span className="text-faint">· {inputs.findings.length} finding{inputs.findings.length === 1 ? '' : 's'}</span>
          )}
        </button>
        {locked ? <Button size="xs" variant="ghost" onClick={() => setPlanning(true)}>Plan build</Button> : null}
        {planning ? <BuildPanel design={id} readOnly={me?.role === 'viewer'} planRev={rev} dirty={dirtyStudio} dismiss={() => setPlanning(false)} /> : null}
        <a
          href={versionPackageHref(id, rev)}
          download
          className="flex shrink-0 items-center gap-1 px-1 text-2xs text-dim no-underline hover:text-ink"
          title={archive === undefined
            ? released ? 'Regenerate documents for this older release. No issued ZIP was recorded.' : 'Download this version, inputs, documents and tool outputs for offline verification'
            : `Download the exact package issued at release. SHA-256 ${archive.sha256}. ${archive.missing} unavailable entries listed in manifest.json.`}
          data-testid="version-package"
        >
          <IconFileZip size={13} /> {archive !== undefined ? 'Issued ZIP' : released ? 'Regenerated ZIP' : 'Package'}
          {archive !== undefined && archive.missing > 0 ? <span className="text-warn">{archive.missing} missing</span> : null}
        </a>
        {art === undefined || art.missing.length === 0 ? null : (
          <span
            className="flex shrink-0 items-center gap-1 text-2xs text-err"
            title={`The saved artwork of ${art.missing.join(', ')} could not be read back — those parts draw today's artwork`}
          >
            <IconPhotoExclamation size={13} /> saved artwork missing
          </span>
        )}

        {mode.kind === 'unlock' ? (
          <form
            className="flex w-full min-w-0 items-center gap-1.5 sm:w-auto sm:min-w-[320px]"
            onSubmit={(event) => {
              event.preventDefault();
              void onUnlock(mode.reason);
            }}
          >
            <input
              autoFocus
              aria-label="Why unlock"
              value={mode.reason}
              onChange={(event) => setMode({ kind: 'unlock', reason: event.target.value })}
              placeholder="Why does a saved revision have to change?"
              className={TEXT_INPUT}
            />
            <button type="button" className={PLAIN_BUTTON} onClick={() => setMode({ kind: 'idle' })}>
              Cancel
            </button>
            <button
              type="submit"
              className={PRIMARY_BUTTON}
              disabled={busy || mode.reason.trim() === ''}
              title="The reason is kept in the version's history"
            >
              Unlock
            </button>
          </form>
        ) : mode.kind === 'release' ? (
          <form
            className="flex w-full min-w-0 items-center gap-1.5 sm:w-auto sm:min-w-[320px]"
            data-testid="release-form"
            onSubmit={(event) => {
              event.preventDefault();
              void onRelease('release', mode.comment, semver ? mode.bump : undefined);
            }}
          >
            {semver ? <Select aria-label="Release raises" value={mode.bump} options={BUMP_OPTIONS} onValueChange={(value) => setMode({ ...mode, bump: value as ReleaseBump })} /> : null}
            <input
              autoFocus
              aria-label="Release comment"
              value={mode.comment}
              onChange={(event) => setMode({ ...mode, comment: event.target.value })}
              placeholder="Comment (optional)"
              className={TEXT_INPUT}
            />
            <button type="button" className={PLAIN_BUTTON} onClick={() => setMode({ kind: 'idle' })}>
              Cancel
            </button>
            <button type="submit" className={PRIMARY_BUTTON} disabled={busy} title="A released revision never changes; a change is a new version">
              Release
            </button>
          </form>
        ) : mode.kind === 'approval' ? (
          <form
            className="flex w-full min-w-0 items-center gap-1.5 sm:w-auto sm:min-w-[320px]"
            onSubmit={(event) => {
              event.preventDefault();
              void onApproval(mode.step, mode.comment);
            }}
          >
            <input
              autoFocus
              aria-label={`Comment to ${mode.step}`}
              value={mode.comment}
              onChange={(event) => setMode({ kind: 'approval', step: mode.step, comment: event.target.value })}
              placeholder={mode.step === 'submit' ? 'What should the reviewer look at?' : 'Why? It is printed with the approval.'}
              className={TEXT_INPUT}
            />
            <button type="button" className={PLAIN_BUTTON} onClick={() => setMode({ kind: 'idle' })}>
              Cancel
            </button>
            <button type="submit" className={PRIMARY_BUTTON} disabled={busy || mode.comment.trim() === ''}>
              {mode.step === 'submit' ? 'Submit' : mode.step === 'approve' ? 'Approve' : 'Reject'}
            </button>
          </form>
        ) : mode.kind === 'acknowledge' ? (
          <span className="flex w-full min-w-0 flex-wrap items-center gap-1.5 sm:w-auto" data-testid="release-acknowledge">
            <span className="min-w-0 truncate text-xs text-warn" title={mode.items.join('\n')}>
              {mode.items.length} unresolved: {mode.items[0]}{mode.items.length > 1 ? ` (+${mode.items.length - 1})` : ''}
            </span>
            <button type="button" className={PLAIN_BUTTON} onClick={() => setMode({ kind: 'idle' })}>
              Cancel
            </button>
            <button
              type="button"
              className={PRIMARY_BUTTON}
              disabled={busy}
              onClick={() => void (mode.step === 'release' ? onRelease('release', mode.comment, mode.bump, true) : onApproval(mode.step, mode.comment, true))}
              title="Release it as it is; the acknowledgement is kept with the release"
            >
              Acknowledge and {mode.step === 'submit' ? 'submit' : mode.step === 'approve' ? 'approve' : 'release'}
            </button>
          </span>
        ) : mode.kind === 'branch' ? (
          <span className="flex w-full flex-wrap items-center gap-1.5 sm:w-auto">
            <span className="text-xs">Replace the working copy with {revName}?</span>
            <button type="button" className={PLAIN_BUTTON} onClick={() => setMode({ kind: 'idle' })}>
              Cancel
            </button>
            <button type="button" className={PRIMARY_BUTTON} disabled={busy} onClick={() => void onBranch()} title="The current working copy is kept as a draft you can restore">
              Replace
            </button>
          </span>
        ) : locked ? (
          <span className="flex shrink-0 items-center gap-1.5">
            <button type="button" className={PLAIN_BUTTON} onClick={toWorking} title="Back to the working copy">
              <IconArrowLeft size={13} /> <span className="max-sm:hidden">Working</span>
            </button>
            <button
              type="button"
              className={PLAIN_BUTTON}
              disabled={dirtyStudio}
              onClick={() => setMode({ kind: 'branch' })}
              title={dirtyStudio ? 'The working copy has unsaved edits — save or revert them first' : `New version from ${revName}: it becomes the working copy`}
            >
              <IconGitBranch size={13} /> <span className="max-sm:hidden">New version from this</span>
            </button>
            {review.order && !released ? <button type="button" className={PLAIN_BUTTON} onClick={() => setChangesOpen(true)}>Change orders</button> : null}
            {released || review.order || listing?.working.approvals !== true ? null : file.approval?.state === 'submitted' ? (
              <>
                <button type="button" className={PLAIN_BUTTON} disabled={approveBlocked !== undefined || rejectBlocked !== undefined} onClick={() => setMode({ kind: 'approval', step: 'approve', comment: '' })} title={approveBlocked ?? rejectBlocked ?? 'Approve this revision as the release'}>
                  Approve…
                </button>
                <button type="button" className={PLAIN_BUTTON} disabled={rejectBlocked !== undefined} onClick={() => setMode({ kind: 'approval', step: 'reject', comment: '' })} title={rejectBlocked ?? 'Reject this revision'}>
                  Reject…
                </button>
              </>
            ) : file.approval?.state === 'approved' || released ? null : (
              <button type="button" className={PLAIN_BUTTON} onClick={() => setMode({ kind: 'approval', step: 'submit', comment: '' })} title="Ask for release approval">
                Submit for approval…
              </button>
            )}
            {!recordable || review.order || listing?.working.approvals === true ? null : (
              <button type="button" className={PLAIN_BUTTON} data-testid="release-button" onClick={() => setMode({ kind: 'release', comment: '', bump: 'minor' })} title="Release this revision: it gets the next release label and never changes again">
                Release…
              </button>
            )}
            {!recordable || file.target !== undefined ? null : (
              <button type="button" className={PLAIN_BUTTON} data-testid="target-button" disabled={busy} onClick={() => void onRelease('target', '', semver ? 'minor' : undefined)} title="Mark as the next working target of the coming release (PT1, PT2 …), e.g. what a sample batch was built from">
                Mark target
              </button>
            )}
            {released ? null : (
              <button type="button" className={PLAIN_BUTTON} onClick={() => setMode({ kind: 'unlock', reason: '' })} title="Unlock to correct this unreleased revision — needs a reason">
                <IconLockOpen size={13} /> <span className="max-sm:hidden">Unlock…</span>
              </button>
            )}
          </span>
        ) : (
          <span className="flex shrink-0 items-center gap-1.5">
            {edited === undefined ? <span className="text-2xs text-faint">no edits</span> : <span className="text-2xs text-warn">edited</span>}
            <button type="button" className={PRIMARY_BUTTON} disabled={busy} onClick={() => void onSaveLock()} title={edited === undefined ? 'Lock again without changes' : 'Save the edit to this revision and lock it again'}>
              <IconLock size={13} /> {edited === undefined ? 'Lock' : 'Save & lock'}
            </button>
          </span>
        )}
      </div>
      {changesOpen ? <VersionsPanel id={id} open onOpenChange={setChangesOpen} section="changes" /> : null}
      <InputsPanel error={checks.isError} retry={() => void checks.refetch()} review={review.lines} open={inputsOpen} onClose={() => setInputsOpen(false)} design={id} rev={rev} inputs={inputs} />
      <div className="min-h-0 flex-1">
        <CableEditor
          key={editorKey}
          ref={chrome.setHandle}
          chrome="host"
          onChromeStateChange={chrome.setState}
          design={file.design}
          db={db}
          readOnly={locked}
          depictionSource={depictions}
          drawings={drawings}
          {...(studio.partNumbers === undefined ? {} : { partNumbers: studio.partNumbers })}
          documentFacts={documentFacts}
          layout={studio.layout}
          release={release}
          assemblies={assemblies}
          {...(extensions === undefined ? {} : { extensions })}
          onDocumentReport={onDocumentReport}
          devicePane={devicePane}
          view={props.view}
          onViewChange={props.onViewChange}
          onStatusChange={studio.setEditorStatus}
          onDesignChange={(next) => {
            if (!locked) setEdited(next);
          }}
        />
      </div>
    </div>
  );
}
