/**
 * Two-row housings with a traced face: used pins level with each other no
 * longer send the block back to a pin table when every wire can run in at a
 * level of its own and turn onto its pin.
 */

import { describe, expect, it } from 'vitest';

import { layoutSchematic, resolveDepiction, type DiagramBlock, type DiagramPort } from '../src/index.ts';
import { gridFaceSource, gridHarness, type GridFace } from './grid-face-fixtures.ts';

interface Pt {
  x: number;
  y: number;
}

/** A port's wire inside its block: row, fan, level, turn, pin. */
const run = (port: DiagramPort): Pt[] => [port.slot!, ...port.lead!, { x: port.x, y: port.y }];

const segments = (points: readonly Pt[]): [Pt, Pt][] => points.slice(1).map((point, index) => [points[index]!, point]);

const cross = (o: Pt, a: Pt, b: Pt): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

/** Distance from `p` to the segment `a`-`b`. */
function distance(p: Pt, [a, b]: [Pt, Pt]): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Whether two segments touch anywhere: a crossing, a shared end, or one lying on the other. */
function touch(s: [Pt, Pt], t: [Pt, Pt]): boolean {
  const d1 = cross(t[0], t[1], s[0]);
  const d2 = cross(t[0], t[1], s[1]);
  const d3 = cross(s[0], s[1], t[0]);
  const d4 = cross(s[0], s[1], t[1]);
  if (d1 * d2 < 0 && d3 * d4 < 0) return true;
  return [distance(s[0], t), distance(s[1], t), distance(t[0], s), distance(t[1], s)].some((d) => d < 1e-6);
}

/** Every cavity of the face on the page, used or not, read back through the block's own ports and frame. */
function cavities(block: DiagramBlock, face: GridFace): Pt[] {
  const art = block.depiction!;
  const columns = face.ways / 2;
  const out: Pt[] = [];
  for (let n = 1; n <= face.ways; n += 1) {
    // the face is traced wide and drawn turned a quarter clockwise
    const traced = { x: face.marginMm + ((n - 1) % columns) * face.pitchMm, y: face.marginMm + Math.floor((n - 1) / columns) * face.pitchMm };
    out.push({ x: art.rect.x + (art.widthUnits - traced.y) * art.scale, y: art.rect.y + traced.x * art.scale });
  }
  return out;
}

const CASES: { name: string; face: GridFace; used: number[] }[] = [
  { name: 'two rows of three at 3 mm, every cavity used', face: { ways: 6, pitchMm: 3, marginMm: 3 }, used: [1, 2, 3, 4, 5, 6] },
  { name: 'two rows of four at 2.54 mm, every cavity used', face: { ways: 8, pitchMm: 2.54, marginMm: 2.54 }, used: [1, 2, 3, 4, 5, 6, 7, 8] },
  { name: 'two rows of four at 2 mm, some cavities empty', face: { ways: 8, pitchMm: 2, marginMm: 2 }, used: [1, 2, 5, 6, 8] },
];

describe('a two-row housing with a traced face', () => {
  for (const { name, face, used } of CASES) {
    describe(name, () => {
      const { db, design } = gridHarness(face.ways, used);
      const diagram = layoutSchematic(design, db, { depictions: gridFaceSource(face) });
      const blocks = diagram.blocks.filter((block) => block.kind === 'connector');

      it('draws as its face at both ends, with nothing to report', () => {
        expect(blocks.map((block) => block.id)).toEqual(['j1', 'j2']);
        for (const block of blocks) {
          expect(block.depiction?.view).toBe('mating-face');
          expect(block.depiction?.turn).toBe(90);
          expect(block.connectorArt).toBeUndefined();
        }
        expect(diagram.depictions.map((d) => d.status)).toEqual(['drawn', 'drawn']);
        expect(diagram.issues.filter((issue) => issue.code.startsWith('depiction-'))).toEqual([]);
      });

      it('lands every wire on its own cavity, from a row of its own on the cable edge', () => {
        for (const block of blocks) {
          const pads = cavities(block, face);
          expect(block.ports.map((port) => port.terminal).sort()).toEqual(used.map(String).sort());
          for (const port of block.ports) {
            const pad = pads[Number(port.terminal) - 1]!;
            expect(Math.hypot(port.x - pad.x, port.y - pad.y)).toBeLessThan(0.02);
            expect(port.callout).toBeUndefined();
            // the route lands on the row, on the block's cable edge
            expect(port.slot!.x).toBeCloseTo(block.cableSide === 'right' ? block.rect.x + block.rect.w : block.rect.x, 2);
            expect(diagram.anchors[port.key]).toMatchObject({ x: port.slot!.x, y: port.slot!.y });
          }
          const rows = block.ports.map((port) => port.slot!.y).sort((a, b) => a - b);
          for (let index = 1; index < rows.length; index += 1) expect(rows[index]! - rows[index - 1]!).toBeGreaterThanOrEqual(7.49);
        }
      });

      it('runs no wire across another, and none over a cavity that is not its own', () => {
        for (const block of blocks) {
          const pads = cavities(block, face);
          // half a cavity (a quarter of the pitch) at the face's magnification, less the rounding of a drawn point
          const cavityHalf = (face.pitchMm / 4) * block.depiction!.scale - 0.02;
          block.ports.forEach((port, index) => {
            for (const other of block.ports.slice(index + 1)) {
              for (const s of segments(run(port))) {
                for (const t of segments(run(other))) expect(touch(s, t), `${block.id}: ${port.terminal} and ${other.terminal}`).toBe(false);
              }
            }
            pads.forEach((pad, n) => {
              if (String(n + 1) === port.terminal) return;
              for (const s of segments(run(port))) expect(distance(pad, s), `${block.id}: ${port.terminal} past cavity ${n + 1}`).toBeGreaterThan(cavityHalf);
            });
          });
        }
      });

      it('turns each wire onto its cavity squarely, at most once inside the face', () => {
        for (const block of blocks) {
          const art = block.depiction!.rect;
          for (const port of block.ports) {
            const inside = segments(run(port)).filter(([a, b]) => Math.min(a.x, b.x) >= art.x - 0.01 && Math.max(a.x, b.x) <= art.x + art.w + 0.01);
            expect(inside.length).toBeGreaterThanOrEqual(1);
            expect(inside.length).toBeLessThanOrEqual(2);
            for (const [a, b] of inside) expect(Math.abs(a.x - b.x) < 0.011 || Math.abs(a.y - b.y) < 0.011).toBe(true);
          }
        }
      });

      it('lays out the same way twice', () => {
        expect(layoutSchematic(design, db, { depictions: gridFaceSource(face) })).toEqual(diagram);
      });
    });
  }

  it('still falls back when the rows are too close for a wire to pass between them', () => {
    const face = { ways: 6, pitchMm: 1, marginMm: 1 };
    const { db, design } = gridHarness(6, [1, 2, 3, 4, 5, 6]);
    const diagram = layoutSchematic(design, db, { depictions: gridFaceSource(face) });
    expect(diagram.blocks.every((block) => block.depiction === undefined)).toBe(true);
    expect(diagram.depictions.map((d) => d.status)).toEqual(['crowded-anchors', 'crowded-anchors']);
    expect(diagram.issues.filter((issue) => issue.code === 'depiction-crowded-anchors')).toHaveLength(2);
  });

  it('keeps level wires and callouts when no two used cavities share a level', () => {
    const face = { ways: 6, pitchMm: 3, marginMm: 3 };
    // one row only: turned, its three cavities sit one above the other
    const { db, design } = gridHarness(6, [1, 2, 3]);
    const diagram = layoutSchematic(design, db, { depictions: gridFaceSource(face) });
    for (const block of diagram.blocks.filter((item) => item.kind === 'connector')) {
      expect(block.depiction).toBeDefined();
      for (const port of block.ports) {
        expect(port.callout).toBeDefined();
        expect(port.slot).toBeUndefined();
        expect(port.lead).toBeUndefined();
      }
    }
    expect(diagram.depictions.every((d) => d.status === 'drawn' && d.detail === undefined)).toBe(true);
  });

  it('is only attempted when the resolver is told which side the wires come from', () => {
    const source = gridFaceSource({ ways: 6, pitchMm: 3, marginMm: 3 });
    const all = ['1', '2', '3', '4', '5', '6'];
    expect(resolveDepiction(source, 'connector', 'x-grid-6', all).status).toBe('crowded-anchors');
    const right = resolveDepiction(source, 'connector', 'x-grid-6', all, [], 'right');
    expect(right.status).toBe('drawn');
    // the row behind, seen from the right, is the one that jogs
    expect(Object.keys(right.depiction?.channels ?? {}).sort()).toEqual(['4', '5', '6']);
    const left = resolveDepiction(source, 'connector', 'x-grid-6', all, [], 'left');
    expect(Object.keys(left.depiction?.channels ?? {}).sort()).toEqual(['1', '2', '3']);
  });
});
