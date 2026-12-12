/**
 * The workspace header's release chip: which revision
 * the open cable is at — `Rev 2`, `Rev 2 •` (unreleased changes), `unreleased`
 * (never saved), or `Rev 1 🔒` while an old revision is open — and the one door
 * to the design's versions and its change history (`VersionsPanel`).
 */

import { IconLock, IconLockOpen } from '@tabler/icons-react';
import { useState, type JSX } from 'react';

import { useVersionListing } from './shared.tsx';
import { VersionsPanel } from './VersionsPanel.tsx';

export function ReleaseChip(props: { id: string; rev: string | undefined }): JSX.Element {
  const { listing } = useVersionListing(props.id);
  const [open, setOpen] = useState(false);
  const working = listing?.working;
  const viewing = props.rev === undefined ? undefined : listing?.revisions.find((r) => String(r.rev) === props.rev);
  // what people call a saved version: its label (`revisionLabels`), else its number
  const named = (rev: number | string | undefined): string => listing?.revisions.find((r) => String(r.rev) === String(rev))?.label ?? `Rev ${String(rev)}`;

  let label: string;
  let title: string;
  let tone: 'plain' | 'warn' | 'accent';
  if (props.rev !== undefined) {
    label = named(props.rev);
    title = viewing?.locked === false ? `${label} is unlocked for an edit` : `Viewing saved ${label} (locked) — versions and changes`;
    tone = viewing?.locked === false ? 'warn' : 'accent';
  } else if (working === undefined) {
    label = 'Rev …';
    title = 'Versions and changes';
    tone = 'plain';
  } else if (working.latestRev === undefined) {
    label = 'unreleased';
    title = 'Never saved as a version — Save a version, then release it. Versions and changes';
    tone = 'warn';
  } else {
    label = named(working.basedOnRev);
    title = working.unreleased
      ? `Working copy — changes since ${label}. Versions and changes…`
      : `Working copy = ${label} (latest saved: ${named(working.latestRev)}). Versions and changes…`;
    tone = 'plain';
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={title}
        aria-label={title}
        data-testid="release-chip"
        className={`flex h-[18px] shrink-0 items-center gap-1 rounded-sm border px-1 font-mono text-2xs leading-none ${
          tone === 'warn' ? 'border-warn text-warn' : tone === 'accent' ? 'border-accent text-accent' : 'border-line2 text-dim hover:text-ink'
        }`}
      >
        {props.rev === undefined ? null : viewing?.locked === false ? <IconLockOpen size={11} /> : <IconLock size={11} />}
        <span className="max-sm:hidden">{label}</span>
        <span className="hidden max-sm:inline">{label.replace(/^Rev /, 'R').replace('unreleased', 'unrel.')}</span>
        {props.rev === undefined && working?.latestRev !== undefined && working.unreleased ? (
          <span className="h-[5px] w-[5px] rounded-full bg-warn" aria-hidden="true" />
        ) : null}
      </button>
      {open ? <VersionsPanel id={props.id} viewedRev={viewing?.rev} open={open} onOpenChange={setOpen} /> : null}
    </>
  );
}
