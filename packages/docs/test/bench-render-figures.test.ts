/**
 * A connector's supplied wire-side picture on the bench build sheet (`specs/depictions.md`
 * section 10, `specs/drawing-language.md`): the landing figure is drawn over the picture, each
 * cavity's number and its wire's colour at its anchor, and the face the sheet drew before stands
 * in whenever the picture cannot carry every landing. The picture is made up in code.
 */

import type { ConnectorDefinition } from '@wirehub/model';
import { conductorPaint } from '@wirehub/render-svg';
import { describe, expect, it } from 'vitest';

import { deriveBench, registerDrawingArt, renderBuildSheet } from '../src/index.ts';
import { depictedRender } from '../src/drawing/depiction-art.ts';
import { crimpHarness } from './fixtures/crimp-harness.ts';
import { SYNTHETIC_2X3_FACE } from './fixtures/crimp-housing-face.ts';
import { RENDER_ANCHORS, RENDER_SIZE, renderDepiction, renderSource } from './fixtures/synthetic-render.ts';

const { db, design } = crimpHarness();
const HOUSING = 'synthetic-crimp-2x3';

function landingFigure(html: string, label: string): string {
  const figure = [...html.matchAll(/<svg[^>]*class="cs-svg cs-bench-fig"[^>]*aria-label="([^"]*): landings".*?<\/svg>/gs)].find((m) => m[1]!.includes(label));
  if (figure === undefined) throw new Error(`no landing figure for ${label}`);
  return figure[0];
}

/** the sheet with the traced 2 x 3 face registered, as a hub with its own art has it */
function sheet(options: Parameters<typeof renderBuildSheet>[2]): string {
  const off = registerDrawingArt({ faces: { [HOUSING]: SYNTHETIC_2X3_FACE } });
  try {
    return renderBuildSheet(design, db, options);
  } finally {
    off();
  }
}

const j1 = deriveBench(design, db)
  .ends.flatMap((end) => end.terminations)
  .find((term) => term.instance === 'j1')!;

describe('a housing with a wire-side render', () => {
  const html = sheet({ depictions: renderSource(renderDepiction(HOUSING)) });
  const figure = landingFigure(html, '2 x 3');

  it('draws its landings over the picture', () => {
    const image = /<image class="bf-picture" href="(data:image\/png;base64,[A-Za-z0-9+/=]+)" x="0" y="0" width="([\d.]+)" height="([\d.]+)"/.exec(figure);
    expect(image).not.toBeNull();
    // fitted without stretching
    expect(Number(image![2]) / Number(image![3])).toBeCloseTo(RENDER_SIZE.width / RENDER_SIZE.height, 2);
    expect(figure).toContain('>Wire side</text>');
    // none of the traced face's own lines: the picture is the face
    expect(figure).not.toContain(SYNTHETIC_2X3_FACE.art[0]!.d);
  });

  it('puts every landing on its cavity, in the wire colour, with the cavity number beside it', () => {
    expect(j1.landings.length).toBeGreaterThan(2);
    for (const landing of j1.landings) {
      expect(figure).toContain(`<g class="bf-landing" data-n="${landing.n}" data-route="row">`);
      if (landing.element.kind === 'core') expect(figure).toContain(`fill="${conductorPaint(landing.element.colour)}" stroke="#070606"`);
    }
    // a dot on each of the six anchored cavities, landed or not, and its number on a white ground
    expect([...figure.matchAll(/<circle cx="[\d.]+" cy="[\d.]+" r="[\d.]+" fill="[^"]+" stroke="#070606"/g)]).toHaveLength(6);
    const numbers = [...figure.matchAll(/<text stroke="#ffffff"[^>]*>(\d)<\/text>/g)].map((m) => m[1]);
    expect(numbers.sort()).toEqual(['1', '2', '3', '4', '5', '6']);
  });

  it('is the same sheet every time', () => {
    expect(sheet({ depictions: renderSource(renderDepiction(HOUSING)) })).toBe(html);
  });

  it('carries an SVG render as an image, never as markup of the sheet', () => {
    const vector = landingFigure(sheet({ depictions: renderSource(renderDepiction(HOUSING, RENDER_ANCHORS, 'vector')) }), '2 x 3');
    expect(vector).toContain('<image class="bf-picture" href="data:image/svg+xml;charset=utf-8,%3Csvg');
    expect(vector).not.toContain('fill="#c8ccd2"');
  });
});

describe('falling back to the face the sheet drew before', () => {
  const before = sheet({ depictions: renderSource() });

  it('when a landed cavity has no anchor', () => {
    const landed = j1.landings[0]!.target.terminal;
    const partial = Object.fromEntries(Object.entries(RENDER_ANCHORS).filter(([id]) => id !== landed));
    expect(sheet({ depictions: renderSource(renderDepiction(HOUSING, partial)) })).toBe(before);
  });

  it('when the render has no anchors at all, or belongs to a connector the design does not use', () => {
    expect(sheet({ depictions: renderSource(renderDepiction(HOUSING, {})) })).toBe(before);
    expect(sheet({ depictions: renderSource(renderDepiction('some-other-housing')) })).toBe(before);
  });

  it('and a sheet rendered without depictions is as it was', () => {
    expect(sheet({ depictions: false })).toBe(before);
    expect(before).toContain(SYNTHETIC_2X3_FACE.art[0]!.d);
  });
});

describe('finding a connector\'s render', () => {
  const def = db.connectors.find((c) => c.id === HOUSING)!;

  it('takes the connector\'s own, then its body\'s', () => {
    const onBody: ConnectorDefinition = { ...def, body: 'synthetic-body' };
    expect(depictedRender(renderSource(renderDepiction('synthetic-body')), onBody)?.anchors).toEqual(RENDER_ANCHORS);
    const own = renderDepiction(HOUSING, { '1': { x: 1, y: 2 } });
    expect(depictedRender(renderSource(renderDepiction('synthetic-body'), own), onBody)?.anchors).toEqual({ '1': { x: 1, y: 2 } });
    expect(depictedRender(renderSource(), def)).toBeUndefined();
    expect(depictedRender(undefined, def)).toBeUndefined();
  });
});
