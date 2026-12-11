/**
 * Harness labels (`CableDesign.labels`): the one or two identification labels a person places on
 * a harness, as against the wire labels the documents generate for every run end. Here: the
 * limits, where a label sits once its position is resolved to a run, the checks, and writing the
 * list back the way the editor does.
 *
 * A label is placed on a run (`{ segment, end, offsetMm }`) or on a mechanical part
 * (`{ mechanical }`). A part's place on the cable is read from the design: a breakout's mold sits
 * at the breakout, a part attached to a run sits at its middle, and a part attached to anything
 * else (a connector, a board) sits at the first run end jointed to that instance. A part attached
 * to nothing has no place: its label is still listed and printed, and no sheet draws it.
 */

import { findWire, type CableDesign, type Db, type Element, type HarnessLabel, type Issue } from './model.ts';
import { resolveElementPath } from './paths.ts';

/** At most this many harness labels on one design. */
export const MAX_HARNESS_LABELS = 8;
/** A label's own text: at most this many lines, of this many characters (the same as an end's `endLabels`). */
export const HARNESS_LABEL_LINES = 3;
export const HARNESS_LABEL_LINE_LENGTH = 40;

/** A label id: kebab-case, starting with a letter or digit, at most 40 characters. */
export const HARNESS_LABEL_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** The id of a template a label may name (the same shape `@wirehub/docs` gives its template ids). */
const TEMPLATE_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
/** The id of a label stock a label may name (the shape of a `@wirehub/docs` label preset id; the id itself is checked where the presets are known). */
const STOCK_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Where on a run a harness label sits. */
export interface HarnessLabelPlace {
  segment: string;
  end: 'a' | 'b';
  /** distance from that end of the run, mm */
  offsetMm: number;
}

/**
 * A design's harness labels: none when the field is absent or not a list, and an entry that has
 * no id or no position is passed over (the check names it), so a reader never meets one.
 */
export function harnessLabelsOf(design: Pick<CableDesign, 'labels'>): HarnessLabel[] {
  if (!Array.isArray(design.labels)) return [];
  return design.labels.filter((label: unknown) => {
    if (!isObject(label) || typeof label['id'] !== 'string' || !isObject(label['at'])) return false;
    const at = label['at'];
    return typeof at['mechanical'] === 'string' || (typeof at['segment'] === 'string' && (at['end'] === 'a' || at['end'] === 'b') && typeof at['offsetMm'] === 'number');
  });
}

/** The run and distance a harness label sits at, or `undefined` when its part has no place on the cable (or names nothing in the design). */
export function harnessLabelPlace(design: CableDesign, label: HarnessLabel): HarnessLabelPlace | undefined {
  const segments = design.instances?.segments ?? [];
  const at = label.at;
  if ('segment' in at) {
    return segments.some((s) => s.id === at.segment) ? { segment: at.segment, end: at.end, offsetMm: at.offsetMm } : undefined;
  }
  const part = (design.instances?.mechanical ?? []).find((m) => m.id === at.mechanical);
  if (part === undefined) return undefined;
  const breakout = (design.instances?.breakouts ?? []).find((b) => b.mould === part.id);
  if (breakout !== undefined) return { segment: breakout.trunk.segment, end: breakout.trunk.end, offsetMm: 0 };
  if (part.attachedTo === undefined) return undefined;
  const run = segments.find((s) => s.id === part.attachedTo);
  if (run !== undefined) return { segment: run.id, end: 'a', offsetMm: run.lengthMm === undefined ? 0 : run.lengthMm / 2 };
  for (const segment of segments) {
    for (const end of ['a', 'b'] as const) {
      const joined = (design.joints ?? []).some((joint) =>
        ([[joint.a, joint.b], [joint.b, joint.a]] as const).some(([near, far]) => near.instance === segment.id && near.end === end && far.instance === part.attachedTo),
      );
      if (joined) return { segment: segment.id, end, offsetMm: 0 };
    }
  }
  return undefined;
}

/**
 * The outside diameter of what a harness label sits on, which is what its heat-shrink tube has to
 * fit: `odMm` when the design gives one, else `why` it does not.
 *
 * It is the diameter of the stock of the run the label is placed on (a label on a part is on the
 * run that part sits at): the record's `odMm`, which is over everything the stock has, a loom
 * included, else the largest diameter of its outer layers. A run that carries only part of its
 * stock (`scope`) is as thick as that part: one group's own outer layer, or one conductor's
 * insulation. Several scoped parts together have no diameter the record states.
 */
export function harnessLabelOd(design: CableDesign, db: Db, label: HarnessLabel): { odMm: number; segment: string } | { why: string } {
  const place = harnessLabelPlace(design, label);
  if (place === undefined) return { why: 'it has no place on the cable' };
  const segment = (design.instances?.segments ?? []).find((s) => s.id === place.segment);
  const wire = segment === undefined ? undefined : findWire(db, segment.def);
  if (segment === undefined || wire === undefined) return { why: `the stock of ${place.segment} is not in the library` };
  const over = (elements: readonly Element[]): number | undefined => {
    const all = elements.flatMap((e) => ((e.kind === 'insulation' || e.kind === 'shield') && e.odMm !== undefined ? [e.odMm] : []));
    return all.length === 0 ? undefined : Math.max(...all);
  };
  let odMm: number | undefined;
  if (segment.scope === undefined) odMm = wire.odMm ?? over(wire.structure.children);
  else if (segment.scope.length === 1) {
    const element = resolveElementPath(wire.structure, segment.scope[0] as string);
    odMm = element === undefined ? undefined : element.kind === 'group' ? over(element.children) : element.kind === 'conductor' ? element.insulatedOdMm : element.odMm;
  } else return { why: `${segment.id} carries ${segment.scope.length} parts of its stock, which have no outside diameter together` };
  if (odMm === undefined || !Number.isFinite(odMm) || odMm <= 0) return { why: `the stock of ${segment.id} has no outside diameter` };
  return { odMm, segment: segment.id };
}

/** A label's own lines as they print: trimmed, blank ones dropped, cut to the limits. */
export function harnessLabelLines(label: HarnessLabel): string[] {
  return (Array.isArray(label.lines) ? label.lines : []).filter((line): line is string => typeof line === 'string').map((line) => line.trim()).filter((line) => line !== '').slice(0, HARNESS_LABEL_LINES).map((line) => line.slice(0, HARNESS_LABEL_LINE_LENGTH));
}

/**
 * `design` with `labels` as its harness labels: the field removed when there are none, otherwise
 * placed just before `src`, where the design's other build-level fields are.
 */
export function withHarnessLabels(design: CableDesign, labels: readonly HarnessLabel[]): CableDesign {
  const { labels: _old, ...rest } = design;
  if (labels.length === 0) return rest as CableDesign;
  const entries = Object.entries(rest);
  const at = entries.findIndex(([key]) => key === 'src');
  if (at === -1) return { ...rest, labels: [...labels] } as CableDesign;
  return Object.fromEntries([...entries.slice(0, at), ['labels', [...labels]], ...entries.slice(at)]) as unknown as CableDesign;
}

/** The first id of the form `label-<n>` no label of the design has. */
export function nextHarnessLabelId(design: Pick<CableDesign, 'labels'>): string {
  const taken = new Set(harnessLabelsOf(design).map((label) => label.id));
  for (let n = 1; ; n += 1) if (!taken.has(`label-${n}`)) return `label-${n}`;
}

/**
 * The checks on a design's harness labels. A list or entry that is not the documented shape and a
 * duplicate id are errors that refuse a save (`save-policy.ts`); a segment or part the design does
 * not have is an error a save keeps as a finding; a distance beyond the run's length, text over
 * the limits and a part with no place on the cable are warnings.
 */
export function harnessLabelIssues(design: CableDesign): Issue[] {
  const raw: unknown = (design as { labels?: unknown }).labels;
  if (raw === undefined) return [];
  const bad = (message: string, where = 'labels'): Issue => ({ code: 'invalid-labels', severity: 'error', message, where });
  if (!Array.isArray(raw)) return [bad('labels must be a list of harness labels')];
  const issues: Issue[] = [];
  if (raw.length > MAX_HARNESS_LABELS) issues.push(bad(`a design carries at most ${MAX_HARNESS_LABELS} harness labels, not ${raw.length}`));
  const seen = new Set<string>();
  raw.forEach((entry: unknown, index) => {
    const where = `labels[${index}]`;
    if (!isObject(entry)) return void issues.push(bad(`${where} must be an object with an id and a position (at)`, where));
    const id = entry['id'];
    if (typeof id !== 'string' || !HARNESS_LABEL_ID.test(id)) return void issues.push(bad(`${where} needs an id in kebab-case (lowercase letters, digits and dashes, at most 40 characters)`, where));
    const name = `harness label '${id}'`;
    if (seen.has(id)) issues.push({ code: 'label-duplicate-id', severity: 'error', message: `two harness labels share the id '${id}'`, where });
    seen.add(id);
    const friendly = entry['friendly'];
    if (friendly !== undefined && (typeof friendly !== 'string' || friendly.length > HARNESS_LABEL_LINE_LENGTH)) issues.push(bad(`${name}: friendly must be text of at most ${HARNESS_LABEL_LINE_LENGTH} characters`, where));
    const template = entry['template'];
    if (template !== undefined && (typeof template !== 'string' || !TEMPLATE_ID.test(template))) issues.push(bad(`${name}: template must be a label template id (lowercase letters, digits, dot, dash)`, where));
    const stock = entry['stock'];
    if (stock !== undefined && (typeof stock !== 'string' || !STOCK_ID.test(stock))) issues.push(bad(`${name}: stock must be a label stock id (lowercase letters, digits, dot, dash)`, where));
    if (entry['cover'] !== undefined && entry['cover'] !== true) issues.push(bad(`${name}: cover is true, or left out`, where));
    const lines = entry['lines'];
    if (lines !== undefined && !(Array.isArray(lines) && lines.every((line) => typeof line === 'string'))) issues.push(bad(`${name}: lines must be a list of text lines`, where));
    else if (Array.isArray(lines) && (lines.length > HARNESS_LABEL_LINES || lines.some((line: string) => line.length > HARNESS_LABEL_LINE_LENGTH))) {
      issues.push({ code: 'label-too-long', severity: 'warning', message: `${name} has more than ${HARNESS_LABEL_LINES} lines or a line over ${HARNESS_LABEL_LINE_LENGTH} characters`, where });
    }
    const at = entry['at'];
    if (!isObject(at)) return void issues.push(bad(`${name} needs a position: at is { segment, end, offsetMm } or { mechanical }`, where));
    if (typeof at['mechanical'] === 'string' && at['segment'] === undefined) {
      const part = (design.instances?.mechanical ?? []).find((m) => m.id === at['mechanical']);
      if (part === undefined) return void issues.push({ code: 'label-unknown-mechanical', severity: 'error', message: `${name} is placed on '${at['mechanical']}', which is not a mechanical part of this design`, where });
      if (harnessLabelPlace(design, { id, at: { mechanical: part.id } }) === undefined) {
        issues.push({ code: 'label-no-place', severity: 'warning', message: `${name} is placed on '${part.id}', which is attached to nothing on the cable: the label is listed and printed, and no sheet draws it`, where });
      }
      return;
    }
    const segmentId = at['segment'];
    const end = at['end'];
    const offset = at['offsetMm'];
    if (typeof segmentId !== 'string' || (end !== 'a' && end !== 'b') || typeof offset !== 'number' || !Number.isFinite(offset) || offset < 0) {
      return void issues.push(bad(`${name}: at is { segment, end: 'a' or 'b', offsetMm: zero or more } or { mechanical }`, where));
    }
    const segment = (design.instances?.segments ?? []).find((s) => s.id === segmentId);
    if (segment === undefined) return void issues.push({ code: 'label-unknown-segment', severity: 'error', message: `${name} is placed on '${segmentId}', which is not a wire run of this design`, where });
    if (segment.lengthMm !== undefined && offset > segment.lengthMm) {
      issues.push({ code: 'label-off-run', severity: 'warning', message: `${name} is ${offset} mm from the end of '${segmentId}', which is ${segment.lengthMm} mm long`, where });
    }
  });
  return issues;
}
