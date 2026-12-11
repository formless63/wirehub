/**
 * The label's QR code (cs-8kj.5): `qrcode-generator` (MIT, no dependencies,
 * pinned), error correction M, the smallest version that holds the text.
 * Deterministic: the same text gives the same modules. The payload is plain
 * ASCII (anything else is replaced), so every reader decodes it the same way.
 *
 * What a label encodes is the design's part number and revision
 * (`PN rev N`), or a URL built from the hub's pattern (Settings › Documents):
 * `{pn}`, `{rev}`, `{design}` and `{label}` are replaced, and `{revShort}` (the revision's major
 * and minor numbers, `label-templates.ts`), `{friendly}` (a harness label's short name) and
 * `{platform}` (the design's `platform/…` tag value). A label template can set the text instead
 * (`LabelTemplate.qr`): the harness label layout encodes `PN v1.1`, the part number and the
 * revision's major and minor numbers, so a patch revision does not change the code.
 */

import qrcode from 'qrcode-generator';

import { revShort } from './label-templates.ts';

const QR_TOKEN = /\{(pn|rev|design|label|revShort|friendly|platform)\}/g;

/**
 * What a label's code says. An address `pattern` (the hub's, or the print's) wins, its tokens
 * percent-encoded; else the label template's own `text` pattern, its tokens filled in as written
 * (`{pn} {revShort}` gives `CBL-00001 v1.1`); else, and when that text comes out empty, the default:
 * the part number and revision, readable by eye as well as by a phone.
 */
export function qrPayload(facts: { pn?: string; rev?: string; design?: string; label?: string; friendly?: string; platform?: string }, pattern?: string, text?: string): string {
  const pn = facts.pn ?? facts.design ?? '';
  const rev = facts.rev ?? '';
  const values = { pn, rev, design: facts.design ?? '', label: facts.label ?? '', revShort: revShort(rev), friendly: facts.friendly ?? '', platform: facts.platform ?? '' };
  const usual = `${pn}${rev === '' || rev === '—' ? '' : ` rev ${rev}`}`;
  let out = usual;
  if (pattern !== undefined && pattern.trim() !== '') out = pattern.replace(QR_TOKEN, (_, key: keyof typeof values) => encodeURIComponent(values[key]));
  else if (text !== undefined && text.trim() !== '') {
    // the working copy's dash is no revision
    const plain = { ...values, rev: rev === '—' ? '' : rev };
    const filled = text.replace(QR_TOKEN, (_, key: keyof typeof plain) => plain[key]).replace(/\s+/g, ' ').trim();
    if (filled !== '') out = filled;
  }
  return out.replace(/[^\x20-\x7e]/g, '?').slice(0, 200);
}

/** The dark modules as rows of booleans (a quiet zone is the caller's). */
export function qrModules(text: string): boolean[][] {
  const code = qrcode(0, 'M');
  code.addData(text, 'Byte');
  code.make();
  const count = code.getModuleCount();
  return Array.from({ length: count }, (_, r) => Array.from({ length: count }, (_, c) => code.isDark(r, c)));
}

const n3 = (v: number): string => String(Math.round(v * 1000) / 1000);

/**
 * The code as SVG, `size` mm square with its top-left at (`x`, `y`): one `<rect>` per horizontal run of
 * dark modules, so the PDF writers need nothing but rectangles. The quiet zone is the caller's to leave.
 */
export function qrSvg(text: string, x: number, y: number, size: number): string {
  const modules = qrModules(text);
  const cell = size / modules.length;
  const out: string[] = [`<g data-qr="${modules.length}" fill="#000000">`];
  modules.forEach((row, r) => {
    let c = 0;
    while (c < row.length) {
      if (row[c] !== true) {
        c += 1;
        continue;
      }
      let end = c;
      while (end < row.length && row[end] === true) end += 1;
      out.push(`<rect x="${n3(x + c * cell)}" y="${n3(y + r * cell)}" width="${n3((end - c) * cell)}" height="${n3(cell)}"/>`);
      c = end;
    }
  });
  out.push('</g>');
  return out.join('');
}
