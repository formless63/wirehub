/**
 * Hub branding settings (cs-5k1.2): stored as a catalog document with the logo
 * as a sanitised, content-addressed asset; refused on bad input; viewers are
 * kept out by the auth gate like every other write.
 */

import { describe, expect, it } from 'vitest';

import { handleWorkbenchRequest, type WorkbenchDeps } from '../server/api.ts';
import { memoryAssetStore } from '../server/assets.ts';
import { sanitizePng } from '../server/png-sanitize.ts';
import { BRANDING_PATH, DRAWING_ART_PATH, ENGINEERING_PATH, effectiveTestDefaults } from '../server/settings.ts';
import { profileDocPath, profileSha } from '../server/drawing-art-store.ts';
import { memoryDocStore } from '../server/storage/doc-store.ts';
import { makePng, pngDataUri } from './png-fixture.ts';

function deps() {
  const docs = memoryDocStore();
  const assets = memoryAssetStore();
  return { docs, assets, deps: { docs, assets } as unknown as WorkbenchDeps };
}
const get = (d: WorkbenchDeps) => handleWorkbenchRequest({ method: 'GET', path: '/api/settings/branding' }, d);
const put = (d: WorkbenchDeps, body: unknown, ifMatch: string) => handleWorkbenchRequest({ method: 'PUT', path: '/api/settings/branding', body, headers: { 'if-match': ifMatch } }, d);

describe('png sanitiser', () => {
  it('keeps the picture chunks, drops metadata, and refuses a damaged or oversized file', () => {
    const dirty = makePng(4, [{ type: 'tEXt', body: 'Comment\0secret' }, { type: 'eXIf', body: 'gps' }]);
    const clean = sanitizePng(dirty);
    expect(clean.ok).toBe(true);
    if (!clean.ok) return;
    expect(clean.bytes.includes(Buffer.from('tEXt'))).toBe(false);
    expect(clean.bytes.includes(Buffer.from('secret'))).toBe(false);
    expect(clean.bytes.length).toBeLessThan(dirty.length);
    expect(sanitizePng(clean.bytes).ok).toBe(true);
    const broken = Buffer.from(dirty);
    broken[40] = (broken[40] ?? 0) ^ 0xff;
    expect(sanitizePng(broken).ok).toBe(false);
    expect(sanitizePng(Buffer.from('<svg/>')).ok).toBe(false);
    expect(sanitizePng(makePng(4000, []).subarray(0, 100)).ok).toBe(false);
    expect(sanitizePng(Buffer.alloc(600 * 1024)).ok).toBe(false);
  });
});

describe('branding settings', () => {
  it('is empty by default and round-trips name, rights, designer and logo', async () => {
    const { deps: d, docs, assets } = deps();
    const first = await get(d);
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ src: expect.any(String) });
    const saved = await put(d, { organisation: ' Acme Cable Co ', rights: 'Confidential', designer: 'J. Doe', logo: pngDataUri(makePng(4, [{ type: 'tEXt', body: 'x\0y' }])) }, first.headers!.ETag!);
    expect(saved.status).toBe(200);
    const body = saved.body as { organisation: string; logo: string; logoDataUri: string };
    expect(body.organisation).toBe('Acme Cable Co');
    expect(body.logoDataUri).toMatch(/^data:image\/png;base64,/);
    expect(docs.docs.has(BRANDING_PATH)).toBe(true);
    expect(assets.list()).toHaveLength(1);
    expect(assets.files.get(body.logo)!.includes(Buffer.from('tEXt'))).toBe(false);
    // omitted logo is kept; null removes it
    const again = await put(d, { organisation: 'Acme' }, saved.headers!.ETag!);
    expect((again.body as { logo?: string }).logo).toBe(body.logo);
    const removed = await put(d, { organisation: 'Acme', logo: null }, again.headers!.ETag!);
    expect((removed.body as { logo?: string }).logo).toBeUndefined();
    // clearing every field removes the document: back to the generic text
    const cleared = await put(d, {}, removed.headers!.ETag!);
    expect(cleared.body).toEqual({ src: expect.any(String) });
    expect(docs.docs.has(BRANDING_PATH)).toBe(false);
  });

  const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20" viewBox="0 0 40 20"><rect width="40" height="20" fill="#c2602a"/><circle cx="10" cy="10" r="6" fill="#fff"/></svg>';
  const svgUri = (svg: string): string => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;

  it('takes an SVG logo, drawn to a PNG and cleaned of anything active (cs-vzv)', async () => {
    const { deps: d, assets } = deps();
    const tag = (await get(d)).headers!.ETag!;
    const dirty = SVG.replace('</svg>', '<script>alert(1)</script><image href="http://example.invalid/x.png" width="5" height="5"/></svg>');
    const saved = await put(d, { logo: svgUri(dirty) }, tag);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const body = saved.body as { logo: string; logoDataUri: string };
    expect(body.logoDataUri).toMatch(/^data:image\/png;base64,/);
    // what is kept is a PNG of the picture: 1024 px wide, in the shape of the SVG (2:1)
    const bytes = assets.files.get(body.logo)!;
    expect(bytes.subarray(1, 4).toString('latin1')).toBe('PNG');
    expect(bytes.readUInt32BE(16)).toBe(1024);
    expect(bytes.readUInt32BE(20)).toBe(512);
    expect(bytes.includes(Buffer.from('alert'))).toBe(false);
    // the same upload, URL-encoded rather than base64
    const again = await put(d, { logo: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(SVG)}` }, saved.headers!.ETag!);
    expect(again.status).toBe(200);
  });

  it('refuses an SVG that cannot be used', async () => {
    const { deps: d } = deps();
    const tag = (await get(d)).headers!.ETag!;
    expect((await put(d, { logo: svgUri('<svg xmlns="http://www.w3.org/2000/svg"><!ENTITY x "y"></svg>') }, tag)).status).toBe(400);
    expect((await put(d, { logo: svgUri('this is not an svg') }, tag)).status).toBe(400);
    expect((await put(d, { logo: svgUri(`<svg xmlns="http://www.w3.org/2000/svg">${'<g/>'.repeat(200_000)}</svg>`) }, tag)).status).toBe(400);
  });

  it('keeps a wire spec file prefix and names the headless spec sheet after it (cs-vzv)', async () => {
    const { deps: d } = deps();
    const tag = (await get(d)).headers!.ETag!;
    expect((await put(d, { filePrefix: 'not ok/' }, tag)).status).toBe(400);
    expect((await put(d, { filePrefix: 'x'.repeat(40) }, tag)).status).toBe(400);
    const saved = await put(d, { filePrefix: 'ACME-WS-' }, tag);
    expect(saved.status).toBe(200);
    expect((saved.body as { filePrefix: string }).filePrefix).toBe('ACME-WS-');
    const { loadDb, loadWireLibrary } = await import('@wirehub/catalog');
    const { memoryWireLibraryStore } = await import('../server/wire-library.ts');
    const db = loadDb();
    const wired = { ...(d as object), designs: { list: () => [], has: () => false, read: () => undefined, write: () => ({ changed: true }), remove: () => undefined }, loadDb: () => db, wireLibrary: memoryWireLibraryStore(loadWireLibrary(), db.wires) } as unknown as WorkbenchDeps;
    const sheet = await handleWorkbenchRequest({ method: 'GET', path: `/api/definitions/wires/${db.wires[0]!.id}/wire-spec` }, wired);
    expect(sheet.status).toBe(200);
    expect(sheet.headers?.['Content-Disposition']).toMatch(/filename="ACME-WS-/);
    expect(new TextDecoder().decode(sheet.bytes)).toContain('<title>ACME-WS-');
  });

  it('refuses a stale write, a missing precondition, a non-PNG logo and bad text', async () => {
    const { deps: d } = deps();
    const first = await get(d);
    const tag = first.headers!.ETag!;
    expect((await put(d, { organisation: 'A' }, tag)).status).toBe(200);
    expect((await put(d, { organisation: 'B' }, tag)).status).toBe(409);
    expect((await handleWorkbenchRequest({ method: 'PUT', path: '/api/settings/branding', body: {} }, d)).status).toBe(428);
    const now = (await get(d)).headers!.ETag!;
    expect((await put(d, { logo: 'data:image/jpeg;base64,AAAA' }, now)).status).toBe(400);
    expect((await put(d, { logo: pngDataUri(Buffer.from('not a png')) }, now)).status).toBe(400);
    expect((await put(d, { organisation: 'x'.repeat(200) }, now)).status).toBe(400);
    expect((await put(d, { rights: 'a\nb' }, now)).status).toBe(400);
    expect((await put(d, { notes: ['one', 'two'] }, now)).status).toBe(400);
    expect((await put(d, { tolerances: [['a', '1'], ['b', '2'], ['c', '3'], ['d', '4'], ['e', '5'], ['f', '6']] }, now)).status).toBe(400);
    expect((await put(d, { tolerances: [['x.xx']] }, now)).status).toBe(400);
    expect((await put(d, { tolerances: [['a label too long', '1']] }, now)).status).toBe(400);
  });

  it('keeps the paper and the title-block layout the documents print with, and refuses what is neither', async () => {
    const { deps: d } = deps();
    const first = await get(d);
    const saved = await put(d, { organisation: 'Acme', paper: 'A3', titleBlock: 'ansi' }, first.headers!.ETag!);
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ paper: 'A3', titleBlock: 'ansi' });
    expect(await get(d)).toMatchObject({ body: { paper: 'A3', titleBlock: 'ansi' } });
    const tag = (await get(d)).headers!.ETag!;
    expect((await put(d, { paper: 'A5' }, tag)).status).toBe(400);
    expect((await put(d, { titleBlock: 'din' }, tag)).status).toBe(400);
    // empty keeps the built-in: A4, and the layout the paper calls for
    const cleared = await put(d, { organisation: 'Acme', paper: '', titleBlock: '' }, tag);
    expect(cleared.status).toBe(200);
    expect(cleared.body).not.toHaveProperty('paper');
    expect(cleared.body).not.toHaveProperty('titleBlock');
  });

  it('keeps the label stock, the QR switch and its address, and refuses what is not one', async () => {
    const { deps: d } = deps();
    const tag = (await get(d)).headers!.ETag!;
    const saved = await put(d, { labelPreset: 'dymo-30252', labelQr: true, labelQrUrl: 'https://hub.example/p/{pn}?rev={rev}' }, tag);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body).toMatchObject({ labelPreset: 'dymo-30252', labelQr: true, labelQrUrl: 'https://hub.example/p/{pn}?rev={rev}' });
    const next = (await get(d)).headers!.ETag!;
    expect((await put(d, { labelPreset: 'avery-l7163' }, next)).status).toBe(400);
    expect((await put(d, { labelQr: 'yes' }, next)).status).toBe(400);
    expect((await put(d, { labelQrUrl: 'javascript:alert(1)' }, next)).status).toBe(400);
    const cleared = await put(d, { labelPreset: '', labelQr: false, labelQrUrl: '' }, next);
    expect(cleared.body).not.toHaveProperty('labelPreset');
    expect(cleared.body).not.toHaveProperty('labelQr');
  });

  it('keeps the tape label layout and printer, and the hub\'s own label templates in its art (cs-gqbj)', async () => {
    const { deps: d } = deps();
    const tag = (await get(d)).headers!.ETag!;
    const template = { label: 'House', src: 'test', lines: [{ text: '{headline}' }] };
    const saved = await put(d, { labelPreset: 'tze-12-335', labelTemplate: 'house', labelPrinter: 'pt-d610bt', art: { labelTemplates: { house: template } } }, tag);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body).toMatchObject({ labelPreset: 'tze-12-335', labelTemplate: 'house', labelPrinter: 'pt-d610bt', ownArt: { labelTemplates: { house: template } } });
    const next = (await get(d)).headers!.ETag!;
    expect((await put(d, { labelPrinter: 'dymo' }, next)).status).toBe(400);
    expect((await put(d, { labelTemplate: 'Not An Id' }, next)).status).toBe(400);
    expect((await put(d, { art: { labelTemplates: { bad: { label: 'x', src: 'y', lines: [{ text: '{nope}' }] } } } }, next)).status).toBe(400);
  });

  it('moves an older file\'s inline profiles into documents of their own on its next write, losing nothing, and edits one profile alone', async () => {
    const { deps: d, docs } = deps();
    const view = (x0: number) => ({ box: [x0, -2, 10, 2], fills: [{ d: 'M0 -2L10 -2L10 2L0 2Z' }], edges: 'M0 -2L10 -2', exit: [0, 0] });
    const profile = (label: string, x0 = 0) => ({ label, units: 'mm', view: 'top', views: { top: view(x0) }, src: 'test' });
    const template = { label: 'House', src: 'test', lines: [{ text: '{headline}' }] };
    // saved before profiles were kept apart: one file, profiles inline
    await docs.write(DRAWING_ART_PATH, { src: 'Hub settings (entered in the app)', labelTemplates: { house: template }, profiles: { a: profile('A'), b: profile('B') } });
    const before = await get(d);
    expect((before.body as { ownArt: unknown }).ownArt).toEqual({ src: 'Hub settings (entered in the app)', labelTemplates: { house: template }, profiles: { a: profile('A'), b: profile('B') } });
    // a write of anything moves them: the file names them by content address, each a document
    const saved = await put(d, { organisation: 'Acme', art: (before.body as { ownArt: unknown }).ownArt }, before.headers!.ETag!);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const stored = docs.docs.get(DRAWING_ART_PATH) as { profiles?: unknown; profileRefs: Record<string, string> };
    expect(stored.profiles).toBeUndefined();
    expect(stored.profileRefs).toEqual({ a: profileSha(profile('A')), b: profileSha(profile('B')) });
    expect((await get(d)).body).toMatchObject({ ownArt: { labelTemplates: { house: template }, profiles: { a: profile('A'), b: profile('B') } } });
    // one profile replaced through its own address; the old document goes, the others stay
    const one = await handleWorkbenchRequest({ method: 'GET', path: '/api/settings/branding/profiles/a' }, d);
    expect((await handleWorkbenchRequest({ method: 'PUT', path: '/api/settings/branding/profiles/a', body: profile('A2', 1), headers: { 'if-match': '"stale"' } }, d)).status).toBe(409);
    const changed = await handleWorkbenchRequest({ method: 'PUT', path: '/api/settings/branding/profiles/a', body: profile('A2', 1), headers: { 'if-match': one.headers!.ETag! } }, d);
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect(docs.docs.has(profileDocPath(profileSha(profile('A'))))).toBe(false);
    expect((await get(d)).body).toMatchObject({ organisation: 'Acme', ownArt: { labelTemplates: { house: template }, profiles: { a: profile('A2', 1), b: profile('B') } } });
    // removing the art removes every profile document with it
    const tag = (await get(d)).headers!.ETag!;
    expect((await put(d, { organisation: 'Acme', art: null }, tag)).status).toBe(200);
    expect([...docs.docs.keys()].filter((k) => k.startsWith('data/drawing-art'))).toEqual([]);
  });

  it('keeps the general note and tolerance rows, dropping empty rows', async () => {
    const { deps: d } = deps();
    const tag = (await get(d)).headers!.ETag!;
    const saved = await put(d, { notes: ['DIMS IN MM', '', 'UNLESS NOTED'], tolerances: [['x.x', '± 0.2'], ['', ''], ['ANGLE', '± 2°']] }, tag);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body).toMatchObject({ notes: ['DIMS IN MM', '', 'UNLESS NOTED'], tolerances: [['x.x', '± 0.2'], ['ANGLE', '± 2°']] });
    expect(((await get(d)).body as { tolerances: unknown[] }).tolerances).toHaveLength(2);
  });

  it('keeps the default drawing remarks, trimmed and without empty lines, and bounds them', async () => {
    const { deps: d } = deps();
    const tag = (await get(d)).headers!.ETag!;
    const saved = await put(d, { remarks: ['  Hub remark one. ', '', 'Hub remark two.'] }, tag);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect((saved.body as { remarks: string[] }).remarks).toEqual(['Hub remark one.', 'Hub remark two.']);
    expect(((await get(d)).body as { remarks: string[] }).remarks).toEqual(['Hub remark one.', 'Hub remark two.']);
    const now = saved.headers!.ETag!;
    expect((await put(d, { remarks: 'one line' }, now)).status).toBe(400);
    expect((await put(d, { remarks: [1] }, now)).status).toBe(400);
    expect((await put(d, { remarks: ['x'.repeat(201)] }, now)).status).toBe(400);
    expect((await put(d, { remarks: Array.from({ length: 13 }, (_, i) => `Remark ${i + 1}.`) }, now)).status).toBe(400);
    expect((await put(d, { remarks: ['a line\nbroken in two'] }, now)).status).toBe(400);
    // twelve lines of two hundred characters are kept; a save without the field, or with only empty lines, keeps none
    const full = await put(d, { remarks: Array.from({ length: 12 }, () => 'x'.repeat(200)) }, now);
    expect(full.status, JSON.stringify(full.body)).toBe(200);
    const cleared = await put(d, { organisation: 'Acme', remarks: ['', '  '] }, full.headers!.ETag!);
    expect(cleared.status).toBe(200);
    expect((cleared.body as { remarks?: unknown }).remarks).toBeUndefined();
  });
});

describe('engineering settings (testing defaults, electrical thresholds, approvals)', () => {
  const eng = (d: WorkbenchDeps, method: string, body?: unknown, ifMatch?: string) =>
    handleWorkbenchRequest({ method, path: '/api/settings/engineering', ...(body === undefined ? {} : { body }), ...(ifMatch === undefined ? {} : { headers: { 'if-match': ifMatch } }) }, d);

  it('round-trips the three sections, refuses bad values and a stale write, and clearing removes the document', async () => {
    const { deps: d, docs } = deps();
    const first = await eng(d, 'GET');
    expect(first.status).toBe(200);
    expect((first.body as { builtIn: { electrical: { maxDropV: number } } }).builtIn.electrical.maxDropV).toBe(0.5);
    const saved = await eng(d, 'PUT', { testDefaults: { isolationVolts: 250 }, electrical: { maxDropV: 0.3 }, approvals: { enabled: true, approverRoles: ['owner', 'editor'] } }, first.headers!.ETag!);
    expect(saved.status).toBe(200);
    expect(docs.docs.get(ENGINEERING_PATH)).toMatchObject({ testDefaults: { isolationVolts: 250 }, electrical: { maxDropV: 0.3 }, approvals: { enabled: true } });
    expect((await eng(d, 'PUT', {}, first.headers!.ETag!)).status).toBe(409);
    expect((await eng(d, 'PUT', { testDefaults: { isolationVolts: -1 } }, saved.headers!.ETag!)).status).toBe(400);
    expect((await eng(d, 'PUT', { electrical: { maxDropV: 0 } }, saved.headers!.ETag!)).status).toBe(400);
    expect((await eng(d, 'PUT', { approvals: { enabled: 'yes' } }, saved.headers!.ETag!)).status).toBe(400);
    const cleared = await eng(d, 'PUT', {}, saved.headers!.ETag!);
    expect(cleared.status).toBe(200);
    expect(docs.docs.has(ENGINEERING_PATH)).toBe(false);
  });

  it('lets only an owner change release approvals, self-approval and change control', async () => {
    const { deps: d, docs } = deps();
    const as = (role: 'owner' | 'editor', body: unknown, ifMatch: string) =>
      handleWorkbenchRequest({ method: 'PUT', path: '/api/settings/engineering', body, headers: { 'if-match': ifMatch }, user: { name: role, source: 'session', role } }, d);
    const first = await eng(d, 'GET');
    for (const body of [{ approvals: { enabled: true } }, { approvals: { enabled: false, selfApproval: true } }, { changeControl: { required: true } }]) {
      expect((await as('editor', body, first.headers!.ETag!)).status).toBe(403);
    }
    expect(docs.docs.has(ENGINEERING_PATH)).toBe(false);
    const owner = await as('owner', { approvals: { enabled: true, selfApproval: true } }, first.headers!.ETag!);
    expect(owner.status).toBe(200);
    // an editor saving the rest of the form, with the release rules sent as they are, still saves
    const editor = await as('editor', { approvals: { enabled: true, selfApproval: true }, electrical: { maxDropV: 0.3 } }, owner.headers!.ETag!);
    expect(editor.status).toBe(200);
    expect(docs.docs.get(ENGINEERING_PATH)).toMatchObject({ approvals: { enabled: true, selfApproval: true }, electrical: { maxDropV: 0.3 } });
  });

  it('keeps the organisation currency and labour rate, and refuses a bad code or rate', async () => {
    const { deps: d, docs } = deps();
    const first = await eng(d, 'GET');
    const saved = await eng(d, 'PUT', { costing: { currency: 'EUR', labourRatePerHour: 42.5 } }, first.headers!.ETag!);
    expect(saved.status).toBe(200);
    expect(docs.docs.get(ENGINEERING_PATH)).toMatchObject({ costing: { currency: 'EUR', labourRatePerHour: 42.5 } });
    expect((await eng(d, 'PUT', { costing: { currency: 'euro' } }, saved.headers!.ETag!)).status).toBe(400);
    expect((await eng(d, 'PUT', { costing: { labourRatePerHour: -2 } }, saved.headers!.ETag!)).status).toBe(400);
  });

  it('a parameter the server sets wins over the settings, per parameter', async () => {
    const { docs } = deps();
    const env = { isolationVolts: 100, hipotVolts: 1500 };
    expect(await effectiveTestDefaults({ docs, testDefaults: env })).toEqual(env);
    await docs.write(ENGINEERING_PATH, { testDefaults: { isolationVolts: 250, hipotSeconds: 2 }, src: 'x' });
    expect(await effectiveTestDefaults({ docs, testDefaults: env })).toEqual({ isolationVolts: 100, hipotVolts: 1500, hipotSeconds: 2 });
    expect(await effectiveTestDefaults({ docs })).toEqual({ isolationVolts: 250, hipotSeconds: 2 });
  });

  it('shows the server\'s parameters as such, keeps what was saved for them, and refuses to change them here', async () => {
    const { deps: base, docs } = deps();
    const d: WorkbenchDeps = { ...base, testDefaults: { isolationVolts: 100 } };
    const first = await eng(d, 'GET');
    expect((first.body as { env: { testDefaults: unknown } }).env.testDefaults).toEqual({ isolationVolts: 100 });
    // another value for a parameter the server sets: refused, saving nothing
    const refused = await eng(d, 'PUT', { testDefaults: { isolationVolts: 250, hipotVolts: 1200 } }, first.headers!.ETag!);
    expect(refused.status).toBe(409);
    expect(JSON.stringify(refused.body)).toMatch(/set by the server/);
    expect(docs.docs.has(ENGINEERING_PATH)).toBe(false);
    // the rest saves; the server's own value may be adopted (sent back as it is)
    const adopted = await eng(d, 'PUT', { testDefaults: { isolationVolts: 100, hipotVolts: 1200 } }, first.headers!.ETag!);
    expect(adopted.status).toBe(200);
    expect(docs.docs.get(ENGINEERING_PATH)).toMatchObject({ testDefaults: { isolationVolts: 100, hipotVolts: 1200 } });
    // a later save that leaves the server's parameter out keeps what was saved for it
    const kept = await eng(d, 'PUT', { testDefaults: { hipotVolts: 1300 } }, adopted.headers!.ETag!);
    expect(docs.docs.get(ENGINEERING_PATH)).toMatchObject({ testDefaults: { isolationVolts: 100, hipotVolts: 1300 } });
    expect(kept.status).toBe(200);
  });

});

describe('hub settings: modules allowed a rail item', () => {
  const hub = (d: WorkbenchDeps, body?: unknown, user?: { role: string }) =>
    handleWorkbenchRequest({ method: body === undefined ? 'GET' : 'PUT', path: '/api/settings/hub', ...(body === undefined ? {} : { body }), ...(user === undefined ? {} : { user }) } as never, d);

  it('is empty by default, is saved as a sorted list, and is cleared with an empty list', async () => {
    const { deps: d } = deps();
    expect((await hub(d)).body).toMatchObject({ railModules: [] });
    const saved = await hub(d, { railModules: ['suppliers', 'example', 'suppliers'] });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ railModules: ['example', 'suppliers'] });
    expect((await hub(d)).body).toMatchObject({ railModules: ['example', 'suppliers'] });
    expect((await hub(d, { railModules: [] })).body).toMatchObject({ railModules: [] });
  });

  it('keeps the welcome dismissal when the list changes, and refuses a malformed list', async () => {
    const { deps: d } = deps();
    await hub(d, { welcomeDismissed: true });
    await hub(d, { railModules: ['example'] });
    expect((await hub(d)).body).toMatchObject({ welcomeDismissed: true, railModules: ['example'] });
    expect((await hub(d, { railModules: ['Not An Id'] })).status).toBe(400);
    expect((await hub(d, { railModules: 'example' })).status).toBe(400);
  });
});
