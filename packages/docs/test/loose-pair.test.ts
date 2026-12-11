/**
 * A hand-twisted pair of a loose bundle on the documents: the two wires next to each other in the
 * build sheet's Cut wires table, each naming the other; a prep step to twist them before they go
 * into the loom; the pair group in the cut list export. Always shown: there is no option.
 */

import { describe, expect, it } from 'vitest';

import { loadDb } from '@wirehub/catalog';

import { prepSteps } from '../src/bench/standard-work.ts';
import { CUT_LIST_HEADERS, CUT_LIST_PAIR_HEADER, cutListTable, looseCutRows, looseTwistNames, renderBuildSheet } from '../src/index.ts';
import { LOOSE_PAIR, looseHarness, looseHarnessWithLead, loosePairHarness, withLoosePair } from '../../model/test/fixtures/loose-bundle.ts';

const db = withLoosePair(loadDb());
const text = (html: string): string =>
  html
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/<svg[\s\S]*?<\/svg>/g, '')
    .replace(/<[^>]+>/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '')
    .join(' | ');
const between = (all: string, from: string, to: string): string => all.slice(all.indexOf(from), all.indexOf(to, all.indexOf(from)));

describe('the cut rows of a hand-twisted pair', () => {
  const rows = looseCutRows(loosePairHarness(), db);

  it('name the pair on its two wires, each with its partner', () => {
    expect(rows.map((r) => [r.name, r.length?.mm, r.pair?.group, r.pair?.text])).toEqual([
      ['Red', 650, undefined, undefined],
      ['Black', 650, undefined, undefined],
      ['White', 520, 'data', 'Twist with Green (Data pair)'],
      ['Green', 520, 'data', 'Twist with White (Data pair)'],
    ]);
    expect(rows[2]?.pair).toEqual({ group: 'data', label: 'Data pair', partner: 'Green', text: 'Twist with Green (Data pair)' });
  });

  it('give each pair once for the prep step', () => {
    expect(looseTwistNames(rows)).toEqual(['White with Green (Data pair)']);
    expect(looseTwistNames(rows, LOOSE_PAIR.bundle)).toEqual(['White with Green (Data pair)']);
    expect(looseTwistNames(rows, 'another-bundle')).toEqual([]);
    expect(looseTwistNames(looseCutRows(looseHarness(), db))).toEqual([]);
  });
});

describe('the build sheet of a bundle with a hand-twisted pair', () => {
  const html = renderBuildSheet(loosePairHarness(), db, { depictions: false });
  const sheet = text(html);

  it('lists the pair\'s two wires together in the Cut wires table, each marked as a pair to twist', () => {
    const cut = between(sheet, 'Cut wires', 'Prep');
    expect(cut).toContain('Wire | Twisted pair | Gauge | Stock | Cut | ft · in | From | To');
    expect(cut).toContain('White | Twist with Green (Data pair) | 24 AWG | WIR-00903 | 520 mm | 1 ft 8.5 in | J1 pin 3 | J3 pin 1');
    expect(cut).toContain('Green | Twist with White (Data pair) | 24 AWG | WIR-00904 | 520 mm | 1 ft 8.5 in | J1 pin 4 | J3 pin 2');
    expect(cut.indexOf('White | Twist with Green')).toBeLessThan(cut.indexOf('Green | Twist with White'));
    expect(cut).toContain('Red | 24 AWG | WIR-00901 | 650 mm');
    expect(html.match(/<tr data-pair="data">/g)?.length).toBe(2);
  });

  it('adds a prep step to twist the pair before it goes into the loom, after the cut and before the loom', () => {
    const step = 'Twist the pair together along its whole length before it goes into the loom: White with Green (Data pair).';
    expect(sheet).toContain(step);
    expect(sheet.indexOf('Cut each wire to its length in the cut table')).toBeLessThan(sheet.indexOf(step));
    expect(sheet.indexOf(step)).toBeLessThan(sheet.indexOf('Cut the loom to each run'));
  });

  it('follows no option: the pair is shown whatever the drawing details say', () => {
    expect(renderBuildSheet(loosePairHarness(), db, { depictions: false, drawing: {} })).toBe(html);
  });
});

describe('a bundle without a pair', () => {
  it('has no pair column and no twisting step', () => {
    const sheet = text(renderBuildSheet(looseHarnessWithLead(), db, { depictions: false }));
    expect(between(sheet, 'Cut wires', 'Prep')).toContain('Wire | Gauge | Stock | Cut | ft · in | From | To');
    expect(sheet).not.toContain('Twist');
  });
});

describe('the prep steps', () => {
  const bundle = db.wires.find((w) => w.id === LOOSE_PAIR.bundle)!;

  it('say "each pair" for more than one, and nothing for none', () => {
    const steps = prepSteps(bundle, false, db, { soldered: false, twisted: ['White with Green (Data pair)', 'Yellow with Blue'] }).map((s) => s.text);
    expect(steps[1]).toBe('Twist each pair together along its whole length before it goes into the loom: White with Green (Data pair); Yellow with Blue.');
    expect(prepSteps(bundle, false, db, { soldered: false }).some((s) => s.text.startsWith('Twist'))).toBe(false);
  });
});

describe('the cut list export', () => {
  it('carries the pair group in a last column, empty for every other piece', () => {
    const table = cutListTable(loosePairHarness(), db);
    expect(table.headers).toEqual([...CUT_LIST_HEADERS, CUT_LIST_PAIR_HEADER]);
    const at = table.headers.indexOf('pair');
    expect(table.rows.map((r) => [r[2], r[3], r[at]])).toEqual([
      ['loom, data run', 120, ''],
      ['loom, supply run', 250, ''],
      ['loom, trunk', 400, ''],
      ['Black: J1 pin 2 to J2 pin 2 · 0 V', 650, ''],
      ['Green: J1 pin 4 to J3 pin 2', 520, 'data'],
      ['Red: J1 pin 1 to J2 pin 1 · +V', 650, ''],
      ['White: J1 pin 3 to J3 pin 1', 520, 'data'],
    ]);
  });

  it('keeps its columns as they were for a design with no hand-twisted pair', () => {
    const plain = cutListTable(looseHarness(), db);
    expect(plain.headers).toEqual(CUT_LIST_HEADERS);
    expect(plain.rows.every((r) => r.length === CUT_LIST_HEADERS.length)).toBe(true);
  });
});
