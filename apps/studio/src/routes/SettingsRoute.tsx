/**
 * `/settings` — the hub's identity on its documents: organisation name, the
 * wire spec's standard name, a rights line, a default designer and a logo
 * (`server/settings.ts`), a typeface the documents are set in and drawing art as data. An owner or
 * an editor saves; a viewer reads. What is left empty keeps the documents' generic text, and a
 * module's own art still wins.
 */

import { Link, useNavigate } from '@tanstack/react-router';
import { settingsRoute } from '../router.tsx';
import { helpForSettingsSection } from '../help.ts';
import { useDocsBase } from '../hooks/useDocsBase.ts';
import { useIsNarrow } from '../hooks/useIsNarrow.ts';
import { InfoTip } from '../shell/InfoTip.tsx';
import { SETTINGS_SECTIONS, inSettingsNav, sectionHelp, settingsSection } from '../settings-sections.ts';
import './settings-sections.css';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type JSX } from 'react';
import { toast } from 'sonner';
import { Button, Checkbox, FileDrop, HelpTip, Input, Page, Select, Switch, Textarea } from '@wirehub/editor-react';
import { BUILTIN_LABEL_TEMPLATES, labelPresetOptions, LBX_PRINTERS, PAPERS, PAPER_IDS, TITLE_BLOCKS, TITLE_BLOCK_STANDARDS, type PaperId, type TitleBlockStandard } from '@wirehub/docs';

import { brandingKey, brandingQuery, fetchFonts, fontsKey, saveBranding, uploadFont, type BrandingView, type FontChoice } from '../settings.browser.ts';
import { EngineeringSettings } from './EngineeringSettings.tsx';
import { BoardRegroupSettings } from './BoardRegroupSettings.tsx';
import { PartNumberSettings } from './PartNumberSettings.tsx';
import { RulesSettings } from './RulesSettings.tsx';
import { ProcessesSettings } from './ProcessesSettings.tsx';
import { ItemTypesSettings } from './ItemTypesSettings.tsx';
import { ModuleSettings } from './ModuleSettings.tsx';
import { RuntimeSettings } from './RuntimeSettings.tsx';
import { WebhookSettings } from './WebhookSettings.tsx';
import { useStudio } from '../studio-context.tsx';
import { ChangedElsewhere, useServerDraft } from '../server-draft.tsx';
import { RouteHeader } from '../shell/RouteHeader.tsx';
import { PeoplePanel } from './PeoplePanel.tsx';

const NO_FACE = '__none__';

const FIELDS = [
  { key: 'organisation', label: 'Organisation name', hint: 'Printed on the wire spec and the bench sheets.' },
  { key: 'standard', label: 'Standard name', hint: 'What the wire spec calls itself; empty keeps “WireHub Standard”.' },
  { key: 'rights', label: 'Rights / confidentiality line', hint: 'The drawing sheet’s title block and the wire spec’s footer.' },
  { key: 'website', label: 'Website', hint: 'Printed under the rights line in the Studio block.' },
  { key: 'designer', label: 'Default designer', hint: 'Printed when a drawing names none.' },
  { key: 'labelQrUrl', label: 'Label QR address', hint: 'What a label’s QR code opens: an http(s) address with {pn}, {rev}, {design} and {label}. Empty: the part number and revision as text.' },
  { key: 'filePrefix', label: 'Wire spec file prefix', hint: 'What exported wire spec files start with; empty keeps “WSS_”. Letters, digits, dot, dash, underscore; up to 16.' },
] as const;

type Draft = Record<(typeof FIELDS)[number]['key'], string> & {
  paper: PaperId | '';
  titleBlock: TitleBlockStandard | '';
  studioBlock: boolean;
  labelPreset: string;
  labelTemplate: string;
  labelPrinter: string;
  labelQr: boolean;
  notes: [string, string, string];
  tolerances: [string, string][];
  /** the default drawing remarks as the field holds them: one per line */
  remarks: string;
};

/** what the sheet prints when nothing is set: shown as placeholders so a person edits from it */
const DEFAULT_NOTES = ['ALL DIMENSIONS ARE', 'IN MM UNLESS', 'OTHERWISE SPECIFIED'] as const;
const DEFAULT_TOLERANCES = [
  ['x.xx', '± 0.1'],
  ['x.xxx', '± 0.03'],
  ['x.xxx', '± 0.005'],
  ['FRACTIONAL', '± 1/16'],
  ['ANGLE', '± 1°'],
] as const;

const draftOf = (view: BrandingView | undefined): Draft => ({
  paper: view?.paper ?? '',
  titleBlock: view?.titleBlock ?? '',
  studioBlock: view?.studioBlock === true,
  labelPreset: view?.labelPreset ?? '',
  labelTemplate: view?.labelTemplate ?? '',
  labelPrinter: view?.labelPrinter ?? '',
  labelQr: view?.labelQr === true,
  labelQrUrl: view?.labelQrUrl ?? '',
  notes: [view?.notes?.[0] ?? '', view?.notes?.[1] ?? '', view?.notes?.[2] ?? ''],
  tolerances: DEFAULT_TOLERANCES.map((_, i) => [view?.tolerances?.[i]?.[0] ?? '', view?.tolerances?.[i]?.[1] ?? ''] as [string, string]),
  remarks: (view?.remarks ?? []).join('\n'),
  organisation: view?.organisation ?? '',
  standard: view?.standard ?? '',
  rights: view?.rights ?? '',
  website: view?.website ?? '',
  designer: view?.designer ?? '',
  filePrefix: view?.filePrefix ?? '',
});

const artOf = (view: BrandingView): string => (view.ownArt === undefined ? '' : JSON.stringify(view.ownArt, null, 2));

/** what the Documents form edits: the fields, the chosen faces (font ids, '' = the standard sans), the hub's own drawing art as JSON text ('' = none) */
interface Form {
  fields: Draft;
  face: { regular: string; bold: string };
  art: string;
}
const formOf = (view: BrandingView | undefined): Form => ({
  fields: draftOf(view),
  face: { regular: view?.font?.regular.id ?? '', bold: view?.font?.bold?.id ?? '' },
  art: view === undefined ? '' : artOf(view),
});

/** a font file as base64 (the upload's `data`) */
const readAsBase64 = async (file: File): Promise<string> => (await readAsDataUri(file)).replace(/^data:[^,]*;base64,/, '');

const FONT_NOTE: Record<FontChoice['format'], string> = {
  ttf: 'TrueType: set on every sheet and in every PDF.',
  otf: 'OpenType: set on the sheets and the drawing\u2019s PDF; the formboard PDF embeds only TrueType outlines and keeps the standard sans.',
  woff2: 'WOFF2: set on the HTML sheets and the printed PDFs; the headless PDFs keep the standard sans.',
};

const readAsDataUri = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('The file could not be read.'));
    reader.readAsDataURL(file);
  });

export function SettingsRoute(): JSX.Element {
  const client = useQueryClient();
  const docsBase = useDocsBase();
  const search = settingsRoute.useSearch();
  const selected = settingsSection(search.section) ?? 'documents';
  const currentSection = SETTINGS_SECTIONS.find((section) => section.id === selected)!;
  const navigate = useNavigate({ from: '/settings' });
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => { if (content.current !== null) content.current.scrollTop = 0; }, [selected]);
  const { me } = useStudio();
  const phone = useIsNarrow();
  const readOnly = me?.role === 'viewer';
  // People (the hub's accounts) is a section of Settings for an owner of a hub with accounts
  const peopleAvailable = me?.source === 'session' && me.instance?.accounts === true && me.role === 'owner';
  const visibleSections = SETTINGS_SECTIONS.filter((section) => inSettingsNav(section) && (section.id !== 'people' || peopleAvailable));
  const query = useQuery(brandingQuery);
  // the form, the chosen faces and the drawing art as one draft of the branding record: a refetch
  // folds in what changed on the server and leaves half-typed fields alone (server-draft.tsx)
  const branding = useServerDraft(query.data, formOf, formOf(undefined));
  const { draft: form, setDraft: setForm, base } = branding;
  const draft = form.fields;
  const setDraft = (next: Draft): void => setForm((f) => ({ ...f, fields: next }));
  /** undefined: keep the stored logo; null: remove it; a data URI: replace it */
  const [logo, setLogo] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const fonts = useQuery({ queryKey: fontsKey, queryFn: async () => { const out = await fetchFonts(); if (!out.ok) throw new Error(out.message); return out.value; }, retry: false });
  const { face, art } = form;
  const setFace = (next: Form['face'] | ((f: Form['face']) => Form['face'])): void =>
    setForm((f) => ({ ...f, face: typeof next === 'function' ? next(f.face) : next }));
  const setArt = (next: string): void => setForm((f) => ({ ...f, art: next }));
  const [upload, setUpload] = useState<{ file: File | undefined; licence: boolean; busy: boolean }>({ file: undefined, licence: false, busy: false });

  const shown = logo === undefined ? query.data?.logoDataUri : (logo ?? undefined);
  const save = async (): Promise<void> => {
    if (base === undefined) return;
    let artInput: Record<string, unknown> | null | undefined;
    const storedArt = artOf(base);
    if (art !== storedArt) {
      try {
        artInput = art.trim() === '' ? null : (JSON.parse(art) as Record<string, unknown>);
      } catch {
        toast.error('The drawing art is not valid JSON.', { description: 'It is an object with faces, plugs and cutaways keyed by definition id.' });
        return;
      }
    }
    const fontChanged = face.regular !== (base.font?.regular.id ?? '') || face.bold !== (base.font?.bold?.id ?? '');
    setBusy(true);
    const out = await saveBranding(
      {
        ...draft,
        remarks: draft.remarks.split('\n'),
        ...(logo === undefined ? {} : { logo }),
        ...(!fontChanged ? {} : { font: face.regular === '' ? null : { regular: face.regular, ...(face.bold === '' ? {} : { bold: face.bold }) } }),
        ...(artInput === undefined ? {} : { art: artInput }),
      },
      base.etag,
    );
    setBusy(false);
    if (!out.ok) {
      toast.error(out.message, { description: out.hint });
      return;
    }
    branding.saved();
    client.setQueryData(brandingKey, out.value);
    setLogo(undefined);
    toast.success('Saved. New documents carry it.');
  };
  const sendFont = async (): Promise<void> => {
    if (upload.file === undefined || !upload.licence) return;
    setUpload({ ...upload, busy: true });
    const out = await uploadFont({ name: upload.file.name, data: await readAsBase64(upload.file), licence: true });
    setUpload({ file: undefined, licence: false, busy: false });
    if (!out.ok) {
      toast.error(out.message, { description: out.hint });
      return;
    }
    await client.invalidateQueries({ queryKey: fontsKey });
    // a font just uploaded is the one meant: regular first, then bold
    const style = (out.value.font.subfamily ?? '').toLowerCase();
    setFace((f) => (style.includes('bold') && f.regular !== '' ? { ...f, bold: out.value.font.id } : { ...f, regular: out.value.font.id }));
    toast.success(`${out.value.font.family} is uploaded. Save to use it.`);
  };
  const pick = async (file: File | undefined): Promise<void> => {
    if (file === undefined) return;
    if (file.type !== 'image/png' && file.type !== 'image/svg+xml') {
      toast.error('The logo must be a PNG or an SVG.', { description: 'Export a JPEG as a PNG first.' });
      return;
    }
    setLogo(await readAsDataUri(file));
  };

  return (
    <Page testId="settings">
      <RouteHeader title="Settings" />
      <div className="settings-layout text-sm">
      <nav className="settings-navigation" aria-label="Settings sections">
        <div className="settings-mobile-navigation">
          <Select
            aria-label="Settings section"
            className="w-full"
            value={selected}
            options={visibleSections.map((section) => ({ value: section.id, label: section.label }))}
            onValueChange={(value) => {
              const section = settingsSection(value);
              if (section !== undefined) void navigate({ search: { section } });
            }}
          />
        </div>
        <div className="settings-section-links">
          {visibleSections.map((section) => <Link key={section.id} to="/settings" search={{ section: section.id }} aria-current={selected === section.id ? 'page' : undefined}>{section.label}</Link>)}
        </div>
      </nav>
      <div className="settings-content" ref={content}>
        <header className="settings-section-heading">
          <h2 className="text-md font-semibold">
            {currentSection.label}
            <InfoTip text={sectionHelp(currentSection)} href={helpForSettingsSection(selected, docsBase)} />
          </h2>
        </header>
        {phone ? <p className="m-0 mb-2 text-xs text-faint" data-testid="phone-readonly">Settings are read-only on a phone. Open WireHub on a larger screen to change them.</p> : null}
        <fieldset disabled={phone} className="m-0 min-w-0 border-0 p-0">
        <section hidden={selected !== 'documents'} aria-label="Document settings" data-settings-section="documents">
      {query.isError ? <div role="alert">{query.error instanceof Error ? query.error.message : 'The settings could not be read.'}</div> : null}
      {query.data === undefined ? (
        query.isError ? null : <div className="text-faint">Loading…</div>
      ) : (
        <form
          className="flex flex-col gap-0.5"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <ChangedElsewhere draft={branding} what="The document settings" />
          {FIELDS.map((f) => (
            <div key={f.key} className="settings-row">
              <span className="settings-row-label"><span>{f.label}</span><HelpTip label={`About ${f.label}`}>{f.hint}</HelpTip></span>
              <Input
                aria-label={f.label}
                value={draft[f.key]}
                disabled={readOnly}
                maxLength={f.key === 'rights' ? 160 : f.key === 'filePrefix' ? 16 : f.key === 'labelQrUrl' ? 200 : f.key === 'website' ? 120 : 80}
                onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}
              />
            </div>
          ))}
            <div className="settings-row">
              <span className="settings-row-label"><span>Paper</span><HelpTip label="About Paper">The paper every document prints on unless a design or a download asks for another. The drawing, formboard, labels and schematic keep their own orientation.</HelpTip></span>
              <Select
                aria-label="Paper"
                value={draft.paper === '' ? 'default' : draft.paper}
                disabled={readOnly}
                onValueChange={(value) => setDraft({ ...draft, paper: value === 'default' ? '' : (value as PaperId) })}
                options={[{ value: 'default', label: 'A4 (default)' }, ...PAPER_IDS.filter((id) => id !== 'A4').map((id) => ({ value: id, label: PAPERS[id].label }))]}
              />
            </div>
            <div className="settings-row">
              <span className="settings-row-label"><span>Studio block</span><HelpTip label="About Studio block">On: every sheet carries the Studio block, a classic three-row block across the bottom (title, part number, revision and material over the logo, rights line, units, tolerances, designer, date, size, scale, weight, finish and sheet). Off: the standard block below. Saved with the rest of the page.</HelpTip></span>
              <Switch className="justify-self-start" aria-label="Studio block" checked={draft.studioBlock} disabled={readOnly} onCheckedChange={(on) => setDraft({ ...draft, studioBlock: on })} label={draft.studioBlock ? 'Studio block' : 'Standard block'} />
            </div>
            <div className="settings-row">
              <span className="settings-row-label"><span>Title block</span><HelpTip label="About Title block">The title-block layout of every sheet: ISO 7200 (a block at the bottom right) or ANSI (a full-width block). By default the paper decides: ISO for the A sizes, ANSI for Letter and the larger American sizes.</HelpTip></span>
              <Select
                aria-label="Title block"
                value={draft.titleBlock === '' ? 'default' : draft.titleBlock}
                disabled={readOnly}
                onValueChange={(value) => setDraft({ ...draft, titleBlock: value === 'default' ? '' : (value as TitleBlockStandard) })}
                options={[{ value: 'default', label: 'Follow the paper' }, ...TITLE_BLOCK_STANDARDS.map((id) => ({ value: id, label: TITLE_BLOCKS[id].label }))]}
              />
            </div>
            <div className="settings-row">
              <span className="settings-row-label"><span>Label stock</span><HelpTip label="About Label stock">The label stock the wire labels print on: the A4 and Letter sheets, or one label per page for a Brady or Dymo printer. A download can ask for another.</HelpTip></span>
              <Select
                aria-label="Label stock"
                value={draft.labelPreset === '' ? 'default' : draft.labelPreset}
                disabled={readOnly}
                onValueChange={(value) => setDraft({ ...draft, labelPreset: value === 'default' ? '' : value })}
                options={[{ value: 'default', label: 'Follow the paper' }, ...labelPresetOptions()]}
              />
            </div>
            <div className="settings-row">
              <span className="settings-row-label"><span>QR code on labels</span><HelpTip label="About the QR code">Print a QR code on each wire label: the part number and revision, or the Label QR address.</HelpTip></span>
              <input type="checkbox" className="justify-self-start" aria-label="QR code on labels" checked={draft.labelQr} disabled={readOnly} onChange={(e) => setDraft({ ...draft, labelQr: e.target.checked })} />
            </div>
            <div className="settings-row">
              <span className="settings-row-label"><span>Tape label layout</span><HelpTip label="About Tape label layout">How a tape label is laid out (P-touch tapes): a built-in layout, or one from this hub's drawing art or an installed pack.</HelpTip></span>
              <Select
                aria-label="Tape label layout"
                value={draft.labelTemplate === '' ? 'default' : draft.labelTemplate}
                disabled={readOnly}
                onValueChange={(value) => setDraft({ ...draft, labelTemplate: value === 'default' ? '' : value })}
                options={[{ value: 'default', label: 'Built-in' }, ...Object.entries({ ...BUILTIN_LABEL_TEMPLATES, ...((query.data?.art as { labelTemplates?: Record<string, { label?: string }> } | undefined)?.labelTemplates ?? {}) }).map(([id, t]) => ({ value: id, label: t.label ?? id }))]}
              />
            </div>
            <div className="settings-row">
              <span className="settings-row-label"><span>Tape printer</span><HelpTip label="About Tape printer">The printer named in P-touch Editor (.lbx) files.</HelpTip></span>
              <Select
                aria-label="Tape printer"
                value={draft.labelPrinter === '' ? 'default' : draft.labelPrinter}
                disabled={readOnly}
                onValueChange={(value) => setDraft({ ...draft, labelPrinter: value === 'default' ? '' : value })}
                options={[{ value: 'default', label: 'Any P-touch printer' }, ...LBX_PRINTERS.filter((p) => p.id !== 'generic').map((p) => ({ value: p.id, label: p.label }))]}
              />
            </div>
          <div className="settings-row is-top" role="group" aria-label="Drawing general note">
            <span className="settings-row-label pt-1"><span>Drawing general note</span><HelpTip label="About the general note">The three lines beside the tolerances in the title block; up to 24 characters each. Empty keeps the generic note.</HelpTip></span>
            <div className="flex flex-col gap-1">
            {DEFAULT_NOTES.map((placeholder, i) => (
              <Input
                key={placeholder}
                aria-label={`General note line ${i + 1}`}
                placeholder={placeholder}
                value={draft.notes[i]}
                disabled={readOnly}
                maxLength={24}
                onChange={(e) => setDraft({ ...draft, notes: draft.notes.map((line, j) => (j === i ? e.target.value : line)) as Draft['notes'] })}
              />
            ))}
            </div>
          </div>
          <div className="settings-row is-top" role="group" aria-label="Drawing tolerances">
            <span className="settings-row-label pt-1"><span>Drawing tolerances</span><HelpTip label="About the tolerances">Up to five rows, printed in the title block. Leave all empty to keep the generic table.</HelpTip></span>
            <div className="flex flex-col gap-1">
            {DEFAULT_TOLERANCES.map(([labelHint, valueHint], i) => (
              <div key={i} className="flex gap-2">
                <Input
                  className="w-32"
                  aria-label={`Tolerance ${i + 1} label`}
                  placeholder={labelHint}
                  value={draft.tolerances[i]?.[0] ?? ''}
                  disabled={readOnly}
                  maxLength={12}
                  onChange={(e) => setDraft({ ...draft, tolerances: draft.tolerances.map((row, j) => (j === i ? [e.target.value, row[1]] : row)) as Draft['tolerances'] })}
                />
                <Input
                  className="w-28"
                  aria-label={`Tolerance ${i + 1} value`}
                  placeholder={valueHint}
                  value={draft.tolerances[i]?.[1] ?? ''}
                  disabled={readOnly}
                  maxLength={10}
                  onChange={(e) => setDraft({ ...draft, tolerances: draft.tolerances.map((row, j) => (j === i ? [row[0], e.target.value] : row)) as Draft['tolerances'] })}
                />
              </div>
            ))}
            </div>
          </div>
          <div className="settings-row is-top">
            <span className="settings-row-label pt-1"><span>Drawing remarks</span><HelpTip label="About the drawing remarks">One per line, printed on every drawing after the remarks the sheet works out itself and before a design&rsquo;s own. Up to 12 lines of 200 characters. Empty adds none.</HelpTip></span>
            <Textarea
              className="min-h-20"
              aria-label="Drawing remarks"
              placeholder="Workmanship to IPC/WHMA-A-620 Class 2."
              value={draft.remarks}
              disabled={readOnly}
              onChange={(e) => setDraft({ ...draft, remarks: e.target.value })}
            />
          </div>
          <div className="settings-row is-top">
            <span className="settings-row-label pt-1"><span>Title-block logo</span><HelpTip label="About the logo">PNG or SVG, up to 512 KiB. Metadata is stripped when it is saved; an SVG is cleaned of scripts and drawn to a PNG.</HelpTip></span>
            <div className="flex flex-col gap-1">
            {shown === undefined ? (readOnly ? <span className="text-faint">No logo.</span> : null) : <img src={shown} alt="Logo preview" className="max-h-16 max-w-48 self-start rounded-sm border border-line bg-white p-1" />}
            {readOnly ? null : (
              <div className="flex items-center gap-3">
                <div className="w-72">
                  <FileDrop accept="image/png,image/svg+xml" aria-label="Logo file" onFiles={([f]) => void pick(f)} onReject={() => toast.error('The logo must be a PNG or an SVG.')}>
                    {shown === undefined ? 'Drop a PNG or SVG, or choose one' : 'Replace logo'}
                  </FileDrop>
                </div>
                {shown === undefined ? null : (
                  <Button variant="ghost" size="xs" onClick={() => setLogo(null)}>
                    Remove
                  </Button>
                )}
              </div>
            )}
            </div>
          </div>
          <details className="settings-subgroup" data-testid="typeface">
            <summary>
              <span>Typeface</span>
              <span className="text-2xs font-normal text-faint">{face.regular === '' ? 'Standard sans' : (fonts.data?.fonts ?? []).find((f) => f.id === face.regular)?.family ?? 'Custom'}</span>
            </summary>
            <div className="flex flex-col gap-1 pb-2">
            {/* the (?) sits in the body: a button inside <summary> is a nested control */}
            <span className="self-start"><HelpTip label="About the typeface">The font the drawings, the HTML sheets and the PDFs are set in. Empty keeps the standard sans. It is stored with the hub and travels inline in each document.</HelpTip></span>
            {(['regular', 'bold'] as const).map((slot) => (
              <div key={slot} className="flex items-center gap-2">
                <span className="w-14">{slot === 'regular' ? 'Regular' : 'Bold'}</span>
                <Select
                  className="min-w-64"
                  aria-label={`${slot === 'regular' ? 'Regular' : 'Bold'} typeface`}
                  value={face[slot] === '' ? NO_FACE : face[slot]}
                  disabled={readOnly}
                  onValueChange={(value) => {
                    const id = value === NO_FACE ? '' : value;
                    setFace({ ...face, [slot]: id, ...(slot === 'regular' && id === '' ? { bold: '' } : {}) });
                  }}
                  options={[
                    { value: NO_FACE, label: slot === 'regular' ? 'Standard sans' : 'None (the bundled bold)' },
                    ...(fonts.data?.fonts ?? []).map((f) => ({
                      value: f.id,
                      label: `${f.family}${f.subfamily === undefined ? '' : ` ${f.subfamily}`} (${f.format}, ${f.source === 'pack' ? `pack ${f.pack ?? ''}` : 'uploaded'})`,
                    })),
                  ]}
                />
              </div>
            ))}
            {(fonts.data?.fonts ?? []).filter((f) => f.id === face.regular || f.id === face.bold).map((f) => (
              <span key={f.id} className="flex items-center gap-1.5 text-faint">
                {f.family} ({f.format})
                <HelpTip label={`About ${f.family}`}>
                  {FONT_NOTE[f.format]}
                  {f.format === 'otf' && f.embeddable ? ' It has TrueType outlines, so the formboard PDF embeds it too.' : ''}
                </HelpTip>
              </span>
            ))}
            {readOnly ? null : (
              <div className="mt-1 flex flex-col gap-1 rounded-md border border-line p-2">
                <span className="flex items-center gap-1.5 font-medium">
                  Upload a font
                  <HelpTip label="About font uploads">TrueType, OpenType or WOFF2, up to {Math.round((fonts.data?.limits.bytes ?? 1536 * 1024) / 1024)} KiB, static (not a variable font). A font is kept as a file of the hub; fonts a data pack ships under fonts/ are offered here too.</HelpTip>
                </span>
                <input
                  type="file"
                  accept=".ttf,.otf,.woff2,font/ttf,font/otf,font/woff2"
                  aria-label="Font file"
                  onChange={(e) => setUpload({ ...upload, file: e.target.files?.[0] })}
                />
                <Checkbox
                  aria-label="I hold a licence for this font"
                  checked={upload.licence}
                  onCheckedChange={(on) => setUpload({ ...upload, licence: on })}
                  label="I hold a licence to embed this font in documents"
                />
                <div>
                  <Button disabled={upload.file === undefined || !upload.licence} loading={upload.busy} onClick={() => void sendFont()}>
                    {upload.busy ? 'Uploading\u2026' : 'Upload font'}
                  </Button>
                </div>
              </div>
            )}
            </div>
          </details>
          <details className="settings-subgroup" data-testid="drawing-art">
            <summary>
              <span>Drawing art</span>
              <span className="text-2xs font-normal text-faint">
                In force now: {['faces', 'plugs', 'profiles', 'cutaways'].map((k) => `${Object.keys((query.data?.art as Record<string, Record<string, unknown>> | undefined)?.[k] ?? {}).length} ${k}`).join(', ')}
              </span>
            </summary>
            <div className="pb-2">
            {/* the (?) sits in the body: a button inside <summary> is a nested control */}
            <span className="self-start"><HelpTip label="About drawing art">
                Traced connector faces and plugs, top and side views at true scale for the assembly sheet (profiles), and wire cutaways, keyed by definition id, in the shape a module&rsquo;s art has (this hub&rsquo;s and its packs&rsquo; are in force). Empty keeps the generated art; a cutaway&rsquo;s SVG is cleaned of scripts and external references when it is saved.
              </HelpTip></span>
            <Textarea
              mono
              className="min-h-24"
              aria-label="Drawing art (JSON)"
              placeholder='{ "cutaways": { "wire-stock-id": { "svg": "<svg …/>", "width": 525, "height": 131 } } }'
              value={art}
              disabled={readOnly}
              spellCheck={false}
              onChange={(e) => setArt(e.target.value)}
            />
            </div>
          </details>
          {readOnly ? <div className="text-faint">Your role can view these settings but not change them.</div> : null}
          <div>
            <Button type="submit" variant="primary" disabled={readOnly} loading={busy}>
              {busy ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </form>
      )}
        </section>
        <section hidden={selected !== 'engineering'} aria-label="Engineering settings" data-settings-section="engineering"><EngineeringSettings />{me !== undefined && (me.role === undefined || me.role === 'owner') && selected === 'engineering' ? <BoardRegroupSettings /> : null}</section>
        <section hidden={selected !== 'numbering'} aria-label="Part numbering settings" data-settings-section="numbering"><PartNumberSettings /></section>
        <section hidden={selected !== 'rules'} aria-label="Validation rule settings" data-settings-section="rules"><RulesSettings /></section>
        <section hidden={selected !== 'item-types'} aria-label="Item type settings" data-settings-section="item-types">{selected === 'item-types' ? <ItemTypesSettings /> : null}</section>
        <section hidden={selected !== 'processes'} aria-label="Process settings" data-settings-section="processes">{selected === 'processes' ? <ProcessesSettings /> : null}</section>
        <section hidden={selected !== 'authentication'} aria-label="Authentication settings" data-settings-section="authentication"><RuntimeSettings section="authentication" /></section>
        {peopleAvailable ? <section hidden={selected !== 'people'} aria-label="People" data-settings-section="people">{selected === 'people' ? <PeoplePanel /> : null}</section> : null}
        <section hidden={selected !== 'runtime'} aria-label="Runtime settings" data-settings-section="runtime"><RuntimeSettings section="runtime" /></section>
        <section hidden={selected !== 'webhooks'} aria-label="Webhook settings" data-settings-section="webhooks"><WebhookSettings /><div className="mt-6"><RuntimeSettings section="alerts" /></div></section>
        <section hidden={selected !== 'module-settings'} aria-label="Module settings" data-settings-section="module-settings"><ModuleSettings /></section>
        </fieldset>
      </div>
      </div>
    </Page>
  );
}
