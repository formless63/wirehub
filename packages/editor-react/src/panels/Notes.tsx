/**
 * Design-level notes: the build-level annotations a
 * design carries (`design.notes` — drain policy, why a pin is left open). A
 * note that names a terminal (`w1:core-brown.center@b`) also silences that
 * terminal's floating-end warning (`noteReferencesTerminal`), which is why
 * the Issues tab can add one in a click.
 *
 * Each note commits on blur, one undo step per edit, through the store's
 * `set-notes` action; joint notes are edited in the Connection tab.
 */

import { IconPlus, IconTrash } from '@tabler/icons-react';
import { useEffect, useState, type JSX } from 'react';

import { DESIGN_KIND_LABELS, DESIGN_KINDS, LIFECYCLE_LABELS, designKind, humanizeNote, lifecycleOf, withLifecycle, withWireLabels, type DesignKind, type Sourcing } from '@wirehub/model';

import { classes, useEditorApi } from '../context.ts';
import { SourcingFields, withSourcing } from './SourcingFields.tsx';
import { ProcessesFields } from './ProcessesFields.tsx';
import { Choice } from './fields.tsx';
import { LifecycleMenu } from '../ui/LifecycleChip.tsx';
import type { EditorState } from '../store.ts';

/** The note the Issues tab's one-click fix adds for a floating end. */
export function floatingEndNote(where: string): string {
  return `${where}: left unconnected at this end on purpose.`;
}

export function NotesPanel({ state }: { state: EditorState }): JSX.Element {
  const { dispatch, owner } = useEditorApi();
  const notes = state.design.notes ?? [];
  // drafts, so typing does not commit (and validate) per keystroke
  const [drafts, setDrafts] = useState<string[]>(notes);
  const [adding, setAdding] = useState(false);
  // a note reads with names; the stored text (its terminal references for the checks) shows while it is edited
  const [editing, setEditing] = useState<number | undefined>(undefined);
  const [tagText, setTagText] = useState((state.design.tags ?? []).join(', '));
  useEffect(() => setTagText((state.design.tags ?? []).join(', ')), [state.design.tags]);
  const [labour, setLabour] = useState(state.design.labourMinutes === undefined ? '' : String(state.design.labourMinutes));
  useEffect(() => setLabour(state.design.labourMinutes === undefined ? '' : String(state.design.labourMinutes)), [state.design.labourMinutes]);
  useEffect(() => {
    setDrafts(state.design.notes ?? []);
  }, [state.design.notes]);

  const commit = (next: string[]): void => dispatch({ type: 'set-notes', notes: next });
  const sourcingOfDesign = (): Sourcing => ({
    ...(state.design.route === undefined ? {} : { route: state.design.route }),
    ...(state.design.maker === undefined ? {} : { maker: state.design.maker }),
    ...(state.design.suppliers === undefined ? {} : { suppliers: state.design.suppliers }),
  });
  const [sourcing, setSourcing] = useState<Sourcing>(sourcingOfDesign);
  useEffect(() => setSourcing(sourcingOfDesign()), [state.design.route, state.design.maker, state.design.suppliers]);
  const commitSourcing = (next: Sourcing): void => {
    const was = sourcingOfDesign();
    if (JSON.stringify(withSourcing({}, next)) === JSON.stringify(withSourcing({}, was))) return;
    dispatch({ type: 'apply-design', design: withSourcing(state.design, next), description: next.route === was.route ? 'changed how the design is sourced' : `set the route to ${next.route ?? 'not stated'}` });
  };

  return (
    <div className="cs-panel cs-notes">
      <h2>
        notes <span className="cs-count">{notes.length}</span>
        <button
          type="button"
          className="cs-icon-btn cs-notes-add"
          title="Add a design note"
          aria-label="Add a design note"
          onClick={() => setAdding(true)}
        >
          <IconPlus size={14} />
        </button>
      </h2>
      <div className="cs-scroll">
        {notes.length === 0 && !adding ? <p className="cs-empty">no design notes</p> : null}
        <ol className="cs-notes-list">
          {drafts.map((draft, index) => (
            <li key={index} className="cs-note-row">
              <span className="cs-note-n">{index + 1}</span>
              <textarea
                className="cs-input cs-note-input"
                rows={Math.min(6, Math.max(1, Math.ceil(draft.length / 44)))}
                value={editing === index ? draft : humanizeNote(state.design, state.db, draft)}
                aria-label={`design note ${index + 1}`}
                onFocus={() => setEditing(index)}
                onChange={(event) => {
                  const value = event.target.value;
                  setDrafts((was) => was.map((note, i) => (i === index ? value : note)));
                }}
                onBlur={() => {
                  setEditing(undefined);
                  if (draft !== notes[index]) commit(drafts);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    setDrafts(notes);
                    (event.target as HTMLTextAreaElement).blur();
                  }
                }}
              />
              <button
                type="button"
                className="cs-icon-btn"
                title="Remove this note"
                aria-label={`remove design note ${index + 1}`}
                onClick={() => commit(notes.filter((_, i) => i !== index))}
              >
                <IconTrash size={13} />
              </button>
            </li>
          ))}
          {adding ? (
            <li className={classes('cs-note-row', 'is-new')}>
              <span className="cs-note-n">{notes.length + 1}</span>
              <textarea
                className="cs-input cs-note-input"
                rows={2}
                autoFocus
                placeholder="note…"
                aria-label="new design note"
                onBlur={(event) => {
                  const text = event.target.value.trim();
                  setAdding(false);
                  if (text !== '') commit([...notes, text]);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    (event.target as HTMLTextAreaElement).value = '';
                    (event.target as HTMLTextAreaElement).blur();
                  }
                  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                    (event.target as HTMLTextAreaElement).blur();
                  }
                }}
              />
            </li>
          ) : null}
        </ol>
        <div className="cs-field" title="Where the design stands: Draft, Released, Superseded (still built while stock lasts) or Obsolete. Saved with the design.">
          <span>Lifecycle</span>
          <LifecycleMenu
            lifecycle={lifecycleOf(state.design)}
            owner={owner === true}
            onChange={(next) => dispatch({ type: 'apply-design', design: withLifecycle(state.design, next), description: `marked the design ${LIFECYCLE_LABELS[next]}` })}
          />
        </div>
        <Choice
          label="Kind"
          say="A cable is a finished cable. A sub-assembly (stock cut and stripped to length, one half of a cable) is always finished into a cable and never sold on its own."
          value={designKind(state.design)}
          choices={DESIGN_KINDS.map((k) => ({ value: k, label: DESIGN_KIND_LABELS[k] }))}
          onChange={(next) => {
            if (next === designKind(state.design)) return;
            const { kind: _old, ...rest } = state.design;
            dispatch({ type: 'apply-design', design: next === 'cable' ? rest : { ...rest, kind: next as DesignKind }, description: `marked the design as a ${DESIGN_KIND_LABELS[next as DesignKind].toLowerCase()}` });
          }}
        />
        <Choice
          label="Wire labels"
          say="The marker generated for each end of each wire run (W1-A, W1-B) on the build sheet, the formboard and the label exports. Off leaves them out of this design; label text written for an end or a core still prints. Hub setting follows Settings, Documents."
          value={state.design.wireLabels ?? ''}
          choices={[{ value: '', label: 'Hub setting' }, { value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]}
          onChange={(next) => {
            const mode = next === 'on' || next === 'off' ? next : undefined;
            if (mode === state.design.wireLabels) return;
            dispatch({ type: 'apply-design', design: withWireLabels(state.design, mode), description: mode === undefined ? 'left the wire labels to the hub setting' : `turned the wire labels ${mode}` });
          }}
        />
        <label className="cs-field" title="Free tags (comma-separated) the hub's validation rules can select designs by, such as mil-spec or export.">
          <span>Design tags</span>
          <input
            className="cs-input"
            aria-label="design tags"
            placeholder="mil-spec, export"
            value={tagText}
            onChange={(event) => setTagText(event.target.value)}
            onBlur={() => dispatch({ type: 'set-tags', tags: tagText.split(',') })}
          />
        </label>
        <label className="cs-field" title="Hand labour to build one design, in minutes. The BOM prices it at the hub's labour rate (engineering settings).">
          <span>Build labour (min)</span>
          <input
            className="cs-input cs-mono"
            inputMode="decimal"
            aria-label="build labour minutes"
            value={labour}
            onChange={(event) => setLabour(event.target.value)}
            onBlur={() => {
              const text = labour.trim();
              const minutes = text === '' ? undefined : Number(text);
              if (minutes !== undefined && !(Number.isFinite(minutes) && minutes >= 0)) {
                setLabour(state.design.labourMinutes === undefined ? '' : String(state.design.labourMinutes));
                return;
              }
              dispatch({ type: 'set-labour', minutes });
            }}
          />
        </label>
        <ProcessesFields state={state} />
        {/* how the design is sourced: the route commits at once, the names when focus leaves the block */}
        <div
          className="cs-sourcing"
          onBlur={(event) => {
            if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
            commitSourcing(sourcing);
          }}
        >
          <SourcingFields
            value={sourcing}
            onChange={(next) => {
              setSourcing(next);
              if (next.route !== sourcing.route) commitSourcing(next);
            }}
          />
        </div>
      </div>
    </div>
  );
}
