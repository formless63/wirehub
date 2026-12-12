/** Per-item CAD intake checks. The converter still owns solid import and tessellation. */
import { drawingArtProblems, type ProfileView } from '@wirehub/docs';
import { parseFitTarget } from '@wirehub/model';
import type { ManifestItem } from './cad-publish.ts';
import { checkGlb, MAX_MODEL_BYTES, sniffModel } from './models/convert.ts';
import { boundsOf, parseStl } from './models/mesh.ts';
import { sniffPrintFile } from './print/files.ts';

const extensions = new Map([
  ['step', /\.(step|stp)$/i], ['glb', /\.glb$/i], ['stl', /\.stl$/i],
  ['3mf', /\.3mf$/i], ['drawing', /\.pdf$/i], ['datasheet', /\.pdf$/i],
]);

// The profile exporter rounds to hundredths of a millimetre.
const tolerance = 0.02;
function viewProblem(view: ProfileView, strict: boolean, diameter?: number): string | undefined {
  const [left, top, right, bottom] = view.box;
  const anchors = [view.exit, ...(view.mating ? [view.mating] : []), ...(view.legs ?? [])];
  if (anchors.some(([x, y]) => x < left - tolerance || x > right + tolerance || y < top - tolerance || y > bottom + tolerance)) {
    return 'Place the cable exit, mating face and leg anchors inside the profile box.';
  }
  if (view.cableDir && Math.abs(Math.hypot(...view.cableDir) - 1) > 0.002) return 'Use a unit vector for cableDir.';
  if (diameter !== undefined && Math.max(right - left, bottom - top) > diameter + tolerance) {
    return 'The profile exceeds the selected STL bounds. Export both in millimetres at 1:1.';
  }
  // The drawing schema validates the alphabet; also check command arity and actual extents.
  let x = 0, y = 0, minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const path of [view.edges, ...view.fills.map(f => f.d), ...(view.marks ? [view.marks] : [])]) {
    if (!/^\s*M/.test(path)) return 'Start each profile path with M.';
    for (const [, command, args] of path.matchAll(/([MLHVZ])([^MLHVZ]*)/g)) {
      if (command === 'Z' && !args?.trim()) continue;
      const values = args?.trim().split(/[\s,]+/).map(Number) ?? [];
      const step = command === 'H' || command === 'V' ? 1 : 2;
      if (command === 'Z' || !args?.trim() || values.length % step || values.some(v => !Number.isFinite(v))) {
        return 'Use complete numeric coordinates in profile paths.';
      }
      for (let i = 0; i < values.length; i += step) {
        if (command !== 'V') x = values[i]!;
        if (command !== 'H') y = values[i + step - 1]!;
        minX = Math.min(x, minX);
        minY = Math.min(y, minY);
        maxX = Math.max(x, maxX);
        maxY = Math.max(y, maxY);
      }
    }
  }
  if (minX >= maxX || minY >= maxY || [minX - left, minY - top, right - maxX, bottom - maxY].some(d => d < -tolerance || (strict && d > tolerance))) {
    return 'Match the profile box to the visible path extents in millimetres.';
  }
  return undefined;
}

export function geometryProblem(item: ManifestItem, bytes: ReadonlyMap<string, Uint8Array>, guarded: boolean): string | undefined {
  const target = parseFitTarget(item.fitContext?.target);
  if (target?.kind === 'breakout' && (item.kind === 'shell' || item.mechanicalKind === 'shell')) return 'Use an end or shell fit target for a shell.';
  if (item.kind === 'mold') {
    if (target?.kind === 'shell') return 'Use a breakout or end fit target for a mold.';
    const exits = item.mold?.exits ?? [];
    if (target?.kind === 'end' && exits.length && !exits.some(exit => exit.end === target.id)) return `Include the fit end ${target.id} in the mold exits.`;
  }
  const models = item.files.filter(f => ['step', 'stl', 'glb'].includes(f.role));
  if (guarded && models.length > 1 && !item.modelRole) return 'Choose modelRole (step, stl or glb) for the displayed model.';
  const selected = item.modelRole ? models.find(f => f.role === item.modelRole) : ['step', 'stl', 'glb'].map(role => models.find(f => f.role === role)).find(Boolean);
  if (item.modelRole && !selected) return `Attach the selected ${item.modelRole} file or change modelRole.`;
  if (guarded && item.profile && selected && !item.profileModelSha256) return 'Identify the model used for this profile with profileModelSha256.';
  if (item.profileModelSha256 && (!item.profile || item.profileModelSha256 !== selected?.sha256)) return 'Send a profile and the selected model’s SHA-256 in profileModelSha256.';
  let diameter: number | undefined;
  for (const file of item.files) {
    const pattern = extensions.get(file.role);
    if (!pattern) continue;
    if (!pattern.test(file.name)) return `${file.name}: use a ${file.role === 'drawing' || file.role === 'datasheet' ? 'PDF' : file.role} file for this role.`;
    if (guarded && file.bytes > MAX_MODEL_BYTES && models.includes(file)) return `${file.name}: export a model under ${MAX_MODEL_BYTES / 1048576} MB.`;
    const data = bytes.get(file.sha256);
    if (!data) continue; // a dry run may still need the bytes
    if (file.role === 'drawing' || file.role === 'datasheet') {
      if (!Buffer.from(data.subarray(0, 1024)).includes('%PDF-')) return `${file.name}: export the document as PDF.`;
    } else if (file.role === '3mf') {
      const checked = sniffPrintFile(file.name, data);
      if ('error' in checked) return checked.error;
    } else {
      if (sniffModel(data) !== file.role) return `${file.name}: file contents do not match ${file.role}. Export again or correct its role.`;
      try {
        if (file.role === 'glb') checkGlb(data);
        if (file.role === 'stl' && guarded) {
          const mesh = parseStl(data, file.name);
          if (!mesh.indices.length) return `${file.name}: export a mesh with triangles.`;
          if (file === selected && item.profile) {
            const { min, max } = boundsOf([mesh]);
            // Any projected span is bounded by the diagonal, regardless of the view orientation.
            diameter = Math.hypot(...max.map((v, i) => v - min[i]!));
          }
        }
      } catch (error) {
        return `${file.name}: ${error instanceof Error ? error.message : 'Export the model again.'}`;
      }
    }
  }
  if (item.profile) {
    const schema = drawingArtProblems({ profiles: { [item.key]: { ...item.profile, src: 'publish' } } });
    if (schema.length) return schema[0];
    for (const [name, view] of Object.entries(item.profile.views)) {
      const problem = viewProblem(view, guarded, diameter);
      if (problem) return `Profile (${name}): ${problem}`;
    }
  }
  return undefined;
}
