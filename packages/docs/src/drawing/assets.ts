/**
 * Art for the drawing sheet, supplied by whoever hosts it
 * (`specs/drawing-language.md` §6, §7).
 *
 * The base ships none of its own here: every face, plug and cutaway the
 * sheet shows comes from the definitions (`drawn-faces.ts`, `cutaway.ts`),
 * from **depictions** — SVG faces and cutaway illustrations a catalog or a
 * pack ships, read through a `DepictionSource` (`depiction-art.ts`) — or from
 * the records registered here: traced faces and side-view plugs keyed by
 * connector id, a cutaway per wire stock, the title block's logo and its
 * fixed text. A deployment's module registers them at start
 * (`registerDrawingArt`); with nothing registered the sheet draws exactly
 * what the base always drew.
 */

import type { DepictionSource } from '@wirehub/layout';
import type { DrawingArtData } from '@wirehub/model';

import type { PaperId, TitleBlockStandard } from '../frame/paper.ts';
import type { FaceArt } from './faces.ts';
import { BUILTIN_LABEL_TEMPLATES, labelTemplateProblems, type LabelTemplate } from '../exports/label-templates.ts';

/** A cutaway as an SVG document and its frame size. */
export interface CutawayArt {
  svg: string;
  width: number;
  height: number;
}

/** The title block's logo: a PNG (base64) and the box it is fitted into, in points. */
export interface LogoArt {
  pngBase64: string;
  box: readonly [number, number, number, number];
}

/** The title block's fixed wording; every part optional, the generic text stands in. */
export interface TitleBlockText {
  /** the three-line general note beside the tolerances (default "ALL DIMENSIONS ARE / IN MM UNLESS / OTHERWISE SPECIFIED") */
  notes?: readonly [string, string, string];
  /** the tolerance table: label/value pairs */
  tolerances?: readonly (readonly [string, string])[];
  /** the SIZE cell (default `A`) */
  size?: string;
  /** the organisation the documents are issued by (wire spec mark, bench header); unset = the generic text */
  organisation?: string;
  /** the name of the document standard on the wire spec (default `WIRE_SPEC_STANDARD`) */
  standard?: string;
  /** a rights / confidentiality line: the drawing's title block, the wire spec's footer; unset = none */
  rights?: string;
  /** the designer printed when a design's drawing sidecar names none */
  designer?: string;
  /** the prefix of every exported wire spec file (default `WIRE_SPEC_FILE_PREFIX`, `WSS_`) */
  filePrefix?: string;
  /** the paper the sheets print on when nothing asks for another (Settings › Documents); unset = A4 */
  paper?: PaperId;
  /** the title-block layout of every sheet (Settings › Documents); unset = the paper's own convention (ISO for the A sizes, ANSI for the North American ones) */
  titleBlock?: TitleBlockStandard;
  /** draw every sheet's title block as the studio block (a classic three-row block) instead of the standard above (Settings › Documents) */
  studioBlock?: boolean;
  /** the organisation's website, under the rights line in the studio block; unset = none */
  website?: string;
  /** the label stock the wire labels print on (`exports/label-presets.ts`); unset = the paper's own sheet grid */
  labelPreset?: string;
  /** a QR code on each wire label (the part number and revision, or the URL pattern below); unset = none */
  labelQr?: boolean;
  /** the QR's URL pattern, `{pn}` `{rev}` `{design}` `{label}`; unset = the part number and revision as text */
  labelQrUrl?: string;
  /** the tape label template (`exports/label-templates.ts`, a built-in or a registered id); unset = the default */
  labelTemplate?: string;
  /** the P-touch printer written into `.lbx` files (`exports/lbx.ts` `LBX_PRINTERS` id); unset = generic */
  labelPrinter?: string;
}

/**
 * One view of a part at true scale: millimetres, y down; the cable leaves at `exit` towards -x and
 * the mating face, when there is one, is at `mating`. Paths use absolute `M L H V Z` only.
 */
export interface ProfileView {
  /** extent: minX, minY, maxX, maxY */
  box: readonly [number, number, number, number];
  /** silhouettes, far to near, painted white; `ring` is painted the colour of the plug (an RCA's or BNC's band) */
  fills: readonly { d: string; role?: string }[];
  /** the lines, one path */
  edges: string;
  /**
   * The lettering and logos on the part (a molded name, a frequency mark), one path in the same
   * units, drawn in the edges' line. Kept apart from `edges` so a part drawn pointing the other way
   * (turned half round) can draw them turned back about their own box, reading as on the part
   * (bands 8). Absent: the lettering, if any, is in `edges` and turns with the part.
   */
  marks?: string;
  /** where the cable leaves (the origin by convention) */
  exit: readonly [number, number];
  /** the way the cable leaves, a unit vector; absent: towards -x. A part drawn in its own orientation (a SCART hood's angled exit) keeps it, so its logo reads as on the part */
  cableDir?: readonly [number, number];
  /** the centre of the mating face; absent on a breakout or splitter body */
  mating?: readonly [number, number];
  /** where a breakout's or splitter's legs leave, one point per leg in order (a whip's exit on an end) */
  legs?: readonly (readonly [number, number])[];
}

/**
 * A part as line art for the assembly illustration (`specs/assembly-art.md`): a plug, an overmold,
 * a breakout or splitter body, in one or more views. `view` names the one the sheet draws: `top`
 * (the face a mold's logo or key mark is on) where there is one, else `side`.
 */
export interface ProfileArt {
  /** what it is ("HD15 male overmold") */
  label: string;
  units: 'mm';
  view: 'top' | 'side';
  views: Readonly<Partial<Record<'top' | 'side', ProfileView>>>;
  /** where the numbers came from */
  src: string;
  /** the outline is a family's general shape, not a projection of the part */
  approximate?: string;
}

/** The extent of an absolute `M L H V Z` path: minX, minY, maxX, maxY; `undefined` when it has no point. */
export function pathBox(d: string): [number, number, number, number] | undefined {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  let x = 0;
  let y = 0;
  for (const m of d.matchAll(/([MLHVZ])([^MLHVZ]*)/g)) {
    const nums = (m[2] ?? '').trim().split(/[\s,]+/).filter((t) => t !== '').map(Number);
    const cmd = m[1];
    if (cmd === 'Z') continue;
    for (let i = 0; i < nums.length; i += cmd === 'H' || cmd === 'V' ? 1 : 2) {
      if (cmd === 'H') x = nums[i] as number;
      else if (cmd === 'V') y = nums[i] as number;
      else [x, y] = [nums[i] as number, nums[i + 1] as number];
      [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
    }
  }
  return Number.isFinite(x0) ? [x0, y0, x1, y1] : undefined;
}

/** The view a profile is drawn in. */
export function profileView(art: ProfileArt): ProfileView {
  return (art.views[art.view] ?? art.views.top ?? art.views.side)!;
}

export interface DrawingArt {
  /** traced solder-side faces, by connector definition id */
  faces?: Readonly<Record<string, FaceArt>>;
  /** side-view plugs, by connector definition id (`<id>-ra` is the 90° version) */
  plugs?: Readonly<Record<string, FaceArt>>;
  /** cutaway art per wire stock id */
  cutaways?: Readonly<Record<string, CutawayArt>>;
  /** side views at true scale for the assembly illustration, by mold, shell, connector or body id */
  profiles?: Readonly<Record<string, ProfileArt>>;
  logo?: LogoArt;
  titleBlock?: TitleBlockText;
  /** tape label templates by id (`exports/label-templates.ts`); the earliest registration to define an id wins */
  labelTemplates?: Readonly<Record<string, LabelTemplate>>;
  /** the typeface the documents are set in (the first registration to set one wins) */
  font?: BrandFont;
  /**
   * Typefaces a wire stock's jacket marking names (`WireJacketMarking.font`), by the hub's font id:
   * the cutaway prints the marking in it. The earliest registration to have an id wins.
   */
  markingFonts?: Readonly<Record<string, BrandFace>>;
  /**
   * Where depictions come from for faces and cutaways (a catalog's own tree,
   * a pack's). Several registrations layer, the earliest first.
   */
  depictions?: DepictionSource;
}

/**
 * A licensed typeface the hub sets its documents in, as the branding settings supply it: one
 * face for regular text and, when it has one, a bold. The bytes are the font as uploaded
 * (`mime` says which kind), so an HTML sheet can carry it inline and the browser engine
 * can print it; `widths` are its advance widths per character (1/1000 em), so layout
 * measures the face that prints; `embeddable` says the vector PDF can embed it (a TrueType-outline
 * font: `.ttf`, or an `.otf` with TrueType outlines). The base ships none: with nothing registered
 * the bundled sans is used, exactly as before.
 */
export interface BrandFace {
  /** the family name the font declares (shown in Settings; the sheets use their own alias) */
  family: string;
  mime: 'font/ttf' | 'font/otf' | 'font/woff2';
  /** the font file, base64 */
  base64: string;
  /** advance widths by character, 1/1000 em */
  widths: Readonly<Record<string, number>>;
  embeddable: boolean;
  /** the TrueType font program the vector PDF embeds when it is not the file itself (a WOFF2 whose outlines are plain), base64 */
  pdfBase64?: string;
  /** the rasteriser (the drawing's PDF without a browser engine) can read the file as uploaded */
  rasterizable: boolean;
}

export interface BrandFont {
  regular: BrandFace;
  bold?: BrandFace;
}

const registered: DrawingArt[] = [];
let dataArt: readonly DrawingArt[] = registered;

/**
 * Scope the four catalog art lookups to one synchronous render. An empty snapshot
 * preserves the absence of artwork. Legacy callers without one use the registry.
 * Branding, fonts, label templates and depiction sources always stay registered.
 */
export function withSnapshotArt<T>(data: DrawingArtData | undefined, render: () => T): T {
  const previous = dataArt;
  if (data === undefined) dataArt = registered;
  else {
    const { faces, plugs, profiles, cutaways } = data;
    const snapshot = { faces, plugs, profiles, cutaways };
    const problems = drawingArtProblems(snapshot);
    if (problems.length) throw new Error(problems.join(' '));
    dataArt = [snapshot as DrawingArt];
  }
  try {
    return render();
  } finally {
    dataArt = previous;
  }
}

/** Register drawing art; returns the function that takes it out again. */
export function registerDrawingArt(art: DrawingArt): () => void {
  registered.push(art);
  return () => {
    const at = registered.indexOf(art);
    if (at !== -1) registered.splice(at, 1);
  };
}

/** The registered traced face for a connector id (the first registration to have one). */
export function registeredFace(id: string): FaceArt | undefined {
  for (const art of dataArt) if (art.faces?.[id] !== undefined) return art.faces[id];
  return undefined;
}

export function registeredFaceIds(): string[] {
  return [...new Set(dataArt.flatMap((art) => Object.keys(art.faces ?? {})))].sort();
}

export function registeredPlug(id: string): FaceArt | undefined {
  for (const art of dataArt) if (art.plugs?.[id] !== undefined) return art.plugs[id];
  return undefined;
}

export function registeredPlugIds(): string[] {
  return [...new Set(dataArt.flatMap((art) => Object.keys(art.plugs ?? {})))].sort();
}

/** The registered side view under an id (the first registration to have one). */
export function registeredProfile(id: string): ProfileArt | undefined {
  for (const art of dataArt) if (art.profiles?.[id] !== undefined) return art.profiles[id];
  return undefined;
}

export function registeredCutaway(wireId: string): CutawayArt | undefined {
  for (const art of dataArt) if (art.cutaways?.[wireId] !== undefined) return art.cutaways[wireId];
  return undefined;
}

/** The registered brand typeface, if any (the first registration to set one). */
export function registeredBrandFont(): BrandFont | undefined {
  return registered.find((art) => art.font !== undefined)?.font;
}

/** The registered face for a jacket marking's font id, if any (the earliest registration to have it). */
export function registeredMarkingFont(id: string): BrandFace | undefined {
  for (const art of registered) if (art.markingFonts?.[id] !== undefined) return art.markingFonts[id];
  return undefined;
}

export function registeredLogo(): LogoArt | undefined {
  return registered.find((art) => art.logo !== undefined)?.logo;
}

/** The title block's wording: the first registration to set each part. */
export function registeredTitleBlock(): TitleBlockText {
  const blocks = registered.map((art) => art.titleBlock).filter((t): t is TitleBlockText => t !== undefined);
  const notes = blocks.find((t) => t.notes !== undefined)?.notes;
  const tolerances = blocks.find((t) => t.tolerances !== undefined)?.tolerances;
  const first = <K extends 'size' | 'organisation' | 'standard' | 'rights' | 'designer' | 'filePrefix' | 'paper' | 'titleBlock' | 'studioBlock' | 'website' | 'labelPreset' | 'labelQr' | 'labelQrUrl' | 'labelTemplate' | 'labelPrinter'>(key: K): Partial<Record<K, NonNullable<TitleBlockText[K]>>> => {
    const found = blocks.find((t) => t[key] !== undefined && t[key] !== '')?.[key];
    return found === undefined ? {} : ({ [key]: found } as Record<K, NonNullable<TitleBlockText[K]>>);
  };
  return {
    ...(notes === undefined ? {} : { notes }),
    ...(tolerances === undefined ? {} : { tolerances }),
    ...first('size'),
    ...first('organisation'),
    ...first('standard'),
    ...first('rights'),
    ...first('designer'),
    ...first('filePrefix'),
    ...first('paper'),
    ...first('titleBlock'),
    ...first('studioBlock'),
    ...first('website'),
    ...first('labelPreset'),
    ...first('labelQr'),
    ...first('labelQrUrl'),
    ...first('labelTemplate'),
    ...first('labelPrinter'),
  };
}

/** A registered tape label template (the earliest registration to define the id), else a built-in. */
export function registeredLabelTemplate(id: string): LabelTemplate | undefined {
  for (const art of registered) if (art.labelTemplates?.[id] !== undefined) return art.labelTemplates[id];
  return BUILTIN_LABEL_TEMPLATES[id];
}

/** Every tape label template in force, by id: registered ones first, then the built-ins. */
export function registeredLabelTemplates(): Record<string, LabelTemplate> {
  const out: Record<string, LabelTemplate> = {};
  for (const art of registered) for (const [id, t] of Object.entries(art.labelTemplates ?? {})) if (out[id] === undefined) out[id] = t;
  for (const [id, t] of Object.entries(BUILTIN_LABEL_TEMPLATES)) if (out[id] === undefined) out[id] = t;
  return out;
}

/** The depiction sources registered for the sheet, layered in registration order. */
export function registeredDepictions(): DepictionSource | undefined {
  const sources = registered.map((art) => art.depictions).filter((s): s is DepictionSource => s !== undefined);
  if (sources.length === 0) return undefined;
  const owner = (id: string): DepictionSource | undefined => sources.find((s) => s.meta(id) !== undefined);
  return { meta: (id) => owner(id)?.meta(id), artwork: (id, view) => owner(id)?.artwork(id, view) };
}

/**
 * Check a parsed `DrawingArt` (a module's `art.drawing`) before it is
 * registered: what a sheet cannot use is named, never thrown.
 */
export function drawingArtProblems(raw: unknown): string[] {
  if (raw === undefined) return [];
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return ['drawing art is not an object'];
  const art = raw as DrawingArt;
  const problems: string[] = [];
  const face = (what: string, id: string, f: FaceArt | undefined): void => {
    if (f === undefined || typeof f.width !== 'number' || typeof f.height !== 'number' || !Array.isArray(f.art) || !Array.isArray(f.pins) || !Array.isArray(f.labels) || typeof f.src !== 'string' || f.src === '') {
      problems.push(`${what} '${id}' needs width, height, art, pins, labels and a src`);
    }
  };
  for (const [id, f] of Object.entries(art.faces ?? {})) face('face', id, f);
  for (const [id, f] of Object.entries(art.plugs ?? {})) face('plug', id, f);
  for (const [id, p] of Object.entries(art.profiles ?? {})) problems.push(...profileProblems(id, p));
  for (const [id, c] of Object.entries(art.cutaways ?? {})) {
    if (typeof c?.svg !== 'string' || typeof c.width !== 'number' || typeof c.height !== 'number') problems.push(`cutaway '${id}' needs svg, width and height`);
  }
  if (art.labelTemplates !== undefined) {
    if (typeof art.labelTemplates !== 'object' || art.labelTemplates === null || Array.isArray(art.labelTemplates)) problems.push('labelTemplates is an object keyed by template id');
    else for (const [id, t] of Object.entries(art.labelTemplates)) problems.push(...labelTemplateProblems(id, t));
  }
  if (art.titleBlock?.notes !== undefined && art.titleBlock.notes.length !== 3) problems.push('title block notes are three lines');
  if (art.font !== undefined) {
    for (const [slot, f] of [['regular', art.font.regular], ['bold', art.font.bold]] as const) {
      if (f === undefined && slot === 'bold') continue;
      if (!faceOk(f)) problems.push(`the ${slot} font needs family, mime, base64 and widths`);
    }
  }
  if (art.markingFonts !== undefined) {
    if (typeof art.markingFonts !== 'object' || art.markingFonts === null || Array.isArray(art.markingFonts)) problems.push('markingFonts is an object keyed by font id');
    else for (const [id, f] of Object.entries(art.markingFonts)) if (!faceOk(f)) problems.push(`the marking font '${id}' needs family, mime, base64 and widths`);
  }
  return problems;
}

const ABSOLUTE_PATH = /^[MLHVZ0-9.\s,-]*$/;
const pair = (v: unknown): boolean => Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number' && Number.isFinite(n));

/** What a sheet cannot use in a profile, one sentence each. */
function profileProblems(id: string, p: ProfileArt | undefined): string[] {
  if (typeof p !== 'object' || p === null) return [`profile '${id}' is not an object`];
  const out: string[] = [];
  if (typeof p.label !== 'string' || p.label === '' || typeof p.src !== 'string' || p.src === '') out.push(`profile '${id}' needs a label and a src`);
  if (p.units !== 'mm') out.push(`profile '${id}' is in mm (units: "mm")`);
  const views = typeof p.views === 'object' && p.views !== null ? Object.entries(p.views) : [];
  if (p.view !== 'top' && p.view !== 'side') out.push(`profile '${id}' view is top or side`);
  else if (p.views?.[p.view] === undefined) out.push(`profile '${id}' has no ${p.view} view`);
  for (const [name, v] of views) {
    const at = `profile '${id}' ${name} view`;
    if (name !== 'top' && name !== 'side') {
      out.push(`profile '${id}' views are top and side, not ${name}`);
      continue;
    }
    if (typeof v !== 'object' || v === null) {
      out.push(`${at} is not an object`);
      continue;
    }
    if (!Array.isArray(v.box) || v.box.length !== 4 || !v.box.every((n) => typeof n === 'number' && Number.isFinite(n)) || v.box[2] <= v.box[0] || v.box[3] <= v.box[1]) out.push(`${at} needs a box [minX, minY, maxX, maxY]`);
    if (!pair(v.exit)) out.push(`${at} needs an exit [x, y]`);
    if (v.mating !== undefined && !pair(v.mating)) out.push(`${at} mating is [x, y]`);
    if (v.cableDir !== undefined && !pair(v.cableDir)) out.push(`${at} cableDir is [dx, dy]`);
    if (v.legs !== undefined && !(Array.isArray(v.legs) && v.legs.every(pair))) out.push(`${at} legs are [[x, y], …]`);
    const paths = [...(Array.isArray(v.fills) ? v.fills.map((f) => f?.d) : [undefined]), v.edges, ...(v.marks === undefined ? [] : [v.marks])];
    if (!paths.every((d) => typeof d === 'string' && ABSOLUTE_PATH.test(d))) out.push(`${at} paths use absolute M L H V Z only`);
  }
  return out;
}

function faceOk(f: BrandFace | undefined): boolean {
  return typeof f?.base64 === 'string' && typeof f.family === 'string' && typeof f.widths === 'object' && f.widths !== null && typeof f.embeddable === 'boolean' && ['font/ttf', 'font/otf', 'font/woff2'].includes(f.mime);
}
