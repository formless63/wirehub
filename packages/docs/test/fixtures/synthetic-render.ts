/**
 * A made-up render of a 2 x 3 crimp housing seen from its wire side, for the tests: a grey block
 * with six darker cavities, drawn in code as a PNG or an SVG, and the depiction that carries it
 * with an anchor on each cavity. A picture of no real product.
 */

import { Buffer } from 'node:buffer';
import { crc32, deflateSync } from 'node:zlib';

import type { DepictionMeta } from '@wirehub/catalog';
import type { DepictionSource } from '@wirehub/layout';

export const RENDER_SIZE = { width: 300, height: 200 } as const;

/** cavity centres in the picture, in pixels: 1 to 3 along the upper row, 4 to 6 along the lower */
export const RENDER_ANCHORS: Readonly<Record<string, { x: number; y: number }>> = {
  '1': { x: 75, y: 70 },
  '2': { x: 150, y: 70 },
  '3': { x: 225, y: 70 },
  '4': { x: 75, y: 130 },
  '5': { x: 150, y: 130 },
  '6': { x: 225, y: 130 },
};

function chunk(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(body.length);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'latin1'), body])));
  return Buffer.concat([head, Buffer.from(type, 'latin1'), body, tail]);
}

/** The housing as an 8-bit RGB PNG. */
export function syntheticRenderPng(): Buffer {
  const { width, height } = RENDER_SIZE;
  const rows: Buffer[] = [];
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x += 1) {
      const inBody = x > 30 && x < width - 30 && y > 25 && y < height - 25;
      const inCavity = Object.values(RENDER_ANCHORS).some((c) => Math.abs(x - c.x) < 22 && Math.abs(y - c.y) < 18);
      const shade = inCavity ? 70 : inBody ? 200 - Math.round((y / height) * 40) : 244;
      row[1 + x * 3] = shade;
      row[2 + x * 3] = shade + (inBody && !inCavity ? 4 : 0);
      row[3 + x * 3] = shade + (inBody && !inCavity ? 10 : 0);
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

/** The same housing as an SVG, as the importer would have stored it. */
export function syntheticRenderSvg(): string {
  const { width, height } = RENDER_SIZE;
  const cavities = Object.values(RENDER_ANCHORS)
    .map((c) => `<rect x="${c.x - 22}" y="${c.y - 18}" width="44" height="36" fill="#464a50"/>`)
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"><rect x="30" y="25" width="${width - 60}" height="${height - 50}" rx="6" fill="#c8ccd2"/>${cavities}</svg>\n`;
}

/** The depiction of `defId`: one wire-side render (a PNG, or an SVG) with the anchors given. */
export function renderDepiction(defId: string, anchors: Readonly<Record<string, { x: number; y: number }>> = RENDER_ANCHORS, kind: 'raster' | 'vector' = 'raster'): DepictionMeta {
  return {
    defId,
    views: {
      'render-wire-side': {
        file: kind === 'raster' ? 'render-wire-side.png' : 'render-wire-side.svg',
        kind,
        mmPerUnit: 1,
        sourceKind: 'step',
        widthUnits: RENDER_SIZE.width,
        heightUnits: RENDER_SIZE.height,
        anchors: { ...anchors },
        src: 'synthetic example: a picture drawn in code for the tests',
      },
    },
    pinAnchors: {},
    anchorFrame: 'render-wire-side',
    src: 'synthetic example',
  };
}

/** A depiction source holding just these depictions. */
export function renderSource(...metas: DepictionMeta[]): DepictionSource {
  const png = `data:image/png;base64,${syntheticRenderPng().toString('base64')}`;
  return {
    meta: (id) => metas.find((meta) => meta.defId === id),
    artwork: (id, view) => {
      const asset = metas.find((meta) => meta.defId === id)?.views[view];
      if (asset === undefined) return undefined;
      return asset.kind === 'raster' ? { kind: 'raster', dataUri: png } : { kind: 'vector', source: syntheticRenderSvg() };
    },
  };
}
