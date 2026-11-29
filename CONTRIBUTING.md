# Contributing to RovixJS VS Code

Thank you for contributing to the official Visual Studio Code extension for [RovixJS](https://github.com/RovixJS/rovixjs).

## Prerequisites

- Node.js `>= 20.18.0`
- npm (matching `package-lock.json`)
- Visual Studio Code `^1.90.0` (for Extension Development Host manual verification)

## Setup & Validation

```bash
npm install
npm run format:check
npm run lint
npm run typecheck
npm run compile
npm test
```

## Architecture Guidelines

- Communicate with RovixJS projects exclusively via the versioned CLI JSON protocol (`rovix protocol --json`, `rovix inspect --json`, `rovix doctor --json`, `rovix generate --json`).
- Never silently import or execute untrusted workspace code (`src/**`).
- Keep `src/` strictly typed under `tsconfig.json` (`strict: true`, `erasableSyntaxOnly: true`, `exactOptionalPropertyTypes: true`, `noUncheckedIndexedAccess: true`).
- Preserve functional and class-based RovixJS parity without introducing decorators or `reflect-metadata`.
