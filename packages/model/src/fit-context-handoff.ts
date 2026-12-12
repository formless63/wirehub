/** The opt-in CAD representation. Keep its document digest separate from the fit fingerprint. */
import { fitTargetText, type FitContext, type FitModel } from './fit-context.ts';
import type { CableDesign, Db } from './model.ts';
import { requiredProcesses } from './processes.ts';
import { stableJson, type FrozenDefinitions } from './versions.ts';

/** The host supplies the UTF-8 SHA-256 implementation and any model frame recorded on the link. */
export function cadFitDocument(
  context: FitContext,
  design: CableDesign,
  db: Db,
  frozen: FrozenDefinitions,
  sha256: (text: string) => string,
  modelFrame: (record: string) => 'board-file' | undefined = () => undefined,
) {
  const digest = (value: unknown): string => sha256(stableJson(value));
  // Asset ids may be build keys. Only a real file digest identifies the model bytes.
  const modelGeometry = (model: FitModel | null) => ({
    modelSha256: model?.sha256 ?? null,
    sourceSha256: model?.source?.sha256 ?? null,
    parametricSha256: model?.parametric === undefined ? null : digest(model.parametric),
  });
  const { sha256: legacyFitSha256, ...body } = context;
  const slotId = `${design.id}/${fitTargetText(context.target)}`;
  const cables = context.ends.map((end) => {
    const id = `${slotId}/end:${end.segment}@${end.end}`;
    const stock = context.stocks.find((s) => s.id === end.stock)!;
    const geometry = {
      ...modelGeometry(stock.model),
      odMm: stock.odMm, profile: stock.profile, structure: stock.structure, layOrder: stock.layOrder, layPitch: stock.layPitch,
      scope: end.scope,
    };
    return {
      id, kind: 'cable', record: `wires/${stock.id}`,
      frame: { id, basis: 'cable-exit', transformToSlot: null },
      geometry, geometrySha256: digest(geometry),
      requirements: { bendRadius: stock.bendRadius },
      provenance: { frozen: frozen.wires.some((w) => w.id === stock.id), src: db.wires.find((w) => w.id === stock.id)?.src ?? null },
    };
  });
  const parts = [...context.connectors, ...context.housed].map((part) => {
    const id = `${slotId}/${part.kind}:${part.instance}`;
    const collection = part.kind === 'subassembly' ? 'designs' : `${part.kind}s` as const;
    const record = collection === 'designs' ? undefined : db[collection]?.find((p) => p.id === part.def);
    const connector = part.kind === 'connector' ? db.connectors.find((c) => c.id === part.def) : undefined;
    const geometry = { ...modelGeometry(part.model), envelope: connector?.envelope ?? null };
    return {
      id, kind: part.kind, record: `${collection}/${part.def}`,
      frame: { id, basis: modelFrame(`${collection}/${part.def}`) ?? 'model-local', transformToSlot: null },
      geometry, geometrySha256: digest(geometry),
      requirements: { mating: connector?.mating ?? null },
      provenance: {
        frozen: collection === 'designs' ? part.revision !== null : frozen[collection].some((p) => p.id === part.def),
        src: record?.src ?? null,
      },
    };
  });
  const interfaces = [...cables, ...parts].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const processes = requiredProcesses(design, db).processes.map((process) => {
    const definition = frozen.processes?.find((p) => p.id === process.id);
    return { ...process, description: definition?.description ?? null, src: definition?.src ?? null };
  });
  const fit = {
    schema: 'wirehub.fit-handoff/1' as const,
    slot: { id: slotId, state: 'present', frame: { id: slotId, basis: 'cad-part-local', axes: ['x', 'y', 'z'] } },
    units: { length: 'mm', angle: 'deg', massPerLength: 'g/m' },
    legacyFitSha256, interfaces, requirements: { processes },
  };
  const handoff = {
    ...fit, fitSha256: digest(fit),
    provenance: { designSrc: design.src ?? null, modelLinks: 'live', revision: context.design.revision, savedAt: context.design.savedAt },
  };
  const document = { ...body, handoff };
  return { ...document, sha256: digest(document) };
}

export type CadFitDocument = ReturnType<typeof cadFitDocument>;
