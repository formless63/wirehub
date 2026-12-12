import { deriveBom, deriveTestSpec, TEST_PARAMETER_KEYS, TEST_PARAMETER_LABELS, type DrawingMeta, type TestCheck } from '@wirehub/docs';
import { DRAWING_FIELD_LABELS, formatLengths } from '@wirehub/editor-react';
import { diffLines, diffVersions, flattenSubassemblies, hasSubassemblies, withAssemblies, type AssemblyLibrary, stableJson, versionDb, type DesignVersionFile, type VersionContent } from '@wirehub/model';

export type ComparisonSide = VersionContent & Pick<DesignVersionFile, 'approval' | 'release' | 'drawing' | 'inputs' | 'testCriteria'>;
export interface ChangeGroup { name: string; lines: string[] }

/** Ignore generated test IDs, which renumber when another check is added. */
function testLine(check: TestCheck): string {
  switch (check.kind) {
    case 'net': return `Continuity · ${check.ports.map(p => p.text).sort().join(' ↔ ')} · ${check.signal}`;
    case 'isolation': return `${check.violated ? 'Short' : check.commoned ? 'Common' : 'Isolation'} · ${check.a.text} ↔ ${check.b.text} · ${check.rule}`;
    case 'path': return `${check.from.text} → ${check.to.text} · ${check.through.join(' → ')} · ${check.behaviour.verdict}${check.behaviour.ohms === undefined ? '' : ` · ${check.behaviour.ohms} Ω`}`;
    case 'open': return `Open · ${check.text} · ${check.openKind}`;
    case 'ground-landing': return `Ground · ${check.text}`;
  }
}

function expanded(side: ComparisonSide, library?: AssemblyLibrary) {
  if (!library) return undefined;
  // No working copies. An unpinned or incomplete branch invalidates expansion on both sides.
  const db = withAssemblies(versionDb(side.definitions), {
    working: [],
    versions: library.versions?.filter(v => v.released && v.design && v.definitions) ?? [],
  });
  const flat = flattenSubassemblies(side.design, db);
  return flat.issues.length ? undefined : flat;
}

function rows(side: ComparisonSide, flat?: ReturnType<typeof flattenSubassemblies>) {
  // Never substitute live definitions on the saved side.
  const { design, db } = flat ?? { design: side.design, db: versionDb(side.definitions) };
  const bom = deriveBom(design, db, { groupParts: true });
  const parts = bom.lines.map(line => {
    const size = line.length ? `${line.length.mm} mm` : line.value;
    return [`${line.qty} × ${line.partNumber ?? line.ref}`, line.label, size].filter(Boolean).join(' · ');
  });
  const checks: string[] = [];
  if (!hasSubassemblies(design)) {
    const spec = deriveTestSpec(design, db);
    for (const finding of spec.boardTrace?.findings ?? []) {
      if (finding.kind === 'contradiction') checks.push('Unresolved · ' + finding.message);
    }
    checks.push(...[...spec.netChecks, ...spec.pathChecks, ...spec.isolationChecks, ...spec.openChecks, ...spec.groundLandings].map(testLine));
  }
  return { parts, checks, issues: bom.issues.filter(i => i.severity === 'error').length };
}

/** Multiset subtraction preserves repeated cuts and identical checks. */
function changes(before: string[], after: string[]): string[] {
  const counts = new Map<string, number>();
  for (const line of before) counts.set(line, (counts.get(line) ?? 0) - 1);
  for (const line of after) counts.set(line, (counts.get(line) ?? 0) + 1);
  return [...counts].flatMap(([line, n]) => n === 0 ? [] : [`${n < 0 ? '−' : '+'} ${line}${Math.abs(n) > 1 ? ` (×${Math.abs(n)})` : ''}`]);
}

function testLimits(a: DrawingMeta['test'], b: DrawingMeta['test'], absent: string): string[] {
  const tests: string[] = [];
  for (const key of TEST_PARAMETER_KEYS) {
    const left = a?.[key], right = b?.[key];
    const { label, unit } = TEST_PARAMETER_LABELS[key];
    const value = (n?: number) => n === undefined ? absent : `${n} ${unit}`;
    if (left !== right) tests.push(`~ ${label} · ${value(left)} → ${value(right)}`);
  }
  return tests;
}

function drawingLines(a: DrawingMeta, b: DrawingMeta): string[] {
  const lines: string[] = [];
  for (const key of Object.keys(DRAWING_FIELD_LABELS) as (keyof DrawingMeta)[]) {
    if (key === 'test' || stableJson(a[key]) === stableJson(b[key])) continue;
    const value = (meta: DrawingMeta) => key === 'lengths' ? formatLengths(meta.lengths).replaceAll('\n', ', ') : meta[key];
    const left = value(a), right = value(b);
    const detail = typeof left === 'object' || typeof right === 'object' ? 'changed' : `${left || '—'} → ${right || '—'}`;
    lines.push(`~ ${DRAWING_FIELD_LABELS[key]} · ${detail}`);
  }
  return lines;
}

export function manufacturingChanges(before: ComparisonSide, after: ComparisonSide, library?: AssemblyLibrary): { groups: ChangeGroup[]; caveats: string[] } {
  const groups: ChangeGroup[] = [];
  const caveats: string[] = [];
  const add = (name: string, lines: string[]) => { if (lines.length) groups.push({ name, lines }); };
  const diff = diffVersions(before, after);
  const { added, removed, moved } = diff.joints;
  const tests: string[] = [];
  const nested = hasSubassemblies(before.design) || hasSubassemblies(after.design);
  try {
    const left = nested ? expanded(before, library) : undefined;
    const right = nested ? expanded(after, library) : undefined;
    const a = rows(before, right && left), b = rows(after, left && right);
    add('Parts & cuts', changes(a.parts, b.parts));
    if (nested && !(left && right)) caveats.push('Top-level parts only · Assembly tests excluded');
    else tests.push(...changes(a.checks, b.checks));
    if (a.issues || b.issues) caveats.push('Design errors may affect the comparison');
  } catch {
    caveats.push('Parts and tests unavailable');
  }
  add('Connections', [...moved.map(s => `~ ${s}`), ...removed.map(s => `− ${s}`), ...added.map(s => `+ ${s}`)]);
  const drawing: string[] = [];
  // Effective criteria include hub defaults even on a hub without drawing storage.
  const limits = (s: ComparisonSide) => s.testCriteria ?? s.release?.archive?.testCriteria ?? s.approval?.archive?.testCriteria;
  const hasLimits = limits(before) !== undefined && limits(after) !== undefined;
  if (hasLimits) tests.push(...testLimits(limits(before), limits(after), 'off'));
  if (before.drawing && after.drawing) {
    const a = before.drawing, b = after.drawing;
    if (!hasLimits) {
      caveats.push('Test limits · Drawing overrides only');
      tests.push(...testLimits((a.meta as DrawingMeta).test, (b.meta as DrawingMeta).test, 'default'));
    }
    drawing.push(...drawingLines(a.meta, b.meta));
    const hadPhoto = !!(a.photoAsset || a.photo), hasPhoto = !!(b.photoAsset || b.photo);
    if (hadPhoto !== hasPhoto) drawing.push(hasPhoto ? '+ Product photo' : '− Product photo');
    else if (hadPhoto) {
      if (a.photoAsset && b.photoAsset) {
        if (a.photoAsset !== b.photoAsset) drawing.push('~ Product photo changed');
      } else if (a.photo && b.photo) {
        if (a.photo !== b.photo) drawing.push('~ Product photo changed');
      } else caveats.push('Photo comparison unavailable');
    }
  } else caveats.push(hasLimits ? 'Drawing details unavailable' : 'Drawing and test settings unavailable');
  const artA = before.definitions.drawingArt, artB = after.definitions.drawingArt;
  if (artA && artB) {
    for (const key of ['profiles', 'plugs', 'faces', 'cutaways'] as const) {
      const left = artA[key] ?? {}, right = artB[key] ?? {};
      for (const id of new Set([...Object.keys(left), ...Object.keys(right)])) {
        if (stableJson(left[id]) !== stableJson(right[id])) drawing.push(`${!left[id] ? '+' : !right[id] ? '−' : '~'} ${key} · ${id}`);
      }
    }
  } else caveats.push('Drawing artwork unavailable');
  add('Drawing', drawing);
  add('Tests', tests);
  if (before.inputs && after.inputs) {
    const previous = new Map(before.inputs.inputs.map(i => [`${i.kind}/${i.id}`, i]));
    const inputs: string[] = [];
    for (const next of after.inputs.inputs) {
      const key = `${next.kind}/${next.id}`;
      const old = previous.get(key);
      previous.delete(key);
      const name = next.label || next.id;
      if (!old) inputs.push(`+ ${name}`);
      else {
        const fields = [old.hash !== next.hash && 'content', old.artwork !== next.artwork && 'artwork',
          stableJson(old.cover) !== stableJson(next.cover) && 'cover', old.designRev !== next.designRev && 'pinned version'].filter(Boolean);
        if (fields.length) inputs.push(`~ ${name} · ${fields.join(', ')}`);
      }
    }
    add('Captured inputs', [...inputs, ...[...previous.values()].map(i => `− ${i.label || i.id}`)]);
  }
  add('Design & library', diffLines({ ...diff, joints: { added: [], removed: [], moved: [] } }));
  return { groups, caveats };
}
