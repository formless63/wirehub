/**
 * The test spec's deliberate opens at a breakout: a conductor that passes through uncut is tested
 * end to end and has no open end at the mould; a conductor the breakout leaves unconnected is
 * still listed. Synthetic fixture on starter-catalog parts.
 */

import { loadDb } from '@wirehub/catalog';
import type { CableDesign } from '@wirehub/model';
import { describe, expect, it } from 'vitest';

import { baseExport, renderBuildSheet } from '../src/index.ts';
import { deriveTestSpec } from '../src/test-spec.ts';
import { testSpecToMarkdown } from '../src/test-spec-render.ts';
import { throughBreakoutDesign } from '../../model/test/fixtures/through-breakout.ts';

const db = loadDb();
const opens = (design: CableDesign): string[] => deriveTestSpec(design, db).openChecks.map((c) => `${c.key} ${c.openKind}`);

describe('deliberate opens at a breakout', () => {
  it('lists the drain the breakout leaves unconnected and no end of the pair that passes through', () => {
    const spec = deriveTestSpec(throughBreakoutDesign(), db);
    expect(spec.openChecks.map((c) => `${c.key} ${c.openKind}`)).toEqual(['w1:drain@a unterminated', 'w1:drain@b unterminated']);
    expect(spec.summary.opens).toBe(2);
  });

  it('still tests the through pair from the terminal block to the far plug', () => {
    const spec = deriveTestSpec(throughBreakoutDesign(), db);
    expect(spec.netChecks.map((c) => c.ports.map((p) => p.key).join(' '))).toEqual(['j1:1 j2:1', 'j1:2 j2:2', 'j1:3 j3:1', 'j1:4 j3:2']);
    expect(spec.violations).toEqual([]);
  });

  it('gives the same list for a through entry per conductor as for one entry for the pair', () => {
    const design = throughBreakoutDesign();
    const breakout = design.instances.breakouts![0]!;
    breakout.conductors = breakout.conductors.flatMap((c) =>
      c.path === 'pair-1' ? [{ ...c, path: 'pair-1.a' }, { ...c, path: 'pair-1.b' }] : [c],
    );
    expect(opens(design)).toEqual(['w1:drain@a unterminated', 'w1:drain@b unterminated']);
  });

  it('prints only the drain under "Deliberately open" on the build sheet', () => {
    const html = renderBuildSheet(throughBreakoutDesign(), db, { depictions: false });
    const list = /Deliberately open.*?<ul class="cs-notes">(.*?)<\/ul>/s.exec(html)?.[1] ?? '';
    const lines = [...list.matchAll(/<li>(.*?)<\/li>/gs)].map((m) => m[1]!.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
    expect(lines).toEqual(['W1 drain (source end) — not terminated', 'W1 drain (destination end) — not terminated']);
  });

  it('writes only the drain as open rows in the continuity export and the test spec document', () => {
    const design = throughBreakoutDesign();
    const rows = (baseExport('continuity.csv')!.render(design, db).body as string).trim().split(/\r?\n/).filter((r) => r.startsWith('open,'));
    expect(rows.map((r) => r.split(',')[1])).toEqual(['open/w1:drain@a', 'open/w1:drain@b']);
    expect(testSpecToMarkdown(deriveTestSpec(design, db))).not.toMatch(/pair 1[^|\n]*\((source|destination) end\)/);
  });

  it('reads a through conductor that is open at one end of the run as cut back there', () => {
    const design = throughBreakoutDesign();
    design.joints = design.joints.filter((j) => !(j.a.instance === 'j1' && j.a.terminal === '1'));
    expect(opens(design)).toEqual(['w1:pair-1.a@a cut-end', 'w1:drain@a unterminated', 'w1:drain@b unterminated', 'j1:1 unused-pin']);
  });

  it('reads a through conductor that is joined at neither end of the run as not terminated', () => {
    const design = throughBreakoutDesign();
    design.joints = design.joints.filter((j) => !(j.a.instance === 'j1' && j.a.terminal === '1') && !(j.b.instance === 'j2' && j.b.terminal === '1'));
    const listed = opens(design);
    expect(listed).toContain('w1:pair-1.a@a unterminated');
    expect(listed.filter((line) => line.startsWith('w1:pair-1.a@b') || line.startsWith('w2:pair-1.a@a'))).toEqual([]);
  });
});
