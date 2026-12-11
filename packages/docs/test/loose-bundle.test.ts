import { describe, expect, it } from 'vitest';

import { loadDb, loadDesign } from '@wirehub/catalog';
import type { CableDesign } from '@wirehub/model';

import { cutListTable, deriveBom, deriveBomSheet, deriveDrawing, deriveMass, designAtTrunkLength, looseCutRows, renderBuildSheet, unaccountedInstances, wireListTable } from '../src/index.ts';
import { LOOSE, looseHarness, looseHarnessWithLead, withLooseWires } from '../../model/test/fixtures/loose-bundle.ts';

const db = withLooseWires(loadDb());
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

describe('the BOM of a loose bundle', () => {
  const bom = deriveBom(looseHarness(), db);
  const wires = bom.lines.filter((l) => l.category === 'wire');

  it('lists each wire and the loom by total length, and no line for the bundle', () => {
    expect(wires.map((l) => [l.partNumber, l.label, l.qty, l.totalMm, l.detail])).toEqual([
      ['WIR-00901', 'Hook-up wire, 24 AWG, PVC, red', 1, 875, '1 cut'],
      ['WIR-00902', 'Hook-up wire, 24 AWG, PVC, black', 1, 875, '1 cut'],
      ['WIR-00903', 'Hook-up wire, 24 AWG, PVC, white', 1, 720, '1 cut'],
      ['WIR-00910', 'Braided sleeve, PET, 6 mm', 1, 1020, '3 pieces, cut to each run'],
      [undefined, '24 AWG wire, green', 1, 720, '1 cut'],
    ]);
    expect(wires.some((l) => l.label === 'Four hook-up wires in braided loom')).toBe(false);
    expect(wires.every((l) => l.location === 'Four hook-up wires in braided loom')).toBe(true);
  });

  it('says which wire has no stock named, and accounts for every instance', () => {
    expect(bom.gaps).toEqual(["wire 'Four hook-up wires in braided loom': no stock is named for 'green' (cutFrom), so it is listed without a part number"]);
    expect(unaccountedInstances(looseHarness(), bom)).toEqual([]);
  });

  it('sums a second cut of the same wire into its line', () => {
    const red = deriveBom(looseHarnessWithLead(), db).lines.find((l) => l.partNumber === 'WIR-00901');
    expect([red?.qty, red?.totalMm, red?.detail, red?.provenance]).toEqual([1, 1065, '2 cuts', ['w1', 'w2', 'w4']]);
  });

  it('weighs each wire by its own stock, and leaves the unnamed one unknown', () => {
    const mass = deriveMass(looseHarness(), db);
    const of = (label: string) => mass.lines.find((l) => l.label === label);
    expect(of('Hook-up wire, 24 AWG, PVC, red')?.g).toBeCloseTo(3.1 * 0.875, 4);
    expect(of('Braided sleeve, PET, 6 mm')?.g).toBeCloseTo(4 * 1.02, 4);
    expect(of('24 AWG wire, green')?.g).toBeNull();
  });

  it('prints the sheet lines with the reason an unnamed wire has no number', () => {
    const lines = deriveBomSheet(looseHarness(), db, { depictions: false }).lines.filter((l) => l.section === 'wire');
    expect(lines.map((l) => [l.sku, l.state, l.wire?.mm, l.reason])).toEqual([
      ['WIR-00901', 'mapped', 875, undefined],
      ['WIR-00902', 'mapped', 875, undefined],
      ['WIR-00903', 'mapped', 720, undefined],
      ['WIR-00910', 'mapped', 1020, undefined],
      [undefined, 'unmapped', 720, 'the bundle names no stock for it (cutFrom)'],
    ]);
  });
});

describe('the build sheet of a loose bundle', () => {
  const sheet = text(renderBuildSheet(looseHarnessWithLead(), db, { depictions: false }));

  it('pulls each wire and the loom by length', () => {
    const kit = between(sheet, 'Parts to pull', 'Tools');
    expect(kit).toContain('1065 mm | WIR-00901 | Hook-up wire, 24 AWG, PVC, red');
    expect(kit).toContain('720 mm | WIR-00903 | Hook-up wire, 24 AWG, PVC, white');
    expect(kit).toContain('1210 mm | WIR-00910 | Braided sleeve, PET, 6 mm');
    expect(kit).toContain('720 mm | — | 24 AWG wire, green');
  });

  it('cuts the loom to each run and has no cable piece', () => {
    const cut = between(sheet, '| Cut |', 'Cut wires');
    expect(cut).toContain('Loom, trunk | WIR-00910 | Braided sleeve, PET, 6 mm | 575 mm');
    expect(cut).toContain('Loom, supply lead | WIR-00910 | Braided sleeve, PET, 6 mm | 190 mm');
    expect(cut).not.toContain('Four hook-up wires in braided loom');
  });

  it('cuts each wire once, end to end, and says what each end lands on', () => {
    const cut = between(sheet, 'Cut wires', 'Prep');
    expect(cut).toContain('Red | 24 AWG | WIR-00901 | 875 mm | 2 ft 10.4 in | J1 pin 1; splice to W4 red (source end) | J2 pin 1');
    expect(cut).toContain('White | 24 AWG | WIR-00903 | 720 mm | 2 ft 4.3 in | J1 pin 3 | J3 pin 1');
    expect(cut).toContain('Red | 24 AWG | WIR-00901 | 190 mm | 7.5 in | splice to W1 red (source end) | J4 pin 1');
  });

  it('preps the bundle once, with no jacket to strip', () => {
    expect(sheet.split('Prep — wires (Four hook-up wires in braided loom)').length - 1).toBe(1);
    expect(sheet).toContain('Cut each wire to its length in the cut table; strip both ends to the strip lengths shown; do not nick strands.');
    expect(sheet).toContain('Cut the loom to each run and pull it over the wires before the far end is terminated.');
    expect(sheet).not.toContain('strip the outer jacket');
    expect(sheet).not.toMatch(/foil|[Dd]rain:/);
  });
});

describe('the drawing and the exports of a loose bundle', () => {
  it('lists wires and the loom on the drawing BOM in place of the cable', () => {
    const rows = deriveDrawing(looseHarness(), db).bom;
    expect(rows.some((r) => r.reference === 'CABLE' || r.reference.startsWith('LEAD'))).toBe(false);
    expect(rows.filter((r) => r.reference === 'WIRE' || r.reference === 'LOOM').map((r) => [r.reference, r.material, r.qty])).toEqual([
      ['WIRE', 'HOOK-UP WIRE, 24 AWG, PVC, RED, 875 MM', 'X'],
      ['WIRE', 'HOOK-UP WIRE, 24 AWG, PVC, BLACK, 875 MM', 'X'],
      ['WIRE', 'HOOK-UP WIRE, 24 AWG, PVC, WHITE, 720 MM', 'X'],
      ['WIRE', '24 AWG WIRE, GREEN, 720 MM', 'X'],
      ['LOOM', 'BRAIDED SLEEVE, PET, 6 MM, 1020 MM', 'X'],
    ]);
  });

  it('writes the cut list a row per wire and per piece of loom', () => {
    const rows = cutListTable(looseHarness(), db).rows;
    expect(rows.map((r) => [r[0], r[2], r[3], r[5], r[7]])).toEqual([
      ['WIR-00910', 'loom, branch', 145, 1, 'w3'],
      ['WIR-00910', 'loom, main run', 300, 1, 'w2'],
      ['WIR-00910', 'loom, trunk', 575, 1, 'w1'],
      ['WIR-00902', 'Black: J1 pin 2 to J2 pin 2 · 0 V', 875, 1, 'w1 w2'],
      ['WIR-00901', 'Red: J1 pin 1 to J2 pin 1 · +V', 875, 1, 'w1 w2'],
      ['WIR-00903', 'White: J1 pin 3 to J3 pin 1 · +V', 720, 1, 'w1 w3'],
      ['', 'Green: J1 pin 4 to J3 pin 2 · 0 V', 720, 1, 'w1 w3'],
    ]);
  });

  it('names each conductor of the wire list by the stock it is cut from', () => {
    const rows = wireListTable(looseHarness(), db).rows.filter((r) => r[0] === 'w1');
    expect(rows.map((r) => [r[1], r[2], r[3]])).toEqual([
      ['WIR-00901', 'Hook-up wire, 24 AWG, PVC, red', 'red'],
      ['WIR-00902', 'Hook-up wire, 24 AWG, PVC, black', 'black'],
      ['WIR-00903', 'Hook-up wire, 24 AWG, PVC, white', 'white'],
      ['', 'Four hook-up wires in braided loom', 'green'],
    ]);
  });

  it('gives the cut rows as data', () => {
    const rows = looseCutRows(looseHarness(), db);
    expect(rows.map((r) => [r.name, r.gauge, r.stockPartNumber, r.length?.mm, r.from, r.to])).toEqual([
      ['Red', '24 AWG', 'WIR-00901', 875, 'J1 pin 1', 'J2 pin 1 · +V'],
      ['Black', '24 AWG', 'WIR-00902', 875, 'J1 pin 2', 'J2 pin 2 · 0 V'],
      ['White', '24 AWG', 'WIR-00903', 720, 'J1 pin 3', 'J3 pin 1 · +V'],
      ['Green', '24 AWG', undefined, 720, 'J1 pin 4', 'J3 pin 2 · 0 V'],
    ]);
  });
});

describe('a loose bundle at another trunk length', () => {
  it('cuts the wires that run along the trunk to the new sum', () => {
    const at = designAtTrunkLength(looseHarness(), 'w1', 1000);
    expect(looseCutRows(at, db).map((r) => r.length?.mm)).toEqual([1300, 1300, 1145, 1145]);
    expect(designAtTrunkLength(looseHarness(), undefined, 1000).instances.segments[0]?.lengthMm).toBe(575);
  });
});

describe('a design of made cable', () => {
  it('has no loose rows, kit lines or wire cut table', () => {
    const plain = loadDb();
    const design: CableDesign = loadDesign('dc-y-splitter');
    expect(looseCutRows(design, plain)).toEqual([]);
    const sheet = text(renderBuildSheet(design, plain, { depictions: false }));
    expect(sheet).not.toContain('Cut wires');
    expect(deriveBom(design, plain).lines.every((l) => l.loose === undefined)).toBe(true);
    expect(LOOSE.bundle).toBe('loose-4-wire');
  });
});
