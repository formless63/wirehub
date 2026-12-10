/**
 * The landing figure of a crimp housing on the bench build sheet (`fixtures/crimp-harness.ts`):
 * the callouts number the cavities in cavity order, each row's leaders leave the face on that
 * row's own side so none crosses another, and the caption says which side the face is seen from.
 * A solder-cup connector keeps the soldering order and the caption it had.
 */

import { loadDb, loadDesign } from '@wirehub/catalog';
import type { CableDesign, Db } from '@wirehub/model';
import { describe, expect, it } from 'vitest';

import { deriveBench, registerDrawingArt, renderBuildSheet, type FaceArt } from '../src/index.ts';
import { crimpHarness } from './fixtures/crimp-harness.ts';
import { SYNTHETIC_2X3_FACE } from './fixtures/crimp-housing-face.ts';

const { db, design } = crimpHarness();

/** the sheet with a traced face registered for the 2 x 3 housing */
function withFace(face: FaceArt): string {
  const off = registerDrawingArt({ faces: { 'synthetic-crimp-2x3': face } });
  try {
    return renderBuildSheet(design, db, { depictions: false });
  } finally {
    off();
  }
}

/** the harness with j1 a housing of `ways` cavities, each of its landings moved to the cavity `to` names */
function rehoused(ways: number, to: (pin: string) => string): { db: Db; design: CableDesign } {
  const like = db.connectors.find((c) => c.id === 'synthetic-crimp-2x3')!;
  const id = `synthetic-crimp-${ways}`;
  const pins = Array.from({ length: ways }, (_, i) => ({ ...like.pins[0]!, id: String(i + 1) }));
  const moved = structuredClone(design);
  moved.instances.connectors.find((c) => c.id === 'j1')!.def = id;
  for (const joint of moved.joints) if (joint.b.instance === 'j1') joint.b.terminal = to(joint.b.terminal);
  return { db: { ...db, connectors: [...db.connectors, { ...like, id, label: `Synthetic crimp housing, ${ways}-way`, pins }] }, design: moved };
}

/** one connector's landing figure, by a word of its label */
function landingFigure(html: string, label: string): string {
  const figure = [...html.matchAll(/<svg[^>]*class="cs-svg cs-bench-fig"[^>]*aria-label="([^"]*): landings".*?<\/svg>/gs)].find((m) => m[1]!.includes(label));
  if (figure === undefined) throw new Error(`no landing figure for ${label}`);
  return figure[0];
}

interface Point {
  x: number;
  y: number;
}
type Segment = [Point, Point];

/** each landing's leader as its straight segments, by callout number */
function leaders(figure: string): Map<number, Segment[]> {
  const out = new Map<number, Segment[]>();
  for (const m of figure.matchAll(/<g class="bf-landing" data-n="(\d+)"[^>]*>.*?<path d="([^"]*)"/gs)) {
    const points = [...m[2]!.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((p) => ({ x: Number(p[1]), y: Number(p[2]) }));
    out.set(Number(m[1]), points.slice(1).map((p, i): Segment => [points[i]!, p]));
  }
  return out;
}

/** whether two segments touch or cross */
function meet([a, b]: Segment, [c, d]: Segment): boolean {
  const turn = (p: Point, q: Point, r: Point): number => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  const within = (p: Point, q: Point, r: Point): boolean => Math.min(p.x, q.x) <= r.x && r.x <= Math.max(p.x, q.x) && Math.min(p.y, q.y) <= r.y && r.y <= Math.max(p.y, q.y);
  const [t1, t2, t3, t4] = [turn(a, b, c), turn(a, b, d), turn(c, d, a), turn(c, d, b)];
  if (t1 !== t2 && t3 !== t4) return true;
  return (t1 === 0 && within(a, b, c)) || (t2 === 0 && within(a, b, d)) || (t3 === 0 && within(c, d, a)) || (t4 === 0 && within(c, d, b));
}

/** the pairs of callouts whose leaders touch or cross */
function crossings(figure: string): [number, number][] {
  const all = [...leaders(figure)];
  const out: [number, number][] = [];
  all.forEach(([n, mine], i) => {
    for (const [m, theirs] of all.slice(i + 1)) if (mine.some((s) => theirs.some((t) => meet(s, t)))) out.push([n, m]);
  });
  return out;
}

/** the cavities of a face as boxes in the figure's own units, from the face group's transform */
function cavities(figure: string, face: FaceArt): { id: string; x1: number; x2: number; y1: number; y2: number }[] {
  const at = /<g class="bf-face" transform="translate\((-?[\d.]+) (-?[\d.]+)\) scale\((-?[\d.]+)\)"/.exec(figure)!;
  const [ox, oy, k] = [Number(at[1]), Number(at[2]), Number(at[3])];
  return face.pins.map((pin) => ({ id: pin.id, x1: ox + (pin.x - pin.w / 2) * k, x2: ox + (pin.x + pin.w / 2) * k, y1: oy + (pin.y - pin.h / 2) * k, y2: oy + (pin.y + pin.h / 2) * k }));
}

describe('callout numbers on a crimp housing', () => {
  const bench = deriveBench(design, db);
  const housing = (instance: string) => bench.ends.flatMap((end) => end.terminations).find((t) => t.instance === instance)!;

  it('number the cavities in cavity order, whichever run each wire comes from', () => {
    // j1 takes the main run on 1, 3, 5, 6 and the sensor pair on 2 and 4
    const landings = [...housing('j1').landings].sort((x, y) => x.n - y.n);
    expect(landings.map((l) => l.target.terminal)).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(landings.map((l) => l.segment)).toEqual(['w1', 'w2', 'w1', 'w2', 'w1', 'w1']);
    expect(landings.map((l) => l.n - landings[0]!.n)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('keep to cavity order past cavity 9', () => {
    const { db: wide, design: moved } = rehoused(12, (pin) => (pin === '2' ? '10' : pin));
    const landings = [...deriveBench(moved, wide).ends.flatMap((end) => end.terminations).find((t) => t.instance === 'j1')!.landings].sort((x, y) => x.n - y.n);
    expect(landings.map((l) => l.target.terminal)).toEqual(['1', '3', '4', '5', '6', '10']);
  });

  it('leave a soldered connector in its soldering order, run by run', () => {
    const cups: Db = { ...db, connectors: db.connectors.map((c) => (c.id === 'synthetic-crimp-2x3' ? { ...c, construction: 'solder-cup' as const } : c)) };
    const landings = [...deriveBench(design, cups).ends.flatMap((end) => end.terminations).find((t) => t.instance === 'j1')!.landings].sort((x, y) => x.n - y.n);
    // the bundle's four by colour rank, then the pair's two: the order the sheet had
    expect(landings.map((l) => l.target.terminal)).toEqual(['1', '6', '5', '3', '4', '2']);
  });
});

describe('leaders on a two-row crimp housing', () => {
  const figure = landingFigure(withFace(SYNTHETIC_2X3_FACE), '2 x 3');

  it('leads every landed cavity, numbered as its cavity', () => {
    expect([...leaders(figure).keys()].sort((x, y) => x - y)).toEqual([1, 2, 3, 4, 5, 6]);
    for (const [n, segments] of leaders(figure)) {
      const box = cavities(figure, SYNTHETIC_2X3_FACE).find((c) => c.id === String(n))!;
      const start = segments[0]![0];
      expect(start.x).toBeGreaterThan(box.x1);
      expect(start.x).toBeLessThan(box.x2);
      expect(start.y).toBeGreaterThan(box.y1);
      expect(start.y).toBeLessThan(box.y2);
    }
  });

  it('sends the upper row over the face and the lower row under it', () => {
    const lanes = new Map([...leaders(figure)].map(([n, segments]) => [n, segments[segments.length - 1]![0].y]));
    const boxes = cavities(figure, SYNTHETIC_2X3_FACE);
    const top = Math.min(...boxes.map((c) => c.y1));
    const bottom = Math.max(...boxes.map((c) => c.y2));
    for (const n of [1, 2, 3]) expect(lanes.get(n)).toBeLessThan(top);
    for (const n of [4, 5, 6]) expect(lanes.get(n)).toBeGreaterThan(bottom);
  });

  it('crosses no leader with another', () => {
    expect(crossings(figure)).toEqual([]);
  });

  it('runs no leader over another cavity', () => {
    const boxes = cavities(figure, SYNTHETIC_2X3_FACE);
    const over: string[] = [];
    for (const [n, segments] of leaders(figure)) {
      for (const box of boxes.filter((c) => c.id !== String(n))) {
        const edges: Segment[] = [
          [{ x: box.x1, y: box.y1 }, { x: box.x2, y: box.y1 }],
          [{ x: box.x2, y: box.y1 }, { x: box.x2, y: box.y2 }],
          [{ x: box.x2, y: box.y2 }, { x: box.x1, y: box.y2 }],
          [{ x: box.x1, y: box.y2 }, { x: box.x1, y: box.y1 }],
        ];
        if (segments.some((s) => edges.some((e) => meet(s, e)))) over.push(`${n} over ${box.id}`);
      }
    }
    expect(over).toEqual([]);
  });

  it('crosses none on the plain numbered grid either, in one row or two', () => {
    const plain = renderBuildSheet(design, db, { depictions: false });
    expect(crossings(landingFigure(plain, '2 x 3'))).toEqual([]);
    expect(crossings(landingFigure(plain, '2 x 2'))).toEqual([]);
    // sixteen cavities, the grid sets ten over six: 9 and 10 land in the upper row, 11 to 14 in the lower
    const { db: wide, design: moved } = rehoused(16, (pin) => String(Number(pin) + 8));
    const figure16 = landingFigure(renderBuildSheet(moved, wide, { depictions: false }), '16-way');
    expect([...leaders(figure16).keys()]).toHaveLength(6);
    expect(crossings(figure16)).toEqual([]);
  });

  it('is the same figure every time', () => {
    expect(landingFigure(withFace(SYNTHETIC_2X3_FACE), '2 x 3')).toBe(figure);
  });
});

describe('the landing figure caption', () => {
  it("is the face's own subtitle when its art sets one", () => {
    expect(landingFigure(withFace(SYNTHETIC_2X3_FACE), '2 x 3')).toContain('>Wire Side</text>');
    expect(landingFigure(withFace({ ...SYNTHETIC_2X3_FACE, subtitle: 'Rear, latch up' }), '2 x 3')).toContain('>Rear, latch up</text>');
  });

  it('is the wire side for a crimp housing whose face sets none', () => {
    const { subtitle: _subtitle, ...bare } = SYNTHETIC_2X3_FACE;
    expect(landingFigure(withFace(bare), '2 x 3')).toContain('>Wire side</text>');
    const plain = renderBuildSheet(design, db, { depictions: false });
    expect(landingFigure(plain, '2 x 3')).toContain('>Wire side</text>');
    expect(plain).not.toContain('>Solder side</text>');
  });

  it('stays the solder side for a solder-cup connector', () => {
    const soldered = renderBuildSheet(loadDesign('de9-crossover'), loadDb(), { depictions: false });
    expect(soldered).toContain('>Solder side</text>');
    expect(soldered).not.toContain('>Wire side</text>');
  });
});
