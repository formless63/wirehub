/**
 * The layout figure at the top of the bench build sheet: the drawing sheet's assembly
 * illustration, so the builder sees the whole part (what is on which end, which lead leaves
 * where, how long each run is) before the first cut.
 */

import { loadDb, loadDesign } from '@wirehub/catalog';
import { describe, expect, it } from 'vitest';

import { renderBuildSheet } from '../src/index.ts';
import { crimpHarness } from './fixtures/crimp-harness.ts';

const { db, design } = crimpHarness();
const sheet = renderBuildSheet(design, db, { depictions: false });

/** the layout figure's block, caption to legend */
function layout(html: string): string | undefined {
  const start = html.indexOf('<div class="cs-figwrap" data-layout>');
  if (start === -1) return undefined;
  return html.slice(start, html.indexOf('<div class="cs-stage">', start));
}

describe('the layout figure', () => {
  it('opens the sheet, before the kit', () => {
    const at = sheet.indexOf('data-layout');
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(sheet.indexOf('<div class="cs-stage">'));
    expect(sheet.match(/data-layout/g)).toHaveLength(1);
  });

  it('draws every housing and every run with its length', () => {
    const figure = layout(sheet)!;
    expect(figure).toContain('class="cs-svg cs-bench-fig cs-bench-layout"');
    for (const name of ['P1', 'P2', 'P3', 'P4']) expect(figure).toContain(`>${name}</text>`);
    for (const length of ['600 MM', '300 MM', '150 MM']) expect(figure).toContain(`>${length}</text>`);
  });

  it("names the figure's parts in the sheet's own terms", () => {
    expect(layout(sheet)).toContain('<p class="cs-legend">P1 = j1 · P2 = j2 · P3 = j3 · P4 = j4</p>');
  });

  it("leaves out the drawing sheet's balloons and the note that points at them", () => {
    const figure = layout(sheet)!;
    expect(figure).not.toContain('BOM lines');
    expect(figure).not.toContain('r="7.5"');
    expect(figure).toContain('parts to scale; cable length not to scale');
  });

  it('is only as tall as what it draws', () => {
    const [, , , width, height] = /viewBox="0 0 ([\d.]+) ([\d.]+)" width="([\d.]+)mm" height="([\d.]+)mm"/.exec(layout(sheet)!)!.map(Number);
    expect(width).toBe(180);
    expect(height).toBeLessThanOrEqual(106);
    const short = layout(renderBuildSheet(loadDesign('de9-crossover'), loadDb(), { depictions: false }))!;
    expect(Number(/height="([\d.]+)mm"/.exec(short)![1])).toBeLessThan(height!);
  });

  it('is the same figure every time', () => {
    expect(renderBuildSheet(design, db, { depictions: false })).toBe(sheet);
  });

  it('is left out where the drawing has no cable to draw', () => {
    const leads = renderBuildSheet(loadDesign('dc-y-from-leads'), loadDb(), { depictions: false });
    expect(layout(leads)).toBeUndefined();
    expect(leads).toContain('<div class="cs-stage">');
  });
});
