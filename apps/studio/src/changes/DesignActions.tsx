import { Link } from '@tanstack/react-router';
import { Dialog } from '@wirehub/editor-react';
import { useState, type JSX } from 'react';
import type { ChangeItemView } from '../changes.browser.ts';
import { versionPackageHref } from '../repro/repro.browser.ts';
import { ComparisonDetails } from '../versions/ComparisonDetails.tsx';
import { ShopSheets } from '../versions/InputsPanel.tsx';
import { useVersionFile } from '../versions/shared.tsx';

function SavedComparison({ id, from, to }: { id: string; from: number; to: number }): JSX.Element {
  const left = useVersionFile(id, from);
  const right = useVersionFile(id, to);
  const error = left.error ?? right.error;
  if (error) return <p role="alert" className="text-err">{error}</p>;
  if (!left.file || !right.file) return <p className="text-faint">Loading saved versions…</p>;
  return <ComparisonDetails before={left.file} after={right.file} />;
}

export function DesignActions({ item, deviation }: { item: ChangeItemView; deviation: boolean }): JSX.Element | null {
  const [open, setOpen] = useState(false);
  if (item.missing || !item.record.startsWith('design:')) return null;
  const id = item.record.slice('design:'.length);
  const from = item.fromRev;
  const target = deviation ? from : item.toRev;
  const prior = item.fromLabel ?? `Rev ${from}`;
  const label = (deviation ? item.fromLabel : item.toLabel) ?? `Rev ${target}`;
  const link = 'text-accent underline';
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line py-1 text-xs">
      <span className="font-medium">{item.partNumber || item.label || id}</span>
      {target !== undefined && <>
        <Link className={link} to="/cables/$id" params={{ id }} search={{ view: 'documents', rev: String(target) }}>{label}</Link>
        {from !== undefined && from !== target && <>
          <button type="button" className={link} onClick={() => setOpen(true)}>Compare {prior} → {label}</button>
          {open && <Dialog open onOpenChange={setOpen} title={`${item.label || id} · ${prior} → ${label}`} size="lg">
            <SavedComparison id={id} from={from} to={target} />
          </Dialog>}
        </>}
        <a className={link} href={versionPackageHref(id, target)} download title="Issued ZIP when available. Older and unissued versions regenerate.">Package · {label}</a>
      </>}
      <Link className={link} to="/inventory" search={{ tab: 'units', design: id, ...(from === undefined ? {} : { rev: from }) }}>
        Affected units{from === undefined ? '' : ' · ' + prior}
      </Link>
      {target !== undefined && <ShopSheets design={id} rev={target} />}
    </div>
  );
}
