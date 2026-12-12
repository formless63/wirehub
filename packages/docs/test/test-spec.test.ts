/**
 * The continuity / test spec, on known paths.
 *
 * The distinction this file exists to defend: **a path that exists is not a
 * path a meter reads.** Each behaviour is pinned to an example design's
 * path, named in the test title, so a regression tells you which electrical
 * claim broke rather than just which number moved.
 */

import { listDesignIds, loadDb, loadDesign, loadDesigns, type DesignId } from '@wirehub/catalog';
import { withAssemblies } from '@wirehub/model';
import type { CableDesign } from '@wirehub/model';
import { describe, expect, it } from 'vitest';

import { deriveTestSpec, type PathCheck, type TestSpec } from '../src/test-spec.ts';
import { testSpecToHtml, testSpecToMarkdown } from '../src/test-spec-render.ts';

// the design library, as the studio gives it: a sub-assembly's ports come from the design it places
const db = withAssemblies(loadDb(), { working: loadDesigns() });

const path = (spec: TestSpec, from: string, to: string): PathCheck => {
  const found = spec.pathChecks.find(
    (check) =>
      (check.from.key === from && check.to.key === to) ||
      (check.from.key === to && check.to.key === from),
  );
  expect(found, `expected a path check between ${from} and ${to}`).toBeDefined();
  return found as PathCheck;
};

/* ------------------------------------------------------------------ *
 * The four behaviours, on named paths
 * ------------------------------------------------------------------ */

describe('DC continuity vs resistors and boards', () => {
  it('the LED lead supply path through its 150 Ω resistor predicts its own reading', () => {
    const spec = deriveTestSpec(loadDesign('dc-led-lead'), db);
    const check = path(spec, 'j1:1', 'j2:1');
    expect(check.behaviour.verdict).toBe('resistive');
    expect(check.behaviour.ohms).toBe(150);
    expect(check.behaviour.dcContinuous).toBe(true);
  });

  it('the pair termination reads 120 Ω between A and B', () => {
    const spec = deriveTestSpec(loadDesign('de9-terminal-board'), db);
    const check = path(spec, 'j1:8', 'j1:3');
    expect(check.behaviour.ohms).toBe(120);
  });

  it('a crossover with loopbacks is plain copper: nets only, no path checks', () => {
    const spec = deriveTestSpec(loadDesign('de9-crossover'), db);
    expect(spec.pathChecks).toEqual([]);
    expect(spec.netChecks.length).toBeGreaterThanOrEqual(3);
  });
});

/* ------------------------------------------------------------------ *
 * Isolation
 * ------------------------------------------------------------------ */

/** A copy of a real design with one extra joint welded in. */
function shorted(id: DesignId, a: [string, string], b: [string, string]): CableDesign {
  const design = loadDesign(id);
  return {
    ...design,
    id: `${design.id}-SHORTED`,
    joints: [
      ...design.joints,
      {
        a: { instance: a[0], terminal: a[1] },
        b: { instance: b[0], terminal: b[1] },
        note: 'DELIBERATE FAULT — test fixture only',
      },
    ],
  };
}

describe('isolation', () => {
  it('catches a line deliberately shorted to ground', () => {
    // the LED lead's supply pin bridged to its 0 V pin at the module connector
    const spec = deriveTestSpec(shorted('dc-led-lead', ['j2', '1'], ['j2', '2']), db);
    expect(spec.violations.length).toBeGreaterThan(0);
  });

  it('finds nothing wrong with any real design in the catalog', () => {
    for (const id of listDesignIds()) {
      const spec = deriveTestSpec(loadDesign(id), db);
      expect(spec.violations.map((check) => check.id), id).toEqual([]);
    }
  });

  it('never asserts isolation across the length of the cable', () => {
    for (const id of listDesignIds()) {
      const spec = deriveTestSpec(loadDesign(id), db);
      for (const check of spec.isolationChecks) {
        const sides = new Set([check.a.side, check.b.side]);
        sides.delete('both');
        expect(sides.size, `${id} ${check.id}`).toBeLessThanOrEqual(1);
      }
    }
  });
});

/* ------------------------------------------------------------------ *
 * Deliberate opens
 * ------------------------------------------------------------------ */

describe('deliberate opens', () => {
  it('reports the spare core cut at the board end, citing the design note', () => {
    const spec = deriveTestSpec(loadDesign('de9-terminal-board'), db);
    expect(spec.openChecks.some((check) => check.key === 'w1:pair-2.b@b')).toBe(true);
  });

  it('never reports a terminal as both open and on a net', () => {
    for (const id of listDesignIds()) {
      const spec = deriveTestSpec(loadDesign(id), db);
      const wired = new Set(spec.ports.filter((port) => port.net !== undefined).map((p) => p.key));
      for (const check of spec.openChecks) {
        expect(wired.has(check.key), `${id} ${check.key}`).toBe(false);
      }
    }
  });
});

/* ------------------------------------------------------------------ *
 * Catalog-wide properties
 * ------------------------------------------------------------------ */

describe.each(listDesignIds())('%s', (id) => {
  const spec = deriveTestSpec(loadDesign(id), db);

  it('produces at least one continuity assertion', () => {
    expect(spec.netChecks.length + spec.pathChecks.length).toBeGreaterThan(0);
  });

  it('gives every check a rationale and an expectation', () => {
    const all = [
      ...spec.netChecks,
      ...spec.pathChecks,
      ...spec.isolationChecks,
      ...spec.openChecks,
    ];
    for (const check of all) {
      expect(check.rationale.length, check.id).toBeGreaterThan(20);
      expect(check.expected.length, check.id).toBeGreaterThan(5);
    }
  });

  it('agrees with itself about which paths a meter reads', () => {
    for (const check of spec.pathChecks) {
      expect(check.dcContinuous).toBe(check.behaviour.dcContinuous);
      if (!check.dcContinuous) expect(check.expected).not.toMatch(/^Continuity —/);
    }
    expect(spec.summary.nonDcPaths).toBe(
      spec.pathChecks.filter((check) => !check.dcContinuous).length,
    );
  });

  it('renders an HTML fragment with no external references', () => {
    const html = testSpecToHtml(spec);
    expect(html).toMatch(/^<section class="cs-section cs-testspec">/);
    expect(html).toMatch(/<\/section>$/);
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).not.toMatch(/<script/i);
  });

  it('keeps the meter verdict in the rendered output', () => {
    const markdown = testSpecToMarkdown(spec);
    for (const check of spec.pathChecks.filter((c) => !c.dcContinuous)) {
      expect(markdown).toContain(check.from.text);
    }
    if (spec.summary.nonDcPaths > 0) expect(markdown).toContain('OPEN');
  });
});

describe('the electrical section (declared currents only)', () => {
  it('is absent when no current is declared and printed, with its warnings, when one is', () => {
    const design = loadDesign('de9-crossover');
    const plain = deriveTestSpec(design, db);
    expect(plain.electrical.rows).toEqual([]);
    expect(testSpecToMarkdown(plain)).not.toContain('Electrical');

    const withCurrent = structuredClone(db);
    const connector = withCurrent.connectors.find((c) => c.id === 'de9-female')!;
    connector.pins = connector.pins.map((p) => (p.id === '3' ? { ...p, currentA: 9 } : p));
    const spec = deriveTestSpec(design, withCurrent);
    expect(spec.electrical.rows.length).toBeGreaterThan(0);
    expect(testSpecToMarkdown(spec)).toContain('Electrical — declared currents');
    expect(testSpecToHtml(spec)).toContain('cs-table--electrical');
    expect(spec.issues.map((i) => i.code)).toContain('conductor-ampacity');
  });
});

describe('bench instructions with incomplete or conflicting evidence', () => {
  it('flags a disputed copper link even when both native nets are dead ends', () => {
    const board = {
      id: 'split-board', label: 'Split board', partNumber: 'TEST-1', revision: 'A', src: 'fixture',
      terminals: [{ id: 'IN' }, { id: 'OUT' }], internalLinks: [{ from: 'IN', to: 'OUT' }],
      netlist: { src: 'fixture', terminals: { IN: 'LEFT', OUT: 'RIGHT' }, parts: [] },
    };
    const design: CableDesign = {
      ...loadDesign('de9-crossover'),
      instances: { connectors: [{ id: 'j1', def: 'de9-male' }], segments: [], components: [], pcbas: [{ id: 'u1', def: board.id }], mechanical: [] },
      joints: ['IN', 'OUT'].map((terminal, i) => ({ a: { instance: 'j1', terminal: String(i + 1) }, b: { instance: 'u1', terminal } })),
    };
    const spec = deriveTestSpec(design, { ...db, pcbas: [board] });
    expect(spec.netChecks).toEqual([]);
    expect(spec.pathChecks).toEqual([]);
    expect(spec.boardTrace?.findings).toContainEqual(expect.objectContaining({ code: 'trace-declared-copper-split' }));
    expect(spec.issues.some((i) => i.message.includes('IN–OUT') && i.message.includes('LEFT, RIGHT'))).toBe(true);
    expect(testSpecToMarkdown(spec)).toContain('Unresolved');
    expect(testSpecToHtml(spec)).not.toContain('meter beeps');
  });

  it.each([['first', 'last'], ['z', 'a']])('preserves the exposed ends of %s and %s through a resistor', async (left, right) => {
    const { deriveContinuityExport } = await import('../src/exports/continuity.ts');
    const design = structuredClone(loadDesign('dc-led-lead'));
    design.instances.connectors = [];
    design.instances.segments = [left, right].map((id) => ({ id, def: 'dc-2core-24awg', lengthMm: 100 }));
    design.joints = [
      { a: { instance: left, terminal: 'red', end: 'b' }, b: { instance: 'r1', terminal: 'a' } },
      { a: { instance: right, terminal: 'red', end: 'a' }, b: { instance: 'r1', terminal: 'b' } },
      { a: { instance: left, terminal: 'black', end: 'b' }, b: { instance: right, terminal: 'black', end: 'a' } },
    ];
    const spec = deriveTestSpec(design, db);
    const check = path(spec, `${left}:red@a`, `${right}:red@b`);
    expect(check.behaviour.ohms).toBe(150);
    expect(check.from.text).toMatch(/end [AB]/);
    const output = deriveContinuityExport(design, db);
    expect(output.connections).toContainEqual(expect.objectContaining({ expect: 'resistance', ohms: 150 }));
    expect(output.points.map((point) => point.id)).toEqual(expect.arrayContaining([`${left}.red@a`, `${right}.red@b`]));
  });

  it.each([['de9-crossover', 'w1:drain@b', 'j2:'], ['de9-terminal-board', 'w1:pair-2.b@b', 'u1:']] as const)('checks local insulation on %s', (id, key, target) => {
    const cut = deriveTestSpec(loadDesign(id), db).openChecks.find((row) => row.key === key);
    expect(cut?.expected).toContain('cutback and insulation');
    expect(cut?.expected).toContain(target);
    expect(cut?.expected).not.toContain('no continuity to anything');
  });
});
