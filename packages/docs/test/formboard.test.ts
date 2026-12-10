/**
 * The formboard drawing: true-length geometry, pegs, tiling with registration
 * marks, and byte-stable goldens on the starter design that has a breakout.
 */

import { describe, expect, it } from 'vitest';
import { listDesignIds, loadDb, loadDesign } from '@wirehub/catalog';
import { attachBreakoutLeg, type CableDesign } from '@wirehub/model';

import {
  BRANCH_STEP_DEG,
  NOMINAL_LENGTH_MM,
  TILE_OVERLAP_MM,
  deriveFormboard,
  formboardHtml,
  formboardLayout,
  formboardPageCount,
  formboardSvg,
  formboardSvgPages,
  parseScale,
  scaleText,
  textWidth,
} from '../src/index.ts';

const db = loadDb();
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const dist = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.hypot(a.x - b.x, a.y - b.y);

describe('the Y splitter (a trunk and two legs)', () => {
  const design = loadDesign('dc-y-splitter');
  const board = deriveFormboard(design, db);

  it('draws every run at its true length', () => {
    expect(board.runs.map((r) => [r.segment, r.lengthMm, r.lengthKnown])).toEqual([
      ['w1', 1500, true],
      ['w2', 300, true],
      ['w3', 300, true],
    ]);
    for (const run of board.runs) expect(dist(run.from, run.to)).toBeCloseTo(run.lengthMm, 1);
  });

  it('fans the legs symmetrically about the trunk axis, and starts the legs where the trunk ends', () => {
    const [trunk, a, b] = board.runs;
    expect(trunk?.angleDeg).toBe(0);
    expect(a?.branchDeg).toBe(-BRANCH_STEP_DEG / 2);
    expect(b?.branchDeg).toBe(BRANCH_STEP_DEG / 2);
    expect(a?.from).toEqual(trunk?.to);
    expect(b?.from).toEqual(trunk?.to);
    expect(a?.parent).toBe('w1');
  });

  it('puts a peg at each free end and one at the breakout, numbered in drawing order', () => {
    expect(board.pegs.map((p) => [p.id, p.kind])).toEqual([
      ['P1', 'end'],
      ['P2', 'breakout'],
      ['P3', 'end'],
      ['P4', 'end'],
    ]);
    const breakout = board.pegs[1]?.at;
    expect(breakout).toEqual(board.runs[0]?.to);
  });

  it('names the connector at each free end and the mold at the breakout', () => {
    expect(board.termini.map((t) => [t.segment, t.end, t.joined.map((j) => j.label)])).toEqual([
      ['w1', 'a', ['J1']],
      ['w2', 'b', ['J2']],
      ['w3', 'b', ['J3']],
    ]);
    expect(board.molds).toHaveLength(1);
    expect(board.molds[0]?.breakout).toBe('bk1');
    expect(board.molds[0]?.label).toMatch(/Y/);
  });

  it('carries the wire-label markers at their offsets, on the runs', () => {
    const labels = board.markers.filter((m) => m.kind === 'label');
    expect(labels.map((m) => `${m.segment}/${m.end}`)).toEqual(['w1/a', 'w1/b', 'w2/a', 'w2/b', 'w3/a', 'w3/b']);
    expect(labels.find((m) => m.segment === 'w2')?.offsetMm).toBe(Math.floor(300 / 4) > 40 ? 40 : Math.floor(300 / 4));
  });

  it('keeps every coordinate on the board, from its top-left corner', () => {
    for (const p of [...board.pegs.map((q) => q.at), ...board.runs.flatMap((r) => [r.from, r.to])]) {
      expect(p.x).toBeGreaterThan(0);
      expect(p.y).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(board.width + 20);
      expect(p.y).toBeLessThan(board.height);
    }
  });

  it('is deterministic', () => {
    expect(JSON.stringify(deriveFormboard(design, db))).toBe(JSON.stringify(board));
    expect(formboardSvgPages(board)).toEqual(formboardSvgPages(deriveFormboard(design, db)));
  });

  it('cuts the trunk to the chosen variation', () => {
    const family = deriveFormboard(design, db, { variation: '-36', drawing: { lengths: [{ suffix: '-36', mm: 900 }] } });
    expect(family.runs[0]?.lengthMm).toBe(900);
    expect(family.runs[1]?.lengthMm).toBe(300);
  });
});

describe('tiling', () => {
  const board = deriveFormboard(loadDesign('dc-y-splitter'), db);

  it('is one tile when the board fits the sheet, and many at 1:1 for a 1.8 m board', () => {
    expect(formboardLayout(board, { scale: 0.1 }).tiles).toBe(1);
    const layout = formboardLayout(board, { scale: 1 });
    expect(layout.cols).toBeGreaterThan(5);
    expect(layout.tiles).toBe(layout.cols * layout.rows);
    expect(formboardPageCount(board, { scale: 1 })).toBe(layout.tiles + 1);
  });

  it('covers the whole board: the last tile reaches past the far edge', () => {
    const layout = formboardLayout(board, { scale: 1, paper: 'letter' });
    expect((layout.cols - 1) * layout.step.x + layout.content.width).toBeGreaterThanOrEqual(board.width + 20);
    expect((layout.rows - 1) * layout.step.y + layout.content.height).toBeGreaterThanOrEqual(board.height + 20);
    // one fewer tile would not
    expect((layout.cols - 2) * layout.step.x + layout.content.width).toBeLessThan(board.width + 20);
  });

  it('prints registration marks on the same board coordinates as the neighbouring tile', () => {
    const marks = (svg: string): string[] => [...svg.matchAll(/data-registration="(\d\d)"[\s\S]*?<text [^>]*>([^<]*)<\/text>/g)].map((m) => `${m[1]}=${m[2]}`);
    const one = marks(formboardSvg(board, 1, { scale: 1 }));
    const two = marks(formboardSvg(board, 2, { scale: 1 }));
    // tile 1's right-hand marks are tile 2's left-hand marks
    expect(one.find((m) => m.startsWith('10'))?.split('=')[1]).toBe(two.find((m) => m.startsWith('00'))?.split('=')[1]);
    expect(one.find((m) => m.startsWith('11'))?.split('=')[1]).toBe(two.find((m) => m.startsWith('01'))?.split('=')[1]);
    expect(one).toHaveLength(4);
  });

  it('says which page it is, what it joins, and carries a 100 mm print check', () => {
    const svg = formboardSvg(board, 2, { scale: 1 });
    expect(svg).toContain('page 2 of ');
    expect(svg).toContain('joins left p1, right p3');
    expect(svg).toContain('data-print-check="100"');
    expect(svg).toContain('1:1 on A4');
  });

  it('the overview is the whole board, its tile map and the tables; page 0', () => {
    const svg = formboardSvg(board, 0, { scale: 1 });
    expect(svg).toContain('data-formboard="overview"');
    expect(svg.match(/data-tile="/g)).toHaveLength(formboardLayout(board).tiles);
    expect(svg).toContain('W1 w1');
    expect(svg).toContain('P2 ');
    // a page out of range is the nearest one
    expect(formboardSvg(board, 999, { scale: 1 })).toContain(`data-page="${formboardLayout(board).tiles}"`);
  });

  it('paper size follows A4 or letter', () => {
    expect(formboardSvg(board, 1, { paper: 'letter' })).toContain('width="279.4mm"');
    expect(formboardSvg(board, 1)).toContain('width="297mm"');
  });

  it('html carries every page once, each page-broken', () => {
    const html = formboardHtml(board, { scale: 0.25 });
    expect(html.match(/<section class="cs-formboard-page">/g)).toHaveLength(formboardPageCount(board, { scale: 0.25 }));
    expect(html).not.toMatch(/<script\b|<link\b|\bsrc="https?:/);
  });

  it('parses scales', () => {
    expect(parseScale('1:2')).toBe(0.5);
    expect(parseScale('0.25')).toBe(0.25);
    expect(parseScale('2:1')).toBe(2);
    expect(parseScale('1:1000')).toBeUndefined();
    expect(parseScale('banana')).toBeUndefined();
    expect(parseScale('')).toBeUndefined();
    expect(scaleText(1)).toBe('1:1');
    expect(scaleText(0.5)).toBe('1:2');
    expect(scaleText(2)).toBe('2:1');
  });
});

describe('more than two legs, nested breakouts, missing lengths, sleeves', () => {
  it('a third leg fans at minus, zero and plus a step', () => {
    const three = attachBreakoutLeg(loadDesign('dc-y-splitter'), db, 'bk1', { lengthMm: 250 });
    const board = deriveFormboard(three, db);
    expect(board.runs.filter((r) => r.parent === 'w1').map((r) => r.branchDeg)).toEqual([-BRANCH_STEP_DEG, 0, BRANCH_STEP_DEG]);
    expect(board.termini).toHaveLength(4);
    expect(board.pegs).toHaveLength(5);
  });

  it('a run with no length is drawn nominal, dashed, and called out', () => {
    const design = clone(loadDesign('dc-y-splitter')) as CableDesign;
    delete design.instances.segments[1]?.lengthMm;
    const board = deriveFormboard(design, db);
    const run = board.runs.find((r) => r.segment === 'w2');
    expect(run?.lengthKnown).toBe(false);
    expect(run?.lengthMm).toBe(NOMINAL_LENGTH_MM);
    expect(board.notes.join(' ')).toContain('w2 has no length');
    expect(formboardSvg(board, 0)).toContain('stroke-dasharray="3 2"');
    expect(formboardSvg(board, 0)).toContain('~200 mm');
  });

  it('a heat-shrink sleeve attached to a connector sits at that connector’s end, at its own length', () => {
    const design = clone(loadDesign('dc-led-lead')) as CableDesign;
    const sleeve = design.instances.mechanical?.find((m) => m.def === 'heatshrink-6mm');
    const connector = design.instances.connectors[1]?.id as string;
    (sleeve as { attachedTo?: string }).attachedTo = connector;
    const board = deriveFormboard(design, db);
    const marker = board.markers.find((m) => m.kind === 'sleeve');
    expect(marker?.lengthMm).toBe(40);
    expect(marker?.lengthKnown).toBe(true);
    expect(marker?.text).toContain('Sleeve on');
    expect(formboardSvg(board, 0)).toContain('data-marker=');
  });

  it('a nested breakout (a leg that is a trunk) chains the fans', () => {
    const design = clone(loadDesign('dc-y-splitter')) as CableDesign;
    // w2 becomes the trunk of a second breakout at its far end, with one new leg
    design.instances.segments.push({ id: 'w4', def: 'dc-2core-24awg', lengthMm: 150 });
    design.instances.breakouts?.push({
      id: 'bk2',
      trunk: { segment: 'w2', end: 'b' },
      legs: [{ segment: 'w4', end: 'a' }],
      conductors: [],
    });
    const board = deriveFormboard(design, db);
    const w4 = board.runs.find((r) => r.segment === 'w4');
    const w2 = board.runs.find((r) => r.segment === 'w2');
    expect(w4?.from).toEqual(w2?.to);
    expect(w4?.parent).toBe('w2');
    expect(board.molds.map((m) => m.breakout)).toEqual(['bk1', 'bk2']);
  });
});

describe('a lead spliced onto a run at its end (joints, no breakout)', () => {
  // a 600 mm trunk between two terminal blocks, and a 150 mm 2-wire lead spliced onto the first
  // pair at the trunk's end a, running to a 2-pin plug
  const spliced = (): CableDesign => ({
    schemaVersion: 4,
    id: 'spliced-lead',
    label: 'Trunk with a lead spliced on at one end',
    src: 'synthetic example',
    instances: {
      connectors: [
        { id: 'j1', def: 'terminal-block-4' },
        { id: 'j2', def: 'terminal-block-4' },
        { id: 'j3', def: 'jst-xh-2-dc' },
      ],
      segments: [
        { id: 'w1', def: 'shielded-2pair-24awg', lengthMm: 600 },
        { id: 'w2', def: 'dc-2core-24awg', lengthMm: 150 },
      ],
      components: [],
      pcbas: [],
    },
    joints: [
      ...(['pair-1.a', 'pair-1.b', 'pair-2.a', 'pair-2.b'] as const).flatMap((terminal, i) => [
        { a: { instance: 'j1', terminal: String(i + 1) }, b: { instance: 'w1', terminal, end: 'a' as const } },
        { a: { instance: 'w1', terminal, end: 'b' as const }, b: { instance: 'j2', terminal: String(i + 1) } },
      ]),
      { a: { instance: 'w1', terminal: 'pair-1.a', end: 'a' }, b: { instance: 'w2', terminal: 'red', end: 'a' } },
      { a: { instance: 'w1', terminal: 'pair-1.b', end: 'a' }, b: { instance: 'w2', terminal: 'black', end: 'a' } },
      { a: { instance: 'w2', terminal: 'red', end: 'b' }, b: { instance: 'j3', terminal: '1' } },
      { a: { instance: 'w2', terminal: 'black', end: 'b' }, b: { instance: 'j3', terminal: '2' } },
    ],
  });
  const board = deriveFormboard(spliced(), db);
  const run = (id: string) => board.runs.find((r) => r.segment === id);

  it('starts the lead at the trunk end it is spliced onto and turns it back along the trunk, one branch step off', () => {
    expect(board.runs.map((r) => r.segment)).toEqual(['w1', 'w2']);
    expect(run('w2')?.from).toEqual(run('w1')?.from);
    expect(run('w2')?.fromEnd).toBe('a');
    expect(run('w2')?.parent).toBe('w1');
    // the connector on the trunk's end a keeps the board beyond it: the lead runs the trunk's way (0 degrees), below it
    expect(run('w2')?.branchDeg).toBe(BRANCH_STEP_DEG);
    expect(run('w2')?.angleDeg).toBe(BRANCH_STEP_DEG);
    expect(run('w2')?.to.y).toBeGreaterThan(run('w1')?.from.y ?? 0);
  });

  it("lands the lead's connector beside the trunk, not past its end", () => {
    const x = run('w2')?.to.x ?? 0;
    expect(x).toBeGreaterThan(run('w1')?.from.x ?? 0);
    expect(x).toBeLessThan(run('w1')?.to.x ?? 0);
    expect(board.termini.find((t) => t.segment === 'w2')?.angleDeg).toBe(BRANCH_STEP_DEG);
  });

  it("keeps the lead's dimension line on its outer side, clear of the trunk and the trunk's dimension", () => {
    expect(run('w1')?.dimensionSide).toBeUndefined();
    expect(run('w2')?.dimensionSide).toBe('right');
    let checked = 0;
    for (const page of formboardSvgPages(board, { scale: 0.5 })) {
      const trunkY = Number(/data-run="w1" x1="[^"]*" y1="([^"]*)"/.exec(page)?.[1]);
      const lines = [.../<g data-dimension="w2"[^>]*>(.*?)<\/g>/.exec(page)?.[1]?.matchAll(/y1="([^"]*)" x2="[^"]*" y2="([^"]*)"/g) ?? []];
      if (Number.isNaN(trunkY) || lines.length === 0) continue;
      // every stroke of the lead's dimension (line, extension lines, arrowheads) is below the trunk
      for (const [, y1, y2] of lines) expect(Math.min(Number(y1), Number(y2))).toBeGreaterThan(trunkY);
      checked += lines.length;
    }
    expect(checked).toBeGreaterThanOrEqual(5);
  });

  it('dimensions the lead from that point, at its true length', () => {
    const lead = run('w2');
    expect(lead?.lengthMm).toBe(150);
    expect(dist(lead?.from ?? { x: 0, y: 0 }, lead?.to ?? { x: 0, y: 0 })).toBeCloseTo(150, 1);
    expect(formboardSvg(board, 0)).toContain('150 mm');
    expect(formboardSvg(board, 0)).toContain(`150 mm · +${BRANCH_STEP_DEG}° from w1`);
  });

  it('prints no separate-run note and no open end for it', () => {
    expect(board.notes.join(' ')).not.toContain('separate run');
    // the trunk's two connectors and the lead's plug: the spliced end has no glyph and no peg of its own
    expect(board.termini.map((t) => [t.segment, t.end, t.joined.map((j) => j.id)])).toEqual([
      ['w1', 'a', ['j1']],
      ['w1', 'b', ['j2']],
      ['w2', 'b', ['j3']],
    ]);
    expect(board.pegs.map((p) => p.note)).toEqual(['w1 source end', 'w1 destination end', 'w2 destination end']);
    for (const page of formboardSvgPages(board, { scale: 0.5 })) expect(page).not.toMatch(/open end|>open</);
  });

  it('turns back along the trunk on the same side of it at its far end', () => {
    const design = spliced();
    for (const joint of design.joints) {
      for (const t of [joint.a, joint.b]) if (t.instance === 'w1' && (joint.a.instance === 'w2' || joint.b.instance === 'w2')) t.end = 'b';
    }
    const far = deriveFormboard(design, db);
    const lead = far.runs.find((r) => r.segment === 'w2');
    const trunk = far.runs.find((r) => r.segment === 'w1');
    expect(lead?.from).toEqual(trunk?.to);
    // seen from the far end the trunk runs back at 180 degrees: the lead is a step off that, still below
    expect(lead?.branchDeg).toBe(-BRANCH_STEP_DEG);
    expect(lead?.angleDeg).toBe(180 - BRANCH_STEP_DEG);
    expect(lead?.to.y).toBeGreaterThan(trunk?.to.y ?? 0);
    expect(lead?.to.x).toBeLessThan(trunk?.to.x ?? 0);
    expect(lead?.to.x).toBeGreaterThan(trunk?.from.x ?? 0);
    // its left is already its outer side there
    expect(lead?.dimensionSide).toBeUndefined();
    expect(formboardSvg(far, 0)).toContain(`150 mm · −${BRANCH_STEP_DEG}° from w1`);
  });

  it('two leads on one end leave a step apart', () => {
    const design = spliced();
    design.instances.connectors.push({ id: 'j4', def: 'jst-xh-2-dc' });
    design.instances.segments.push({ id: 'w3', def: 'dc-2core-24awg', lengthMm: 100 });
    design.joints.push(
      { a: { instance: 'w1', terminal: 'pair-2.a', end: 'a' }, b: { instance: 'w3', terminal: 'red', end: 'a' } },
      { a: { instance: 'w1', terminal: 'pair-2.b', end: 'a' }, b: { instance: 'w3', terminal: 'black', end: 'a' } },
      { a: { instance: 'w3', terminal: 'red', end: 'b' }, b: { instance: 'j4', terminal: '1' } },
      { a: { instance: 'w3', terminal: 'black', end: 'b' }, b: { instance: 'j4', terminal: '2' } },
    );
    const two = deriveFormboard(design, db);
    expect(two.runs.filter((r) => r.parent === 'w1').map((r) => [r.segment, r.branchDeg])).toEqual([
      ['w2', BRANCH_STEP_DEG],
      ['w3', 2 * BRANCH_STEP_DEG],
    ]);
    expect(two.runs.filter((r) => r.parent === 'w1').map((r) => r.angleDeg)).toEqual([BRANCH_STEP_DEG, 2 * BRANCH_STEP_DEG]);
    expect(two.notes.join(' ')).not.toContain('separate run');
  });

  it('a lead spliced onto the first lead at the same point takes the next step from the trunk', () => {
    const design = spliced();
    design.instances.connectors.push({ id: 'j4', def: 'jst-xh-2-dc' });
    design.instances.segments.push({ id: 'w3', def: 'dc-2core-24awg', lengthMm: 100 });
    design.joints.push(
      { a: { instance: 'w2', terminal: 'red', end: 'a' }, b: { instance: 'w3', terminal: 'red', end: 'a' } },
      { a: { instance: 'w2', terminal: 'black', end: 'a' }, b: { instance: 'w3', terminal: 'black', end: 'a' } },
      { a: { instance: 'w3', terminal: 'red', end: 'b' }, b: { instance: 'j4', terminal: '1' } },
      { a: { instance: 'w3', terminal: 'black', end: 'b' }, b: { instance: 'j4', terminal: '2' } },
    );
    const chained = deriveFormboard(design, db);
    const trunk = chained.runs.find((r) => r.segment === 'w1');
    expect(chained.runs.filter((r) => r.parent === 'w1').map((r) => [r.segment, r.branchDeg, r.from])).toEqual([
      ['w2', BRANCH_STEP_DEG, trunk?.from],
      ['w3', 2 * BRANCH_STEP_DEG, trunk?.from],
    ]);
    expect(chained.termini.map((t) => `${t.segment}/${t.end}`)).toEqual(['w1/a', 'w1/b', 'w2/b', 'w3/b']);
    expect(chained.notes.join(' ')).not.toContain('separate run');
  });

  it('a run butt-spliced onto an end that carries nothing else runs straight on', () => {
    const design = spliced();
    // the trunk's end b lands on no connector: a 200 mm extension is spliced onto its second pair
    design.joints = design.joints.filter((j) => j.b.instance !== 'j2');
    design.instances.segments.push({ id: 'w3', def: 'dc-2core-24awg', lengthMm: 200 });
    design.joints.push(
      { a: { instance: 'w1', terminal: 'pair-2.a', end: 'b' }, b: { instance: 'w3', terminal: 'red', end: 'a' } },
      { a: { instance: 'w1', terminal: 'pair-2.b', end: 'b' }, b: { instance: 'w3', terminal: 'black', end: 'a' } },
      { a: { instance: 'w3', terminal: 'red', end: 'b' }, b: { instance: 'j2', terminal: '1' } },
      { a: { instance: 'w3', terminal: 'black', end: 'b' }, b: { instance: 'j2', terminal: '2' } },
    );
    const inline = deriveFormboard(design, db);
    const extension = inline.runs.find((r) => r.segment === 'w3');
    expect(extension?.from).toEqual(inline.runs.find((r) => r.segment === 'w1')?.to);
    expect(extension?.branchDeg).toBe(0);
    expect(extension?.angleDeg).toBe(inline.runs.find((r) => r.segment === 'w1')?.angleDeg);
    expect(extension?.dimensionSide).toBeUndefined();
    // the splice point keeps its peg, and is not drawn as an open end
    expect(inline.pegs.map((p) => p.note)).toContain('w1 destination end');
    expect(inline.termini.some((t) => t.segment === 'w1' && t.end === 'b')).toBe(false);
  });

  it('a run joined to nothing on the board is still a separate run below it', () => {
    const design = spliced();
    design.instances.connectors.push({ id: 'j4', def: 'jst-xh-2-dc' }, { id: 'j5', def: 'jst-xh-2-dc' });
    design.instances.segments.push({ id: 'w3', def: 'dc-2core-24awg', lengthMm: 100 });
    design.joints.push(
      { a: { instance: 'j4', terminal: '1' }, b: { instance: 'w3', terminal: 'red', end: 'a' } },
      { a: { instance: 'j4', terminal: '2' }, b: { instance: 'w3', terminal: 'black', end: 'a' } },
      { a: { instance: 'w3', terminal: 'red', end: 'b' }, b: { instance: 'j5', terminal: '1' } },
      { a: { instance: 'w3', terminal: 'black', end: 'b' }, b: { instance: 'j5', terminal: '2' } },
    );
    const apart = deriveFormboard(design, db);
    const loose = apart.runs.find((r) => r.segment === 'w3');
    expect(loose?.parent).toBeUndefined();
    expect(loose?.from.y).toBeGreaterThan(Math.max(...apart.runs.filter((r) => r.segment !== 'w3').flatMap((r) => [r.from.y, r.to.y])));
    expect(apart.notes).toContain('w3 is a separate run, drawn below the main board.');
    expect(apart.notes.join(' ')).not.toContain('w2 is a separate run');
  });

  it('a lead whose end also lands on a part is not hung from the run it shares a conductor with', () => {
    const design = spliced();
    // the lead's red also lands on a connector at its end a: that end is not only a splice
    design.instances.connectors.push({ id: 'j4', def: 'jst-xh-2-dc' });
    design.joints.push({ a: { instance: 'j4', terminal: '1' }, b: { instance: 'w2', terminal: 'red', end: 'a' } });
    const mixed = deriveFormboard(design, db);
    expect(mixed.runs.find((r) => r.segment === 'w2')?.parent).toBeUndefined();
    expect(mixed.notes).toContain('w2 is a separate run, drawn below the main board.');
  });

  it('is deterministic', () => {
    expect(formboardSvgPages(deriveFormboard(spliced(), db), { scale: 0.5 })).toEqual(formboardSvgPages(board, { scale: 0.5 }));
  });
});

describe.each(listDesignIds())('%s', (id) => {
  const design = loadDesign(id);
  const board = deriveFormboard(design, db);

  it('draws, deterministically and self-contained, with true lengths', () => {
    expect(board.runs.length).toBe(design.instances.segments.length);
    for (const run of board.runs) expect(dist(run.from, run.to)).toBeCloseTo(run.lengthMm, 1);
    const pages = formboardSvgPages(board, { scale: 0.5 });
    expect(pages).toHaveLength(formboardPageCount(board, { scale: 0.5 }));
    expect(formboardSvgPages(deriveFormboard(design, db), { scale: 0.5 })).toEqual(pages);
    for (const svg of pages) expect(svg).not.toMatch(/<script\b|<link\b|href=|url\(https?:/);
    expect(TILE_OVERLAP_MM).toBeGreaterThan(0);
  });
});

describe('goldens', () => {
  const board = deriveFormboard(loadDesign('dc-y-splitter'), db);
  it('the overview at 1:1 tiling', async () => {
    await expect(formboardSvg(board, 0, { scale: 1 })).toMatchFileSnapshot('./__golden__/formboard-dc-y-splitter-overview.svg');
  });
  it('the tile with the breakout, at 1:1', async () => {
    await expect(formboardSvg(board, 7, { scale: 1 })).toMatchFileSnapshot('./__golden__/formboard-dc-y-splitter-tile-7.svg');
  });
  it('the whole board on one sheet at 1:10', async () => {
    await expect(formboardSvg(board, 1, { scale: 0.1 })).toMatchFileSnapshot('./__golden__/formboard-dc-y-splitter-1-10.svg');
  });
});

describe('the overview’s tile names', () => {
  /** every unrotated caption of an SVG page as a rectangle: x0, x1, top, bottom (mm) */
  function captions(svg: string): { tile?: number; x0: number; x1: number; y0: number; y1: number; text: string }[] {
    const out: { tile?: number; x0: number; x1: number; y0: number; y1: number; text: string }[] = [];
    for (const m of svg.matchAll(/(<g data-tile="(\d+)">[^]*?<\/g>)|<text ([^>]*)>([^<]*)<\/text>/g)) {
      const group = m[1];
      const tile = m[2] === undefined ? undefined : Number(m[2]);
      const body = group === undefined ? (m[3] as string) : (/<text ([^>]*)>/.exec(group)?.[1] ?? '');
      const text = group === undefined ? (m[4] as string) : (/<text [^>]*>([^<]*)<\/text>/.exec(group)?.[1] ?? '');
      if (/transform=/.test(body)) continue;
      const attr = (name: string): string | undefined => new RegExp(`${name}="([^"]*)"`).exec(body)?.[1];
      const size = Number(attr('font-size'));
      const x = Number(attr('x'));
      const y = Number(attr('y'));
      const w = textWidth(text, size, attr('font-weight') === 'bold');
      const anchor = attr('text-anchor');
      const x0 = anchor === 'end' ? x - w : anchor === 'middle' ? x - w / 2 : x;
      out.push({ ...(tile === undefined ? {} : { tile }), x0, x1: x0 + w, y0: y - size * 0.78, y1: y + size * 0.22, text });
    }
    return out;
  }

  it.each(['dc-y-splitter', 'de9-crossover', 'dc-y-from-leads'])('%s: no page name sits on another caption, and none on another', (id) => {
    const board = deriveFormboard(loadDesign(id), db);
    for (const scale of [1, 0.5]) {
      const texts = captions(formboardSvg(board, 0, { scale }));
      const tiles = texts.filter((t) => t.tile !== undefined);
      const hit = (a: (typeof texts)[number], b: (typeof texts)[number]): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
      for (const tile of tiles) {
        for (const other of texts) {
          if (other === tile) continue;
          expect(hit(tile, other), `p${tile.tile} on “${other.text}” at 1:${1 / scale}`).toBe(false);
        }
      }
    }
  });
});
