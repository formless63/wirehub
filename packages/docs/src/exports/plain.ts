/**
 * The bench build sheet as plain markdown: the text of the sheet without its
 * figures, from the same derivations. It exists for the places that cannot lay
 * out HTML (headless SVG and PDF output, a work-order note); the HTML sheet
 * stays the full-fidelity document.
 */

import { placedDesign, terminalKey, type CableDesign, type Db } from '@wirehub/model';

import { bondLine, deriveBench, removedPinsLine } from '../bench/model.ts';
import { deriveBomSheet } from '../bom-sheet.ts';
import { benchOptions } from '../build-sheet.ts';
import { deriveTestSpec } from '../test-spec.ts';
import { facts, markdownTable } from '../text.ts';
import { registeredTitleBlock } from '../drawing/assets.ts';
import { labelPresetOf } from './label-presets.ts';
import { deriveHarnessLabels, deriveRunLabels, harnessStockCell, harnessStocked, labelCover, tapeContent } from './labels.ts';
import { bomTable, cutListTable, type ExportOptions } from './rows.ts';
import { resolveTestParameters, testParameterLines } from './test-params.ts';

export function buildSheetMarkdown(design: CableDesign, db: Db, options: ExportOptions = {}): string {
  const sheet = deriveBomSheet(design, db, benchOptions(options));
  const header = sheet.header;
  const parameters = resolveTestParameters(options.testParameters ?? options.drawing?.test, options.testDefaults);
  const out: string[] = [];
  out.push(`# Bench build sheet — ${header.title}`);
  out.push('');
  out.push(facts([`\`${design.id}\``, header.productPn ?? header.family, header.revision === undefined ? undefined : `Rev ${header.revision}`, header.release, `stock ${header.stock}`, header.destination]));

  out.push('', '## Kit & cut');
  const subs = design.instances.subassemblies ?? [];
  if (subs.length > 0) {
    out.push('', '### Sub-assemblies — build each to its own sheet first', '');
    out.push(
      markdownTable(
        ['Ref', 'Part', 'Design', 'Built to', 'Lands here'],
        subs.map((sub) => {
          const opened = placedDesign(db, sub);
          const placed = opened?.ok === true ? opened.placed.design : undefined;
          const lands = design.joints
            .flatMap((j) => (j.a.instance === sub.id ? [[j.a, j.b] as const] : j.b.instance === sub.id ? [[j.b, j.a] as const] : []))
            .map(([mine, other]) => `${mine.terminal} → ${terminalKey(other)}`)
            .sort()
            .join('; ');
          return [sub.label ?? sub.id, placed?.productRef ?? '—', placed?.label ?? sub.def, `build sheet of ${sub.def}, ${sub.rev === undefined ? 'working copy (not frozen)' : `Rev ${sub.rev}`}`, lands];
        }),
      ),
    );
  }
  out.push('', '### Parts to pull', '');
  const bom = bomTable(design, db, options);
  out.push(markdownTable(['Part', 'Description', 'Qty', 'Unit', 'Where'], bom.rows.map((r) => [String(r[1] === '' ? '—' : r[1]), String(r[2]), String(r[3]), String(r[4]), String(r[5])]), ['left', 'left', 'right']));
  out.push('', '### Cut', '');
  const cut = cutListTable(design, db, options);
  out.push(
    cut.rows.length === 0
      ? 'Nothing to cut: the wire arrives cut.'
      : markdownTable(['Piece', 'Stock', 'Cut (mm)', 'Cut (in)', 'Qty', 'For'], cut.rows.map((r) => [String(r[2]), String(r[0] === '' ? r[1] : `${r[0]} ${r[1]}`), String(r[3]), String(r[4]), String(r[5]), String(r[6])]), ['left', 'left', 'right', 'right', 'right']),
  );

  for (const end of deriveBench(design, db).ends) {
    if (end.terminations.length === 0) continue;
    out.push('', `## ${end.side === 'a' ? 'Source end' : 'Destination end'}`);
    for (const termination of end.terminations) {
      out.push('', `### ${termination.label} (${termination.instance}${termination.partNumber === undefined ? '' : `, ${termination.partNumber}`})`, '');
      out.push(
        markdownTable(
          ['#', 'Wire', 'Element', 'Lands on', 'Pad', 'Face', 'Note'],
          termination.landings.map((l) => [
            String(l.n),
            `${l.segment} @${l.segEnd}`,
            l.element.name,
            `${l.target.instance}.${l.target.terminal}${l.target.label === undefined ? '' : ` ${l.target.label}`}`,
            l.target.pad ?? '',
            l.face ?? '',
            l.note ?? '',
          ]),
          ['right'],
        ),
      );
    }
    for (const r of end.removedPins ?? []) out.push('', `- ${removedPinsLine(r)}`);
    for (const bridge of end.bridges.filter((b) => b.bond !== undefined)) out.push('', `- ${bondLine(bridge)}${bridge.note === undefined ? '' : ` — ${bridge.note}`}`);
    for (const bridge of end.bridges.filter((b) => b.bond === undefined)) out.push('', `- Bridge ${bridge.from} to ${bridge.to}${bridge.part === undefined ? '' : ` through ${bridge.part}`}${bridge.note === undefined ? '' : ` — ${bridge.note}`}`);
  }

  const labels = deriveRunLabels(design, db);
  if (labels.length > 0) {
    out.push('', '## Wire labels', '');
    out.push(markdownTable(['Label', 'Reads', 'Position'], labels.map((l) => [l.lines[0] ?? '', l.lines.slice(1).join(' · '), l.position])));
  }
  const harness = deriveHarnessLabels(design, db);
  if (harness.length > 0) {
    out.push('', '## Harness labels', '');
    // a label with a stock of its own (a heat-shrink tube sized from the cable) or a clear cover says so; else the table it had
    if (harnessStocked(harness)) {
      const fallback = labelPresetOf(registeredTitleBlock().labelPreset);
      out.push(markdownTable(['Label', 'Reads', 'Stock', 'Position'], harness.flatMap((l) => {
        const name = l.harness?.friendly ?? l.designation;
        const cover = labelCover(l, tapeContent({ ...(header.productPn === undefined ? {} : { pn: header.productPn }), ...(header.revision === undefined ? {} : { rev: header.revision }), design: design.id }), fallback);
        return [[name, l.lines.join(' · '), harnessStockCell(l), l.position], ...(cover === undefined ? [] : [[`${name} cover`, '', cover.text, 'over the label, shrunk after it']])];
      })));
    } else out.push(markdownTable(['Label', 'Reads', 'Position'], harness.map((l) => [l.harness?.friendly ?? l.designation, l.lines.join(' · '), l.position])));
  }

  const spec = deriveTestSpec(design, db, { continuityOhmsMax: parameters.continuityOhmsMax });
  out.push('', '## Test', '');
  out.push(`${spec.summary.ports} probe points · ${spec.netChecks.length} net checks · ${spec.pathChecks.length} path checks · ${spec.summary.isolation} isolation checks · ${spec.summary.opens} deliberate opens. The continuity & test spec lists every reading.`);
  out.push('', markdownTable(['Parameter', 'Value'], testParameterLines(parameters)));
  out.push('');
  return out.join('\n');
}
