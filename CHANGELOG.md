# Changelog

All notable changes to `rovixjs-vscode` will be documented in this file.

## [0.1.0] - 2026-11-29

### Added

- Extracted standalone VS Code extension from the RovixJS framework monorepo into `RovixJS/rovixjs-vscode`.
- Self-contained CLI JSON Protocol `v1.0.0` client and types (`src/cli-protocol.ts`, `src/protocol.ts`) with zero runtime npm dependencies.
- Routes Explorer (`rovixRoutes`), Features & DI Explorer (`rovixFeatures`), and Project Health (`rovixDiagnostics`) tree views.
- Workspace Trust enforcement, non-RovixJS workspace detection, and ancestor `node_modules` CLI resolution across Windows, Linux, and macOS.
- Safe CLI code generation (`rovix.generate`), sibling feature navigation (`rovix.openRelatedFile` across `.ts`/`.mts`/`.js`/`.mjs`), DI token go-to-definition, mid-identifier completions, and strict TypeScript snippets.
- `esbuild` CommonJS Extension Host bundle (`dist/extension.cjs`), `.vscode/launch.json`, GitHub Actions CI, and standalone Vitest test suite.
- `@vscode/vsce` VSIX packaging (`npm run package`), Marketplace icon (`assets/icon.png`), snippet tabstop `SnippetString` expansion, path-traversal guards, Windows batch argument safety, and secret redaction across diagnostics tree and CLI error paths.
