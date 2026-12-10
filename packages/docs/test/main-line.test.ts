/**
 * A trunk that continues through a breakout (`continues` on a breakout leg): the drawing sheet and
 * the formboard draw the main line straight through, the breakout on it and the branch to one side,
 * and the build sheet takes its two ends from the line and builds the branch as a group of its own.
 * The same design without the mark draws as it always has.
 */

import { describe, expect, it } from 'vitest';
import { loadDb } from '@wirehub/catalog';

import { mainLineDesign, mainLineUnmarked } from '../../model/test/fixtures/main-line.ts';
import { assemblyMarkup } from '../src/drawing/assembly.ts';
import { BRANCH_STEP_DEG, branchSides, deriveBench, deriveBomSheet, deriveDrawing, deriveFormboard, deriveLabels, drawingSheetsSvg, renderBuildSheet, trunkSegment, trunkSides } from '../src/index.ts';

const db = loadDb();

/** where each part of the illustration is drawn: its cable exit, by the name on it */
function partsOf(markup: string): Map<string, { x: number; y: number }[]> {
  const parts = new Map<string, { x: number; y: number }[]>();
  for (const [, ref, x, y] of markup.matchAll(/class="ra-assembly-part" data-ref="([^"]+)"[^>]*? transform="translate\(([-\d.]+) ([-\d.]+)\)/g)) {
    parts.set(ref!, [...(parts.get(ref!) ?? []), { x: Number(x), y: Number(y) }]);
  }
  return parts;
}

describe('the drawing sheet', () => {
  const design = mainLineDesign();
  const drawing = deriveDrawing(design, db);

  it('the trunk is still the breakout’s trunk, with every conductor of the cable', () => {
    expect(trunkSegment(design, db)?.id).toBe('w2');
    expect(drawing.rows.map((row) => [row.left, row.right])).toEqual([
      ['1', '[P2] 1'],
      ['2', '[P2] 2'],
      ['3', '[P3] 1'],
      ['4', '[P3] 2'],
    ]);
  });

  it('the far end of the line is the sheet’s end b: its plug is the face, not a breakout leg', () => {
    expect(drawing.faces.a?.port.instance).toBe('j1');
    expect(drawing.faces.b?.port.instance).toBe('j2');
    expect(drawing.breakouts.b).toBeUndefined();
    const main = drawing.ports.find((port) => port.instance === 'j2')!;
    expect(main.leadSegment).toBeUndefined();
    expect(main.leadMm).toBeUndefined();
    const branch = drawing.ports.find((port) => port.instance === 'j3')!;
    expect(branch.leadSegment).toBe('w3');
    expect(branch.leadMm).toBe(145);
  });

  it('the length is the whole line’s, and the breakout is placed along it', () => {
    expect(drawing.lengths).toEqual([{ suffix: '', mm: 875 }]);
    expect(drawing.mainLine).toEqual({
      segments: [
        { segment: 'w2', lengthMm: 575 },
        { segment: 'w1', lengthMm: 300 },
      ],
      breakouts: [{ id: 'bk1', after: 0, trunkSide: 'a', mold: 'm3', branches: ['w3'] }],
    });
    // the branch is still bought as a lead, the mold as a mold
    expect(drawing.bom.map((row) => row.reference)).toEqual(['P1', 'P2, P3', 'CABLE', 'LEAD', 'MOLD']);
  });

  it('the illustration: both end plugs and the mold on the cable, the branch under it', () => {
    const markup = assemblyMarkup(drawing, design, db, { width: 700, height: 420 })!;
    const parts = partsOf(markup);
    const at = (ref: string): { x: number; y: number } => parts.get(ref)![0]!;
    const [p1, p2, p3, mold] = [at('P1'), at('P2'), at('P3'), at('MOLD')];
    expect(p2.y).toBe(p1.y);
    expect(mold.y).toBe(p1.y);
    expect(p1.x).toBeLessThan(mold.x);
    expect(mold.x).toBeLessThan(p2.x);
    // 575 of 875 mm along: past the middle, short of the far end
    expect(mold.x - p1.x).toBeGreaterThan(p2.x - mold.x);
    // the branch hangs under the cable, on the breakout's leg side
    expect(p3.y).toBeGreaterThan(p1.y);
    expect(p3.x).toBeGreaterThan(mold.x);
    expect(p3.x).toBeLessThan(p2.x);
    for (const length of ['575 MM', '300 MM', '875 MM', '145 MM']) expect(markup).toContain(`>${length}<`);
  });

  it('the first sheet carries it, on every paper', () => {
    for (const paper of ['letter', 'A4', 'A3'] as const) {
      const [sheet] = drawingSheetsSvg(design, db, { paper });
      expect(sheet).toContain('ra-assembly-part');
      for (const length of ['575 MM', '300 MM', '875 MM', '145 MM']) expect(sheet).toContain(`>${length}<`);
    }
  });

  it('mirrored (the breakout on the trunk’s end a), the line still runs end to end', () => {
    const mirrored = mainLineDesign();
    const flip = (end: 'a' | 'b'): 'a' | 'b' => (end === 'a' ? 'b' : 'a');
    for (const joint of mirrored.joints) for (const ref of [joint.a, joint.b]) if (ref.end !== undefined) ref.end = flip(ref.end);
    for (const breakout of mirrored.instances.breakouts!) {
      breakout.trunk.end = flip(breakout.trunk.end);
      for (const leg of breakout.legs) leg.end = flip(leg.end);
    }
    const flipped = deriveDrawing(mirrored, db);
    expect(flipped.faces.a?.port.instance).toBe('j2');
    expect(flipped.faces.b?.port.instance).toBe('j1');
    expect(flipped.mainLine?.segments.map((seg) => seg.segment)).toEqual(['w1', 'w2']);
    expect(flipped.mainLine?.breakouts[0]?.trunkSide).toBe('b');
    const parts = partsOf(assemblyMarkup(flipped, mirrored, db, { width: 700, height: 420 })!);
    const mold = parts.get('MOLD')![0]!;
    const branch = parts.get('P3')![0]!;
    // 300 of 875 mm along, the branch leaving towards end a
    expect(branch.x).toBeLessThan(mold.x);
    expect(branch.y).toBeGreaterThan(mold.y);
  });

  it('without the mark the sheet is the one it always was: a breakout end, two legs', () => {
    const plain = mainLineUnmarked();
    const before = deriveDrawing(plain, db);
    expect(before.mainLine).toBeUndefined();
    expect(before.breakouts.b).toBeDefined();
    expect(before.faces.b).toBeUndefined();
    expect(before.lengths).toEqual([{ suffix: '', mm: 575 }]);
    const [sheet] = drawingSheetsSvg(plain, db);
    expect(sheet).toContain('>575 MM<');
    expect(sheet).not.toContain('>875 MM<');
    expect(sheet).not.toContain('>300 MM<');
  });
});

describe('the formboard', () => {
  it('the continuing leg runs on at the trunk’s angle, the branch leaves at the step', () => {
    const board = deriveFormboard(mainLineDesign(), db);
    const run = (id: string) => board.runs.find((r) => r.segment === id)!;
    expect(run('w2').angleDeg).toBe(0);
    expect(run('w2').parent).toBeUndefined();
    expect(run('w1').angleDeg).toBe(0);
    expect(run('w1').branchDeg).toBe(0);
    expect(run('w1').parent).toBe('w2');
    expect(run('w3').branchDeg).toBe(BRANCH_STEP_DEG);
    expect(run('w3').parent).toBe('w2');
    // one straight line, 875 mm from the first peg to the far plug's
    expect(run('w1').from).toEqual(run('w2').to);
    expect(run('w1').to.y).toBe(run('w2').from.y);
    expect(run('w1').to.x - run('w2').from.x).toBeCloseTo(875, 6);
    expect(Math.hypot(run('w3').to.x - run('w3').from.x, run('w3').to.y - run('w3').from.y)).toBeCloseTo(145, 1);
    expect(board.notes).toEqual([]);
  });

  it('more branches leave on the same side, a step apart', () => {
    const design = mainLineDesign();
    design.instances.segments.push({ id: 'w4', def: 'dc-2core-24awg', lengthMm: 90 });
    design.instances.breakouts![0]!.legs.push({ segment: 'w4', end: 'a' });
    const board = deriveFormboard(design, db);
    const run = (id: string) => board.runs.find((r) => r.segment === id)!;
    expect(run('w1').branchDeg).toBe(0);
    expect(run('w3').branchDeg).toBe(BRANCH_STEP_DEG);
    expect(run('w4').branchDeg).toBe(2 * BRANCH_STEP_DEG);
  });

  it('without the mark the legs fan either side of the trunk, as before', () => {
    const board = deriveFormboard(mainLineUnmarked(), db);
    const run = (id: string) => board.runs.find((r) => r.segment === id)!;
    expect(run('w1').branchDeg).toBe(-BRANCH_STEP_DEG / 2);
    expect(run('w3').branchDeg).toBe(BRANCH_STEP_DEG / 2);
  });
});

describe('the build sheet', () => {
  const design = mainLineDesign();
  const bench = deriveBench(design, db);
  const sheet = renderBuildSheet(design, db, { depictions: false });
  /** the stages, in page order */
  const stages = (html: string): string[] => [...html.matchAll(/data-stage="([^"]+)"/g)].map((m) => m[1]!.replace('&amp;', '&'));
  /** one stage's page */
  const page = (html: string, stage: string): string => {
    const start = html.indexOf(`data-stage="${stage}"`);
    const end = html.indexOf('<section class="cs-page"', start);
    return html.slice(start, end === -1 ? undefined : end);
  };
  const instancesAt = (side: 'a' | 'b'): string[] => bench.ends.find((end) => end.side === side)!.terminations.map((t) => t.instance);
  const runEnds = (group: { segmentEnds: { segment: string; end: string }[] }): string[] => group.segmentEnds.map((se) => `${se.segment}@${se.end}`);

  it('its two ends are the main line’s: the block at the first free end, the main plug at the last', () => {
    expect(instancesAt('a')).toEqual(['j1']);
    expect(instancesAt('b')).toEqual(['j2']);
    const sides = trunkSides(design, db);
    expect(sides.get('j1')).toBe('a');
    expect(sides.get('j2')).toBe('b');
    expect(sides.has('j3')).toBe(false);
    expect(runEnds(bench.ends[0]!)).toEqual(['w2@a']);
    expect(runEnds(bench.ends[1]!)).toEqual(['w1@b']);
  });

  it('the branch is a group of its own, with its plug, its lead’s two ends and the trunk where it is opened', () => {
    expect(branchSides(design, db)).toEqual(new Map([['w3', 'bk1'], ['j3', 'bk1']]));
    expect(bench.branches?.map((branch) => branch.breakout)).toEqual(['bk1']);
    const branch = bench.branches![0]!;
    expect(branch.terminations.map((t) => t.instance)).toEqual(['j3']);
    expect(branch.terminations[0]!.landings.map((l) => l.n)).toEqual([1, 2]);
    expect(runEnds(branch)).toEqual(['w2@b', 'w3@a', 'w3@b']);
  });

  it('the pages run source end, branch, destination end', () => {
    expect(stages(sheet)).toEqual(['Kit & cut', 'Source end', 'Branch', 'Destination end', 'Assembly', 'Test']);
  });

  it('the destination page names the main plug alone: its title, its figure and its crimp table', () => {
    const destination = page(sheet, 'Destination end');
    expect(destination).toContain('<h2 class="cs-stage__h">Destination end</h2><span class="cs-stage__sub">JST XH 2-pin housing');
    expect(destination).toContain('data-instance="j2"');
    expect(destination).toContain('Crimp — j2 ');
    expect(destination).not.toContain('j3');
    expect(destination).not.toContain('Plugs and pins');
    expect(destination).not.toContain('Breakouts');
    // the line's own end is the trunk's strip there
    expect(destination).toContain('Strip — trunk ');
  });

  it('the branch page carries the breakout, the branch plug’s landings and its crimp table', () => {
    const branch = page(sheet, 'Branch');
    expect(branch).toContain('<h2 class="cs-stage__h">Branch</h2><span class="cs-stage__sub">bk1 branch point · JST XH 2-pin housing');
    expect(branch).toContain('<h2 class="cs-section__h">Breakouts</h2>');
    expect(branch).toContain('data-instance="j3"');
    expect(branch).toContain('j3 pin 1');
    expect(branch).toContain('Crimp — j3 ');
    expect(branch).toContain('Strip — branch');
    expect(branch).not.toContain('j2 pin');
    expect(branch).not.toContain('Crimp — j2 ');
  });

  it('the parts are pulled for the place they are built at', () => {
    const where = deriveBomSheet(design, db).lines.map((line) => line.location);
    expect(where).toContain('Destination end · main plug; Branch · branch plug');
    expect(where).toContain('Branch · branch plug');
    expect(where).toContain('Destination end · main plug');
    expect(where).toContain('Source end · supply terminal block');
  });

  it('the piece past the breakout is cut and prepared with the trunk', () => {
    const kit = page(sheet, 'Kit &amp; cut');
    expect(kit).toContain('875 mm');
    expect(kit.match(/Prep — /g)).toHaveLength(2);
    expect(kit).toContain('Prep — trunk');
    expect(kit).not.toContain('Prep — main run, on from the breakout');
  });

  it('the assembly page gives the branch a column of its own, before the destination end', () => {
    // a shell on each plug, so each column has its hardware to list whatever the generic steps say
    const shelled = mainLineDesign();
    shelled.instances.mechanical!.push({ id: 'm8', def: 'de9-backshell', qty: 1, attachedTo: 'j3' }, { id: 'm9', def: 'de9-backshell', qty: 1, attachedTo: 'j2' });
    const assembly = page(renderBuildSheet(shelled, db, { depictions: false }), 'Assembly');
    const columns = assembly.split('<div class="cs-block">').map((block) => ({ title: /<h3[^>]*>([^<]+)<\/h3>/.exec(block)?.[1], block }));
    expect(columns.map((column) => column.title).filter((title) => title === 'Branch' || title === 'Destination end')).toEqual(['Branch', 'Destination end']);
    expect(columns.find((column) => column.title === 'Branch')?.block).toContain('>j3<');
    expect(columns.find((column) => column.title === 'Destination end')?.block).toContain('>j2<');
  });

  it('the labels read the line as one run, and name a run as its own labels do', () => {
    expect(deriveLabels(design, db).map((label) => [label.id, ...label.lines])).toEqual([
      ['w2/a', 'W1-A', 'Source end: J1', 'Destination end: J2'],
      ['w1/b', 'W1-B', 'Destination end: J2', 'Source end: J1'],
      ['w3/a', 'W2-A', 'Source end: W1', 'Destination end: J3'],
      ['w3/b', 'W2-B', 'Destination end: J3', 'Source end: W1'],
    ]);
    expect(deriveLabels(design, db).find((label) => label.id === 'w1/b')?.lengthMm).toBe(875);
  });

  it('mirrored (the breakout on the trunk’s end a), the far plug is the source end', () => {
    const mirrored = mainLineDesign();
    const flip = (end: 'a' | 'b'): 'a' | 'b' => (end === 'a' ? 'b' : 'a');
    for (const joint of mirrored.joints) for (const ref of [joint.a, joint.b]) if (ref.end !== undefined) ref.end = flip(ref.end);
    for (const breakout of mirrored.instances.breakouts!) {
      breakout.trunk.end = flip(breakout.trunk.end);
      for (const leg of breakout.legs) leg.end = flip(leg.end);
    }
    const flipped = deriveBench(mirrored, db);
    expect(flipped.ends.map((end) => end.terminations.map((t) => t.instance))).toEqual([['j2'], ['j1']]);
    expect(flipped.branches?.[0]?.terminations.map((t) => t.instance)).toEqual(['j3']);
    expect(deriveLabels(mirrored, db).slice(0, 2).map((label) => [label.id, ...label.lines])).toEqual([
      ['w1/a', 'W1-A', 'Source end: J2', 'Destination end: J1'],
      ['w2/b', 'W1-B', 'Destination end: J1', 'Source end: J2'],
    ]);
  });

  it('a second breakout on the line is a second branch, each named for its breakout', () => {
    const two = mainLineDesign();
    two.instances.connectors.push({ id: 'j5', def: 'jst-xh-2-dc', role: 'second branch plug' });
    two.instances.segments.push({ id: 'w5', def: 'shielded-2pair-24awg', lengthMm: 200, scope: ['pair-1'] }, { id: 'w6', def: 'dc-2core-24awg', lengthMm: 80, role: 'second branch' });
    two.instances.breakouts!.push({
      id: 'bk2',
      trunk: { segment: 'w1', end: 'b' },
      legs: [
        { segment: 'w5', end: 'a', continues: true },
        { segment: 'w6', end: 'a' },
      ],
      conductors: [{ segment: 'w1', path: 'pair-1', fate: 'through', leg: 'w5' }],
    });
    // the main plug moves to the end of the longer line; the second branch taps the pair where it passes
    for (const joint of two.joints) for (const ref of [joint.a, joint.b]) if (ref.instance === 'w1' && ref.end === 'b') ref.instance = 'w5';
    two.joints.push(
      { a: { instance: 'w1', terminal: 'pair-1.a', end: 'b' }, b: { instance: 'w6', terminal: 'red', end: 'a' } },
      { a: { instance: 'w6', terminal: 'red', end: 'b' }, b: { instance: 'j5', terminal: '1' } },
    );
    const derived = deriveBench(two, db);
    expect(derived.ends.map((end) => end.terminations.map((t) => t.instance))).toEqual([['j1'], ['j2']]);
    expect(derived.branches?.map((branch) => [branch.breakout, ...branch.terminations.map((t) => t.instance)])).toEqual([
      ['bk1', 'j3'],
      ['bk2', 'j5'],
    ]);
    expect(stages(renderBuildSheet(two, db, { depictions: false }))).toEqual(['Kit & cut', 'Source end', 'Branch bk1', 'Branch bk2', 'Destination end', 'Assembly', 'Test']);
  });

  it('without the mark the sheet is the one it always was: two ends, every leg at the destination', () => {
    const plain = mainLineUnmarked();
    const before = deriveBench(plain, db);
    expect(before.branches).toBeUndefined();
    expect(branchSides(plain, db).size).toBe(0);
    expect(before.ends.map((end) => end.terminations.map((t) => t.instance))).toEqual([['j1'], ['j3', 'j2']]);
    expect(trunkSides(plain, db).get('j3')).toBe('b');
    const plainSheet = renderBuildSheet(plain, db, { depictions: false });
    expect(stages(plainSheet)).toEqual(['Kit & cut', 'Source end', 'Destination end', 'Assembly', 'Test']);
    expect(page(plainSheet, 'Destination end')).toContain('<h2 class="cs-section__h">Breakouts</h2>');
    expect(deriveLabels(plain, db).map((label) => label.lines[0])).toEqual(['W1-A', 'W1-B', 'W2-A', 'W2-B', 'W3-A', 'W3-B']);
    expect(deriveLabels(plain, db).find((label) => label.id === 'w3/a')?.lines).toEqual(['W3-A', 'Source end: W2', 'Destination end: J3']);
  });
});
