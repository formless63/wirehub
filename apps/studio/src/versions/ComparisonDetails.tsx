import { useQuery } from '@tanstack/react-query';
import { placedDesignIds } from '@wirehub/model';
import { useMemo, type JSX } from 'react';
import { workbenchAssemblies } from '../persistence.browser.ts';
import { manufacturingChanges, type ComparisonSide } from './manufacturing.ts';
import { DiffList } from './shared.tsx';

export function ComparisonDetails({ before, after }: { before: ComparisonSide; after: ComparisonSide }): JSX.Element {
  const ids = [...new Set([...placedDesignIds(before.design), ...placedDesignIds(after.design)])].sort();
  const pins = useQuery({
    queryKey: ['studio', 'comparison-pins', ids],
    enabled: ids.length > 0,
    retry: false,
    gcTime: 0,
    queryFn: async () => {
      const out = await workbenchAssemblies().load(ids);
      if (!out.ok) throw new Error(out.message);
      return out.value;
    },
  });
  const library = pins.isError ? undefined : pins.data;
  const comparison = useMemo(() => manufacturingChanges(before, after, library), [before, after, library]);
  if (ids.length && pins.isPending) return <div className="text-faint">Checking pinned assemblies…</div>;
  return (
    <div className="space-y-1 text-xs">
      {comparison.caveats.map(line => <div className="text-warn" key={line}>{line}</div>)}
      {comparison.groups.length === 0 ? <div className="text-faint">No changes in compared fields</div> : null}
      {comparison.groups.map(group => (
        <details key={group.name} open={group.name !== 'Design & library' && group.lines.length <= 5}>
          <summary className="cursor-pointer font-medium text-dim">{group.name} · {group.lines.length}</summary>
          <DiffList lines={group.lines} />
        </details>
      ))}
    </div>
  );
}
