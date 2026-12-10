/**
 * The assembly view's profile lookup for a plug with a mechanical attached (`specs/assembly-art.md`,
 * Lookup 1). A part that covers the connector (a shell, a boot, a mold body) stands in for it: its
 * own profile, else the generic outline. Any other attached part (a label sleeve, a jackscrew)
 * with no profile leaves the connector's own art in place.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { loadDb, loadDesign } from '@wirehub/catalog';
import type { CableDesign, Db, MechanicalInstance } from '@wirehub/model';

import { registerDrawingArt, renderDrawingSheet, type ProfileArt } from '../src/index.ts';

const base = loadDb();
const db: Db = {
  ...base,
  mechanicals: [
    ...(base.mechanicals ?? []),
    { id: 'label-sleeve-test', label: 'Printed label sleeve', kind: 'other', src: 'synthetic example' },
    { id: 'boot-test', label: 'Strain relief boot', kind: 'boot', src: 'synthetic example' },
    { id: 'mold-test', label: 'Plug overmold', kind: 'other', mould: { body: 'outer' }, src: 'synthetic example' },
  ],
};

/** de9-crossover (a DE-9 at each end) with these mechanicals in place of its backshells and jackscrews */
function withMechanicals(mechanical: readonly MechanicalInstance[]): CableDesign {
  const design = loadDesign('de9-crossover');
  return { ...design, instances: { ...design.instances, mechanical: [...mechanical] } };
}

/** a box `width` mm long and 12 mm high, the cable leaving at its left: the width tells two profiles apart */
function box(label: string, width: number): ProfileArt {
  const d = `M0 -6L${width} -6L${width} 6L0 6Z`;
  return {
    label,
    units: 'mm',
    view: 'side',
    views: { side: { box: [0, -6, width, 6], fills: [{ d, role: 'body' }], edges: d, exit: [0, 0], mating: [width, 0] } },
    src: 'synthetic example',
  };
}

const CONNECTOR = box('test DE-9', 31);
const SHELL = box('test backshell', 43);

let off: (() => void) | undefined;
afterEach(() => {
  off?.();
  off = undefined;
});

/** the plug drawn for a designator: its group's opening tag and what follows, up to the next part */
function plug(svg: string, ref: string): string {
  const at = svg.indexOf(`<g class="ra-assembly-part" data-ref="${ref}"`);
  expect(at).toBeGreaterThan(-1);
  const next = svg.indexOf('<g class="ra-assembly-part"', at + 1);
  return svg.slice(at, next === -1 ? undefined : next);
}
const tag = (part: string): string => part.slice(0, part.indexOf('>') + 1);

describe('the profile of a plug with a mechanical attached', () => {
  it('is its own with nothing attached', () => {
    off = registerDrawingArt({ profiles: { 'de9-female': CONNECTOR } });
    const p1 = plug(renderDrawingSheet(withMechanicals([]), db), 'P1');
    expect(tag(p1)).not.toContain('data-generic');
    expect(p1).toContain(CONNECTOR.views.side!.edges);
  });

  it('stays its own under a part that does not cover it', () => {
    off = registerDrawingArt({ profiles: { 'de9-female': CONNECTOR } });
    const bare = renderDrawingSheet(withMechanicals([]), db);
    for (const def of ['label-sleeve-test', 'jackscrew-4-40']) {
      const svg = renderDrawingSheet(withMechanicals([{ id: 'm1', def, qty: 1, attachedTo: 'j1' }]), db);
      // drawn exactly as the plug with nothing attached
      expect(tag(plug(svg, 'P1'))).toBe(tag(plug(bare, 'P1')));
      expect(plug(svg, 'P1')).toContain(CONNECTOR.views.side!.edges);
    }
  });

  it('is the generic outline under a shell, a boot or a mold with no profile', () => {
    off = registerDrawingArt({ profiles: { 'de9-female': CONNECTOR } });
    for (const def of ['de9-backshell', 'boot-test', 'mold-test']) {
      const svg = renderDrawingSheet(withMechanicals([{ id: 'm1', def, qty: 1, attachedTo: 'j1' }]), db);
      expect(tag(plug(svg, 'P1'))).toContain('data-generic="1"');
      expect(plug(svg, 'P1')).not.toContain(CONNECTOR.views.side!.edges);
      // the other end has nothing attached
      expect(tag(plug(svg, 'P2'))).not.toContain('data-generic');
    }
  });

  it("is the shell's profile where it has one, a label sleeve beside it or not", () => {
    off = registerDrawingArt({ profiles: { 'de9-female': CONNECTOR, 'de9-backshell': SHELL } });
    const shell: MechanicalInstance = { id: 'm1', def: 'de9-backshell', qty: 1, attachedTo: 'j1' };
    const sleeve: MechanicalInstance = { id: 'm2', def: 'label-sleeve-test', qty: 1, attachedTo: 'j1' };
    for (const mechanical of [[shell], [sleeve, shell], [shell, sleeve]]) {
      const p1 = plug(renderDrawingSheet(withMechanicals(mechanical), db), 'P1');
      expect(tag(p1)).not.toContain('data-generic');
      expect(p1).toContain(SHELL.views.side!.edges);
      expect(p1).not.toContain(CONNECTOR.views.side!.edges);
    }
  });

  it('is the generic outline under a shell with no profile, a label sleeve beside it or not', () => {
    off = registerDrawingArt({ profiles: { 'de9-female': CONNECTOR } });
    const shell: MechanicalInstance = { id: 'm1', def: 'de9-backshell', qty: 1, attachedTo: 'j1' };
    const sleeve: MechanicalInstance = { id: 'm2', def: 'label-sleeve-test', qty: 1, attachedTo: 'j1' };
    for (const mechanical of [[sleeve, shell], [shell, sleeve]]) {
      expect(tag(plug(renderDrawingSheet(withMechanicals(mechanical), db), 'P1'))).toContain('data-generic="1"');
    }
  });
});
