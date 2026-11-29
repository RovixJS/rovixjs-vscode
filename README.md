# RovixJS for Visual Studio Code

Official Visual Studio Code extension for **[RovixJS](https://github.com/RovixJS/rovixjs)** — the Node.js-first, TypeScript-first backend framework with zero-decorator constructor dependency injection.

- **Framework Repository:** https://github.com/RovixJS/rovixjs
- **Official Website & Docs:** https://rovixjs.dev

> **Pre-Release Status:** This extension is in active pre-release development (`v0.1.0`) and is not yet published on the Visual Studio Marketplace.

---

## Features

- **Routes Explorer (`rovixRoutes`)**: Tree view of static, dynamic, catch-all, grouped (`routes.group`), controller (`defineController`), and class-declared (`static readonly routes`) routes grouped by source file with click-to-navigate.
- **Features & DI Explorer (`rovixFeatures`)**: Tree view of `defineFeature(...)` definitions, branded `createToken(...)` declarations, and functional/class RovixJS components (`Service`, `Repository`, `Controller`, `Middleware`, `Guard`, `Validator`).
- **Project Health (`rovixDiagnostics`)**: Integrates `rovix inspect` and `rovix doctor` diagnostics into both the sidebar view and editor problem markers with automatic secret redaction.
- **Safe CLI Code Generation (`rovix.generate`)**: Delegates file generation directly to `rovix generate ... --json` without duplicating CLI templates; resolves Explorer file selections to their parent directory and supports both **functional** and **class-based** styles.
- **Related-File & DI Navigation (`rovix.openRelatedFile`)**: Jump between sibling feature files (`.feature`, `.route`, `.controller`, `.service`, `.repository`, `.validator`, `.middleware`, `.guard`, `.test`, `.spec` across `.ts`, `.mts`, `.js`, `.mjs`) and go-to-definition for `createToken` and DI components.
- **Framework-Aware Completions & Snippets**: Context-aware `RouteContext`, `defineController`, `defineFeature`, and DI token completions (including mid-identifier completion while typing) plus TypeScript/JavaScript snippets (`rovix-app`, `rovix-feature`, `rovix-route-fn`, `rovix-route-class`, `rovix-token`, `rovix-service-di`, `rovix-provider`, `rovix-middleware`).

---

## Supported RovixJS & Editor Versions

- **Visual Studio Code:** `^1.90.0`
- **Node.js:** `>= 20.18.0`
- **Supported Operating Systems:** Windows, Linux, macOS
- **RovixJS CLI Protocol:** `1.x` (`v1.0.0`, exposed by `@rovixjs/cli` / `@rovixjs-internal/cli`)

---

## Requirements

- A RovixJS project with `@rovixjs/cli` (or `@rovixjs-internal/cli` during monorepo/tarball preview) installed locally, globally on `PATH`, or configured via `rovix.cliPath`.
- No local clone of the `rovixjs` framework repository is required.

---

## Security & Workspace Trust Model

This extension strictly enforces VS Code Workspace Trust (`capabilities.untrustedWorkspaces.supported = "limited"`):

1. **Zero Silent Code Execution:** The extension never imports, `eval`s, or executes your application source code (`src/**`). Workspace discovery runs via `rovix inspect --json`, which performs static source scanning with bounded file limits (`rovix.maxInspectFiles`, default `500`, max `5000`).
2. **Restricted Mode (Untrusted Workspaces):** In untrusted workspaces, all CLI subprocess invocations (`rovix inspect`, `rovix doctor`, `rovix generate`) are blocked with a clear notice; static snippets remain available.
3. **Non-RovixJS Workspace Detection:** On silent startup, `package.json` is checked statically for `@rovixjs/*` or `@rovixjs-internal/*` dependencies before invoking the CLI so unrelated Node.js projects do not produce false compatibility errors.
4. **Secret Redaction:** Diagnostic messages from `rovix inspect` and `rovix doctor` pass through credential/connection-string redaction before rendering.

---

## Available Commands

| Command ID                    | Title                                         | Description                                                                                                             |
| :---------------------------- | :-------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------- |
| `rovix.generate`              | **RovixJS: Generate Component**               | Generate a controller, route, service, repository, middleware, guard, validator, or feature via `rovix generate --json` |
| `rovix.doctor`                | **RovixJS: Run Project Doctor**               | Run `rovix doctor --json` and publish health diagnostics                                                                |
| `rovix.refreshWorkspace`      | **RovixJS: Refresh Routes & Features**        | Re-run static `rovix inspect --json` across the workspace                                                               |
| `rovix.checkCliCompatibility` | **RovixJS: Check CLI Protocol Compatibility** | Verify `rovix protocol --json` major version compatibility (`1.x`)                                                      |
| `rovix.openRelatedFile`       | **RovixJS: Open Related Feature File**        | Quick-pick sibling feature/route/controller/service/repository/test files                                               |

---

## Configuration Settings

- `rovix.cliPath`: Optional path to a custom `rovix` CLI executable or `bin/rovix.js` script.
- `rovix.maxInspectFiles`: Maximum number of source files scanned during static workspace inspection (`1`–`5000`, default `500`).
- `rovix.enableDiagnostics`: Enable editor diagnostics from `rovix inspect` and `rovix doctor` (default `true`).
- `rovix.enableCompletions`: Enable framework-aware RovixJS completions and DI token suggestions (default `true`).
- `rovix.preferredStyle`: Default programming style (`"functional"` or `"class"`, default `"functional"`).

---

## Functional & Class API Support

RovixJS treats functional and class-based programming as first-class peers without decorators or `reflect-metadata`:

- **Functional API:** `defineFeature({ name, providers, exports })`, `routes.get(...)`, `routes.group(...)`, `registerXRoutes(routes)`, `createXService()`, `ctx.json(...)`, `ctx.readJson()`.
- **Class API:** Zero-decorator constructor DI with `static readonly inject = [TOKEN] as const`, `defineController({ prefix, controller, routes })`, and class route declarations (`static readonly prefix`, `static readonly routes`).

---

## Installation (Local Development)

```bash
git clone https://github.com/RovixJS/rovixjs-vscode.git
cd rovixjs-vscode
npm install
npm run compile
```

To launch the Extension Development Host in VS Code:

1. Open `rovixjs-vscode` in VS Code.
2. Press `F5` (uses `.vscode/launch.json` and runs `npm: compile` first).
3. In the Extension Development Host window, open any RovixJS project folder and trust the workspace.

---

## Build, Lint, Typecheck & Test

```bash
npm run format:check
npm run lint
npm run typecheck
npm run compile
npm test
npm run package
```

- `npm run compile` runs `tsc -p tsconfig.json` (type declarations + ESM test target) and `node esbuild.config.mjs` (bundles `dist/extension.cjs` for the VS Code Extension Host).
- `npm test` runs the Vitest suite (`tests/*.test.ts`), covering Workspace Trust, CLI protocol `v1.0.0` subprocess integration, completions, navigation, secret redaction, security boundaries, strict TypeScript snippet compilation, and `dist/extension.cjs` bundle loading.
- `npm run package` builds the distributable `.vsix` archive via `@vscode/vsce` (`npx vsce ls` verifies packaged runtime files).

---

## Troubleshooting

- **"Failed to query rovix CLI protocol handshake":** Ensure `@rovixjs/cli` (or `@rovixjs-internal/cli`) is installed in your workspace or an ancestor `node_modules` directory, or set `rovix.cliPath` to your `rovix.js` entrypoint in VS Code settings.
- **CLI disabled in Restricted Mode:** Grant Workspace Trust in VS Code (`Workspace Trust: Manage`) to enable `rovix inspect`, `rovix doctor`, and `rovix.generate`.
- **Large monorepos:** Adjust `rovix.maxInspectFiles` if `ROVIX_INSPECT_TRUNCATED` appears in Project Health.

---

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md) for development setup and pull request checks.
