/**
 * The one map from a place in the app (a route, a Settings section, or a topic) to its
 * documentation. Everything that points at the docs reads it: the `(?)` in the top bar, the
 * "Learn more" of an empty state, the "New hub" strip, the Settings section headings and the
 * Docs results of the command palette (`docs-search.ts`).
 *
 * Targets are paths inside the docs site (`site/docs.mjs`; `site/test/docs.test.js` checks that
 * every one exists in the built site, anchor included). In the app the base is its own reader
 * (`IN_APP_DOCS_BASE`, `hooks/useDocsBase.ts`); a hub that hosts its own copy sets
 * `WIREHUB_DOCS_URL`, which the hub settings endpoint returns as `docsUrl` (`hub-settings.browser.ts`).
 * The functions here default to the public site, for callers outside the app.
 */

/** The public documentation site. */
export const DEFAULT_DOCS_BASE = 'https://formless63.github.io/wirehub/docs/';

/**
 * The app's own reader (`/help/…`, `routes/HelpRoute.tsx`): the docs ship with the app
 * (`docs-pages.json`), so help works without the internet. A page the app does not carry opens on
 * the public site instead.
 */
export const IN_APP_DOCS_BASE = '/help/';

/** A configured base, as a URL ending in a slash; anything that is not an http(s) URL is the default. */
export function normalizeDocsBase(raw: string | undefined): string {
  const value = raw?.trim() ?? '';
  if (!/^https?:\/\/[^\s]+$/i.test(value)) return DEFAULT_DOCS_BASE;
  return value.endsWith('/') ? value : `${value}/`;
}

/** A topic names a page of the docs, optionally an anchor on it. */
export type HelpTopic =
  | 'designs'
  | 'new-design'
  | 'library'
  | 'library-connectors'
  | 'library-wires'
  | 'library-components'
  | 'library-pcbas'
  | 'library-mechanicals'
  | 'library-kits'
  | 'library-items'
  | 'library-bodies'
  | 'store'
  | 'resolver'
  | 'products'
  | 'history'
  | 'changes'
  | 'jobs'
  | 'inventory'
  | 'firmware'
  | 'extensions'
  | 'part-numbers'
  | 'settings'
  | 'modules'
  | 'people'
  | 'tokens'
  | 'documents'
  | 'setup'
  | 'sign-in'
  | 'self-hosting'
  | 'overview';

/** Each topic's page in the docs site, relative to its base (`page/` or `page/#anchor`). */
const PAGES: Readonly<Record<HelpTopic, string>> = {
  overview: '',
  designs: 'first-design/',
  'new-design': 'first-design/#create-it-with-the-wizard',
  library: 'concepts/#the-library',
  'library-connectors': 'library-and-items/#add-a-library-part',
  'library-wires': 'library-and-items/#add-a-library-part',
  'library-components': 'library-and-items/#add-a-library-part',
  'library-pcbas': 'revisions-and-releases/#board-revisions',
  'library-mechanicals': 'library-and-items/#add-a-library-part',
  'library-kits': 'concepts/#the-library',
  'library-items': 'library-and-items/#define-a-custom-item-type',
  'library-bodies': 'concepts/#the-library',
  store: 'reference/catalog-store/#store-sources-adding-stores-in-the-app',
  resolver: 'reference/resolver/#in-the-app',
  products: 'structure-and-products/#product-families-and-variants',
  history: 'library-and-items/#find-things',
  changes: 'change-control/#run-a-change-order',
  jobs: 'workshop/#native-tools-and-jobs',
  inventory: 'workshop/#receive-stock',
  firmware: 'workshop/#firmware-for-a-board',
  extensions: 'getting-data-in-and-out/#catalog-packs-and-modules',
  'part-numbers': 'reference/part-numbers/',
  settings: 'administration/#settings-tour',
  modules: 'reference/modules/',
  people: 'administration/#people-roles-and-tokens',
  tokens: 'administration/#people-roles-and-tokens',
  documents: 'reference/exports/#from-the-documents-tab',
  setup: 'administration/#first-run-setup',
  'sign-in': 'reference/self-hosting/#github-and-google-sign-in',
  'self-hosting': 'self-hosting-essentials/',
};

/** The Settings sections (`settings-sections.ts`) and the page each one is about. */
const SETTINGS_PAGES: Readonly<Record<string, string>> = {
  documents: 'reference/exports/',
  engineering: 'reference/exports/#continuity-tester-export-and-test-parameters',
  numbering: 'revisions-and-releases/#choose-the-revision-label-and-numbering-schemes',
  rules: 'reference/validation-rules/',
  'item-types': 'library-and-items/#define-a-custom-item-type',
  processes: 'reference/processes/',
  authentication: 'administration/#people-roles-and-tokens',
  runtime: 'administration/#settings-tour',
  webhooks: 'integrations/#pair-a-business-system',
  people: 'administration/#people-roles-and-tokens',
  'module-settings': 'getting-data-in-and-out/#catalog-packs-and-modules',
};

/** Every target the map can return, relative to the docs base (the docs test resolves each in the built site). */
export function helpTargets(): string[] {
  return [...new Set([...Object.values(PAGES), ...Object.values(SETTINGS_PAGES)])];
}

export function helpTopics(): HelpTopic[] {
  return Object.keys(PAGES) as HelpTopic[];
}

export function settingsHelpSections(): string[] {
  return Object.keys(SETTINGS_PAGES);
}

export function helpUrl(topic: HelpTopic, base: string = DEFAULT_DOCS_BASE): string {
  return base + PAGES[topic];
}

/** The docs for a Settings section (`/settings?section=…`), or the Settings overview when it is not one. */
export function helpForSettingsSection(section: string, base: string = DEFAULT_DOCS_BASE): string {
  return base + (SETTINGS_PAGES[section] ?? PAGES.settings);
}

/** The route prefixes, most specific first, and the topic each one is about. */
const ROUTES: readonly (readonly [prefix: string, topic: HelpTopic])[] = [
  ['/extensions', 'extensions'],
  ['/library/store', 'store'],
  ['/library/connectors', 'library-connectors'],
  ['/library/wires', 'library-wires'],
  ['/library/components', 'library-components'],
  ['/library/boards', 'library-pcbas'],
  ['/library/pcbas', 'library-pcbas'],
  ['/library/mechanicals', 'library-mechanicals'],
  ['/library/hardware', 'library-mechanicals'],
  ['/library/kits', 'library-kits'],
  ['/library/items', 'library-items'],
  ['/library', 'library'],
  ['/firmware', 'firmware'],
  ['/inventory', 'inventory'],
  ['/projects', 'overview'],
  ['/cables', 'designs'],
  ['/resolver', 'resolver'],
  ['/explore', 'resolver'],
  ['/products', 'products'],
  ['/history', 'history'],
  ['/changes', 'changes'],
  ['/jobs', 'jobs'],
  ['/part-numbers', 'part-numbers'],
  ['/settings/people', 'people'],
  ['/settings', 'settings'],
  ['/modules', 'extensions'],
  ['/m', 'modules'],
  ['/account/tokens', 'tokens'],
  ['/sign-in', 'sign-in'],
  ['/setup', 'setup'],
  // the in-app reader of the docs themselves
  ['/help', 'overview'],
];

/** The documentation for a route's pathname, or the front page of the docs when none is more specific. */
export function helpForPath(pathname: string, base: string = DEFAULT_DOCS_BASE): { topic: HelpTopic | undefined; url: string } {
  const hit = ROUTES.find(([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`));
  return hit === undefined ? { topic: undefined, url: helpUrl('overview', base) } : { topic: hit[1], url: helpUrl(hit[1], base) };
}

/** The Library kinds, by their record-kind name, and their topics. */
export function helpForLibraryKind(kind: string, base: string = DEFAULT_DOCS_BASE): string {
  const topic = `library-${kind}` as HelpTopic;
  return topic in PAGES ? helpUrl(topic, base) : helpUrl('library', base);
}
