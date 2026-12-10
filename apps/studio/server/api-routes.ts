/**
 * The route table: every API route once, with what an integrator needs to call it — method, path,
 * summary, the token scope it needs, whether `?dryRun=1` previews it, whether `Idempotency-Key`
 * makes it safe to retry, and whether it answers a list that `?limit=&cursor=` pages. Built from
 * the router's own index (`api.ts` `ROUTES`: each feature module's `*_ROUTES`), so nothing here
 * repeats the paths; the scopes are the login gate's (`auth/tokens.ts` `scopeFor`) and the dry-run
 * classes `dry-run-routes.ts`'s, asked, not copied.
 *
 * `GET /api/openapi.json` answers it as an OpenAPI 3.1 document (`openApiDocument`), shown in the
 * in-app help. Request and response bodies are described loosely (a JSON object) except for the
 * few shapes every integration reads: errors, item summaries, pages and search results.
 * `api-routes.server.test.ts` keeps the table and the handlers in step.
 */

import { scopeFor } from './auth/tokens.ts';
import { dryRunClass } from './dry-run-routes.ts';

export interface RouteSpec {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** `/api/…` with `:param` and `*path` segments */
  path: string;
  /** query parameters the index names (`?kind=&status=`) */
  query: string[];
  summary: string;
  /** the first path segment: the feature it belongs to */
  tag: string;
  /** the token scope it needs; undefined: a signed-in session only (no token may call it) */
  scope: string | undefined;
  dryRun: 'previews' | 'refuses' | undefined;
  /** a POST: a retry with the same `Idempotency-Key` answers the first answer (`idempotency.ts`) */
  idempotent: boolean;
  /** the array field `?limit=&cursor=` pages (`pagination.ts`) */
  list?: string;
}

/**
 * Lists that answer everything unless asked for a page: route → the array it pages. `/api/items`
 * and `/api/search` page their own rows (always, 200 by default).
 */
export const PAGED_LISTS: Readonly<Record<string, string>> = {
  'GET /api/designs': 'designs',
  'GET /api/definitions/:kind': 'records',
  'GET /api/drawings': 'drawings',
  'GET /api/assets': 'assets',
  'GET /api/changes': 'changes',
  'GET /api/products': 'products',
  'GET /api/lineup': 'rows',
  'GET /api/knowledge/notes': 'notes',
};
const SELF_PAGED: Readonly<Record<string, string>> = { 'GET /api/items': 'items', 'GET /api/search': 'results' };

/** Summaries for the routes an integration calls most; the rest are worded from their path. */
const SUMMARIES: Readonly<Record<string, string>> = {
  'GET /api': 'The route index',
  'GET /api/openapi.json': 'This API as an OpenAPI 3.1 document',
  'GET /api/search': 'Search every item: part numbers, names, maker and customer numbers, aliases, tags, attributes',
  'GET /api/items': 'Item summaries of every type, filtered, sorted and paged',
  'POST /api/items/:type': 'Create an item of a type',
  'GET /api/items/:type/:id': 'One item (its working copy)',
  'PUT /api/items/:type/:id/lifecycle': 'Move an item\'s lifecycle (released, superseded, obsolete)',
  'GET /api/designs': 'Every design (cable or sub-assembly), as list rows',
  'POST /api/designs': 'Create a design',
  'GET /api/designs/:id': 'One design document',
  'PUT /api/designs/:id': 'Save a design\'s working copy',
  'GET /api/designs/:id/versions': 'A design\'s saved revisions',
  'POST /api/designs/:id/versions': 'Save a revision of a design',
  'GET /api/designs/:id/versions/:rev': 'One saved revision',
  'POST /api/designs/:id/versions/:rev/release': 'Release a saved revision',
  'GET /api/designs/:id/versions/:rev/documents': 'A revision\'s released document manifest (URLs and SHA-256)',
  'GET /api/structure/:type/:id': 'The indented BOM of an item (?rev=&levels=1|all&format=csv)',
  'GET /api/structure/:type/:id/compare': 'Compare two revisions\' structure (?a=&b=)',
  'GET /api/structure/:type/:id/where-used': 'The assemblies that use an item',
  'GET /api/revisions/:kind/:id': 'A library item\'s saved revisions',
  'POST /api/revisions/:kind/:id': 'Save a revision of a library item',
  'POST /api/revisions/:kind/:id/:rev/release': 'Release a library item\'s revision',
  'GET /api/definitions/:kind': 'Every library record of a kind',
  'POST /api/definitions/:kind': 'Create a library record of a kind',
  'GET /api/definitions/:kind/:id': 'One library record',
  'PUT /api/definitions/:kind/:id': 'Save a library record',
  'GET /api/changes': 'Change orders and deviations',
  'POST /api/changes': 'Open a change order or a deviation',
  'GET /api/changes/:number': 'One change order with its items and thread',
  'POST /api/batch': 'Several writes as one change set, or none',
  'POST /api/imports/cad': 'Publish CAD output as items (docs/cad-publish.md)',
  'GET /api/products': 'Product families',
  'GET /api/lineup': 'Every product variant as a row',
  'GET /api/export': 'The whole catalog as files',
  'GET /api/history': 'The hub\'s change history',
  'GET /api/blobs/:sha': 'Stored bytes by SHA-256',
  'POST /api/admin/regroup-pinned': 'Regroup boards and revised mechanical parts into items (owners; ?dryRun=1 previews)',
  'POST /api/admin/regroup-pinned/undo': 'Undo the board regroup (owners; refused once confirmed)',
  'POST /api/admin/regroup-pinned/confirm': 'Keep the board regroup for good (owners)',
  'POST /api/admin/convert-revisions': 'Convert revision histories to item revisions (owners; ?dryRun=1 previews)',
  'GET /api/pinned/:list': 'The board (or mechanical) items of a list, once regrouped',
  'GET /api/pinned/:list/:key': 'One board item by item id or placement key, with each revision\'s use and lock',
  'POST /api/pinned/:list/:item/revisions/:rev/release': 'Release a board item\'s revision',
  'POST /api/pinned/:list/:item/revisions/:rev/submit': 'Submit a board item\'s revision for approval (approvals on)',
  'POST /api/pinned/:list/:item/revisions/:rev/approve': 'Approve and release a board item\'s revision (approvals on)',
  'POST /api/pinned/:list/:item/revisions/:rev/reject': 'Reject a board item\'s revision submitted for approval',
  'POST /api/pinned/:list/:item/revisions/:rev/fabricated': 'Mark a board item\'s revision sent for fabrication (locks it)',
  'POST /api/pinned/:list/:item/revisions/:rev/correction': 'Make a correction revision (Rev6.1) copied from this one',
  'GET /api/definitions/:kind/:id/usage': 'Where a library record is used',
  'GET /api/me': 'The signed-in person',
  'GET /api/adopt/:kind/:id': 'A library record\'s revisions and, per design, the one it is on',
  'POST /api/adopt/:kind/:id': 'Move designs to another revision of a library record',
  'POST /api/vocab/:list': 'Add an entry to a vocabulary list',
  'POST /api/print/mechanicals/:id': 'Slice a mechanical part for printing (a job)',
};

/**
 * POSTs that act on a version of something and are refused (428) without `If-Match`: saving a
 * design revision quotes the working copy's ETag, the steps on a saved revision quote its tag, and
 * a model upload quotes the link's ETag (`GET /api/models/:kind/:id` answers one for a record with
 * no link yet). Every PUT and DELETE takes the header too.
 */
const IF_MATCH_POSTS: ReadonlySet<string> = new Set([
  'POST /api/designs/:id/versions',
  'POST /api/designs/:id/versions/:rev/unlock',
  'POST /api/designs/:id/versions/:rev/lock',
  'POST /api/designs/:id/versions/:rev/release',
  'POST /api/designs/:id/versions/:rev/approve',
  'POST /api/models/:kind/:id/upload',
]);

/** A POST whose last segment is one of these is that action on what the path names before it. */
const ACTIONS = new Set(['acquire', 'heartbeat', 'release', 'request', 'decline', 'takeover', 'accept', 'reopen', 'preview', 'run', 'pick', 'install', 'restart', 'retry', 'receive', 'undo', 'confirm', 'adopt', 'rotate-key', 'migrate-images', 'strip-photo-metadata']);

const VERB: Readonly<Record<string, string>> = { GET: 'Read', POST: 'Create', PUT: 'Save', PATCH: 'Change', DELETE: 'Remove' };

const words = (segment: string): string => segment.replace(/\.(json|csv|xlsx|md)$/, ' ($1)').replace(/[-_]/g, ' ');

/** A summary worded from the path: `POST /api/designs/:id/duplicate` → "Duplicate (designs)". */
function summaryOf(method: string, path: string): string {
  const segments = path.split('/').filter((s) => s !== '' && s !== 'api');
  const named = segments.filter((s) => !s.startsWith(':') && !s.startsWith('*'));
  const last = segments[segments.length - 1] ?? '';
  const subject = named.map(words).join(' › ');
  if (method === 'POST' && !last.startsWith(':') && segments.length > 1 && (segments[segments.length - 2] ?? '').startsWith(':')) {
    // a collection under one record (`…/:id/files`) is added to; anything else is an action on it
    if (last.endsWith('s') && !ACTIONS.has(last)) return `Add ${words(last)} (${named.slice(0, -1).map(words).join(' › ')})`;
    return `${words(last).replace(/^./, (c) => c.toUpperCase())} (${named.slice(0, -1).map(words).join(' › ')})`;
  }
  if (method === 'POST' && ACTIONS.has(last) && named.length > 1) {
    return `${words(last).replace(/^./, (c) => c.toUpperCase())} (${named.slice(0, -1).map(words).join(' › ')})`;
  }
  const one = last.startsWith(':') || last.startsWith('*') ? ' (one)' : '';
  return `${VERB[method] ?? method} ${subject}${one}`;
}

/** An index entry (`<method> /api/designs/:id?a=&b=`) → method, path, query; `|` alternatives in the last segment become one route each. */
function parseIndexEntry(entry: string): { method: string; path: string; query: string[] }[] {
  const [method = '', raw = ''] = entry.trim().split(/\s+/);
  if (!/^(GET|POST|PUT|PATCH|DELETE)$/.test(method) || raw.includes('…')) return [];
  const [pathPart = '', queryPart = ''] = raw.replace(/\[\?([^\]]*)\]/, '?$1').split('?');
  const query = queryPart === '' ? [] : queryPart.split('&').map((q) => q.split('=')[0] ?? '').filter((q) => q !== '');
  const segments = pathPart.split('/');
  const lastSegment = segments[segments.length - 1] ?? '';
  const alternatives = lastSegment.includes('|') ? lastSegment.split('|') : [lastSegment];
  return alternatives.map((alt) => ({ method, path: [...segments.slice(0, -1), alt].join('/'), query }));
}

/** A path with its parameters filled in, for the gate's and the dry-run table's rules. */
const concrete = (path: string): string => path.replace(/\*path/g, 'data/x.json').replace(/:[A-Za-z]+/g, 'x');

/** The table, from the router's index. */
export function routeTable(index: readonly string[]): RouteSpec[] {
  const seen = new Set<string>();
  const out: RouteSpec[] = [];
  for (const entry of index) {
    for (const { method, path, query } of parseIndexEntry(entry)) {
      const key = `${method} ${path}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const write = method !== 'GET';
      const list = PAGED_LISTS[key] ?? SELF_PAGED[key];
      out.push({
        method: method as RouteSpec['method'],
        path,
        query,
        summary: SUMMARIES[key] ?? summaryOf(method, path),
        tag: path.split('/')[2]?.replace(/\.[a-z]+$/, '') ?? 'api',
        scope: scopeFor(method, concrete(path)),
        dryRun: write ? dryRunClass(method, concrete(path)) : undefined,
        idempotent: method === 'POST',
        ...(list === undefined ? {} : { list }),
      });
    }
  }
  return out;
}

/** The route a concrete request path is (`/api/designs/de9` → `GET /api/designs/:id`), if any. */
export function matchRoute(table: readonly RouteSpec[], method: string, path: string): RouteSpec | undefined {
  const parts = (path.split('?')[0] ?? '').split('/').filter((p) => p !== '');
  const m = method.toUpperCase();
  let best: { spec: RouteSpec; statics: number } | undefined;
  for (const spec of table) {
    if (spec.method !== m) continue;
    const want = spec.path.split('/').filter((p) => p !== '');
    const wild = want[want.length - 1]?.startsWith('*') === true;
    if (wild ? parts.length < want.length : parts.length !== want.length) continue;
    let statics = 0;
    const fits = want.every((segment, i) => {
      if (segment.startsWith(':') || segment.startsWith('*')) return true;
      statics += 1;
      return segment === parts[i];
    });
    // the most specific: `/api/changes/inbox` before `/api/changes/:number`
    if (fits && (best === undefined || statics > best.statics)) best = { spec, statics };
  }
  return best?.spec;
}

/* ------------------------------------------------------------------ *
 * OpenAPI 3.1
 * ------------------------------------------------------------------ */

const JSON_OBJECT = { type: 'object', additionalProperties: true } as const;
const ref = (name: string): { $ref: string } => ({ $ref: `#/components/schemas/${name}` });

const SCHEMAS = {
  Error: {
    type: 'object',
    required: ['error'],
    properties: {
      error: { type: 'string', description: 'What happened, as a sentence.' },
      hint: { type: 'string', description: 'What to do next.' },
      issues: { type: 'array', items: JSON_OBJECT, description: 'The validator\'s findings (422).' },
    },
  },
  ItemSummary: {
    type: 'object',
    required: ['type', 'id', 'label', 'lifecycle'],
    properties: {
      type: { type: 'string', description: 'The item type id (cable, connector, pcba, assembly, a custom type …).' },
      id: { type: 'string', description: 'The item\'s id within its type; with `type`, its identity in every URL.' },
      label: { type: 'string' },
      partNumber: { type: 'string' },
      lifecycle: { enum: ['draft', 'released', 'superseded', 'obsolete'] },
      released: { type: 'string', description: 'The label of its released revision, when it has one.' },
    },
  },
  SearchResult: {
    allOf: [
      ref('ItemSummary'),
      {
        type: 'object',
        properties: {
          typeLabel: { type: 'string' },
          match: { type: 'string', description: 'Which field matched: partNumber, label, id, maker, customer, alias, tag, attribute, title, number.' },
          api: { type: 'string', description: 'Where to fetch the item (under /api/v1).' },
          ui: { type: 'string', description: 'Where a person opens it.' },
        },
      },
    ],
  },
  Page: {
    type: 'object',
    properties: {
      total: { type: 'integer', description: 'Rows in the whole list.' },
      cursor: { type: 'string', description: 'Send it as ?cursor= for the next page; absent on the last page.' },
    },
  },
} as const;

const toTemplate = (path: string): string => path.replace(/^\/api/, '').replace(/:([A-Za-z]+)/g, '{$1}').replace(/\*([A-Za-z]+)/g, '{$1}') || '/';

/** The document `GET /api/openapi.json` answers. */
export function openApiDocument(table: readonly RouteSpec[], info: { version?: string } = {}): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  // templated paths that differ only in parameter names are one path in OpenAPI: the first one's
  const shapes = new Map<string, string>();
  for (const spec of table) {
    const template = toTemplate(spec.path);
    const shape = template.replace(/\{[^}]+\}/g, '{}');
    const key = shapes.get(shape) ?? template;
    shapes.set(shape, key);
    const params = [...key.matchAll(/\{([^}]+)\}/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
    const query = [
      ...spec.query.filter((q) => q !== 'dryRun').map((name) => ({ name, in: 'query', required: false, schema: { type: 'string' } })),
      ...(spec.list === undefined ? [] : [
        { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 1000 } },
        { name: 'cursor', in: 'query', required: false, schema: { type: 'string' } },
      ]),
      ...(spec.dryRun === 'previews' ? [{ name: 'dryRun', in: 'query', required: false, schema: { enum: ['1'] }, description: 'Run up to the commit and write nothing; answers what would change.' }] : []),
    ];
    const needsIfMatch = IF_MATCH_POSTS.has(`${spec.method} ${spec.path}`);
    const headers = [
      ...(spec.method === 'PUT' || spec.method === 'DELETE' || needsIfMatch ? [{ name: 'If-Match', in: 'header', required: needsIfMatch, schema: { type: 'string' }, description: 'The ETag you read (`*` for whatever is stored). Without it the answer is 428, with a stale one 409; nothing is written.' }] : []),
      ...(spec.idempotent ? [{ name: 'Idempotency-Key', in: 'header', required: false, schema: { type: 'string', maxLength: 200 }, description: 'Retry safely: the same key and body within 24 h answer the first answer; another body with the key answers 409.' }] : []),
    ];
    const write = spec.method !== 'GET';
    const okSchema = spec.list === undefined
      ? JSON_OBJECT
      : { allOf: [ref('Page'), { type: 'object', properties: { [spec.list]: { type: 'array', items: spec.list === 'items' ? ref('ItemSummary') : spec.list === 'results' ? ref('SearchResult') : JSON_OBJECT } } }] };
    (paths[key] ??= {})[spec.method.toLowerCase()] = {
      operationId: `${spec.method.toLowerCase()}${key.replace(/\{([^}]+)\}/g, 'By-$1').replace(/[^A-Za-z0-9]+(.)?/g, (_m, c: string | undefined) => (c ?? '').toUpperCase())}`,
      summary: spec.summary,
      tags: [spec.tag],
      ...(params.length + query.length + headers.length === 0 ? {} : { parameters: [...params, ...query, ...headers] }),
      ...(write && spec.method !== 'DELETE' ? { requestBody: { required: false, content: { 'application/json': { schema: JSON_OBJECT } } } } : {}),
      security: spec.scope === undefined ? [{ session: [] }] : [{ token: [spec.scope] }, { session: [] }],
      'x-wirehub-scope': spec.scope ?? 'session-only',
      ...(write ? { 'x-wirehub-dry-run': spec.dryRun ?? 'refuses' } : {}),
      responses: {
        '200': { description: 'Done. JSON unless the route serves a file.', content: { 'application/json': { schema: okSchema } } },
        default: { description: 'A refusal: nothing was written.', content: { 'application/json': { schema: ref('Error') } } },
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'WireHub API',
      ...(info.version === undefined ? { version: '1' } : { version: info.version }),
      description: 'The hub\'s HTTP API. `/api/v1` is the stable prefix for integrators (`/api` answers the same). Pairing an outside system: docs/integration.md; events: docs/webhooks.md.',
    },
    servers: [{ url: '/api/v1' }],
    paths,
    components: {
      schemas: SCHEMAS,
      securitySchemes: {
        token: { type: 'http', scheme: 'bearer', description: 'An API token (account page). Its scopes: read, catalog:write, imports, drafts:write, tools:run, imports:write.' },
        session: { type: 'apiKey', in: 'cookie', name: 'session', description: 'A signed-in browser session.' },
      },
    },
  };
}
