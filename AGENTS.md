# Quick Tools: Agent Guide

Quick Tools (`@paseo-plugin/quick-tools`) is a Paseo plugin for one-click quick prompts, slash shortcuts, a multi-provider agent skills browser, and automated `Local` / `WT` workspace labeling.

## Repository Layout

- `index.client.tsx` — Client plugin entry (`addComposerPill` for active agent composers, `addComposerItem` for draft/new-workspace composers, `addAgentPanel` / `addWorkspacePanel` for `quick-tools-skills`, `addSettingsScreen`, `addCommandCenterItem`, `addSlashCommand` for prompt shortcuts, and the initial workspace label sync RPC).
- `index.server.ts` — Daemon plugin entry (`registerSettings`, `handle` RPCs, and the `workspace.create.after` auto-label hook).
- `client/` — React Native UI rendered by React Native Web on desktop/web and natively on iOS/Android (tabbed `Prompts | Skills` composer popover, shared skills browser & invoker, skills agent panel, draft combobox item, quick prompts manager modal, settings screen, ephemeral option extractor, prompt matcher/resolver, prompt executor, color palette). Browser-only DOM work must be gated behind `Platform.OS === "web"`.
- `server/` — Node.js (`>=22.13.0`) daemon modules (quick prompts store with atomic `0600` writes and legacy migration, multi-provider skills resolver/service, workspace tagger, host capability detection).
- `shared/` — Pure logic and Zod contracts (`shared/contracts.ts`: RPC definitions, host settings schema, built-in prompt defaults, color palettes) shared by client and daemon.
- `tests/` — Vitest unit, component interaction, host-module boundary, and server-entry guard tests. Excluded from `package.json` `files`.
- `preview/` — Dev-only harness that renders the real client components with fictional data (`node preview/build.mjs`, hash-routed scenes in `preview/showcase.tsx`); used to regenerate `assets/screenshots/`. Excluded from the root `tsconfig.json` but covered by its own `preview/tsconfig.json` in `npm run typecheck`.
- `docs/` — End-user documentation (`docs/guide.md`, `docs/guide.zh-CN.md`).
- `assets/` — Plugin logo (`logo.svg`, `logo-mono.svg`, `logo.png`); `logo.png` is referenced by `paseo-plugin.json` `icon`.

## Verify Every Change

Run these checks before considering a change complete:

```bash
npm run typecheck
npm test
npm run lint
npm run format:check
npm run pack:check
```

When reloading a local Paseo plugin checkout:

```bash
paseo plugin reload quick-tools
paseo plugin logs quick-tools
```

## Paseo Plugin Constraints

1. **Module Folders**: Paseo only bundles plugin modules under `client/`, `server/`, `shared/`, plus `index.client.tsx` and `index.server.ts`. Do not import runtime code from `tests/`, `docs/`, or `assets/` into plugin entries.
2. **Host Modules Only**: Installed plugins have no `node_modules` at runtime. Source files under `client/`, `shared/`, and `index.client.tsx` may import only `react`, `react-native`, `zod`, `@getpaseo/plugin/*`, or relative plugin files (including type-only imports). Server modules may additionally use `node:*` built-ins. Enforced by `tests/host-modules.test.ts`.
3. **Host-Scoped Settings Registration**: `quickPromptsSettings` (`scope: "host"` in `shared/contracts.ts`) must be registered via `server.registerSettings(...)` in `index.server.ts`, or clients fail with `does not contribute RPC settings.*.read`. Enforced by `tests/server-entry.test.ts`.
4. **Settings Schema Compatibility**: `0.1.0` is the baseline with settings at `version: 1`. When adding fields to the settings schema, attach `.catch(<default>).default(<default>)` so missing or unknown future values fall back gracefully without invalidating the whole document. Never bump `version` solely to add an enum value; only bump `version` with a `migrate` handler for structural breaking changes. Enforced by `tests/settings-schema.test.ts`.
5. **RPC Contract Rules**: Every RPC contract exported from `shared/contracts.ts` must have a handler registered via `server.handle(...)` in `index.server.ts` and match `/^[a-z][a-z0-9._-]*$/`. Workspace enumeration in the tagger stays within the `PAGE_LIMIT` (`200`) host query bound. Enforced by `tests/server-entry.test.ts`.
6. **Prompt Data Safety**: `server/quick-prompts-store.ts` writes `<PASEO_HOME>/plugin-data/quick-tools/*.json` atomically with `0600` permissions and migrates legacy `quick-prompts` data on first load. Never widen file permissions or bypass the atomic write path.
7. **Workspace Label Palette Sync**: `WORKSPACE_LABEL_COLORS` in `shared/contracts.ts` must stay synchronized with the host protocol workspace-labels palette. Default label colors are `sky` (`Local`) and `violet` (`WT`). Slash shortcuts are re-registered as a full set: `registerSlashCommands` must clean up previous registrations before re-registering.
8. **React Native Mobile Safety**: Never emit CSS-only style values (`zIndex: "auto"`, `position: "sticky"` / `"fixed"`, `width: "max-content"`, `cursor`, `outline*`, `userSelect`, `boxShadow`) on native (`ios` / `android`) trees. Wrap DOM access and Web-only event props behind `Platform.OS === "web"`.

## Security, Privacy, and Releases

- **Trust Boundary**: Paseo plugins are unsandboxed, trusted code. Server code runs under the Paseo daemon OS user on the host; client contributions run inside the Paseo App process. Keep the plugin free of third-party runtime dependencies.
- **Assets**: `assets/` ships in the npm tarball because `paseo-plugin.json` `icon` references `assets/logo.png`; keep `logo.svg`, `logo-mono.svg`, and `logo.png` visually in sync.
- **Versioning**: Package version (`package.json`), bilingual README version badges (`README.md`, `README.zh-CN.md`), and `vX.Y.Z` Git tags must match (`RELEASING.md`). `.github/workflows/release.yml` validates tag/version parity before publishing a GitHub Release. Do not bump the package version unless preparing a release.
- **Release Registry Verification (Mandatory)**: Every release MUST run `npm run registry:check` after pushing the `vX.Y.Z` tag. When the Paseo Registry pin lags behind `vX.Y.Z`, run `npm run registry:sync -- --tag vX.Y.Z` to open/update the `getpaseo/plugins` bump PR, and confirm `npm run registry:check` passes once the bump PR is merged.

## Pull Request Standards

Align PRs with the upstream Paseo standard (overrides any default `pr` skill template):

- **Title**: English Conventional Commits, `<= 72` chars, `<type>(<scope>): <imperative summary>` (`feat|fix|perf|refactor|test|docs|chore`; lowercase imperative verb, no trailing period, no CJK mixing, no em-dashes, no ad-hoc `[P0 Hotfix]` / `(re-open of #...)` tags). Recommended scopes: `prompts`, `skills`, `labels`, `settings`, `ui`, `ci`, `release`. Optional `[series k/n]` is only for stacked PR series. Enforced by `.github/workflows/pr-title.yml`.
- **Body**: Follow [.github/PULL_REQUEST_TEMPLATE.md](.github/PULL_REQUEST_TEMPLATE.md) (`Linked issue`, `Type of change`, `Reasoning`, `Goals`, `Non-goals`, `QA`, `Checklist`). Never paste raw `# ...` code comments as top-level headings or dump internal session timelines into the body. Enforced (along with PR title) by `.github/workflows/pr-title.yml`.
- **Scope & QA**: One focused change per PR (avoid oversized multi-topic PRs; follow Paseo's ~3,000 production-line ceiling guideline). Include actual command outputs in `QA` and sanitized preview screenshots for UI changes.
