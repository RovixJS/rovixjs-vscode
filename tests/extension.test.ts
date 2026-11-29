import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import {
  activate,
  applyWorkspaceDiagnostics,
  assertTrustedWorkspace,
  buildRouteTreeGroups,
  checkProtocolCompatibility,
  deactivate,
  detectRovixWorkspace,
  evaluateWorkspaceTrust,
  extractFeatureStem,
  findRelatedFiles,
  resolveCliExecutable,
  RovixCliClient,
  RovixCompletionProvider,
  RovixDiagnosticsTreeProvider,
  RovixFeaturesTreeProvider,
  RovixRoutesTreeProvider,
  RovixTokenDefinitionProvider,
  UNTRUSTED_WORKSPACE_MESSAGE,
  waitForPendingRefresh,
  type CliRunnerFn,
  type VsCodeCompletionItem,
  type VsCodeCompletionProvider,
  type VsCodeDefinitionProvider,
  type VsCodeDiagnostic,
  type VsCodeDisposable,
  type VsCodeExtensionContext,
  type VsCodeHost,
  type VsCodeQuickPickItem,
  type VsCodeTextDocument,
  type VsCodeTreeDataProvider,
  type VsCodeUri,
} from "../src/index.js";

const currentDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(currentDir, "..");

/**
 * Writes a self-contained standalone fixture CLI implementing RovixJS CLI JSON Protocol v1.0.0
 * so the extension subprocess client (execFile, JSON parsing, inspect, doctor, generate) is
 * exercised end-to-end without requiring the framework monorepo on disk.
 */
async function createFixtureCliScript(dir: string): Promise<string> {
  const cliPath = join(dir, "mock-rovix-cli.mjs");
  const script = `
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const args = process.argv.slice(2);
const command = args[0];

function getArg(flag) {
  const idx = args.indexOf(flag);
  if (idx !== -1 && args[idx + 1]) return args[idx + 1];
  const eq = args.find((a) => a.startsWith(flag + "="));
  return eq ? eq.slice(flag.length + 1) : undefined;
}

if (command === "protocol") {
  console.log(JSON.stringify({
    capabilities: {
      doctorJson: true,
      generateDryRun: true,
      generateJson: true,
      staticInspect: true,
      workspaceTrustSafe: true
    },
    cliVersion: "0.0.0",
    command: "protocol",
    commands: ["generate", "doctor", "inspect", "protocol", "help", "version"],
    generators: ["controller", "route", "service", "repository", "middleware", "guard", "validator", "feature"],
    protocolVersion: "1.0.0",
    styles: ["functional", "class"],
    supportedProtocolVersions: ["1.0.0"]
  }));
  process.exit(0);
}

if (command === "inspect") {
  const cwd = getArg("--cwd") || process.cwd();
  const srcDir = join(cwd, "src");
  const files = [];
  const walk = (d) => {
    try {
      for (const entry of readdirSync(d, { withFileTypes: true })) {
        const full = join(d, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\\.(ts|mts|js|mjs)$/.test(entry.name)) files.push(full);
      }
    } catch {}
  };
  walk(srcDir);

  const routes = [];
  const features = [];
  const tokens = [];
  const components = [];
  const diagnostics = [];

  for (const filePath of files) {
    const rel = relative(cwd, filePath).replace(/\\\\/g, "/");
    const content = readFileSync(filePath, "utf8");
    const lines = content.split(/\\r?\\n/);
    lines.forEach((lineText, idx) => {
      const lineNum = idx + 1;
      const tok = /export\\s+const\\s+([A-Za-z0-9_]+)\\s*=\\s*createToken(?:<[^>]*>)?\\(["']([^"']+)["']\\)/.exec(lineText);
      if (tok) tokens.push({ file: rel, line: lineNum, tokenName: tok[2], variableName: tok[1] });

      const feat = /export\\s+const\\s+([A-Za-z0-9_]+)\\s*=\\s*defineFeature\\(\\s*\\{\\s*name:\\s*["']([^"']+)["']/.exec(lineText);
      if (feat) features.push({ dependencies: [], exports: [], file: rel, global: false, line: lineNum, name: feat[2], variableName: feat[1] });

      const rt = /routes\\.(get|post|put|patch|delete)\\(["']([^"']+)["']/.exec(lineText);
      if (rt) {
        const method = rt[1].toUpperCase();
        const routePath = rt[2];
        if (!routePath.startsWith("/")) {
          diagnostics.push({
            code: "ROVIX_ROUTE_PATH_LEADING_SLASH",
            column: 1,
            file: rel,
            line: lineNum,
            message: \`Route "\${method} \${routePath}" should start with "/".\`,
            severity: "warn"
          });
        }
        routes.push({
          column: 1,
          file: rel,
          fullPath: routePath.startsWith("/") ? routePath : "/" + routePath,
          line: lineNum,
          method,
          path: routePath,
          sourceKind: "router"
        });
      }

      const cls = /export\\s+class\\s+([A-Za-z0-9_]+Service)/.exec(lineText);
      if (cls) {
        components.push({
          file: rel,
          injectTokens: [],
          kind: "service",
          line: lineNum,
          name: cls[1],
          style: "class"
        });
      }
    });
  }

  console.log(JSON.stringify({
    cliVersion: "0.0.0",
    command: "inspect",
    components,
    diagnostics,
    elapsedMs: 1,
    features,
    hasTypeScript: true,
    packageScope: "@rovixjs",
    projectRoot: cwd,
    protocolVersion: "1.0.0",
    routes,
    rovixPackages: ["@rovixjs/core", "@rovixjs/node", "@rovixjs/router"],
    scannedFiles: files.length,
    skippedFiles: 0,
    tokens,
    truncated: false
  }));
  process.exit(0);
}

if (command === "doctor") {
  const cwd = getArg("--cwd") || process.cwd();
  console.log(JSON.stringify({
    cliVersion: "0.0.0",
    command: "doctor",
    diagnostics: [
      { category: "project", message: "Project root verified.", status: "pass", title: "Project Root Detection" }
    ],
    errorCount: 0,
    infoCount: 0,
    isHealthy: true,
    passCount: 1,
    projectRoot: cwd,
    protocolVersion: "1.0.0",
    warnCount: 0
  }));
  process.exit(0);
}

if (command === "generate") {
  const type = args[1];
  const name = args[2];
  const cwd = getArg("--cwd") || process.cwd();
  const dir = getArg("--directory") || join(cwd, "src", "features", name);
  const style = getArg("--style") || "functional";
  mkdirSync(dir, { recursive: true });
  const ext = type === "service" ? "service.ts" : type === "route" ? "route.ts" : type + ".ts";
  const outAbs = join(dir, name + "." + ext);
  const content =
    style === "class"
      ? \`export class \${name}Service { static readonly inject = [] as const; }\n\`
      : \`export function register\${name}Routes(routes) { routes.get("/api/\${name}", () => ({ statusCode: 200 })); }\n\`;
  writeFileSync(outAbs, content, "utf8");
  const relOut = relative(cwd, outAbs).replace(/\\\\/g, "/");
  console.log(JSON.stringify({
    cliVersion: "0.0.0",
    command: "generate",
    dryRun: false,
    files: [{ content, path: relOut }],
    name,
    protocolVersion: "1.0.0",
    skippedFiles: [],
    style,
    success: true,
    type,
    writtenFiles: [relOut]
  }));
  process.exit(0);
}

process.exit(1);
`;
  await writeFile(cliPath, script, "utf8");
  return cliPath;
}

function createMockHost(options: {
  readonly activeFile?: string;
  readonly cliPath?: string;
  readonly isTrusted: boolean;
  readonly quickPickResponses?: readonly (string | undefined)[];
  readonly inputBoxResponse?: string | undefined;
  readonly workspaceRoot: string;
}): {
  commands: Map<string, (...args: readonly unknown[]) => unknown>;
  completionProviders: VsCodeCompletionProvider[];
  definitionProviders: VsCodeDefinitionProvider[];
  diagnostics: Map<string, readonly VsCodeDiagnostic[]>;
  errorMessages: string[];
  grantTrust: () => void;
  host: VsCodeHost;
  infoMessages: string[];
  openedFiles: string[];
  treeProviders: Map<string, VsCodeTreeDataProvider<unknown>>;
  triggerWatchChange: (path: string) => void;
  warningMessages: string[];
} {
  const commands = new Map<string, (...args: readonly unknown[]) => unknown>();
  const completionProviders: VsCodeCompletionProvider[] = [];
  const definitionProviders: VsCodeDefinitionProvider[] = [];
  const diagnostics = new Map<string, readonly VsCodeDiagnostic[]>();
  const treeProviders = new Map<string, VsCodeTreeDataProvider<unknown>>();
  const infoMessages: string[] = [];
  const warningMessages: string[] = [];
  const errorMessages: string[] = [];
  const openedFiles: string[] = [];
  const trustListeners: (() => void)[] = [];
  const watchChangeListeners: ((uri: VsCodeUri) => void)[] = [];
  const quickPickQueue = [...(options.quickPickResponses ?? [])];
  let trusted = options.isTrusted;

  const uriFile = (fsPath: string): VsCodeUri => ({
    fsPath,
    scheme: "file",
    toString: () => `file://${fsPath}`,
  });

  const noopDisposable: VsCodeDisposable = {
    dispose: () => undefined,
  };

  const host: VsCodeHost = {
    commands: {
      async executeCommand<T = unknown>(command: string, ...args: readonly unknown[]): Promise<T> {
        const fn = commands.get(command);
        if (fn === undefined) {
          throw new Error(`Command not registered: ${command}`);
        }
        return (await fn(...args)) as T;
      },
      registerCommand(command, callback) {
        commands.set(command, callback);
        return noopDisposable;
      },
    },
    createTreeItem(label, collapsibleState) {
      return { collapsibleState, label };
    },
    languages: {
      createDiagnosticCollection() {
        return {
          clear() {
            diagnostics.clear();
          },
          delete(uri) {
            diagnostics.delete(uri.fsPath);
          },
          dispose: () => undefined,
          set(uri, items) {
            diagnostics.set(uri.fsPath, items);
          },
        };
      },
      registerCompletionItemProvider(_selector, provider) {
        completionProviders.push(provider);
        return noopDisposable;
      },
      registerDefinitionProvider(_selector, provider) {
        definitionProviders.push(provider);
        return noopDisposable;
      },
    },
    uriFile,
    window: {
      activeTextEditor:
        options.activeFile !== undefined
          ? {
              document: {
                getText: () => "",
                languageId: "typescript",
                lineAt: () => ({ text: "" }),
                uri: uriFile(options.activeFile),
              },
            }
          : undefined,
      createOutputChannel() {
        return {
          appendLine: () => undefined,
          dispose: () => undefined,
          show: () => undefined,
        };
      },
      registerTreeDataProvider(viewId, provider) {
        treeProviders.set(viewId, provider);
        return noopDisposable;
      },
      showErrorMessage(message) {
        errorMessages.push(message);
        return Promise.resolve(undefined);
      },
      showInformationMessage(message) {
        infoMessages.push(message);
        return Promise.resolve(undefined);
      },
      showInputBox() {
        return Promise.resolve(options.inputBoxResponse);
      },
      showQuickPick<T extends VsCodeQuickPickItem>(items: readonly T[]) {
        const wanted = quickPickQueue.shift();
        if (wanted === undefined) {
          return Promise.resolve(items[0]);
        }
        return Promise.resolve(
          items.find((item) => item.label === wanted || item.value === wanted),
        );
      },
      showTextDocument(uri) {
        openedFiles.push(uri.fsPath);
        return Promise.resolve(undefined);
      },
      showWarningMessage(message) {
        warningMessages.push(message);
        return Promise.resolve(undefined);
      },
    },
    workspace: {
      createFileSystemWatcher() {
        return {
          dispose: () => undefined,
          onDidChange(listener) {
            watchChangeListeners.push(listener);
            return noopDisposable;
          },
          onDidCreate: () => noopDisposable,
          onDidDelete: () => noopDisposable,
        };
      },
      getConfiguration() {
        return {
          get<T>(key: string, defaultValue: T): T {
            if (key === "cliPath" && options.cliPath !== undefined) {
              return options.cliPath as T;
            }
            return defaultValue;
          },
        };
      },
      get isTrusted() {
        return trusted;
      },
      onDidGrantWorkspaceTrust(listener) {
        trustListeners.push(listener);
        return noopDisposable;
      },
      workspaceFolders: [{ name: "test", uri: uriFile(options.workspaceRoot) }],
    },
  };

  return {
    commands,
    completionProviders,
    definitionProviders,
    diagnostics,
    errorMessages,
    grantTrust: () => {
      trusted = true;
      for (const listener of trustListeners) {
        listener();
      }
    },
    host,
    infoMessages,
    openedFiles,
    treeProviders,
    triggerWatchChange: (filePath: string) => {
      for (const listener of watchChangeListeners) {
        listener(uriFile(filePath));
      }
    },
    warningMessages,
  };
}

describe("RovixJS Standalone VS Code Extension", () => {
  it("enforces workspace trust and blocks CLI execution in untrusted workspaces", () => {
    const untrusted = evaluateWorkspaceTrust(false);
    expect(untrusted.allowed).toBe(false);
    expect(untrusted.reason).toBe(UNTRUSTED_WORKSPACE_MESSAGE);
    expect(() => {
      assertTrustedWorkspace(false);
    }).toThrow(UNTRUSTED_WORKSPACE_MESSAGE);

    const trusted = evaluateWorkspaceTrust(true);
    expect(trusted.allowed).toBe(true);
    expect(() => {
      assertTrustedWorkspace(true);
    }).not.toThrow();
  });

  it("diagnoses compatible and incompatible CLI protocol versions", () => {
    const ok = checkProtocolCompatibility({
      capabilities: {
        doctorJson: true,
        generateDryRun: true,
        generateJson: true,
        staticInspect: true,
        workspaceTrustSafe: true,
      },
      cliVersion: "0.0.0",
      command: "protocol",
      commands: ["generate", "doctor", "inspect", "protocol", "help", "version"],
      generators: [
        "controller",
        "route",
        "service",
        "repository",
        "middleware",
        "guard",
        "validator",
        "feature",
      ],
      protocolVersion: "1.0.0",
      styles: ["functional", "class"],
      supportedProtocolVersions: ["1.0.0"],
    });
    expect(ok.compatible).toBe(true);

    const incompatible = checkProtocolCompatibility({
      capabilities: {
        doctorJson: true,
        generateDryRun: true,
        generateJson: true,
        staticInspect: true,
        workspaceTrustSafe: true,
      },
      cliVersion: "2.0.0",
      command: "protocol",
      commands: ["generate", "doctor", "inspect", "protocol", "help", "version"],
      generators: ["service"],
      protocolVersion: "2.0.0",
      styles: ["functional", "class"],
      supportedProtocolVersions: ["2.0.0"],
    });
    expect(incompatible.compatible).toBe(false);
    expect(incompatible.message).toContain("Incompatible CLI protocol version");
    expect(incompatible.remediation).toBeDefined();

    const invalid = checkProtocolCompatibility({
      capabilities: {
        doctorJson: true,
        generateDryRun: true,
        generateJson: true,
        staticInspect: true,
        workspaceTrustSafe: true,
      },
      cliVersion: "0.0.0",
      command: "protocol",
      commands: ["protocol"],
      generators: ["service"],
      protocolVersion: "invalid",
      styles: ["functional"],
      supportedProtocolVersions: [],
    });
    expect(invalid.compatible).toBe(false);
  });

  it("handles malformed CLI output gracefully via RovixCliClient", async () => {
    const brokenRunner: CliRunnerFn = () =>
      Promise.resolve({
        exitCode: 1,
        stderr: "command not found",
        stdout: "not-json",
      });
    const client = new RovixCliClient({
      runner: brokenRunner,
      workspaceRoot: process.cwd(),
    });
    const compat = await client.checkCompatibility();
    expect(compat.compatible).toBe(false);
    expect(compat.message).toContain("command not found");
  });

  it("activates in untrusted mode without invoking CLI and refreshes when trust is granted", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-ext-trust-"));
    try {
      const cliBinPath = await createFixtureCliScript(tempDir);
      await writeFile(
        join(tempDir, "package.json"),
        JSON.stringify({
          dependencies: {
            "@rovixjs/core": "^0.0.0",
            "@rovixjs/node": "^0.0.0",
            "@rovixjs/router": "^0.0.0",
          },
          name: "ext-trust-app",
          type: "module",
        }),
        "utf8",
      );
      await mkdir(join(tempDir, "src", "features", "orders"), { recursive: true });
      await writeFile(
        join(tempDir, "src", "features", "orders", "orders.feature.ts"),
        `import { createToken, defineFeature } from "@rovixjs/core";
export const ORDERS_TOKEN = createToken("OrdersService");
export const ordersFeature = defineFeature({ name: "orders" });
export function registerOrdersRoutes(routes: any) {
  routes.get("/api/orders", () => ({ statusCode: 200 }));
}
`,
        "utf8",
      );

      const mock = createMockHost({
        cliPath: cliBinPath,
        isTrusted: false,
        workspaceRoot: tempDir,
      });
      const context: VsCodeExtensionContext = { subscriptions: [] };

      const state = await activate(context, mock.host);
      expect(state.lastInspectReport).toBeUndefined();
      const diagEntries = state.diagnosticsTree.getChildren();
      expect(diagEntries).toHaveLength(1);
      expect(diagEntries[0]?.source).toBe("trust");

      await mock.host.commands.executeCommand("rovix.refreshWorkspace");
      expect(mock.warningMessages).toContain(UNTRUSTED_WORKSPACE_MESSAGE);

      mock.grantTrust();
      await waitForPendingRefresh();

      expect(state.lastCompatibility?.compatible).toBe(true);
      expect(state.lastInspectReport?.routes).toHaveLength(1);
      expect(state.routesTree.getChildren()).toHaveLength(1);
      expect(state.featuresTree.getChildren().length).toBeGreaterThanOrEqual(2);
    } finally {
      deactivate();
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("supports end-to-end CLI generation, related-file navigation, completions, and definitions", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-ext-e2e-"));
    try {
      const cliBinPath = await createFixtureCliScript(tempDir);
      await writeFile(
        join(tempDir, "package.json"),
        JSON.stringify({
          dependencies: {
            "@rovixjs/core": "^0.0.0",
            "@rovixjs/node": "^0.0.0",
            "@rovixjs/router": "^0.0.0",
          },
          name: "ext-e2e-app",
          type: "module",
        }),
        "utf8",
      );
      await mkdir(join(tempDir, "src", "features", "users"), { recursive: true });
      const featureFile = join(tempDir, "src", "features", "users", "users.feature.ts");
      const serviceFile = join(tempDir, "src", "features", "users", "users.service.ts");
      await writeFile(
        featureFile,
        `import { createToken, defineFeature } from "@rovixjs/core";
export const USER_REPO_TOKEN = createToken("UserRepo");
export const usersFeature = defineFeature({ name: "users", exports: [USER_REPO_TOKEN] });
export function registerUsersRoutes(routes: any) {
  routes.get("/api/users", () => ({ statusCode: 200 }));
  routes.post("no-slash", () => ({ statusCode: 201 }));
}
`,
        "utf8",
      );
      await writeFile(
        serviceFile,
        `import { USER_REPO_TOKEN } from "./users.feature.js";
export class UsersService {
  static readonly inject = [USER_REPO_TOKEN] as const;
}
`,
        "utf8",
      );

      const mock = createMockHost({
        activeFile: featureFile,
        cliPath: cliBinPath,
        inputBoxResponse: "payments",
        isTrusted: true,
        quickPickResponses: ["service", "class", "users.service.ts"],
        workspaceRoot: tempDir,
      });
      const context: VsCodeExtensionContext = { subscriptions: [] };

      const state = await activate(context, mock.host);
      expect(state.lastInspectReport?.routes).toHaveLength(2);
      expect(mock.diagnostics.size).toBeGreaterThan(0);

      await mock.host.commands.executeCommand("rovix.checkCliCompatibility");
      expect(mock.infoMessages.some((m) => m.includes("compatible"))).toBe(true);

      await mock.host.commands.executeCommand("rovix.doctor");
      expect(mock.infoMessages.some((m) => m.includes("Doctor scan completed"))).toBe(true);

      await mock.host.commands.executeCommand("rovix.generate");
      expect(mock.infoMessages.some((m) => m.includes('Generated service "payments"'))).toBe(true);
      expect(
        mock.openedFiles.some((p) =>
          p.endsWith(join("src", "features", "payments", "payments.service.ts")),
        ),
      ).toBe(true);

      expect(extractFeatureStem(featureFile)).toBe("users");
      const related = await findRelatedFiles(featureFile);
      expect(related.map((r) => r.label)).toContain("users.service.ts");
      await mock.host.commands.executeCommand("rovix.openRelatedFile");
      expect(mock.openedFiles).toContain(serviceFile);

      const defProvider = mock.definitionProviders[0];
      expect(defProvider).toBeDefined();
      const serviceDoc: VsCodeTextDocument = {
        getText: () => "USER_REPO_TOKEN",
        languageId: "typescript",
        lineAt: () => ({ text: "  static readonly inject = [USER_REPO_TOKEN] as const;" }),
        uri: mock.host.uriFile(serviceFile),
      };
      const location = await defProvider?.provideDefinition(serviceDoc, {
        character: 30,
        line: 0,
      });
      expect(location?.uri.fsPath).toBe(featureFile);
      expect(location?.range.start.line).toBe(1);

      const compProvider = mock.completionProviders[0];
      expect(compProvider).toBeDefined();
      const ctxDoc: VsCodeTextDocument = {
        getText: () => "",
        languageId: "typescript",
        lineAt: () => ({ text: "  return ctx." }),
        uri: mock.host.uriFile(featureFile),
      };
      const ctxItems = (await compProvider?.provideCompletionItems(ctxDoc, {
        character: 13,
        line: 0,
      })) as readonly VsCodeCompletionItem[];
      expect(ctxItems.some((item) => item.label === "json")).toBe(true);
      expect(ctxItems.some((item) => item.label === "readJson")).toBe(true);

      const injectDoc: VsCodeTextDocument = {
        getText: () => "",
        languageId: "typescript",
        lineAt: () => ({ text: "  static readonly inject = [" }),
        uri: mock.host.uriFile(serviceFile),
      };
      const tokenItems = (await compProvider?.provideCompletionItems(injectDoc, {
        character: 28,
        line: 0,
      })) as readonly VsCodeCompletionItem[];
      expect(tokenItems.some((item) => item.label === "USER_REPO_TOKEN")).toBe(true);
    } finally {
      deactivate();
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("builds deterministic route tree groups and redacts secrets in diagnostics", () => {
    const groups = buildRouteTreeGroups([
      {
        column: 3,
        file: "src/b.ts",
        fullPath: "/b",
        line: 10,
        method: "GET",
        path: "/b",
        sourceKind: "router",
      },
      {
        column: 3,
        file: "src/a.ts",
        fullPath: "/a2",
        line: 20,
        method: "POST",
        path: "/a2",
        sourceKind: "router",
      },
      {
        column: 3,
        file: "src/a.ts",
        fullPath: "/a1",
        line: 5,
        method: "GET",
        path: "/a1",
        sourceKind: "router",
      },
    ]);

    expect(groups).toHaveLength(2);
    expect(groups[0]?.kind === "group" && groups[0].file).toBe("src/a.ts");
    expect(groups[0]?.kind === "group" && groups[0].routes.map((r) => r.fullPath)).toEqual([
      "/a1",
      "/a2",
    ]);

    const mock = createMockHost({ isTrusted: true, workspaceRoot: "/tmp/app" });
    const collection = mock.host.languages.createDiagnosticCollection("rovixjs");
    const count = applyWorkspaceDiagnostics(mock.host, collection, "/tmp/app", {
      inspectReport: {
        cliVersion: "0.0.0",
        command: "inspect",
        components: [],
        diagnostics: [
          {
            code: "ROVIX_TEST",
            column: 1,
            file: "src/app.ts",
            line: 2,
            message: "Leak postgresql://user:secretpass@localhost:5432/db",
            severity: "warn",
          },
        ],
        elapsedMs: 1,
        features: [],
        hasTypeScript: true,
        packageScope: "@rovixjs",
        projectRoot: "/tmp/app",
        protocolVersion: "1.0.0",
        routes: [],
        rovixPackages: [],
        scannedFiles: 1,
        skippedFiles: 0,
        tokens: [],
        truncated: false,
      },
    });

    expect(count).toBe(1);
    const diags = [...mock.diagnostics.values()][0] ?? [];
    expect(diags[0]?.message).not.toContain("secretpass");
    expect(diags[0]?.message).toContain("postgresql://user:***@");

    const routesTree = new RovixRoutesTreeProvider(mock.host);
    const featuresTree = new RovixFeaturesTreeProvider(mock.host);
    const diagTree = new RovixDiagnosticsTreeProvider(mock.host);
    const compProvider = new RovixCompletionProvider();
    const defProvider = new RovixTokenDefinitionProvider(mock.host);
    expect(routesTree.getChildren()).toEqual([]);
    expect(featuresTree.getChildren()).toEqual([]);
    expect(diagTree.getChildren()).toEqual([]);
    expect(compProvider).toBeDefined();
    expect(defProvider).toBeDefined();
  });

  it("resolves ancestor node_modules CLI, handles non-RovixJS workspaces, and supports .mjs navigation", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-ext-resolve-"));
    try {
      const nestedApp = join(tempDir, "apps", "api");
      const ancestorCliBin = join(tempDir, "node_modules", "@rovixjs", "cli", "bin", "rovix.js");
      await mkdir(nestedApp, { recursive: true });
      await mkdir(dirname(ancestorCliBin), { recursive: true });
      await writeFile(ancestorCliBin, "#!/usr/bin/env node\n", "utf8");

      const resolved = await resolveCliExecutable(nestedApp);
      expect(resolved.executable).toBe(process.execPath);
      expect(resolved.argsPrefix).toEqual([ancestorCliBin]);

      const nonRovixDir = join(tempDir, "plain-node-app");
      await mkdir(nonRovixDir, { recursive: true });
      await writeFile(
        join(nonRovixDir, "package.json"),
        JSON.stringify({ dependencies: {}, name: "plain-node-app" }),
        "utf8",
      );
      const detection = await detectRovixWorkspace(nonRovixDir);
      expect(detection.detected).toBe(false);

      const mock = createMockHost({ isTrusted: true, workspaceRoot: nonRovixDir });
      const state = await activate({ subscriptions: [] }, mock.host);
      expect(state.lastCompatibility).toBeUndefined();
      expect(state.diagnosticsTree.getChildren()[0]?.severity).toBe("info");
      expect(mock.errorMessages).toHaveLength(0);
      deactivate();

      const mjsDir = join(tempDir, "mjs-feature");
      await mkdir(mjsDir, { recursive: true });
      const mjsFeature = join(mjsDir, "orders.feature.mjs");
      const mjsService = join(mjsDir, "orders.service.mjs");
      await writeFile(mjsFeature, "export const ordersFeature = {};\n", "utf8");
      await writeFile(mjsService, "export function createOrdersService() {}\n", "utf8");

      expect(extractFeatureStem(mjsFeature)).toBe("orders");
      const related = await findRelatedFiles(mjsFeature);
      expect(related).toHaveLength(1);
      expect(related[0]?.label).toBe("orders.service.mjs");
      expect(related[0]?.role).toBe("service");
    } finally {
      deactivate();
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("handles file targetUri in Explorer context, Escape cancel on style, and partial-typing completions", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-ext-ux-"));
    try {
      const cliBinPath = await createFixtureCliScript(tempDir);
      await writeFile(
        join(tempDir, "package.json"),
        JSON.stringify({
          dependencies: {
            "@rovixjs/core": "^0.0.0",
            "@rovixjs/node": "^0.0.0",
            "@rovixjs/router": "^0.0.0",
          },
          name: "ux-app",
          type: "module",
        }),
        "utf8",
      );
      const customFeatureDir = join(tempDir, "src", "features", "billing");
      await mkdir(customFeatureDir, { recursive: true });
      const existingFeatureFile = join(customFeatureDir, "billing.feature.ts");
      await writeFile(
        existingFeatureFile,
        `import { createToken } from "@rovixjs/core";
export const BILLING_TOKEN = createToken("Billing");
`,
        "utf8",
      );

      const mockFileTarget = createMockHost({
        cliPath: cliBinPath,
        inputBoxResponse: "invoices",
        isTrusted: true,
        quickPickResponses: ["service", "functional"],
        workspaceRoot: tempDir,
      });
      const state = await activate({ subscriptions: [] }, mockFileTarget.host);
      const generatedOk = await mockFileTarget.host.commands.executeCommand<boolean>(
        "rovix.generate",
        mockFileTarget.host.uriFile(existingFeatureFile),
      );
      expect(generatedOk).toBe(true);
      expect(mockFileTarget.openedFiles).toContain(join(customFeatureDir, "invoices.service.ts"));

      const compProvider = mockFileTarget.completionProviders[0];
      expect(compProvider).toBeDefined();
      const partialCtxDoc: VsCodeTextDocument = {
        getText: () => "",
        languageId: "typescript",
        lineAt: () => ({ text: "  const body = await ctx.re" }),
        uri: mockFileTarget.host.uriFile(existingFeatureFile),
      };
      const partialItems = (await compProvider?.provideCompletionItems(partialCtxDoc, {
        character: 27,
        line: 0,
      })) as readonly VsCodeCompletionItem[];
      expect(partialItems.some((item) => item.label === "readJson")).toBe(true);
      expect(partialItems.some((item) => item.label === "readText")).toBe(true);

      const partialInjectDoc: VsCodeTextDocument = {
        getText: () => "",
        languageId: "typescript",
        lineAt: () => ({ text: "  static readonly inject = [OTHER_TOKEN, BI" }),
        uri: mockFileTarget.host.uriFile(existingFeatureFile),
      };
      const partialTokens = (await compProvider?.provideCompletionItems(partialInjectDoc, {
        character: 43,
        line: 0,
      })) as readonly VsCodeCompletionItem[];
      expect(partialTokens.some((item) => item.label === "BILLING_TOKEN")).toBe(true);
      expect(state.lastInspectReport?.tokens).toHaveLength(1);
      deactivate();

      let pickStep = 0;
      const cancelHost = createMockHost({
        cliPath: cliBinPath,
        inputBoxResponse: "cancelled-svc",
        isTrusted: true,
        workspaceRoot: tempDir,
      });
      cancelHost.host.window.showQuickPick = <T extends VsCodeQuickPickItem>(
        items: readonly T[],
      ): Promise<T | undefined> => {
        pickStep++;
        if (pickStep === 1) {
          return Promise.resolve(items.find((i) => i.value === "service"));
        }
        return Promise.resolve(undefined);
      };
      await activate({ subscriptions: [] }, cancelHost.host);
      const cancelled = await cancelHost.host.commands.executeCommand<boolean>("rovix.generate");
      expect(cancelled).toBe(false);
      expect(cancelHost.openedFiles).toHaveLength(0);
    } finally {
      deactivate();
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("compiles all VS Code snippets under strict TypeScript against RovixJS contracts", async () => {
    const raw = await readFile(join(repoRoot, "snippets", "rovixjs.code-snippets"), "utf8");
    const snippets = JSON.parse(raw) as Record<string, { readonly body: readonly string[] }>;

    const resolveSnippetBody = (lines: readonly string[]): string => {
      let text = lines.join("\n");
      text = text.replace(/\$\{\d+\|([^,|]+)(?:,[^|}]*)?\|\}/g, "$1");
      text = text.replace(/\$\{\d+:([^}]+)\}/g, "$1");
      text = text.replace(/\$\{\d+\}/g, "");
      text = text.replace(/\$\d+/g, "");
      return text;
    };

    const tempDir = await mkdtemp(join(tmpdir(), "rovix-snippets-tsc-"));
    try {
      const ambientDeclarations = `
declare module "@rovixjs/core" {
  export interface ProviderToken<T = unknown> { readonly __type?: T; }
  export interface ProviderDefinition { readonly provide: ProviderToken; }
  export interface FeatureDefinition { readonly name: string; readonly providers?: readonly unknown[]; readonly exports?: readonly ProviderToken[]; }
  export function createToken<T>(name: string): ProviderToken<T>;
  export function defineFeature(def: FeatureDefinition): FeatureDefinition;
  export function defineProvider(def: {
    readonly provide: ProviderToken;
    readonly useClass: new (...args: never[]) => unknown;
    readonly inject?: readonly ProviderToken[];
    readonly scope?: "singleton" | "transient" | "request";
  }): ProviderDefinition;
}
declare module "@rovixjs/http" {
  export interface HttpResponse { readonly statusCode: number; readonly body?: string; readonly headers?: Record<string, string>; }
  export type HttpMiddleware<TContext, TResult = HttpResponse> = (context: TContext, next: () => Promise<TResult>) => Promise<TResult>;
  export function createHttpErrorHandler(options?: { readonly environment?: string }): (err: unknown) => HttpResponse;
}
declare module "@rovixjs/router" {
  import type { HttpMiddleware, HttpResponse } from "@rovixjs/http";
  export interface RouteContext<TReq = unknown> {
    readonly request: TReq;
    readonly params: Record<string, string>;
    json(data: unknown, status?: number): HttpResponse;
    text(data: string, status?: number): HttpResponse;
  }
  export interface RouteRegistry<TReq = unknown> {
    use(mw: HttpMiddleware<RouteContext<TReq>>): void;
    get(path: string, handler: (ctx: RouteContext<TReq>) => Promise<HttpResponse> | HttpResponse): void;
    post(path: string, handler: (ctx: RouteContext<TReq>) => Promise<HttpResponse> | HttpResponse): void;
    put(path: string, handler: (ctx: RouteContext<TReq>) => Promise<HttpResponse> | HttpResponse): void;
    patch(path: string, handler: (ctx: RouteContext<TReq>) => Promise<HttpResponse> | HttpResponse): void;
    delete(path: string, handler: (ctx: RouteContext<TReq>) => Promise<HttpResponse> | HttpResponse): void;
  }
}
declare module "@rovixjs/node" {
  import type { HttpResponse } from "@rovixjs/http";
  import type { RouteRegistry } from "@rovixjs/router";
  export interface NodeHttpRequest { readonly url?: string; readonly method?: string; }
  export function createNodeHttpApplication(options: {
    readonly bodyParser?: boolean;
    readonly http?: { readonly handleRequestError?: (err: unknown) => HttpResponse; readonly host?: string; readonly port?: number };
    readonly routes?: (routes: RouteRegistry<NodeHttpRequest>) => void;
  }): { initialize(): Promise<void>; shutdown(): Promise<void> };
}
declare module "@rovixjs/security" {
  import type { HttpMiddleware } from "@rovixjs/http";
  export function securityPreset<TContext = unknown>(): HttpMiddleware<TContext>;
}
`;
      const dtsPath = join(tempDir, "rovixjs-ambient.d.ts");
      await writeFile(dtsPath, ambientDeclarations, "utf8");

      const snippetEntries = Object.entries(snippets);
      const filePaths: string[] = [dtsPath];

      const prelude = `
import { createToken, defineFeature, defineProvider } from "@rovixjs/core";
import type { RouteRegistry } from "@rovixjs/router";
import type { NodeHttpRequest } from "@rovixjs/node";
interface ServiceType { readonly ok: boolean; }
interface DependencyType { readonly id: string; }
const TOKEN = createToken<ServiceType>("Token");
const DEPENDENCY_TOKEN = createToken<DependencyType>("Dep");
class Implementation implements ServiceType { readonly ok = true; }
declare const routes: RouteRegistry<NodeHttpRequest>;
`;

      for (const [i, [title, def]] of snippetEntries.entries()) {
        let code = resolveSnippetBody(def.body);
        if (title === "RovixJS Functional Route") {
          code = `${prelude}\n${code}`;
        } else if (title === "RovixJS DI Token") {
          code = `interface ServiceType { readonly ok: boolean; }\n${code}`;
        } else if (title === "RovixJS Service with Constructor DI") {
          code = `import { createToken } from "@rovixjs/core";\ninterface DependencyType { readonly id: string; }\nconst DEPENDENCY_TOKEN = createToken<DependencyType>("Dep");\n${code}`;
        } else if (title === "RovixJS Provider") {
          code = `${prelude}\nexport const exampleProvider = ${code};`;
        }

        const filePath = join(tempDir, `snippet-${String(i)}.ts`);
        await writeFile(filePath, code, "utf8");
        filePaths.push(filePath);
      }

      const program = ts.createProgram(filePaths, {
        erasableSyntaxOnly: true,
        exactOptionalPropertyTypes: true,
        module: ts.ModuleKind.NodeNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
        noEmit: true,
        noImplicitAny: true,
        noUncheckedIndexedAccess: true,
        skipLibCheck: true,
        strict: true,
        target: ts.ScriptTarget.ES2022,
        typeRoots: [join(repoRoot, "node_modules", "@types")],
        types: ["node"],
      });
      const diags = ts.getPreEmitDiagnostics(program);
      const formatted = diags.map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
      expect(formatted).toEqual([]);
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  }, 30_000);

  it("loads the compiled CommonJS extension bundle (dist/extension.cjs) cleanly", () => {
    const require = createRequire(import.meta.url);
    const bundlePath = join(repoRoot, "dist", "extension.cjs");
    const bundled = require(bundlePath) as {
      activate?: unknown;
      deactivate?: unknown;
    };
    expect(typeof bundled.activate).toBe("function");
    expect(typeof bundled.deactivate).toBe("function");
  });
});
