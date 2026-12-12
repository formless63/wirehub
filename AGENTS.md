# Agent Instructions

(CLAUDE.md is a symlink to this file.)

**Read `SPEC.md` first — it is the single source of truth** for the domain model, the
starter catalog and the phase plan. Per-epic build specs live in `specs/`; the
module system is `docs/modules.md`, the catalog store `docs/catalog-store.md`, and
what this repository deliberately does not contain is `docs/boundaries.md`. When
SPEC.md and anything else disagree, SPEC wins; flag the conflict rather than
silently choosing.

## What this is

WireHub is an engineering tool that captures **real, buildable cable
assemblies** as canonical definitions — a hierarchical wire model, a connector
library (bodies + interfaces), discrete components, PCBAs as black boxes with
declared internal continuity — from which schematics, build sheets, BOMs,
continuity specs and drawings derive. It is the open base: anything specific to
one shop (an ERP link, a board importer for one file share,
branding, a numbering scheme) is a **module** (`docs/modules.md`), not base code.

## Commands

- `pnpm install` · `pnpm test` (each workspace in turn, vitest) · `pnpm build`
  (`tsc --noEmit` per package, strict). Workspaces: `packages/*`, `modules/*`, `apps/*`, `site` (the config generator).
- Single test file: `pnpm --filter @wirehub/model test -- test/trace.test.ts`.
- On a shared machine run vitest with `--maxWorkers=2`.
- `bash scripts/privacy-check.sh --tree` — must stay clean (`CONTRIBUTING.md`, `docs/boundaries.md` §9).
  The git hooks in `.githooks/` (enabled by `pnpm install`) run it on every commit; a
  local, gitignored `.privacy-terms` file adds private words without publishing them.
- The app: `pnpm --filter studio dev`, or the compose stack (deploy test:
  `bash scripts/stack-smoke.sh --pdf --backup <image>`)
  (`docs/self-hosting.md`, `apps/studio/README.md`).

## Conventions

- Keep imported work visible. Show integration names and automation details only to people
  who opt in through personal settings. Use neutral labels by default, including in help and history.

- Keep everyday engineering work fast and GUI-based. Use short labels and structured controls.
  Keep agents, scripts, raw configuration and long explanations optional.
- Allow working edits without a revision bump. Preserve the drawing's revision text and
  distinguish changed content even when labels match. Keep release explicit.
- Prioritize reliable part, design and revision management before adding work instructions.
- TypeScript strict, ESM, packages export TS source (`main: ./src/index.ts`; `build` =
  `tsc --noEmit`). Dev deps pinned: typescript 7.0.2, vitest 4.1.11, @types/node 26.1.2.
  The server runs on Node's type stripping: no TS parameter properties, enums or
  namespaces in server code.
- `@wirehub/model`, `@wirehub/catalog` and `@wirehub/modules` have
  **zero runtime dependencies**. Downstream packages (`layout`, `render-svg`, …) may
  add deps, but keep them minimal and never let presentation concepts leak into the
  model — **the model owns truth**.
- Every catalog data record carries `"src"`: a citation for where its values came
  from (a public standard, a datasheet, a measurement, or "synthetic example").
  Inferred values are flagged as inferred inside the src text.
- UI: `packages/editor-react/src/tokens.css` is the one source of design tokens; `tokens.ts` and `theme.css`
  (the Tailwind `@theme` map) are generated from it (`pnpm --filter @wirehub/editor-react gen:tokens`, a drift
  test fails otherwise). Build screens from `src/ui/` primitives (gallery: `/dev/ui` in a dev build). The
  `ui-guard` test rejects raw `text-[Npx]` / `font-size: Npx`, raw hex, native `<select>` and `confirm(` /
  `prompt(` outside an allow-list that may only shrink (how: the header of `packages/editor-react/test/ui-guard.test.ts`).
- Deterministic library code: no `Date.now()`, no randomness, no network.
- IDs kebab-case. Wire ends: `a` = source side, `b` = destination side.
- Part numbers go through the `PartNumberScheme` interface
  (`packages/model/src/part-numbers.ts`); never hard-code a numbering pattern. Most schemes are
  data (`part-numbers.json`, a declarative definition, `docs/part-numbers.md`), not code.
- Prefer configuration to a module: design rules as data (`validation-rules.json`,
  `docs/validation-rules.md`), integrations as event webhooks plus the API
  (`docs/webhooks.md`); a module is for what data cannot say (`docs/modules.md`).
- Nothing shop-specific in the base: no customer, supplier or person names, no
  hosts, addresses or private paths. A feature that only makes sense for one shop
  is a module.
- Nothing domain-specific in the base either: the signals, connectors and examples of
  one field (video, automotive, fieldbus …) live in a **domain module**'s catalog pack
  under `modules/` (`docs/modules.md`). Base code reads signals through the vocabulary
  (`packages/model/src/signal-words.ts`) — never a hard-coded signal name.
- Licensing: the repository is AGPL-3.0-only with the module exception
  (`MODULE-EXCEPTION.md`); `packages/modules` is MIT; bundled modules are MIT with
  CC0-1.0 pack data; the starter catalog data is CC0-1.0 too. No per-file licence headers.

## Agent skills

Task guides for agents (and people) live in `.agents/skills/`; `.claude/skills` is a relative
symlink to it, so Claude Code and other agents find the same files. Load the one that matches the task:

- `wirehub-module`: create a module package, its extension points, registration, licence, tests.
- `wirehub-catalog-data`: author catalog records of every type (ids, `src`, CC0, canonical JSON, validators).
- `wirehub-catalog-pack`: build, version, verify and install a domain pack.
- `wirehub-import-public-data`: derive records from outside sources, with provenance recorded.
- `wirehub-contribute`: branch, commits, privacy hooks, tests (pg, generator), pull request.

`packages/modules/test/agent-skills.test.ts` checks their frontmatter and that every path they
name exists; keep the skills in step when you change a path, command or field they mention.

## Contributing

- Work on a branch and open a pull request against `main`.
- Use conventional commit messages (`feat: …`, `fix: …`, `docs: …`).
- The privacy hooks in `.githooks/` must pass; `--no-verify` is never used.
- Commit with your own noreply or public email address.
- No tool or agent attribution trailers in commit messages.

---

## Beads Issue Tracker

This project uses **bd (beads)** for issue tracking. Run `bd prime` to see full
workflow context and commands.

```bash
bd ready              # Find available work
bd show <id>          # View issue details
bd update <id> --claim  # Claim work
bd close <id>         # Complete work
```

- Use `bd` for ALL task tracking — do NOT use TodoWrite, TaskCreate, or markdown TODO lists
- Use `bd remember` for persistent knowledge — do NOT use MEMORY.md files

## Non-Interactive Shell Commands

Use non-interactive flags with file operations (`cp -f`, `mv -f`, `rm -f`,
`rm -rf`) so an aliased `-i` never hangs a session; `ssh`/`scp` with
`-o BatchMode=yes`; `apt-get -y`.
