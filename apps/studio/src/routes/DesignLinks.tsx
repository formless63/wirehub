import { Link } from '@tanstack/react-router';
import { Button, Popover } from '@wirehub/editor-react';
import type { LineupRow } from '@wirehub/model';
import type { JSX } from 'react';
import { versionPackageHref } from '../repro/repro.browser.ts';

interface Target {
  id: string;
  rev?: number;
  label?: string;
  lineup?: Pick<LineupRow, 'product' | 'variant' | 'variantLabel' | 'lengthMm'>;
}

/** A numbered target is always the saved copy. Never use "latest" for a planning link. */
export function DesignLinks({ id, rev, label, lineup }: Target): JSX.Element {
  const name = rev === undefined ? 'Working copy' : label || `Rev ${rev}`;
  const link = 'rounded px-1 py-1 text-accent hover:bg-hover hover:underline';
  return (
    <div className="grid grid-cols-2 gap-x-2 text-xs">
      <strong className="col-span-2 px-1 text-dim">{lineup ? 'Design · ' : ''}{name}</strong>
      <Link className={link} to="/cables/$id" params={{ id }} search={{ view: 'documents', ...(rev === undefined ? {} : { rev: String(rev) }) }}>Documents</Link>
      {rev !== undefined && <a className={link} href={versionPackageHref(id, rev)} download title="Issued ZIP if archived, otherwise regenerated">Package</a>}
      <Link className={link} to="/inventory" search={{ tab: 'units', design: id, ...(rev === undefined ? {} : { rev }) }}>
        {lineup ? 'Design tests' : rev === undefined ? 'All units' : 'Test results'}
      </Link>
      {lineup && <strong className="col-span-2 mt-1 max-w-64 border-t border-line px-1 pt-1 text-dim">
        {lineup.variantLabel || 'Variant'}{lineup.lengthMm === undefined ? '' : ` · ${lineup.lengthMm} mm`}
      </strong>}
      <Link className={link} to="/cables/$id" params={{ id }} search={{
        view: 'build', planRev: rev ?? 'working', planQty: 1,
        ...(lineup && { planProduct: lineup.product, planVariant: lineup.variant }),
      }}>Plan build</Link>
      {lineup && <Link className={link} to="/inventory" search={{
        tab: 'units', design: id, product: lineup.product, variant: lineup.variant, ...(rev === undefined ? {} : { rev }),
      }}>Variant units</Link>}
      <div className="col-span-2 mt-1 border-t border-line" />
      <Link className={link} to="/cables/$id" params={{ id }} search={{ view: 'build' }}>Working copy</Link>
      <Link className={link} to="/cables/$id" params={{ id }} search={{ view: 'structure' }}>Structure</Link>
      <Link className={link} to="/cables/$id" params={{ id }} search={{ view: 'build', panel: 'versions' }}>Compare versions</Link>
      <Link className={link} to="/cables/$id" params={{ id }} search={{ view: 'build', panel: 'changes' }}>History</Link>
    </div>
  );
}

export function DesignMenu({ name, ...target }: Target & { name: string }): JSX.Element {
  return <Popover align="start" aria-label={`Actions for ${name}`} trigger={<Button size="xs" aria-label={`Open actions for ${name}`}>Open…</Button>}>
    <DesignLinks {...target} />
  </Popover>;
}
