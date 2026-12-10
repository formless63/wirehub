/**
 * The route table (`server/api-routes.ts`) and the handlers stay in step: every route a server
 * file names (`GET /api/…` in a route list, a module header or a hint) is in the table the OpenAPI
 * document is made from, and every table route is in that document with a summary and a scope.
 * A new handler that documents its route but leaves it out of its `*_ROUTES` fails here.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { ROUTES } from '../server/api.ts';
import { openApiDocument, routeTable } from '../server/api-routes.ts';

const SERVER = new URL('../server/', import.meta.url).pathname;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : [];
  });
}

const PARAM = /^(:|\*|<|\{)/;
const segmentsOf = (path: string): string[] =>
  path
    .split(/[?[]/)[0]!
    .replace(/[/.:]+$/, '')
    .split('/')
    .filter((s) => s !== '');

/** whether a named path is one the table answers (a parameter on either side stands for any segment) */
function covered(table: readonly { method: string; path: string }[], method: string, path: string): boolean {
  const asked = segmentsOf(path);
  return table.some((route) => {
    if (route.method !== method) return false;
    const want = segmentsOf(route.path);
    if (want.at(-1)?.startsWith('*') === true) return asked.length >= want.length && want.slice(0, -1).every((s, i) => s === asked[i] || PARAM.test(s) || PARAM.test(asked[i] ?? ''));
    return want.length === asked.length && want.every((s, i) => s === asked[i] || PARAM.test(s) || PARAM.test(asked[i] ?? ''));
  });
}

describe('the route table', () => {
  const table = routeTable(ROUTES);

  it('lists every route a server file names', () => {
    const missing: string[] = [];
    for (const file of files(SERVER)) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/\b(GET|POST|PUT|PATCH|DELETE)\s+(\/api\/[A-Za-z0-9/:._*<>{}|-]*)(.?)/g)) {
        // a path built in a template (`/api/vocab/${id}`) names a route by its prefix only
        if (m[3] === '$') continue;
        const path = m[2]!;
        const last = segmentsOf(path).at(-1) ?? '';
        const paths = last.includes('|') ? last.split('|').map((alt) => [...segmentsOf(path).slice(0, -1), alt].join('/')) : [path];
        for (const p of paths) if (!covered(table, m[1]!, `/${segmentsOf(p).join('/')}`)) missing.push(`${m[1]} ${p}  (${file.slice(SERVER.length)})`);
      }
    }
    expect([...new Set(missing)], 'add these to their module\'s *_ROUTES (or api.ts ROUTES)').toEqual([]);
  });

  it('puts every route in the OpenAPI document, with a summary and a scope', () => {
    const doc = openApiDocument(table) as { openapi: string; paths: Record<string, Record<string, { summary?: string; 'x-wirehub-scope'?: string; operationId?: string }>> };
    expect(doc.openapi).toBe('3.1.0');
    const operations = Object.values(doc.paths).flatMap((ops) => Object.values(ops));
    expect(operations.length).toBe(table.length);
    expect(operations.filter((op) => !op.summary || !op['x-wirehub-scope'])).toEqual([]);
    const ids = operations.map((op) => op.operationId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('marks If-Match required on the POSTs that are refused without it', () => {
    const doc = openApiDocument(table) as { paths: Record<string, Record<string, { parameters?: { name: string; in: string; required: boolean }[] }>> };
    const ifMatch = (path: string, method: string) => doc.paths[path]?.[method]?.parameters?.find((p) => p.in === 'header' && p.name === 'If-Match');
    expect(ifMatch('/designs/{id}/versions', 'post')?.required).toBe(true);
    expect(ifMatch('/designs/{id}/versions/{rev}/release', 'post')?.required).toBe(true);
    expect(ifMatch('/models/{kind}/{id}/upload', 'post')?.required).toBe(true);
    // a POST that creates has nothing to quote
    expect(ifMatch('/designs', 'post')).toBeUndefined();
    expect(ifMatch('/designs/{id}', 'put')).toBeDefined();
  });
});
