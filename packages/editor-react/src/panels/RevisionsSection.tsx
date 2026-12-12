/**
 * A library record's revisions (`docs/revisions.md`): what it is now against its saved revisions,
 * each revision with its note, number and where it is used (the design versions built with it),
 * the revisions an outside source supplies, Compare, and Save a revision — optionally under the
 * numbering scheme's next variant number. Saving keeps the record's drawn art and the content
 * address of its 3D model with the revision, so it can be compared later.
 */

import { authorLabel, useIntegrationDetails } from '../integration-details.ts';
import { sourceLabel } from './source-label.ts';
import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react';

import type { ArtworkAdapter } from '../artwork.ts';
import { sourceRevisionModels } from '../asset-coverage.ts';
import { Badge, Button, Section } from '../ui/index.ts';
import type { ModelLinkView, ModelsAdapter } from '../models.ts';
import { compareSideId, type RevisionStep, type RevisionSummary, type RevisionsAdapter, type RevisionsView, type SaveRevisionInput } from '../revisions.ts';
import { ModelPanel, pick2d } from './ModelPanel.tsx';

const day = (iso: string | undefined): string => (iso === undefined ? '' : iso.slice(0, 10));

const STEP_LABEL: Record<RevisionStep, string> = { release: 'Release', target: 'Mark target', submit: 'Submit', approve: 'Approve', reject: 'Reject' };
const STATE_BADGE = { released: { tone: 'ok', text: 'released' }, superseded: { tone: 'neutral', text: 'superseded' }, target: { tone: 'info', text: 'target' } } as const;

/** The release steps a revision offers now, the design versions' rules (`revisionStepProblem`, `revisionApprovalProblem`). */
function stepsOf(r: RevisionSummary, view: RevisionsView): RevisionStep[] {
  if (r.released) return [];
  const newer = view.revisions.filter((o) => o.rev > r.rev);
  if (newer.some((o) => o.released)) return [];
  const state = r.approval?.state;
  if (view.approvals === true) return state === 'submitted' ? ['approve', 'reject'] : ['submit'];
  return [...(r.target === undefined && !newer.some((o) => o.target !== undefined) ? (['target'] as const) : []), 'release'];
}

export function RevisionsSection(props: {
  kind: string;
  id: string;
  revisions: RevisionsAdapter;
  artwork?: ArtworkAdapter;
  models?: ModelsAdapter;
  readOnly?: boolean;
  /** open the compare view on two sides (`<kind>/<id>` or `<kind>/<id>@<rev>`) */
  onCompare?: (a: string, b?: string) => void;
  /** the record changed (a new variant number) */
  onChanged?: () => void;
  /** the record page's Revisions tab: always open, no fold */
  inline?: boolean;
  /** told every time the list is (re)read or a revision is saved */
  onView?: (view: RevisionsView) => void;
}): JSX.Element | null {
  const { kind, id } = props;
  const details = useIntegrationDetails();
  const [view, setView] = useState<RevisionsView | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  // the save found nothing changed: offer to save the same state again on purpose
  const [unchanged, setUnchanged] = useState(false);
  const [saving, setSaving] = useState<{ note: string; label: string; renumber: boolean; next?: string } | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [stepping, setStepping] = useState<{ rev: number; step: RevisionStep; comment: string } | undefined>(undefined);
  const [numberPending, setNumberPending] = useState(false);
  const suggestionRequest = useRef(0);
  const [sourceModels, setSourceModels] = useState<{ revision: string; link: ModelLinkView }[]>([]);
  const [sourceModelError, setSourceModelError] = useState<string>();
  const [selectedSource, setSelectedSource] = useState<ModelLinkView>();
  // the source-model check has answered (or there is none to make): a read-only record decides whether to show anything only then
  const [sourceChecked, setSourceChecked] = useState(false);

  useEffect(() => {
    setSourceModels([]);
    setSelectedSource(undefined);
    setSourceModelError(undefined);
    setSourceChecked(props.models === undefined);
    if (props.models === undefined || view === undefined) return;
    let live = true;
    void props.models.list().then((result) => {
      if (!live) return;
      if (result.ok) setSourceModels(sourceRevisionModels(result.value.links, id, view.current.partNumber));
      else setSourceModelError(result.message);
      setSourceChecked(true);
    }, () => { if (live) { setSourceModelError('Source revision models could not be checked.'); setSourceChecked(true); } });
    return () => { live = false; };
  }, [props.models, id, view]);

  const onView = props.onView;
  useEffect(() => {
    if (view !== undefined) onView?.(view);
  }, [view, onView]);

  const reload = useCallback(async (): Promise<void> => {
    const out = await props.revisions.list(kind, id);
    if (out.ok) {
      setView(out.value);
      setError(undefined);
    } else setError(out.message);
  }, [props.revisions, kind, id]);

  useEffect(() => {
    setView(undefined);
    setSaving(undefined);
    setNumberPending(false);
    suggestionRequest.current += 1;
    void reload();
    return () => { suggestionRequest.current += 1; };
  }, [reload]);

  const save = async (force = false): Promise<void> => {
    if (saving === undefined || busy || numberPending) return;
    setBusy(true);
    setUnchanged(false);
    const input: SaveRevisionInput = { note: saving.note, ...(saving.label.trim() === '' ? {} : { label: saving.label }), ...(saving.renumber ? { renumber: true } : {}), ...(force ? { force: true } : {}) };
    // keep the drawn art and the model as they are now
    if (props.artwork !== undefined) {
      const detail = await props.artwork.detail(id);
      const pick = detail.ok ? pick2d(detail.value.views) : undefined;
      if (pick !== undefined && pick.kind === 'vector') {
        const art = await props.artwork.artwork(id, pick.view);
        if (art.ok && art.value.source !== undefined) input.art = { view: pick.view, svg: art.value.source };
      }
    }
    if (props.models !== undefined) {
      const link = await props.models.get(kind, id);
      if (link.ok && link.value !== null && link.value.parametric === undefined) input.model = { asset: link.value.asset }; // a parametric model has no stored bytes to pin
    }
    const out = await props.revisions.save(kind, id, input);
    setBusy(false);
    if (!out.ok) {
      const same = out.issues?.some((i) => i.code === 'revision-unchanged') === true;
      setUnchanged(same);
      setError(same ? out.message : `${out.message}${out.hint === undefined ? '' : ` ${out.hint}`}`);
      return;
    }
    setView(out.value);
    setSaving(undefined);
    setError(undefined);
    if (saving.renumber) props.onChanged?.();
  };

  const runStep = async (r: RevisionSummary, step: RevisionStep, comment: string): Promise<void> => {
    if (props.revisions.step === undefined || busy) return;
    setBusy(true);
    const out = await props.revisions.step(kind, id, r.rev, step, comment.trim() === '' ? {} : { comment: comment.trim() }, r.tag);
    setBusy(false);
    if (!out.ok) {
      setError(`${out.message}${out.hint === undefined ? '' : ` ${out.hint}`}`);
      return;
    }
    setView(out.value);
    setStepping(undefined);
    setError(undefined);
  };
  /** a target is marked at once; the rest ask for a comment (required with approvals, optional for a release) */
  const startStep = (r: RevisionSummary, step: RevisionStep): void => {
    if (step === 'target') void runStep(r, step, '');
    else setStepping({ rev: r.rev, step, comment: '' });
  };

  const cancelSave = (): void => {
    suggestionRequest.current += 1;
    setNumberPending(false);
    setSaving(undefined);
  };
  const startSave = (): void => {
    suggestionRequest.current += 1;
    setNumberPending(false);
    setError(undefined);
    setSaving({ note: '', label: '', renumber: false });
  };
  const toggleRenumber = async (on: boolean): Promise<void> => {
    if (saving === undefined) return;
    const request = ++suggestionRequest.current;
    setNumberPending(on);
    setError(undefined);
    setSaving((current) => current === undefined ? undefined : { ...current, renumber: on, next: undefined });
    if (!on) return;
    try {
      const out = await props.revisions.nextNumber(kind, id);
      if (suggestionRequest.current !== request) return;
      setNumberPending(false);
      if (!out.ok) {
        setError(out.message);
        setSaving((current) => current === undefined ? undefined : { ...current, renumber: false });
        return;
      }
      setSaving((current) => current === undefined ? undefined : { ...current, renumber: true, next: out.value.suggestion.pn });
    } catch {
      if (suggestionRequest.current !== request) return;
      setNumberPending(false);
      setError('The next variant number could not be checked. Try again.');
      setSaving((current) => current === undefined ? undefined : { ...current, renumber: false });
    }
  };

  // a record the viewer cannot change, with no revisions of any kind (saved, supplied by a source, source models): nothing to show or offer
  // (while that is not known yet it shows nothing either, so it never flashes up and goes again)
  if (props.readOnly && error === undefined && sourceModelError === undefined && (
    view === undefined || !sourceChecked
    || (view.revisions.length === 0 && view.external.length === 0 && view.whereUsed.unrecorded.length === 0 && sourceModels.length === 0)
  )) return null;
  const usesOf = (rev: number) => view?.whereUsed.byRev[rev] ?? [];
  const now = compareSideId({ kind, id });
  return (
    <Section id="revisions" title="Revisions" testId="revisions" className="cs-revisions" defaultOpen={false} forceOpen={props.inline === true || saving !== undefined}
      summary={view === undefined ? undefined : (
        <span data-testid="revisions-now">
          {view.revisions.length === 0 ? '' : `${view.revisions.length} · `}
          {view.current.rev !== undefined
            ? `As it is now: ${view.current.label ?? 'saved'}.`
            : view.current.changedSince !== undefined
              ? `Changed since ${view.current.changedSinceLabel ?? 'the last revision'}.`
              : ''}
        </span>
      )}
      actions={props.readOnly || saving !== undefined || view === undefined ? undefined : (
        <Button size="xs" onClick={startSave}>Save a revision…</Button>
      )}>
      {error === undefined ? null : (
        <p className="cs-err" role="alert">
          {error}
          {unchanged ? <> <button type="button" className="cs-quiet" disabled={busy} onClick={() => void save(true)}>Save anyway</button></> : null}
        </p>
      )}
      {view === undefined ? null : (
        <>
          <ol className="cs-revision-list" reversed>
            {[...view.revisions].reverse().map((r) => (
              <li key={r.rev} data-rev={r.rev}>
                <b data-mono="true">{r.label}</b>
                {r.state === 'saved' ? null : <> <Badge tone={STATE_BADGE[r.state].tone}>{STATE_BADGE[r.state].text}</Badge></>}
                {r.approval?.state === 'submitted' && !r.released ? <> <Badge tone="warn">awaiting approval</Badge></> : null}
                {' '}— {r.note === '' ? <em>no note</em> : r.note}
                <span className="cs-small">
                  {' '}
                  · {day(r.savedAt)}
                  {r.savedBy === undefined ? '' : ` · ${authorLabel(r.savedBy, details)}`}
                  {r.partNumber === undefined ? '' : ` · ${r.partNumber}`}
                  {r.hasArt ? ' · art' : ''}
                  {r.model === undefined ? '' : ' · 3D'}
                </span>
                {usesOf(r.rev).length === 0 ? null : (
                  <div className="cs-small">
                    Used by:{' '}
                    {usesOf(r.rev)
                      .map((u) => `${u.label}${u.version === undefined ? ' (working copy)' : ` rev ${u.version}${u.released ? ', released' : ''}`}`)
                      .join('; ')}
                  </div>
                )}
                {props.onCompare === undefined ? null : (
                  <button type="button" className="cs-quiet" onClick={() => props.onCompare?.(compareSideId({ kind, id, rev: r.rev }), now)}>
                    Compare with now
                  </button>
                )}
                {props.readOnly || props.revisions.step === undefined || stepping?.rev === r.rev ? null : stepsOf(r, view).map((step) => (
                  <button key={step} type="button" className="cs-quiet" disabled={busy || (step === 'approve' || step === 'reject' ? r.blocked?.[step] !== undefined : false)} title={step === 'approve' || step === 'reject' ? r.blocked?.[step] : undefined} data-testid={`revision-${step}`} onClick={() => startStep(r, step)}>
                    {STEP_LABEL[step]}{step === 'target' ? '' : '…'}
                  </button>
                ))}
                {stepping?.rev !== r.rev ? null : (
                  <div className="cs-revision-save" data-testid="revision-step">
                    <label className="cs-field is-wide">
                      <span>{stepping.step === 'release' ? 'Comment (optional)' : 'Comment'}</span>
                      <textarea className="cs-textarea" rows={2} aria-label="Release comment" disabled={busy} value={stepping.comment} onChange={(e) => setStepping({ ...stepping, comment: e.target.value })} />
                    </label>
                    <div className="cs-modal-actions">
                      <button type="button" className="cs-quiet" disabled={busy} onClick={() => setStepping(undefined)}>Cancel</button>
                      <button type="button" className="cs-primary" disabled={busy || (stepping.step !== 'release' && stepping.comment.trim() === '')} onClick={() => void runStep(r, stepping.step, stepping.comment)}>
                        {STEP_LABEL[stepping.step]}
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ol>
          {view.whereUsed.unrecorded.length === 0 ? null : (
            <p className="cs-small" data-testid="revisions-unrecorded">
              Using a state no revision recorded: {view.whereUsed.unrecorded.map((u) => `${u.label}${u.version === undefined ? '' : ` rev ${u.version}`}`).join('; ')}
            </p>
          )}
          {sourceModelError === undefined ? null : <p className="cs-small" role="status">{sourceModelError}</p>}
          {sourceModels.length === 0 ? null : (
            <section className="cs-source-models" aria-label="Source model revisions">
              <h4>Source model revisions <span className="cs-count">{sourceModels.length}</span></h4>
              <p className="cs-small">These are recorded source assets. They do not establish historical definitions, where-used history or released cable designs.</p>
              <ul>
                {sourceModels.map(({ revision, link }) => <li key={revision}>
                  <span>{revision}{link.built === false ? ' · awaiting build' : ''}</span>
                  <Button variant="secondary" size="sm" onClick={() => setSelectedSource(link)}>View 3D · {revision}</Button>
                </li>)}
              </ul>
              {selectedSource === undefined || props.models === undefined ? null : <>
                <Button variant="ghost" size="sm" onClick={() => setSelectedSource(undefined)}>Close source model</Button>
                <SourceModelPreview kind={kind} link={selectedSource} models={props.models} label={`${view.label} · source ${selectedSource.record.split('/').at(-1)}`} />
              </>}
            </section>
          )}
          {view.external.length === 0 ? null : <p className="cs-small">Source observations below are supplied references, separate from saved definition revisions.</p>}
          {view.external.map((source) => (
            <div key={`${source.module}/${source.source}`} className="cs-small" data-source={`${source.module}/${source.source}`}>
              <b>{source.label}</b>
              {source.error === undefined ? null : <span className="cs-err"> — could not be read: {source.error}</span>}
              <ul>
                {source.revisions.map((r) => (
                  <li key={r.rev}>
                    <b>{r.label ?? r.rev}</b>
                    {r.label === undefined || r.label === r.rev ? '' : ` · ${r.rev}`}
                    {r.partNumber === undefined ? '' : ` · ${r.partNumber}`}
                    {r.savedAt === undefined ? null : <span className="cs-small"> · {day(r.savedAt)}</span>}
                    {r.note === undefined || r.note === '' ? null : <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{r.note}</p>}
                    <details>
                      <summary>Reference</summary>
                      <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{sourceLabel(r.src, details)}</p>
                    </details>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {props.readOnly || saving === undefined ? null : (
            <div className="cs-revision-save">
              <label className="cs-field is-wide">
                <span>Note</span>
                <textarea className="cs-textarea" rows={2} aria-label="Revision note" disabled={busy} value={saving.note} onChange={(e) => setSaving({ ...saving, note: e.target.value })} />
              </label>
              <label className="cs-field">
                <span>Source label (optional)</span>
                <input className="cs-input" aria-label="Revision name" title="An outside system's name for it (a vendor's or a CAD revision); it is shown instead of the hub's label" disabled={busy} value={saving.label} placeholder="Rev B" onChange={(e) => setSaving({ ...saving, label: e.target.value })} />
              </label>
              <label className="cs-small">
                <input type="checkbox" disabled={busy} checked={saving.renumber} onChange={(e) => void toggleRenumber(e.target.checked)} /> give it the next variant number
                {saving.renumber && saving.next !== undefined ? ` (${saving.next})` : ''}
              </label>
              {numberPending ? <p role="status">Checking the next variant number…</p> : null}
              <div className="cs-modal-actions">
                <button type="button" className="cs-quiet" disabled={busy} onClick={cancelSave}>
                  Cancel
                </button>
                <button type="button" className="cs-primary" disabled={busy || numberPending} onClick={() => void save()}>
                  {busy ? 'Saving revision…' : 'Save revision'}
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </Section>
  );
}

/** A read-only link to actual source bytes; never synthesizes a historical definition. */
function SourceModelPreview({ kind, link, models, label }: { kind: string; link: ModelLinkView; models: ModelsAdapter; label: string }): JSX.Element {
  const sourceModels = useMemo<ModelsAdapter>(() => ({
    get: async () => ({ ok: true, value: link }),
    list: () => models.list(),
    fetchModel: (asset) => models.fetchModel(asset),
    attach: async () => ({ ok: false, message: 'Source model views are read-only.' }),
    upload: async () => ({ ok: false, message: 'Source model views are read-only.' }),
    detach: async () => ({ ok: false, message: 'Source model views are read-only.' }),
  }), [models, link]);
  return <ModelPanel key={link.record} kind={kind} id={link.record} label={label} models={sourceModels} readOnly initialOpen />;
}
