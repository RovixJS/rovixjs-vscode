# RovixJS VS Code Extension — Phase 13 Release Readiness, Real-World Testing & Production Audit

- **Date:** 2026-11-29
- **Extension Repository:** `https://github.com/RovixJS/rovixjs-vscode` (`main`)
- **Framework Reference Repository:** `https://github.com/RovixJS/rovixjs` (`dev`, left untouched)
- **Extension Version:** `0.1.0` (`rovixjs.rovixjs-vscode`)
- **CLI Protocol Target:** `1.x` (`v1.0.0`)

---

## 1. Architecture Audit Findings

A full inspection of `package.json`, `src/*.ts`, `snippets/rovixjs.code-snippets`, `esbuild.config.mjs`, `tsconfig.json`, `eslint.config.mjs`, `.vscodeignore`, and `.github/workflows/ci.yml` was performed alongside cross-verification against the RovixJS framework packages (`core`, `http`, `router`, `node`, `security`, `validation`, `cli`).

- **Manifest & Contributions (`package.json`):** Declares `engines.vscode` (`^1.90.0`), `engines.node` (`>=20.18.0`), `main` (`./dist/extension.cjs`), `capabilities.untrustedWorkspaces.supported = "limited"`, `workspaceContains:package.json` + command activation events, 5 public commands (`rovix.generate`, `rovix.doctor`, `rovix.refreshWorkspace`, `rovix.checkCliCompatibility`, `rovix.openRelatedFile`), 3 tree views (`rovixRoutes`, `rovixFeatures`, `rovixDiagnostics`), explorer/editor/view menus, TypeScript/JavaScript snippets, and 5 `rovix.*` configuration settings.
- **Activation & Lifecycle (`src/extension.ts`):** Registers output channel, diagnostic collection, tree providers, definition provider, completion provider, internal `rovix.navigateToLocation` command, `onDidGrantWorkspaceTrust` listener, and a `350ms` debounced `FileSystemWatcher` (`**/*.{ts,mts,js,mjs}`) filtering ignored directories (`node_modules`, `dist`, `.git`, `coverage`, `.artifacts`).
- **Workspace Trust & Detection (`src/trust.ts`):** Statically checks `package.json` for `@rovixjs/*` or `@rovixjs-internal/*` before invoking the CLI on silent startup, and blocks all CLI execution in untrusted workspaces without importing or executing user project code.
- **CLI Protocol & Subprocess Client (`src/protocol.ts`, `src/cli-protocol.ts`):** Zero runtime npm dependencies. Resolves `rovix.cliPath`, ancestor `node_modules/{@rovixjs,@rovixjs-internal}/cli/bin/rovix.js`, package resolution, or `PATH` fallback; verifies protocol `1.x` major version and `staticInspect` capability; runs `execFile` with `15,000ms` timeout and `4 MiB` buffer cap.
- **TypeScript & Build Configuration:** `tsconfig.json` enforces `strict: true`, `exactOptionalPropertyTypes: true`, `noUncheckedIndexedAccess: true`, `noImplicitOverride: true`, `noImplicitReturns: true`, `noPropertyAccessFromIndexSignature: true`, `erasableSyntaxOnly: true`, and `verbatimModuleSyntax: true`. `esbuild.config.mjs` produces the standalone CommonJS bundle `dist/extension.cjs` (`59.0kb`).

---

## 2. Existing Functionality Verification

| Area                                                    | Verification Method                                                            | Status   |
| :------------------------------------------------------ | :----------------------------------------------------------------------------- | :------- |
| Activation & Deactivation                               | Automated mock host + compiled `dist/extension.cjs` execution                  | Verified |
| Commands (6 total)                                      | Registration & execution against mock host + real CLI                          | Verified |
| Tree Views (Routes, Features & DI, Project Health)      | Tree grouping, sorting, tooltips, click-to-navigate commands                   | Verified |
| Completions (`RouteContext`, DI tokens, top-level APIs) | Automated unit tests + snippet `SnippetString` flag checks                     | Verified |
| Navigation (`rovix.openRelatedFile` & Go-to-Definition) | Sibling `.ts`/`.mts`/`.js`/`.mjs` lookup + token/component/feature definitions | Verified |
| Diagnostics & Secret Redaction                          | `inspect` + `doctor` diagnostics, editor markers, tree entries, redaction      | Verified |
| Workspace Trust & Non-RovixJS Detection                 | Untrusted block + trust grant refresh + plain Node workspace skip              | Verified |
| Snippets (`snippets/rovixjs.code-snippets`)             | Strict `tsc` compilation against real `@rovixjs-internal/*` `.d.ts` files      | Verified |

---

## 3. Issues Discovered

1. **VS Code Completion Snippets Sent as Literal Strings (`src/extension.ts`, `src/completion.ts`):** Native `CompletionItem.insertText` received raw strings containing `${1:...}` tabstops instead of `new vs.SnippetString(...)`, causing literal placeholder text insertion in VS Code.
2. **Broken Internal CLI Resolution Entry (`src/protocol.ts`):** `resolveCliExecutable` attempted `require.resolve("./cli-protocol.js/package.json")` (a migration artifact) instead of `"@rovixjs-internal/cli/package.json"`.
3. **Windows Batch Shell Command Injection & Space-in-Path Risk (`src/protocol.ts`, `src/commands.ts`):** Passing `shell: true` to `execFile` for `.cmd`/`.bat` invocations allowed shell metacharacters (`&`, `|`, `>`, etc.) and broke unquoted paths containing spaces; `rovix.generate` also lacked pre-invocation name validation.
4. **Path Traversal Risk on CLI-Reported File Paths (`src/navigation.ts`, `src/routeTree.ts`, `src/diagnostics.ts`, `src/commands.ts`, `src/extension.ts`):** `join(projectRoot, file)` and `rovix.navigateToLocation` accepted arbitrary CLI/command paths without verifying containment inside the workspace root.
5. **Unredacted Tree/Error Strings & Missing Explicit Refresh Error Toast (`src/commands.ts`, `src/diagnostics.ts`):** `diagnosticsTree` labels/remediations and explicit `rovix.refreshWorkspace` inspect failures bypassed `redactInspectSecrets`, and explicit refresh failures did not surface `showErrorMessage`.
6. **Completion Pattern Mismatches vs. Real Framework API (`src/completion.ts`):** Token-context completion matched `inject = [` (missing `inject: [` in `defineProvider`) and `ctx.get(` (which does not exist on `RouteContext`, whereas `container.get(` is the real `Container` API). `enableCompletions` was only read once at startup.
7. **Unnecessary Double-Spawn on File-Save Refreshes (`src/commands.ts`):** Every debounced file-save refresh spawned both `rovix protocol --json` and `rovix inspect --json`.
8. **Doctor Diagnostic Navigation & Unhealthy Notification (`src/commands.ts`, `src/diagnostics.ts`):** `Project Health` tree items discarded `inspect` `line`/`column` coordinates, and unhealthy `doctor` scans showed an info message instead of a warning.
9. **Malformed `package.json` Crash Risk (`src/trust.ts`):** `detectRovixWorkspace` threw a `TypeError` if `dependencies` / `devDependencies` / `peerDependencies` was `null` or non-object.
10. **VSIX Packaging Bloat & Missing Packaging Tool/Icon (`package.json`, `.vscodeignore`):** `@vscode/vsce` was not installed, `assets/icon.png` was missing, and `.vscodeignore` packaged 22 redundant unbundled `dist/*.js` and `dist/*.d.ts` files alongside `dist/extension.cjs`.
11. **External Framework CLI Inspector Limitation (Read-Only Observation in `RovixJS/rovixjs` `dev`):** In `packages/cli/src/inspect/index.ts`, `classRegex` only matches optional `extends <Base>` and does not match TypeScript `implements <Interface>` clauses (e.g., `export class UsersService implements UsersServiceContract {`), causing such classes to be skipped by `rovix inspect`. Left untouched in the framework repo per scope constraints and documented here.

---

## 4. Issues Fixed

- **`src/vscode-api.ts`, `src/completion.ts`, `src/extension.ts`:** Added `isSnippet` flag on `VsCodeCompletionItem` and wrapped snippet completions in `new vs.SnippetString(...)` in `createNativeVsCodeHost()`; added `validateInput` support on `showInputBox`.
- **`src/completion.ts`:** Fixed DI token completion triggers to match `inject\s*[:=]\s*\[`, `container\.get\(`, `provide:`, `useExisting:`, and `exports: [`; added dynamic `isEnabled` callback so toggling `rovix.enableCompletions` works without reload; updated `securityPreset` completion placeholder.
- **`src/cli-protocol.ts`:** Added `validateGeneratorInputName`, `resolveSafeWorkspacePath`, and expanded `redactInspectSecrets` (`amqps?://`, `https?://user:pass@`, and uppercase `*_API_KEY`/`*_SECRET`/`*_PASSWORD`/`*_TOKEN=` patterns).
- **`src/protocol.ts`:** Fixed `"@rovixjs-internal/cli/package.json"` resolution; added Windows `PATH` `.js` shim resolution to bypass `cmd.exe` when possible; added metacharacter rejection (`[\r\n\0&|<>^%!"]`) and proper quoting via `cmd.exe /d /s /c` with `shell: false`; clamped `maxFiles` (`1..5000`); normalized `ENOENT`/missing-CLI and timeout errors; added `capabilities.staticInspect` check.
- **`src/navigation.ts`, `src/routeTree.ts`, `src/diagnostics.ts`, `src/commands.ts`, `src/extension.ts`:** Enforced `resolveSafeWorkspacePath` across navigation, tree commands, diagnostics, generated file opening, and `rovix.navigateToLocation`; added feature variable go-to-definition (`defineFeature`); preserved `line`/`column` on `DiagnosticTreeEntry`; applied `redactInspectSecrets` to tree items and error messages; added `validateGeneratorInputName` check before CLI spawn; added silent-refresh compatibility reuse (halving file-save subprocess spawns while validating `inspectReport.protocolVersion`); added unhealthy doctor warning and explicit refresh failure toast; cleaned up `activeRefreshTimer` / `activeRefreshPromise` on lifecycle transitions.
- **`src/trust.ts`:** Added `isPlainRecord` guards in `detectRovixWorkspace` for malformed `package.json` shapes.
- **`package.json`, `.vscodeignore`, `assets/icon.png`, `CHANGELOG.md`, `README.md`, `.github/workflows/ci.yml`:** Installed `@vscode/vsce` (`4.1.1`), generated `assets/icon.png` (`256x256` RGBA PNG), added `icon` and `galleryBanner` metadata, excluded `dist/**/*.js`, `dist/**/*.d.ts`, `*.vsix`, `CONTRIBUTING.md`, and `PHASE_13_RELEASE_READINESS_REPORT.md` from `.vscodeignore`, and added `npm run package` + `npx vsce ls` verification to CI.

---

## 5. Added Tests

- **`tests/phase13-coverage.test.ts` (10 tests — automated/mocked host + real subprocesses):**
  - Command & tree provider registration (`6` commands, `3` views).
  - Missing workspace folders and malformed `package.json` (`bad JSON`, array, `dependencies: null`).
  - `validateGeneratorInputName` and `resolveSafeWorkspacePath` boundary checks.
  - Blocking invalid generator names and path-traversal `rovix.navigateToLocation` during command execution.
  - Missing CLI executable (`ENOENT`), batch shell injection rejection, missing `protocolVersion`, `staticInspect: false`, legacy `0.9.0` protocol mismatch.
  - Extended secret redaction (`postgresql://`, `mongodb+srv://`, `https://user:pass@`, `Bearer`, `apiKey`, `JWT_SECRET=`) and `RovixDiagnosticsTreeProvider` item redaction.
  - Functional & Class completions (`ctx.`, `inject: [`, `container.get(`, `defineFeature`, `defineController`, `static readonly inject`), `isSnippet` flags, dynamic `enableCompletions` toggle, token/component/feature Go-to-Definition, `injectTokens` tooltips, and diagnostic path-traversal filtering.
  - Recovery from inspect failure, unhealthy doctor warning, and end-to-end activation of the compiled `dist/extension.cjs` bundle.
  - Ancestor `node_modules/@rovixjs-internal/cli` resolution.
- **`tests/real-framework.test.ts` (3 integration tests against local `../rovixjs` built packages, guarded with `describe.runIf(hasRealFramework)`):**
  - **Functional API Real Project:** Uses real `@rovixjs-internal/{core,http,node,router,security,validation,cli}`, `defineFeature`, `createToken`, `defineProvider`, `createNodeHttpApplication`, `securityPreset`, `routes.group`, runs real `rovix protocol/inspect/doctor/generate` (generating functional controller, service, middleware, guard, feature, validator), tests completions/navigation/related files, and compiles all fixture + generated files with strict `ts.createProgram`.
  - **Class API Real Project:** Uses real Class `UsersController`, `UsersService` with `static readonly inject = [USERS_STORE_TOKEN] as const`, `defineController`, `HealthRoute` (`static readonly prefix` / `static readonly routes`), `defineFeature`, runs real `rovix inspect` and `rovix generate --style class` (`controller`, `service`, `repository`, `route`, `middleware`, `guard`, `validator`), and compiles all fixture + generated files with strict `ts.createProgram`.
  - **Real Snippet Compilation:** Compiles all 8 snippets from `snippets/rovixjs.code-snippets` directly against the real built `@rovixjs-internal/*/dist/index.d.ts` declarations under strict TypeScript.

---

## 6. Test Results

Distinguishing test categories clearly:

| Category                                                                  | Scope                                                                      | Command                              | Result                                                     |
| :------------------------------------------------------------------------ | :------------------------------------------------------------------------- | :----------------------------------- | :--------------------------------------------------------- |
| **Formatting**                                                            | All repo files                                                             | `npm run format:check`               | Passed (`0` issues)                                        |
| **ESLint**                                                                | All `.ts`/`.js`/`.mjs` (`--max-warnings 0`)                                | `npm run lint`                       | Passed (`0` errors, `0` warnings)                          |
| **TypeScript Typecheck**                                                  | `src/**/*.ts` strict config                                                | `npm run typecheck`                  | Passed (`0` errors)                                        |
| **Build & Bundle**                                                        | `tsc` + `esbuild` -> `dist/extension.cjs`                                  | `npm run compile`                    | Passed (`dist/extension.cjs` `59.0kb`)                     |
| **Automated Unit & Protocol Tests (Mock Host + Fixture Subprocess CLI)**  | `tests/extension.test.ts` (`10`) + `tests/phase13-coverage.test.ts` (`10`) | `npm test`                           | `20/20` Passed                                             |
| **Real Framework Integration Tests (Real `@rovixjs-internal/*` & `tsc`)** | `tests/real-framework.test.ts` (`3`)                                       | `npm test`                           | `3/3` Passed (`23/23` total across `3` files)              |
| **VS Code CLI Isolated Profile Install**                                  | `code.cmd --user-data-dir ... --extensions-dir ... --install-extension`    | `code.cmd` (`1.147.0`)               | Passed (`rovixjs.rovixjs-vscode@0.1.0` installed & listed) |
| **Interactive GUI Host Tests**                                            | Mouse/keyboard Electron UI, DevTools, visual popups                        | Not executed in headless environment | Manual testing required (Section 17)                       |

---

## 7. VSIX Package Details and Size

- **Command:** `npm run package` (`vsce package`)
- **Output File:** `rovixjs-vscode-0.1.0.vsix` (gitignored locally via `*.vsix`)
- **Total Size:** `37,132` bytes (`36.26 KB` reported by `vsce`)
- **Entry Count:** `9` entries inside archive

---

## 8. Packaged File Inspection

Archive inspection via `npx vsce ls` and .NET `System.IO.Compression.ZipFile`:

| Archive Entry                              | Uncompressed Size |
| :----------------------------------------- | :---------------- |
| `extension.vsixmanifest`                   | `3,081` bytes     |
| `[Content_Types].xml`                      | `541` bytes       |
| `extension/changelog.md`                   | `1,259` bytes     |
| `extension/LICENSE.txt`                    | `212` bytes       |
| `extension/package.json`                   | `5,765` bytes     |
| `extension/readme.md`                      | `8,266` bytes     |
| `extension/assets/icon.png`                | `13,977` bytes    |
| `extension/dist/extension.cjs`             | `60,455` bytes    |
| `extension/snippets/rovixjs.code-snippets` | `4,655` bytes     |

Confirmed excluded: `node_modules/`, `tests/`, `coverage/`, `src/`, `dist/*.js`, `dist/*.d.ts`, `**/*.map`, `**/*.tsbuildinfo`, `.github/`, `.vscode/`, secrets, and machine-specific paths (`Select-String` on `dist/extension.cjs` for local user/drive paths returned zero matches).

---

## 9. Framework Compatibility Results

- Verified against local `C:/Users/TONMOY/Documents/rovixjs` (`dev`) built packages (`cli`, `core`, `http`, `node`, `router`, `security`, `validation`).
- Real CLI handshake (`rovix protocol --json`) returned `protocolVersion: "1.0.0"`, `styles: ["functional", "class"]`, and all `8` generators (`controller`, `route`, `service`, `repository`, `middleware`, `guard`, `validator`, `feature`).
- `rovix.doctor` reported healthy (`isHealthy: true`) on the Functional API fixture.
- All 8 snippets in `snippets/rovixjs.code-snippets` compiled cleanly under strict TypeScript against real `@rovixjs-internal/*/dist/index.d.ts` files.
- **Note:** Under `exactOptionalPropertyTypes: true`, passing `defineProvider<T>(...)` directly into `FeatureDefinition.providers` (`ProviderDefinition<unknown>[]`) requires `as ProviderDefinition` due to contravariant `dispose?: (instance: T, ...)`.

---

## 10. Functional API Verification

Verified end-to-end against real framework packages:

- `defineFeature`, `createToken`, `defineProvider`, `createNodeHttpApplication`, `securityPreset`, `routes.group`, `routes.get`, `routes.post`, `ctx.json`, `ctx.readJson`.
- Automatic CLI discovery from `node_modules/@rovixjs-internal/cli/bin/rovix.js`.
- Real CLI generation (`--style functional`) for `controller`, `service`, `middleware`, `guard`, `feature`, and `validator`.
- Strict TypeScript (`ts.createProgram`) compilation of the entire Functional API project and all generated files passed with `0` errors.
- Functional completions (`ctx.`, `inject: [`, `defineFeature`) and navigation (`findRelatedFiles`, `createToken` Go-to-Definition) verified.

---

## 11. Class API Verification

Verified end-to-end against real framework packages:

- `UsersController`, `UsersService` with `static readonly inject = [USERS_STORE_TOKEN] as const` and constructor DI, `defineController`, `HealthRoute` (`static readonly prefix` / `static readonly routes`), `defineFeature` with class providers and exports.
- Real CLI inspection discovered `controller` and `route-class` routes plus `UsersService` and `UsersController` `injectTokens`.
- Real CLI generation (`--style class`) for `controller`, `service`, `repository`, `route`, `middleware`, `guard`, and `validator`.
- Strict TypeScript compilation of the entire Class API project and all generated files passed with `0` errors.
- **Observed Framework CLI Limitation:** Classes declaring `implements <Interface>` (e.g. `class UsersService implements Contract`) are not matched by the current `classRegex` in the framework's `packages/cli/src/inspect/index.ts`.

---

## 12. Interactive Testing Results or Limitations

- **Verified via VS Code CLI (`1.147.0`):** Installed `rovixjs-vscode-0.1.0.vsix` into an isolated `--user-data-dir` / `--extensions-dir` profile (`code.cmd --install-extension` exited `0`; `code.cmd --list-extensions --show-versions` confirmed `rovixjs.rovixjs-vscode@0.1.0`).
- **Limitation:** Interactive Electron GUI rendering, live keyboard completion popups, QuickPick/InputBox typing, and Developer Tools / Extension Host log inspection were **not** executed in this headless automation run and must be completed manually (see Section 17).

---

## 13. Security Review

- **Workspace Trust:** CLI subprocesses are strictly blocked in Restricted Mode; `onDidGrantWorkspaceTrust` refreshes once trusted.
- **Zero Code Execution:** Extension never `import`s or `eval`s project source files; discovery delegates to static `rovix inspect --json`.
- **Command Execution Boundaries:** Uses `execFile` with `shell: false` whenever invoking Node `.js` binaries. On Windows, global `PATH` resolution prefers adjacent `node_modules/@rovixjs*/cli/bin/rovix.js` over `.cmd` shims, and fallback `.cmd`/`.bat` calls reject shell metacharacters (`[\r\n\0&|<>^%!"]`) and quote whitespace arguments via `cmd.exe /d /s /c`.
- **Input Validation & Path Traversal:** `validateGeneratorInputName` validates component names prior to spawning CLI; `resolveSafeWorkspacePath` restricts navigation, diagnostics, tree items, and opened files to the workspace root.
- **Secret Redaction:** `redactInspectSecrets` masks credentialed URIs (`postgres`, `mysql`, `mongodb`, `redis`, `amqps?`, `https?`), `Bearer` tokens, quoted secrets, and uppercase `*_API_KEY`/`*_SECRET`/`*_PASSWORD`/`*_TOKEN=` values across editor diagnostics, `Project Health` tree items, output logs, and error messages.
- **Dependency Audit:** Extension has `0` runtime `dependencies`. `npm audit` reports `0` runtime vulnerabilities and `2` moderate dev-only advisories in `minimatch` inside `@vscode/vsce`'s transitive tree (`@vscode/vsce@4.1.1`).

---

## 14. Performance Review

- **Activation & Startup:** Uses `workspaceContains:package.json` and non-RovixJS `package.json` detection before spawning any CLI process.
- **File Watcher & Debouncing:** Watches `**/*.{ts,mts,js,mjs}` (subject to VS Code's `files.watcherExclude`), ignores `node_modules`/`dist`/`.git`/`coverage`/`.artifacts` paths, and debounces refreshes by `350ms`.
- **Subprocess Spawn Optimization:** Silent file-save refreshes reuse cached protocol compatibility (invalidated if `rovix.cliPath` changes) and cross-check `inspectReport.protocolVersion`, halving subprocess spawns per edit.
- **Bounded Scanning & Cleanup:** `rovix.maxInspectFiles` is clamped to `1..5000` (default `500`), CLI buffers are capped at `4 MiB` with `15,000ms` timeout, and `deactivate()` clears active timers and state.

---

## 15. Marketplace Metadata Status

| Field                              | Value / Status                                                | Ready?                                   |
| :--------------------------------- | :------------------------------------------------------------ | :--------------------------------------- |
| `name` / `publisher`               | `rovixjs-vscode` / `rovixjs`                                  | Pending publisher PAT & org verification |
| `displayName`                      | `RovixJS`                                                     | Ready                                    |
| `version`                          | `0.1.0`                                                       | Ready                                    |
| `description`                      | Present                                                       | Ready                                    |
| `categories` / `keywords`          | `["Programming Languages", "Snippets", "Other"]` / 6 keywords | Ready                                    |
| `icon`                             | `assets/icon.png` (`256x256` PNG)                             | Ready                                    |
| `galleryBanner`                    | `#0F172A` (`dark`)                                            | Ready                                    |
| `README.md` / `CHANGELOG.md`       | Present and updated                                           | Ready                                    |
| `repository` / `homepage` / `bugs` | `RovixJS/rovixjs-vscode` & `rovixjs.dev`                      | Ready                                    |
| `engines.vscode`                   | `^1.90.0`                                                     | Ready                                    |
| `license`                          | `UNLICENSED` (`LICENSE` pending `OPEN-006`)                   | **Blocked on owner decision**            |

**Licensing Implications:** Because `package.json` specifies `"license": "UNLICENSED"` and `LICENSE` states pre-release governance is pending (`OPEN-006`), the extension **cannot** be published to the Visual Studio Marketplace under an open-source license (nor should it be distributed publicly as open-source) until the project owner selects and commits an explicit license (e.g., MIT or Apache-2.0) and sets `"private": false` or verifies Marketplace publishing policy.

---

## 16. Remaining Blockers

1. **License Governance (`OPEN-006`):** Owner must choose an official license and update `LICENSE` and `package.json` (`"license"`).
2. **Marketplace Publisher Credentials:** Owner must register/verify the `rovixjs` publisher on Azure DevOps / Visual Studio Marketplace before any future publish.
3. **Interactive Electron GUI Verification:** Manual verification in a live VS Code window has not been executed in this headless run.
4. **Upstream Framework Inspector Enhancement (Non-blocking):** `packages/cli/src/inspect/index.ts` in `RovixJS/rovixjs` does not yet match TypeScript `class Foo implements Bar` declarations.

---

## 17. Exact Manual Testing Instructions

1. Build and package locally (or use the generated VSIX):
   ```bash
   npm ci
   npm run compile
   npm run package
   ```
2. Install into an isolated VS Code test profile and launch a real RovixJS workspace:
   ```bash
   code --user-data-dir "%TEMP%\rovix-ui-profile" --extensions-dir "%TEMP%\rovix-ui-ext" --install-extension rovixjs-vscode-0.1.0.vsix
   code --user-data-dir "%TEMP%\rovix-ui-profile" --extensions-dir "%TEMP%\rovix-ui-ext" path\to\rovixjs-project
   ```
3. **Verify Workspace Trust:** Initially open in Restricted Mode -> confirm CLI commands warn and **Project Health** shows the trust notice -> grant trust -> confirm views auto-refresh.
4. **Verify Views & Navigation:** Open the **RovixJS** Activity Bar -> inspect **Routes**, **Features & DI**, and **Project Health** -> click entries and confirm editor jumps to exact file, line, and column.
5. **Verify Commands:** Run `RovixJS: Check CLI Protocol Compatibility`, `RovixJS: Run Project Doctor`, `RovixJS: Refresh Routes & Features`, `RovixJS: Generate Component` (test both `functional` and `class`, plus `Escape` cancellation), and `RovixJS: Open Related Feature File`.
6. **Verify Completions & Snippets:** In a `.ts` file, type `ctx.` (confirm tabstop expansion on `ctx.json`), `static readonly inject = [`, `inject: [`, and expand `rovix-app`, `rovix-feature`, `rovix-route-class`, `rovix-service-di`.
7. **Inspect Logs:** Open **Output -> RovixJS** and **Help -> Toggle Developer Tools** -> confirm zero uncaught exceptions or activation errors.

---

## 18. Final Release Recommendation

**Conditional Go (Ready for Internal VSIX Testing / Blocked for Public Marketplace Publish Pending Owner License & Publisher Setup).**

All code quality, security hardening, VSIX packaging (`36.26 KB`, 9 clean entries), automated test coverage (`20/20` unit/protocol tests), real-framework compatibility tests (`3/3` Functional, Class, and Snippet compilation tests against built RovixJS packages), CI pipeline checks, and isolated VS Code CLI installation checks passed. Public Marketplace release should proceed only after the owner resolves `OPEN-006` licensing, confirms the `rovixjs` Marketplace publisher identity, and completes the manual GUI checklist in Section 17.
