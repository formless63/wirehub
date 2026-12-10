/**
 * The leg a breakout's trunk continues on (`continues`) in the editor's state: the breakout panel's
 * edit is one undoable step, and the field survives the store, undo and redo, and the exported JSON.
 */

import { loadDb } from '@wirehub/catalog';
import { continuingLeg, parseDesignJson, setBreakoutContinuation, type Db } from '@wirehub/model';
import { describe, expect, it } from 'vitest';

import { mainLineDesign, mainLineUnmarked } from '../../model/test/fixtures/main-line.ts';
import { editorReducer, exportDesignJson, initialEditorState } from '../src/store.ts';

const db: Db = loadDb();
const onward = (design: Parameters<typeof continuingLeg>[0]['legs']): string | undefined => continuingLeg({ legs: design })?.segment;

describe('a breakout leg that continues the trunk, in the editor', () => {
  it('a design that has it opens and exports with it', () => {
    const state = initialEditorState(mainLineDesign(), db);
    expect(onward(state.design.instances.breakouts![0]!.legs)).toBe('w1');
    const out = parseDesignJson(exportDesignJson(state.design));
    if (!out.ok) throw new Error(out.message);
    expect(out.design.instances.breakouts![0]!.legs).toEqual([
      { segment: 'w1', end: 'a', continues: true },
      { segment: 'w3', end: 'a' },
    ]);
  });

  it('setting it is one step: undo takes it away, redo brings it back', () => {
    let state = initialEditorState(mainLineUnmarked(), db);
    expect(onward(state.design.instances.breakouts![0]!.legs)).toBeUndefined();
    state = editorReducer(state, {
      type: 'apply-design',
      design: setBreakoutContinuation(state.design, 'bk1', 'w1'),
      description: 'bk1: the trunk continues on w1',
      record: true,
    });
    expect(onward(state.design.instances.breakouts![0]!.legs)).toBe('w1');
    state = editorReducer(state, { type: 'undo' });
    expect(onward(state.design.instances.breakouts![0]!.legs)).toBeUndefined();
    state = editorReducer(state, { type: 'redo' });
    expect(onward(state.design.instances.breakouts![0]!.legs)).toBe('w1');
  });
});
