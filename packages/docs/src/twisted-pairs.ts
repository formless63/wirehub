/**
 * The twisted pairs of a stock, for the documents that mark them when asked to
 * (`DrawingMeta.twistedPairs`, the hub's `TitleBlockText.twistedPairs`; `twistedPairsShown`).
 *
 * A pair is a `twisted-pair` group of the stock's structure with exactly two insulated
 * conductors (`stockShape`). Nothing here is authored: a stock says which of its cores are
 * twisted together, and a document only chooses whether to say so.
 */

import { inScope, resolveElementPath, stockShape, type SegmentInstance, type WireDefinition } from '@wirehub/model';

export interface StockPair {
  /** the pair group's element path, `pair-1` */
  group: string;
  /** the group's own label ("Pair 1"), where the stock gives one */
  label?: string;
  /** the two conductors' element paths, in structure order */
  conductors: [string, string];
  /** each conductor as the sheets name it: its colour with a capital, else its label, else its path */
  names: [string, string];
}

function titleCase(value: string): string {
  return value.length === 0 ? value : `${value[0]?.toUpperCase()}${value.slice(1)}`;
}

/** The stock's twisted pairs that a segment carries whole (both conductors inside its `scope`), in structure order. */
export function stockPairs(wire: WireDefinition, segment?: Pick<SegmentInstance, 'scope'>): StockPair[] {
  const out: StockPair[] = [];
  for (const conductors of stockShape(wire).pairs) {
    if (!conductors.every((path) => inScope(segment, path))) continue;
    const group = conductors[0].slice(0, conductors[0].lastIndexOf('.'));
    const groupElement = resolveElementPath(wire.structure, group);
    const name = (path: string): string => {
      const element = resolveElementPath(wire.structure, path);
      const colour = element?.kind === 'conductor' ? element.color : undefined;
      return colour === undefined || colour === '' ? (element?.label ?? path) : titleCase(colour);
    };
    out.push({
      group,
      ...(groupElement?.label === undefined ? {} : { label: groupElement.label }),
      conductors,
      names: [name(conductors[0]), name(conductors[1])],
    });
  }
  return out;
}

/** One line naming a stock's pairs for the builder: `Twisted pairs: White and Blue (Pair 1); White and Orange (Pair 2).` Empty without pairs. */
export function pairsNote(pairs: readonly StockPair[]): string {
  if (pairs.length === 0) return '';
  const words = pairs.map((pair) => `${pair.names[0]} and ${pair.names[1]}${pair.label === undefined ? '' : ` (${pair.label})`}`);
  return `${pairs.length === 1 ? 'Twisted pair' : 'Twisted pairs'}: ${words.join('; ')}.`;
}
