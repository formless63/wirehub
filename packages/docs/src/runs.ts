/**
 * Pass-through runs in cut terms: a run out of a breakout that every conductor passes through
 * uncut is no piece of its own — its trunk is cut to the trunk's length plus the longest such run
 * (the jacket stripped back past the mold). The BOM, the cut lists and the BOM sheet's length
 * variants all read the cut through here so they agree.
 */

import { continuousRuns, continuousCutMm, type CableDesign, type Db } from '@wirehub/model';

export interface TrunkRuns {
  /** the run segments cut from this trunk, in design order */
  ids: string[];
  /** the longest run (mm): undefined when there is none, or any run has no length */
  longestMm?: number;
  /** some run has no length: the cut is the trunk plus an unknown run */
  unknown: boolean;
}

/** Every run segment that is part of another segment's cut. */
export function runSegmentIds(design: CableDesign, db: Db): Set<string> {
  return new Set([...continuousRuns(design, db).values()].flatMap(run => run.ids));
}

/** The runs cut from one trunk segment, and the length they add to its cut. */
export function runsOfTrunk(design: CableDesign, db: Db, trunk: string): TrunkRuns {
  return continuousRuns(design, db).get(trunk) ?? { ids: [], unknown: false };
}

/** The cut for a trunk at `mm` (its own length, or one variation's): plus its longest run. */
export function cutWithRuns(mm: number | undefined, runs: TrunkRuns): number | undefined {
  return continuousCutMm(mm, runs);
}
