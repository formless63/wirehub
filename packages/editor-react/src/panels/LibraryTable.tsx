/**
 * One Library kind as a `DataTable`: PN · Name · the kind's key columns · Used · Status · Flags —
 * sortable headers, filter chips for the facet columns, and a column menu remembered per viewer.
 * Below 640px each row is a card: PN and name first, the rest as a facts line.
 *
 * Everything it computes is `library-table.ts`; this file only wires it to the table.
 * `compact` (a record is open beside it) keeps PN and Name only.
 */

import { useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from 'react';

import { classes } from '../context.ts';
import type { LibraryKind } from '../definitions.ts';
import {
  facetOptions,
  filterRows,
  sortRows,
  type RangeFilter,
  type LibraryColumn,
  type LibraryRow,
  type LibrarySort,
} from '../library-table.ts';
import { Button } from '../ui/Button.tsx';
import { Checkbox } from '../ui/Controls.tsx';
import { DataTable, type DataColumn, type DataSort } from '../ui/DataTable.tsx';
import { FilterChip, RangeChip } from '../ui/FilterChip.tsx';
import { Toolbar } from '../ui/Page.tsx';
import { LifecycleChip } from '../ui/LifecycleChip.tsx';

export interface LibraryTableProps {
  kind: LibraryKind;
  rows: readonly LibraryRow[];
  columns: readonly LibraryColumn[];
  query: string;
  /** A host may link directly to the contents of one installed catalog pack. */
  packFilter?: string;
  onPackFilterChange?: (pack: string | undefined) => void;
  /** a record is open beside the table: PN and Name only */
  compact?: boolean;
  selectedId?: string;
  onSelect: (id: string) => void;
  rowMarker?: (id: string) => ReactNode;
  /** the Compare pick-two mode: a checkbox per row */
  pick?: { ids: readonly string[]; toggle: (id: string) => void };
  /** rows still arriving: skeleton rows instead of the empty note */
  loading?: boolean;
  /** what an empty table says */
  empty: ReactNode;
  /** rows shown / total, reported up for the count */
  onCount?: (shown: number, total: number) => void;
  onSingleMatch?: (id: string | undefined) => void;
  /** the host's own tools at the start of the filter bar (search, New …) */
  lead?: ReactNode;
}

function Cell({ row, column, marker }: { row: LibraryRow; column: LibraryColumn; marker?: ReactNode }): JSX.Element {
  const cell = row.cells[column.id];
  if (column.id === 'flags') {
    return (
      <span className="cs-lt-flags">
        {row.flags.map((flag) => (
          <span key={flag} className={classes('cs-lt-flag', `is-${flag.toLowerCase()}`)} title={flag === 'Pack' && row.pack !== undefined ? `From pack ${row.pack.pack} ${row.pack.version} — read-only; fork to edit` : undefined}>
            {flag}
          </span>
        ))}
      </span>
    );
  }
  if (column.id === 'status' && row.lifecycle !== undefined) {
    return (
      <span className="cs-lt-cell">
        <LifecycleChip lifecycle={row.lifecycle} />
      </span>
    );
  }
  const value = cell?.text ?? '';
  return (
    <span className={classes('cs-lt-cell', row.pn.sharedBody !== undefined && (column.id === 'pn' || column.id === 'name') && 'has-number-context', cell?.faint === true && 'is-faint')} title={cell?.title ?? (value === '' ? undefined : value)}>
      {column.id === 'name' ? marker : null}
      <span className="cs-lt-text" data-testid={column.id === 'pn' ? 'part-number' : undefined}>
        {value === '' ? '—' : value}
      </span>
      {column.id === 'pn' && row.pn.sharedBody !== undefined ? <span className="cs-lt-number-context" title={row.pn.note}>Body PN · {row.pn.sharedBy ?? 2} pinouts</span> : null}
      {column.id === 'name' && row.pn.sharedBody !== undefined ? <span className="cs-lt-number-context">{row.pn.pinout}</span> : null}
      {cell?.warning === undefined ? null : <span className="cs-lt-warn" aria-label="part number pending" title={cell.warning} />}
    </span>
  );
}

export function LibraryTable(props: LibraryTableProps): JSX.Element {
  const { kind, rows, columns, query } = props;
  const [sort, setSort] = useState<LibrarySort | undefined>(undefined);
  const [facets, setFacets] = useState<Record<string, string[]>>({});
  const [ranges, setRanges] = useState<Record<string, RangeFilter>>({});
  const [localPack, setLocalPack] = useState<string | undefined>(undefined);
  const pack = props.onPackFilterChange === undefined ? localPack : props.packFilter;
  const packOptions = useMemo(() => [...new Set([...rows.flatMap((r) => r.pack === undefined ? [] : [r.pack.pack]), ...(pack === undefined ? [] : [pack])])].sort(), [rows, pack]);
  // a new kind: no sort or filter carried over (the table below is keyed by kind, so its columns reset too)
  useEffect(() => {
    setSort(undefined);
    setFacets({});
    setRanges({});
  }, [kind]);

  // an attribute's chip shows while one type that declares it is listed (or while it filters)
  const listedTypes = useMemo(() => {
    const picked = facets['type'] ?? [];
    return new Set(rows.map((r) => r.cells['type']?.text ?? '').filter((t) => t !== '' && (picked.length === 0 || picked.includes(t))));
  }, [rows, facets]);
  const attributeShown = (c: LibraryColumn): boolean =>
    c.types === undefined || (listedTypes.size === 1 && c.types.includes([...listedTypes][0]!)) || (facets[c.id] ?? []).length > 0 || ranges[c.id] !== undefined;
  const facetColumns = columns.filter((c) => c.facet === true && attributeShown(c));
  const rangeColumns = columns.filter((c) => c.range !== undefined && attributeShown(c));
  const shownRows = useMemo(() => sortRows(filterRows(rows, query, facets, ranges).filter((r) => pack === undefined || r.pack?.pack === pack), sort), [rows, query, facets, ranges, sort, pack]);
  const onCount = props.onCount;
  const single = shownRows.length === 1 ? shownRows[0]?.id : undefined;
  useEffect(() => onCount?.(shownRows.length, rows.length), [onCount, shownRows.length, rows.length]);
  const onSingleMatch = props.onSingleMatch;
  useEffect(() => onSingleMatch?.(single), [onSingleMatch, single]);
  const anyFacet = Object.values(facets).some((v) => v.length > 0) || Object.keys(ranges).length > 0;
  // the open record's row stays in view (a deep link, a palette jump, the list narrowing beside a record)
  const rootRef = useRef<HTMLDivElement>(null);
  const selectedId = props.selectedId;
  const hasSelected = selectedId !== undefined && shownRows.some((r) => r.id === selectedId);
  useEffect(() => {
    if (!hasSelected || selectedId === undefined) return;
    const row = rootRef.current?.querySelector<HTMLElement>(`tr[data-id="${CSS.escape(selectedId)}"]`);
    row?.scrollIntoView?.({ block: 'nearest' });
  }, [selectedId, hasSelected, props.compact]);

  const pick = props.pick;
  const marker = props.rowMarker;
  const tableColumns = useMemo((): DataColumn<LibraryRow>[] => {
    const own: DataColumn<LibraryRow>[] = columns.map((column) => ({
      id: column.id,
      header: column.header,
      ...(column.title === undefined ? {} : { title: column.title }),
      ...(props.compact ? {} : { width: column.width }),
      ...(column.fixed === true ? { fixed: true } : {}),
      ...(column.hiddenByDefault === true ? { defaultHidden: true } : {}),
      ...(column.numeric === true ? { numeric: true } : {}),
      ...(column.mono === true ? { mono: true } : {}),
      cell: (row) => <Cell row={row} column={column} marker={marker?.(row.id)} />,
    }));
    if (pick === undefined) return own;
    return [
      {
        id: 'pick',
        header: 'Pick for compare',
        hideHeader: true,
        fixed: true,
        width: 28,
        cell: (row) => <Checkbox aria-label={`compare ${row.label}`} checked={pick.ids.includes(row.id)} onCheckedChange={() => pick.toggle(row.id)} />,
      },
      ...own,
    ];
  }, [columns, pick, marker, props.compact]);

  const dataSort: DataSort | undefined = sort === undefined ? undefined : { id: sort.column, dir: sort.dir };
  const facetChips = facetColumns.map((column) => {
    const options = facetOptions(rows, column.id);
    if (options.length < 2 && (facets[column.id] ?? []).length === 0) return null;
    return (
      <FilterChip
        key={column.id}
        group={{ label: column.header, options, selected: facets[column.id] ?? [], onChange: (next) => setFacets((current) => ({ ...current, [column.id]: next })) }}
      />
    );
  });
  const rangeChips = rangeColumns.map((column) => (
    <RangeChip
      key={column.id}
      label={column.header}
      {...(column.range?.unit === undefined ? {} : { unit: column.range.unit })}
      value={ranges[column.id] ?? {}}
      onChange={(next) =>
        setRanges((current) => {
          const { [column.id]: _old, ...rest } = current;
          return next.min === undefined && next.max === undefined ? rest : { ...rest, [column.id]: next };
        })
      }
    />
  ));

  return (
    <div ref={rootRef} className={classes('cs-lt', props.compact === true && 'is-compact')}>
      {/* beside a record the list keeps one control row: the source filter only while one is set */}
      {props.compact === true && (packOptions.length === 0 || pack === undefined) ? null : (
        <Toolbar label="filters" className="cs-lt-bar">
          {props.compact === true ? null : props.lead}
          {packOptions.length === 0 ? null : <FilterChip
            group={{
              label: 'Source',
              options: packOptions,
              selected: pack === undefined ? [] : [pack],
              onChange: (next) => {
                const picked = next.filter((v) => v !== pack).pop();
                if (props.onPackFilterChange === undefined) setLocalPack(picked);
                else props.onPackFilterChange(picked);
              },
            }}
          />}
          {props.compact === true ? null : facetChips}
          {props.compact === true ? null : rangeChips}
          {anyFacet && props.compact !== true ? (
            <Button variant="ghost" size="xs" onClick={() => { setFacets({}); setRanges({}); }}>
              Reset
            </Button>
          ) : null}
        </Toolbar>
      )}
      <DataTable
        key={kind}
        loading={props.loading === true}
        label={`${kind} table`}
        rows={shownRows}
        columns={tableColumns}
        getRowId={(row) => row.id}
        selectedId={props.selectedId}
        onSelect={(row) => props.onSelect(row.id)}
        sort={dataSort}
        manualSort
        onSortChange={(next) => setSort(next === undefined ? undefined : { column: next.id, dir: next.dir })}
        columnsKey={`library-${kind}`}
        compact={props.compact === true}
        rowAttrs={(row) => ({ 'data-id': row.id })}
        rowClassName={(row) => classes(row.readOnly && 'is-readonly', row.old && 'is-muted')}
        empty={<div className="cs-lt-empty-note">{props.empty}</div>}
        card={(row) => (
          <div className="cs-lt-card">
            <span className="cs-lt-card-head">
              {pick && <Checkbox aria-label={`compare ${row.label}`} checked={pick.ids.includes(row.id)} onCheckedChange={() => pick.toggle(row.id)} />}
              <span className="cs-lt-mono">{row.cells['pn']?.text || '—'}</span>
              <strong>{row.label}</strong>
            </span>
            {row.pn.sharedBody === undefined ? null : <span className="cs-lt-number-context">Body PN · {row.pn.pinout}</span>}
            <span className="cs-lt-card-facts">
              {columns
                .filter((c) => c.fixed !== true && c.id !== 'flags' && (row.cells[c.id]?.text ?? '') !== '')
                .map((c) => row.cells[c.id]?.text)
                .join(' · ')}
            </span>
          </div>
        )}
      />
    </div>
  );
}
