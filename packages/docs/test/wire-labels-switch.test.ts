/**
 * The generated wire labels switched off: per design (`wireLabels`) and for the hub (the title
 * block's `wireLabels`), the design's own setting first. Off drops every generated label from
 * the label exports, the build sheet and the formboard; text written for an end or a core still
 * prints, and a run keeps its designation.
 */

import { loadDb, loadDesign, listDesignIds } from '@wirehub/catalog';
import { integrityIssues, validateDesign, withWireLabels, type CableDesign } from '@wirehub/model';
import { describe, expect, it } from 'vitest';

import {
  buildSheetMarkdown,
  deriveFormboard,
  deriveLabels,
  baseExport,
  labelSheetSvg,
  lbxExport,
  registerDrawingArt,
  renderBuildSheet,
  runDesignations,
  wireLabelsMode,
} from '../src/index.ts';

const db = loadDb();
const base = (): CableDesign => loadDesign('dc-y-splitter');
const off = (): CableDesign => withWireLabels(base(), 'off');

describe('the generated wire labels switch', () => {
  it('is on when neither the design nor the hub says, and every bundled design is untouched', () => {
    for (const id of listDesignIds()) {
      const design = loadDesign(id);
      expect(design.wireLabels).toBeUndefined();
      expect(wireLabelsMode(design)).toBe('on');
      expect(deriveLabels(withWireLabels(design, 'on'), db)).toEqual(deriveLabels(design, db));
    }
  });

  it('off drops every generated label and keeps the runs designated', () => {
    expect(deriveLabels(base(), db).length).toBe(6);
    expect(deriveLabels(off(), db)).toEqual([]);
    expect([...runDesignations(off(), db)]).toEqual([...runDesignations(base(), db)]);
    expect([...runDesignations(off(), db).values()]).toEqual(['W1', 'W2', 'W3']);
  });

  it('text written for an end or a core is authored, and still prints', () => {
    const design = off();
    const trunk = design.instances.segments[0]!;
    trunk.endLabels = { b: ['TO SPLITTER', 'bay 2'] };
    trunk.coreLabels = { 'pair-1.a': 'SUPPLY +' };
    const labels = deriveLabels(design, db);
    expect(labels.map((l) => l.id)).toEqual([`${trunk.id}/b`, `${trunk.id}/a/pair-1.a`, `${trunk.id}/b/pair-1.a`]);
    expect(labels[0]!.lines).toEqual(['TO SPLITTER', 'bay 2']);
    // the same labels as with the switch on, less the generated ones
    const on = withWireLabels(design, 'on');
    expect(deriveLabels(on, db).filter((l) => labels.some((k) => k.id === l.id))).toEqual(labels);
  });

  it('leaves the build sheet, its plain text, the CSV and the formboard without them', () => {
    expect(renderBuildSheet(base(), db, { depictions: false })).toContain('data-labels="wire"');
    const sheet = renderBuildSheet(off(), db, { depictions: false });
    expect(sheet).not.toContain('data-labels="wire"');
    expect(sheet).not.toContain('Wire labels');
    expect(buildSheetMarkdown(base(), db)).toContain('## Wire labels');
    expect(buildSheetMarkdown(off(), db)).not.toContain('## Wire labels');

    const csv = baseExport('labels.csv')!.render(off(), db, {});
    expect(String(csv.body).trim().split('\n')).toHaveLength(1);

    const on = deriveFormboard(base(), db);
    const board = deriveFormboard(off(), db);
    expect(on.markers.filter((m) => m.kind === 'label')).toHaveLength(6);
    expect(board.markers.filter((m) => m.kind === 'label')).toEqual([]);
    expect(board.runs.map((r) => r.designation)).toEqual(on.runs.map((r) => r.designation));
    expect(board.markers.filter((m) => m.kind !== 'label')).toEqual(on.markers.filter((m) => m.kind !== 'label'));
  });

  it('an empty label list still makes a sheet and an empty tape set', () => {
    expect(labelSheetSvg(deriveLabels(off(), db))).toContain('data-pages="1"');
    expect(lbxExport(deriveLabels(off(), db), { preset: 'tze-12-231' }).fileName).toMatch(/\.zip$/);
  });

  it('the hub turns them off for a design that does not say, and a design turns them back on', () => {
    const before = renderBuildSheet(base(), db, { depictions: false });
    const unregister = registerDrawingArt({ titleBlock: { wireLabels: 'off' } });
    try {
      expect(wireLabelsMode(base())).toBe('off');
      expect(deriveLabels(base(), db)).toEqual([]);
      const on = withWireLabels(base(), 'on');
      expect(wireLabelsMode(on)).toBe('on');
      expect(deriveLabels(on, db).length).toBe(6);
    } finally {
      unregister();
    }
    expect(renderBuildSheet(base(), db, { depictions: false })).toBe(before);
  });
});

describe('wireLabels on a design', () => {
  it('sits before src, is removed by undefined, and is validated', () => {
    const design = off();
    const keys = Object.keys(design);
    expect(keys.indexOf('wireLabels')).toBe(keys.indexOf('src') - 1);
    expect(withWireLabels(design, undefined)).toEqual(base());
    expect(validateDesign(design, db).filter((i) => i.code === 'invalid-wire-labels')).toEqual([]);
    const bad = { ...base(), wireLabels: 'none' } as unknown as CableDesign;
    expect(validateDesign(bad, db).filter((i) => i.code === 'invalid-wire-labels')).toHaveLength(1);
    // a value that is neither would read as off: it refuses the save
    expect(integrityIssues(validateDesign(bad, db)).map((i) => i.code)).toEqual(['invalid-wire-labels']);
  });
});
