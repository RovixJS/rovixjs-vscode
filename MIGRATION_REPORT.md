# RovixJS VS Code Extension — Standalone Extraction & Migration Report

- **Migration Date:** 2026-11-29
- **Source Framework Commit (Pre-Cleanup):** `76f2a13` (`dev`)
- **Framework Cleanup Commit:** `3dfb5c4` (`refactor: separate VS Code extension into standalone repository` on `dev`)
- **Initial Standalone Extension Commit:** `69db84a` (`feat: initialize standalone RovixJS VS Code extension` on `main`)

---

## A. Migration Summary

The official RovixJS Visual Studio Code extension was extracted from `apps/vscode-extension` inside the `rovixjs` monorepo into a completely independent, standalone repository at `C:/Users/TONMOY/Documents/rovixjs-vscode` and published to the `RovixJS` GitHub organization at `https://github.com/RovixJS/rovixjs-vscode`.

During extraction, the extension was decoupled from the private `@rovixjs-internal/cli` workspace dependency by introducing self-contained CLI JSON Protocol `v1.0.0` contracts and secret redaction utilities in `src/cli-protocol.ts`, alongside an `esbuild` CommonJS Extension Host bundle (`dist/extension.cjs`), standalone npm toolchain (`package-lock.json`), VS Code launch/task configs, GitHub Actions CI, and a standalone Vitest test suite.

---

## B. Repository Information

| Item              | Framework Repository                 | VS Code Extension Repository                |
| :---------------- | :----------------------------------- | :------------------------------------------ |
| **Local Path**    | `C:/Users/TONMOY/Documents/rovixjs`  | `C:/Users/TONMOY/Documents/rovixjs-vscode`  |
| **GitHub URL**    | `https://github.com/RovixJS/rovixjs` | `https://github.com/RovixJS/rovixjs-vscode` |
| **Active Branch** | `dev` (`main` untouched)             | `main`                                      |
| **Latest Commit** | `3dfb5c4`                            | `69db84a` (updated by report commit)        |

---

## C. Extracted Files

All extension capabilities were preserved and adapted for standalone maintainability:

- **Source Modules (`src/`):**
  - `src/cli-protocol.ts` — Standalone CLI JSON Protocol `v1.0.0` contracts, fallback generator/style constants, and `redactInspectSecrets`.
  - `src/extension.ts` — VS Code activation/deactivation lifecycle, native `vscode` host adapter, and ignored-directory-filtered `350ms` debounced file watcher.
  - `src/vscode-api.ts` — Narrow, testable host interfaces (`VsCodeHost`, tree providers, diagnostics, completions, definitions).
  - `src/trust.ts` — Workspace Trust enforcement (`evaluateWorkspaceTrust`) and non-executing `detectRovixWorkspace`.
  - `src/protocol.ts` — `RovixCliClient`, protocol major-version compatibility check, ancestor `node_modules` resolution, and Windows `.cmd`/`.bat` runner compatibility.
  - `src/commands.ts` — `rovix.generate`, `rovix.doctor`, `rovix.refreshWorkspace`, `rovix.checkCliCompatibility`, `rovix.openRelatedFile`, Explorer file-URI directory resolution, and QuickPick Escape cancellation.
  - `src/routeTree.ts` — `RovixRoutesTreeProvider` and `RovixFeaturesTreeProvider`.
  - `src/navigation.ts` — `findRelatedFiles` across `.ts`, `.mts`, `.js`, `.mjs` and `RovixTokenDefinitionProvider`.
  - `src/completion.ts` — `RovixCompletionProvider` for `RouteContext`, `defineController`, and workspace DI tokens (including mid-identifier completion).
  - `src/diagnostics.ts` — `applyWorkspaceDiagnostics` and `RovixDiagnosticsTreeProvider`.
  - `src/index.ts` — Public extension and test exports.
- **Snippets (`snippets/`):** `snippets/rovixjs.code-snippets` (8 strict-JSON TypeScript/JavaScript snippets).
- **Tests (`tests/`):** `tests/extension.test.ts` (10 unit, subprocess-protocol, snippet `tsc`, and CJS bundle smoke tests).
- **Configuration & Tooling:** `package.json`, `package-lock.json`, `tsconfig.json`, `tsconfig.lint.json`, `esbuild.config.mjs`, `eslint.config.mjs`, `.prettierrc.json`, `vitest.config.ts`, `.gitignore`, `.vscodeignore`, `.vscode/launch.json`, `.vscode/tasks.json`, `.github/workflows/ci.yml`.
- **Documentation:** `README.md`, `CHANGELOG.md`, `CONTRIBUTING.md`, `LICENSE`, `MIGRATION_REPORT.md`.

---

## D. Preserved Framework Files

The following shared framework capabilities and historical records remain intact in `C:/Users/TONMOY/Documents/rovixjs`:

- `packages/cli/*` — Preserves `rovix protocol --json`, `rovix inspect --json`, `rovix doctor --json`, `rovix generate --json`, `rovix inspect` static scanner (`routes.group`, `defineController`, `defineFeature`, class routes, `.ts`/`.mts`/`.js`/`.mjs` components), and all 8 code generators.
- `tests/cli-protocol-inspect.test.ts` — Preserves all 11 CLI JSON protocol and static inspector regression tests.
- `packages/*` (`core`, `http`, `router`, `node`, `validation`, `security`, `database`, `db-prisma`, `db-drizzle`, `db-mongoose`, `logger-pino`, `observability`, `testing`, `create-rovixjs`) — Preserved untouched.
- Historical ADRs & phase reports (`docs/architecture/adr/adr-037-phase-12-vscode-extension-cli-protocol.md`, `PHASE_11_COMPLETION_AUDIT.md`, `PHASE_12_COMPLETION_AUDIT.md`, `docs/development/phase-12-vscode-extension.md`).

---

## E. Removed Framework Files

Extension-exclusive files removed from `C:/Users/TONMOY/Documents/rovixjs` (`dev`) in commit `3dfb5c4`:

- `apps/vscode-extension/README.md`
- `apps/vscode-extension/package.json`
- `apps/vscode-extension/snippets/rovixjs.code-snippets`
- `apps/vscode-extension/src/commands.ts`
- `apps/vscode-extension/src/completion.ts`
- `apps/vscode-extension/src/diagnostics.ts`
- `apps/vscode-extension/src/extension.ts`
- `apps/vscode-extension/src/index.ts`
- `apps/vscode-extension/src/navigation.ts`
- `apps/vscode-extension/src/protocol.ts`
- `apps/vscode-extension/src/routeTree.ts`
- `apps/vscode-extension/src/trust.ts`
- `apps/vscode-extension/src/vscode-api.ts`
- `apps/vscode-extension/tsconfig.json`
- `tests/vscode-extension.test.ts`

---

## F. Build and Test Results

### Standalone Extension (`C:/Users/TONMOY/Documents/rovixjs-vscode`)

| Check              | Command                | Exit Code | Result                                                                                   |
| :----------------- | :--------------------- | :-------- | :--------------------------------------------------------------------------------------- |
| Dependency Install | `npm install`          | `0`       | 157 packages installed, 0 vulnerabilities (`package-lock.json`)                          |
| Formatting         | `npm run format:check` | `0`       | All matched files pass Prettier formatting                                               |
| Linting            | `npm run lint`         | `0`       | `eslint . --max-warnings 0` passed (`0` errors, `0` warnings)                            |
| Type Checking      | `npm run typecheck`    | `0`       | `tsc --noEmit -p tsconfig.json` passed                                                   |
| Build & Bundle     | `npm run compile`      | `0`       | `tsc -p tsconfig.json` + `esbuild` produced `dist/extension.cjs` (`47.9kb`) & source map |
| Test Suite         | `npm test`             | `0`       | `1/1` test file, `10/10` tests passed (`tests/extension.test.ts`)                        |

### Framework Repository (`C:/Users/TONMOY/Documents/rovixjs`, post-cleanup `dev`)

| Check             | Command            | Exit Code | Result                                                                                                                                                                                                                                          |
| :---------------- | :----------------- | :-------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Master Validation | `pnpm validate`    | `0`       | Prettier, ESLint (`0` warnings), `tsc -b`, Vitest (`45/45` files, `616/616` tests, `81.09%` stmt coverage), `pnpm test:contracts` (`15` exports), `pnpm validate:packages` (`15` tarballs), `pnpm validate:workspace` (`17` workspace projects) |
| Docs Verification | `pnpm verify:docs` | `0`       | `35` files, `299` blocks (`0` unclassified), `253` links (`0` errors), `125/125` TS, `107/107` runtime, `23/23` CLI                                                                                                                             |
| Diff Check        | `git diff --check` | `0`       | Clean                                                                                                                                                                                                                                           |

---

## G. GitHub Verification

- **Repository Created:** `https://github.com/RovixJS/rovixjs-vscode` (`owner: RovixJS`, `private: false`, `default_branch: main`) via `POST https://api.github.com/orgs/RovixJS/repos` (`HTTP 201`).
- **Push & Remote Verification:** `git push -u origin main` succeeded; `git ls-remote origin` and `GET https://api.github.com/repos/RovixJS/rovixjs-vscode/branches/main` confirmed `HEAD` and `refs/heads/main` synchronized with local `main`, with `README.md`, `src/`, `.github/workflows/ci.yml`, `snippets/`, `tests/`, and zero `node_modules` or secrets present remotely.
- **Framework Push Verification:** `git push origin dev` pushed `3dfb5c4` cleanly to `https://github.com/RovixJS/rovixjs.git`.

---

## H. Remaining Issues & Limitations

- **`vsce` Packaging Tooling:** `@vscode/vsce` (`vsce`) is not globally pre-installed in this local environment, so `.vsix` archive generation was not executed here (`.vscodeignore` and `"package": "vsce package --no-dependencies"` are configured).
- **Live Electron Extension Host UI:** Headless CI exercises `activate`, `deactivate`, tree providers, commands, completions, definitions, diagnostics, snippet strict TypeScript compilation, and `dist/extension.cjs` loading against `VsCodeHost` doubles and a protocol-compliant subprocess CLI, rather than launching a graphical VS Code Electron window.
- **License Governance (`OPEN-006`):** `LICENSE` and `package.json` mark the extension as pre-release `UNLICENSED` until the RovixJS project owner finalizes the ecosystem license.

---

## I. Manual VS Code Testing Guide

1. Open `C:/Users/TONMOY/Documents/rovixjs-vscode` in Visual Studio Code (`>= 1.90.0`).
2. Ensure dependencies are installed and built (`npm install && npm run compile`).
3. Press **`F5`** (launches the `Run RovixJS Extension` configuration in `.vscode/launch.json` via `npm: compile`).
4. In the Extension Development Host window, open a RovixJS project folder (for example, a project generated via `create-rovixjs` with `@rovixjs/cli` installed, or set `rovix.cliPath` in Settings).
5. Verify:
   - Restricted Mode prompt blocks CLI execution in untrusted workspaces and refreshes automatically once trusted.
   - **RovixJS** Activity Bar opens **Routes**, **Features & DI**, and **Project Health** views.
   - Clicking routes/features/tokens jumps to exact file and line numbers.
   - `RovixJS: Generate Component` creates functional or class files in the selected feature directory without duplicating templates.
   - Typing `ctx.` or `static readonly inject = [` in `.ts`/`.js` files triggers RovixJS completions, and `rovix-app`, `rovix-feature`, `rovix-route-fn`, `rovix-route-class`, and `rovix-service-di` snippets expand cleanly.

---

## J. Next Steps

1. Run `npx @vscode/vsce package --no-dependencies` locally or in release CI to verify `.vsix` installation in VS Code (`code --install-extension rovixjs-vscode-0.1.0.vsix`).
2. Add optional `@vscode/test-electron` UI host tests once headless/XVFB display runners are configured.
3. Finalize official license (`OPEN-006`), extension icon asset in `assets/`, and Visual Studio Marketplace publisher credentials before public `0.1.0` / `1.0.0` release.
