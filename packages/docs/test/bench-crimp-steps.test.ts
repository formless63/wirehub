/**
 * The bench build sheet for a hand-built crimped harness (`fixtures/crimp-harness.ts`): loose
 * wires with no jacket, every landing a crimp contact, a lead spliced onto the bundle and a third
 * and fourth housing at the far ends of their own runs. The generic steps and the end pages say
 * what that build is; a soldered, jacketed, shelled cable keeps the words it had.
 */

import { loadDb, loadDesign } from '@wirehub/catalog';
import type { CableDesign } from '@wirehub/model';
import { describe, expect, it } from 'vitest';

import { deriveBench, deriveBomSheet, deriveLabels, renderBuildSheet, trunkSides } from '../src/index.ts';
import { crimpHarness } from './fixtures/crimp-harness.ts';
import { scartAudioLead } from './fixtures/scart-audio-lead.ts';

const { db, design } = crimpHarness();
const sheet = renderBuildSheet(design, db, { depictions: false });

/** the strip figures' captions, in page order: `Strip — sensor pair, j1 end` */
function stripCaptions(html: string): string[] {
  return [...html.matchAll(/<div class="cs-figwrap__cap">Strip — ([^<]*?) <span/g)].map((m) => m[1]!);
}

/** one stage's page */
function page(html: string, stage: string): string {
  const start = html.indexOf(`data-stage="${stage}"`);
  const end = html.indexOf('<section', start);
  return html.slice(start, end === -1 ? undefined : end);
}

describe('stock with no jacket', () => {
  it('strips each conductor, not an outer jacket', () => {
    expect(sheet).toContain('Cut to length; strip each conductor at both ends to the strip lengths shown');
    expect(sheet).not.toContain('outer jacket');
  });

  it('labels the strip figure for wires, not a jacket', () => {
    expect(sheet).toContain('>wires</text>');
    expect(sheet).not.toContain('>jacket</text>');
  });

  it('keeps the jacket wording for a jacketed stock', () => {
    const jacketed = renderBuildSheet(loadDesign('de9-crossover'), loadDb(), { depictions: false });
    expect(jacketed).toContain('Cut to length; strip the outer jacket at both ends to the strip lengths shown.');
    expect(jacketed).toContain('>jacket</text>');
    expect(jacketed).not.toContain('strip each conductor');
  });
});

describe('an all-crimp build', () => {
  it('prints no solder step', () => {
    expect(sheet).not.toContain('pre-tin');
    expect(sheet).not.toContain('Solder each landing');
    expect(sheet).not.toContain('<h3 class="cs-block__h">Solder</h3>');
    expect(sheet).not.toMatch(/before soldering/i);
    // the strands are still not to be nicked
    expect(sheet).toContain('do not nick strands');
  });

  it('keeps every solder step on a soldered build', () => {
    const soldered = renderBuildSheet(loadDesign('de9-crossover'), loadDb(), { depictions: false });
    expect(soldered).toContain('Strip and pre-tin every conductor that is soldered; do not nick strands.');
    expect(soldered).toContain('<h3 class="cs-block__h">Solder</h3>');
    expect(soldered).toContain('Solder each landing with a fillet that wets both surfaces');
    expect(soldered).toContain('Slide on heat-shrink and any boot before soldering');
  });

  it('keeps the solder steps where one end is soldered, and drops the sleeve step at the crimp end only', () => {
    // a series resistor soldered in at the source end, a crimp housing at the destination
    const mixed = renderBuildSheet(loadDesign('dc-led-lead'), loadDb(), { depictions: false });
    expect(mixed).toContain('<h3 class="cs-block__h">Solder</h3>');
    const assembly = page(mixed, 'Assembly');
    expect(assembly.match(/Slide on heat-shrink/g)).toHaveLength(1);
  });

  it('strips a jacketed stock for its contacts when nothing on it is soldered', () => {
    const crimped = renderBuildSheet(loadDesign('dc-pigtail-lead'), loadDb(), { depictions: false });
    expect(crimped).toContain('Cut to length; strip the outer jacket at both ends to the strip lengths shown.');
    expect(crimped).toContain('Strip each conductor to the length its contact takes; do not nick strands.');
    expect(crimped).not.toContain('pre-tin');
  });
});

describe('the ends of a run', () => {
  it('names each end by what it lands on', () => {
    const captions = stripCaptions(sheet);
    expect(captions).toEqual(['trunk', 'sensor pair, j1 end', 'fan lead, splice onto w1', 'fan lead, plug end', 'trunk', 'sensor pair, j3 end']);
    // no lead has two ends of the same name
    expect(new Set(captions.filter((c) => c !== 'trunk')).size).toBe(4);
  });

  it('names both ends of a plug-to-plug lead apart', () => {
    const audio = scartAudioLead();
    const captions = stripCaptions(renderBuildSheet(audio.design, audio.db, { depictions: false }));
    expect(captions.filter((c) => c.startsWith('w2'))).toEqual(['w2, p1 end', 'w2, p3 end']);
  });

  it('names the mold end of a breakout leg for the run it is spliced onto', () => {
    const captions = stripCaptions(renderBuildSheet(loadDesign('dc-y-splitter'), loadDb(), { depictions: false }));
    expect(captions).toContain('channel 1 leg, splice onto w1');
    expect(captions).toContain('channel 1 leg, plug end');
  });
});

describe('a housing at the far end of its own run', () => {
  it('is grouped at the end it sits at, not where its run starts', () => {
    const bench = deriveBench(design, db);
    const at = (side: 'a' | 'b'): string[] => bench.ends.find((e) => e.side === side)!.terminations.map((t) => t.instance);
    // the pair runs from the first housing's own cavities to the third housing: that one is at the far end
    expect(at('b')).toEqual(['j2', 'j3']);
    expect(trunkSides(design, db).get('j3')).toBe('b');
  });

  it('prepares each run end on the page of the end it is at', () => {
    const bench = deriveBench(design, db);
    const ends = (side: 'a' | 'b'): string[] => bench.ends.find((e) => e.side === side)!.segmentEnds.map((s) => `${s.segment}@${s.end}`);
    expect(ends('a')).toEqual(['w1@a', 'w2@a', 'w3@a', 'w3@b']);
    expect(ends('b')).toEqual(['w1@b', 'w2@b']);
    expect(page(sheet, 'Source end')).not.toContain('j3');
    expect(page(sheet, 'Destination end')).toContain('j3 pin 1');
  });

  it('agrees with the parts list', () => {
    const where = deriveBomSheet(design, db).lines.find((l) => l.label.includes('2 x 2'))?.location;
    expect(where).toContain('Destination end');
  });

  it('follows a part hung off it', () => {
    const shelled = { ...design, instances: { ...design.instances, mechanical: [{ id: 'm1', def: 'de9-backshell', qty: 1, attachedTo: 'j3' }] } } as CableDesign;
    expect(trunkSides(shelled, db).get('m1')).toBe('b');
  });

  it('keeps a part whose runs do not place it on one side where its run starts', () => {
    // j3 fed from both a `b` end and an `a` end: its own wire ends disagree
    const joints = [...design.joints, { a: { instance: 'w3', terminal: 'red', end: 'a' }, b: { instance: 'j3', terminal: '1' } }];
    const both = { ...design, joints } as CableDesign;
    expect(trunkSides(both, db).get('j3')).toBe('a');
  });
});

describe('a housing on a lead spliced onto the cable', () => {
  it('is grouped at the end where the lead meets the cable', () => {
    const bench = deriveBench(design, db);
    const at = (side: 'a' | 'b'): string[] => bench.ends.find((e) => e.side === side)!.terminations.map((t) => t.instance);
    // the fan lead is spliced onto the bundle at the first housing: its plug is built there
    expect(at('a')).toEqual(['j1', 'j4']);
    expect(trunkSides(design, db).get('j4')).toBe('a');
  });

  it('lists its pins and strips both ends of the lead on that page', () => {
    expect(page(sheet, 'Source end')).toContain('j4 pin 1');
    expect(page(sheet, 'Source end')).toContain('fan lead, plug end');
    expect(page(sheet, 'Destination end')).not.toContain('j4');
  });

  it('is pulled for that end on the parts list', () => {
    // one housing of the kind at each end: the sensor's at the destination, the fan's at the source
    const where = deriveBomSheet(design, db).lines.find((l) => l.label.includes('1 x 2'))?.location;
    expect(where).toBe('Both ends');
  });

  it('follows a part hung off it', () => {
    const shelled = { ...design, instances: { ...design.instances, mechanical: [{ id: 'm1', def: 'de9-backshell', qty: 1, attachedTo: 'j4' }] } } as CableDesign;
    expect(trunkSides(shelled, db).get('m1')).toBe('a');
  });

  it('stays at the far end when the lead is spliced there instead', () => {
    const joints = design.joints.map((j) => (j.a.instance === 'w3' && j.b.instance === 'w1' ? { ...j, b: { ...j.b, end: 'b' } } : j));
    expect(trunkSides({ ...design, joints } as CableDesign, db).get('j4')).toBe('b');
  });

  it('holds for a plug on a breakout leg, which stays at the end its mold is at', () => {
    const y = loadDesign('dc-y-splitter');
    const sides = trunkSides(y, loadDb());
    expect(sides.get('j2')).toBe('b');
    expect(sides.get('j3')).toBe('b');
  });
});

describe('the labels of a lead with a spliced end', () => {
  const lines = (id: string): string[] => deriveLabels(design, db).find((l) => l.id === id)!.lines;

  it('names each end for what it is, the splice or the part', () => {
    expect(lines('w3/a')).toEqual(['W3-A', 'Splice end, onto W1', 'Far end: J4']);
    expect(lines('w3/b')).toEqual(['W3-B', 'J4 end', 'Far end: splice onto W1']);
  });

  it('names the run it is spliced onto as that run is labelled', () => {
    // the bundle is the trunk, so `W1`, whatever its id; here it is listed last
    const segments = [...design.instances.segments].reverse();
    const reordered = { ...design, instances: { ...design.instances, segments } } as CableDesign;
    const labels = deriveLabels(reordered, db);
    expect(labels.find((l) => l.id === 'w1/a')!.lines[0]).toBe('W1-A');
    expect(labels.find((l) => l.id === 'w3/a')!.lines).toEqual(['W2-A', 'Splice end, onto W1', 'Far end: J4']);
  });

  it('keeps to three lines of forty characters', () => {
    for (const label of deriveLabels(design, db)) {
      expect(label.lines.length).toBeLessThanOrEqual(3);
      for (const line of label.lines) expect(line.length).toBeLessThanOrEqual(40);
    }
  });

  it('leaves every other run reading source and destination', () => {
    expect(lines('w1/a')).toEqual(['W1-A', 'Source end: J1, W3', 'Destination end: J2']);
    expect(lines('w2/b')).toEqual(['W2-B', 'Destination end: J3', 'Source end: J1']);
  });

  it('leaves a breakout leg reading as it did', () => {
    const y = deriveLabels(loadDesign('dc-y-splitter'), loadDb());
    expect(y.find((l) => l.id === 'w2/a')!.lines).toEqual(['W2-A', 'Source end: W1', 'Destination end: J2']);
  });

  it('gives way to an end\'s own text', () => {
    const segments = design.instances.segments.map((s) => (s.id === 'w3' ? { ...s, endLabels: { a: ['FAN TAP'] } } : s));
    const own = deriveLabels({ ...design, instances: { ...design.instances, segments } } as CableDesign, db);
    expect(own.find((l) => l.id === 'w3/a')!.lines).toEqual(['FAN TAP']);
    expect(own.find((l) => l.id === 'w3/b')!.lines).toEqual(['W3-B', 'J4 end', 'Far end: splice onto W1']);
  });
});

describe('closing a shell', () => {
  const withShell = (base: CableDesign): CableDesign => ({ ...base, instances: { ...base.instances, mechanical: [{ id: 'm1', def: 'de9-backshell', qty: 1, attachedTo: 'j1' }] } }) as CableDesign;

  it('prints no shell step for a housing with no shell', () => {
    expect(sheet).not.toContain('Close the shell');
    expect(sheet).not.toContain('strain relief, then');
  });

  it('clamps no jacket where the wires have none', () => {
    const html = renderBuildSheet(withShell(design), db, { depictions: false });
    expect(html).toContain('Close the shell and fit the hardware listed.');
    expect(html).not.toContain('clamp the jacket');
  });

  it('clamps the jacket of a jacketed cable, as before', () => {
    const jacketed = renderBuildSheet(loadDesign('de9-crossover'), loadDb(), { depictions: false });
    expect(jacketed).toContain('Close the shell: clamp the jacket in the strain relief, then fit the hardware listed.');
  });
});
