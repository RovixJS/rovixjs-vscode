import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  activate,
  applyWorkspaceDiagnostics,
  checkProtocolCompatibility,
  deactivate,
  detectRovixWorkspace,
  redactInspectSecrets,
  resolveCliExecutable,
  resolveSafeWorkspacePath,
  RovixCliClient,
  RovixCompletionProvider,
  RovixDiagnosticsTreeProvider,
  RovixFeaturesTreeProvider,
  RovixRoutesTreeProvider,
  RovixTokenDefinitionProvider,
  validateGeneratorInputName,
  type CliRunnerFn,
  type InspectReport,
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

const currentRepoRoot = process.cwd();

function createTestHost(options: {
  readonly activeFile?: string;
  readonly cliPath?: string;
  readonly enableCompletions?: boolean;
  readonly enableDiagnostics?: boolean;
  readonly inputBoxResponse?: string | undefined;
  readonly isTrusted: boolean;
  readonly maxInspectFiles?: number;
  readonly quickPickResponses?: readonly (string | undefined)[];
  readonly workspaceFolders?: readonly string[];
  readonly workspaceRoot?: string;
}): {
  commands: Map<string, (...args: readonly unknown[]) => unknown>;
  completionProviders: VsCodeCompletionProvider[];
  definitionProviders: VsCodeDefinitionProvider[];
  diagnostics: Map<string, readonly VsCodeDiagnostic[]>;
  errorMessages: string[];
  host: VsCodeHost;
  infoMessages: string[];
  openedFiles: string[];
  outputLines: string[];
  setCliPath: (nextPath: string | undefined) => void;
  setEnableCompletions: (enabled: boolean) => void;
  treeProviders: Map<string, VsCodeTreeDataProvider<unknown>>;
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
  const outputLines: string[] = [];
  const quickPickQueue = [...(options.quickPickResponses ?? [])];
  let currentCliPath = options.cliPath;
  let completionsEnabled = options.enableCompletions ?? true;

  const uriFile = (fsPath: string): VsCodeUri => ({
    fsPath,
    scheme: "file",
    toString: () => `file://${fsPath}`,
  });

  const noopDisposable: VsCodeDisposable = { dispose: () => undefined };
  const folderPaths =
    options.workspaceFolders ??
    (options.workspaceRoot !== undefined ? [options.workspaceRoot] : []);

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
          appendLine(line) {
            outputLines.push(line);
          },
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
        if (quickPickQueue.length === 0) {
          return Promise.resolve(items[0]);
        }
        const wanted = quickPickQueue.shift();
        if (wanted === undefined) {
          return Promise.resolve(undefined);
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
          onDidChange: () => noopDisposable,
          onDidCreate: () => noopDisposable,
          onDidDelete: () => noopDisposable,
        };
      },
      getConfiguration() {
        return {
          get<T>(key: string, defaultValue: T): T {
            if (key === "cliPath" && currentCliPath !== undefined) {
              return currentCliPath as T;
            }
            if (key === "enableCompletions") {
              return completionsEnabled as T;
            }
            if (key === "enableDiagnostics" && options.enableDiagnostics !== undefined) {
              return options.enableDiagnostics as T;
            }
            if (key === "maxInspectFiles" && options.maxInspectFiles !== undefined) {
              return options.maxInspectFiles as T;
            }
            return defaultValue;
          },
        };
      },
      isTrusted: options.isTrusted,
      onDidGrantWorkspaceTrust: () => noopDisposable,
      workspaceFolders: folderPaths.map((p, idx) => ({
        name: `ws-${String(idx)}`,
        uri: uriFile(p),
      })),
    },
  };

  return {
    commands,
    completionProviders,
    definitionProviders,
    diagnostics,
    errorMessages,
    host,
    infoMessages,
    openedFiles,
    outputLines,
    setCliPath: (nextPath) => {
      currentCliPath = nextPath;
    },
    setEnableCompletions: (enabled) => {
      completionsEnabled = enabled;
    },
    treeProviders,
    warningMessages,
  };
}

describe("Phase 13 Release Readiness, Security & Edge Cases", () => {
  it("registers all expected commands and tree views on activation", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-p13-cmds-"));
    try {
      const mock = createTestHost({ isTrusted: true, workspaceRoot: tempDir });
      const context: VsCodeExtensionContext = { subscriptions: [] };
      await activate(context, mock.host);

      expect([...mock.commands.keys()].sort()).toEqual([
        "rovix.checkCliCompatibility",
        "rovix.doctor",
        "rovix.generate",
        "rovix.navigateToLocation",
        "rovix.openRelatedFile",
        "rovix.refreshWorkspace",
      ]);
      expect([...mock.treeProviders.keys()].sort()).toEqual([
        "rovixDiagnostics",
        "rovixFeatures",
        "rovixRoutes",
      ]);
      expect(mock.completionProviders).toHaveLength(1);
      expect(mock.definitionProviders).toHaveLength(1);
    } finally {
      deactivate();
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("handles missing workspace folders and invalid package.json shapes safely", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-p13-invalid-ws-"));
    try {
      const noPkgDir = join(tempDir, "no-pkg");
      const badJsonDir = join(tempDir, "bad-json");
      const arrayJsonDir = join(tempDir, "array-json");
      const nullDepsDir = join(tempDir, "null-deps");
      await Promise.all([
        mkdir(noPkgDir, { recursive: true }),
        mkdir(badJsonDir, { recursive: true }),
        mkdir(arrayJsonDir, { recursive: true }),
        mkdir(nullDepsDir, { recursive: true }),
      ]);
      await writeFile(join(badJsonDir, "package.json"), "{ invalid json", "utf8");
      await writeFile(join(arrayJsonDir, "package.json"), "[]", "utf8");
      await writeFile(
        join(nullDepsDir, "package.json"),
        JSON.stringify({ dependencies: null, devDependencies: 123, name: "null-deps" }),
        "utf8",
      );

      expect((await detectRovixWorkspace(noPkgDir)).detected).toBe(false);
      expect((await detectRovixWorkspace(badJsonDir)).detected).toBe(false);
      expect((await detectRovixWorkspace(arrayJsonDir)).detected).toBe(false);
      expect((await detectRovixWorkspace(nullDepsDir)).detected).toBe(false);

      const emptyWsMock = createTestHost({ isTrusted: true, workspaceFolders: [] });
      const state = await activate({ subscriptions: [] }, emptyWsMock.host);
      expect(state.lastInspectReport).toBeUndefined();
      const genRes = await emptyWsMock.host.commands.executeCommand<boolean>("rovix.generate");
      expect(genRes).toBe(false);
      expect(emptyWsMock.errorMessages.some((m) => m.includes("workspace folder"))).toBe(true);
    } finally {
      deactivate();
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("validates generator names and rejects path traversal or unsafe inputs", () => {
    expect(validateGeneratorInputName("users")).toBeUndefined();
    expect(validateGeneratorInputName("order-items_v2")).toBeUndefined();
    expect(validateGeneratorInputName("")).toBeDefined();
    expect(validateGeneratorInputName("   ")).toBeDefined();
    expect(validateGeneratorInputName("../escape")).toBeDefined();
    expect(validateGeneratorInputName("sub/dir")).toBeDefined();
    expect(validateGeneratorInputName("sub\\dir")).toBeDefined();
    expect(validateGeneratorInputName("nul")).toBeDefined();
    expect(validateGeneratorInputName("CON")).toBeDefined();
    expect(validateGeneratorInputName("foo&calc")).toBeDefined();
    expect(validateGeneratorInputName("bad\0name")).toBeDefined();

    const root = join(tmpdir(), "rovix-root");
    expect(resolveSafeWorkspacePath(root, "src/app.ts")).toBe(join(root, "src", "app.ts"));
    expect(resolveSafeWorkspacePath(root, join(root, "src", "app.ts"))).toBe(
      join(root, "src", "app.ts"),
    );
    expect(resolveSafeWorkspacePath(root, "../../etc/passwd")).toBeUndefined();
    expect(resolveSafeWorkspacePath(root, join(tmpdir(), "outside", "file.ts"))).toBeUndefined();
    expect(resolveSafeWorkspacePath(root, "src/\0bad.ts")).toBeUndefined();
  });

  it("blocks invalid generator name and path-traversal navigation during command execution", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-p13-cmd-sec-"));
    try {
      const cliBin = join(tempDir, "cli.mjs");
      await writeFile(
        cliBin,
        `
const cmd = process.argv[2];
if (cmd === "protocol") {
  console.log(JSON.stringify({
    capabilities: { doctorJson: true, generateDryRun: true, generateJson: true, staticInspect: true, workspaceTrustSafe: true },
    cliVersion: "1.0.0", command: "protocol", commands: ["protocol", "inspect", "generate"],
    generators: ["service"], protocolVersion: "1.0.0", styles: ["functional", "class"], supportedProtocolVersions: ["1.0.0"]
  }));
  process.exit(0);
}
if (cmd === "inspect") {
  console.log(JSON.stringify({
    cliVersion: "1.0.0", command: "inspect", components: [], diagnostics: [], elapsedMs: 1,
    features: [], hasTypeScript: true, packageScope: "@rovixjs", projectRoot: ${JSON.stringify(tempDir)},
    protocolVersion: "1.0.0", routes: [], rovixPackages: ["@rovixjs/core"], scannedFiles: 0, skippedFiles: 0, tokens: [], truncated: false
  }));
  process.exit(0);
}
process.exit(1);
`,
        "utf8",
      );
      await writeFile(
        join(tempDir, "package.json"),
        JSON.stringify({ dependencies: { "@rovixjs/core": "^1.0.0" }, name: "sec-app" }),
        "utf8",
      );

      const mock = createTestHost({
        cliPath: cliBin,
        inputBoxResponse: "../escape&whoami",
        isTrusted: true,
        quickPickResponses: ["service", "functional"],
        workspaceRoot: tempDir,
      });
      await activate({ subscriptions: [] }, mock.host);

      const genOk = await mock.host.commands.executeCommand<boolean>("rovix.generate");
      expect(genOk).toBe(false);
      expect(mock.errorMessages.some((m) => m.includes("Invalid service name"))).toBe(true);

      await mock.host.commands.executeCommand(
        "rovix.navigateToLocation",
        join(tempDir, "..", "outside.ts"),
        1,
        1,
      );
      expect(mock.openedFiles).toHaveLength(0);
    } finally {
      deactivate();
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("handles missing CLI executable, CLI failures, and protocol version/capability mismatches", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-p13-cli-fail-"));
    try {
      const missingClient = new RovixCliClient({
        configuredCliPath: join(tempDir, "does-not-exist.cmd"),
        workspaceRoot: tempDir,
      });
      const missingCompat = await missingClient.checkCompatibility();
      expect(missingCompat.compatible).toBe(false);
      expect(missingCompat.remediation).toContain("@rovixjs/cli");

      const injectionRunner = new RovixCliClient({
        configuredCliPath: join(tempDir, "shim.cmd"),
        workspaceRoot: tempDir,
      });
      const blockedBatch = await injectionRunner.generate({
        name: "users&calc",
        type: "service",
      });
      expect(blockedBatch.ok).toBe(false);
      if (process.platform === "win32") {
        expect(blockedBatch.error).toContain("unsafe shell characters");
      }

      const missingProtoRunner: CliRunnerFn = () =>
        Promise.resolve({
          exitCode: 0,
          stderr: "",
          stdout: JSON.stringify({ cliVersion: "1.0.0" }),
        });
      const missingProto = await new RovixCliClient({
        runner: missingProtoRunner,
        workspaceRoot: tempDir,
      }).checkCompatibility();
      expect(missingProto.compatible).toBe(false);
      expect(missingProto.message).toContain("valid protocolVersion");

      const noInspectCap = checkProtocolCompatibility({
        capabilities: {
          doctorJson: true,
          generateDryRun: true,
          generateJson: true,
          staticInspect: false,
          workspaceTrustSafe: true,
        },
        cliVersion: "1.0.0",
        command: "protocol",
        commands: ["protocol"],
        generators: ["service"],
        protocolVersion: "1.0.0",
        styles: ["functional"],
        supportedProtocolVersions: ["1.0.0"],
      });
      expect(noInspectCap.compatible).toBe(false);
      expect(noInspectCap.message).toContain("staticInspect");

      const legacyCompat = checkProtocolCompatibility({
        capabilities: {
          doctorJson: true,
          generateDryRun: true,
          generateJson: true,
          staticInspect: true,
          workspaceTrustSafe: true,
        },
        cliVersion: "0.1.0",
        command: "protocol",
        commands: ["protocol"],
        generators: ["service"],
        protocolVersion: "0.9.0",
        styles: ["functional"],
        supportedProtocolVersions: ["0.9.0"],
      });
      expect(legacyCompat.compatible).toBe(false);
      expect(legacyCompat.remediation).toContain("Upgrade @rovixjs/cli");

      const enoentRunner: CliRunnerFn = () =>
        Promise.resolve({
          exitCode: 1,
          stderr: "spawn rovix.cmd ENOENT",
          stdout: "",
        });
      const enoentCompat = await new RovixCliClient({
        runner: enoentRunner,
        workspaceRoot: tempDir,
      }).checkCompatibility();
      expect(enoentCompat.compatible).toBe(false);
      expect(enoentCompat.message).toContain("RovixJS CLI executable was not found");
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("redacts secrets across connection URIs, Bearer tokens, quoted keys, and env assignments", () => {
    const raw = [
      "db=postgresql://admin:Sup3rSecret!@db.internal:5432/prod",
      "mongo=mongodb+srv://root:pass1234@cluster.example.net/app",
      "http=https://ci_user:ghp_token123456@github.com/org/repo.git",
      "auth=Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig",
      'apiKey: "sk_live_1234567890"',
      "JWT_SECRET=my_top_secret_value_999",
    ].join(" | ");

    const redacted = redactInspectSecrets(raw);
    expect(redacted).not.toContain("Sup3rSecret!");
    expect(redacted).not.toContain("pass1234");
    expect(redacted).not.toContain("ghp_token123456");
    expect(redacted).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(redacted).not.toContain("sk_live_1234567890");
    expect(redacted).not.toContain("my_top_secret_value_999");
    expect(redacted).toContain("postgresql://admin:***@");
    expect(redacted).toContain("mongodb+srv://root:***@");
    expect(redacted).toContain("https://ci_user:***@");
    expect(redacted).toContain("Bearer ***");
    expect(redacted).toContain("JWT_SECRET=***");

    const mock = createTestHost({ isTrusted: true, workspaceRoot: "/tmp/app" });
    const diagTree = new RovixDiagnosticsTreeProvider(mock.host);
    diagTree.setEntries([
      {
        file: "/tmp/app/src/app.ts",
        label: "Secret leak: Bearer secretToken12345",
        remediation: "Remove DATABASE_PASSWORD=supersecret",
        severity: "error",
        source: "doctor",
      },
    ]);
    const firstChild = diagTree.getChildren()[0];
    expect(firstChild).toBeDefined();
    if (firstChild === undefined) {
      throw new Error("Expected diagnostic entry");
    }
    const item = diagTree.getTreeItem(firstChild);
    expect(item.label).not.toContain("secretToken12345");
    expect(item.tooltip).not.toContain("supersecret");
  });

  it("supports functional and class completions, feature go-to-definition, and dynamic toggles", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-p13-comp-"));
    try {
      const featureFile = join(tempDir, "src", "features", "billing", "billing.feature.ts");
      const serviceFile = join(tempDir, "src", "features", "billing", "billing.service.ts");
      const report: InspectReport = {
        cliVersion: "1.0.0",
        command: "inspect",
        components: [
          {
            file: "src/features/billing/billing.service.ts",
            injectTokens: ["BILLING_REPO_TOKEN"],
            kind: "service",
            line: 5,
            name: "BillingService",
            style: "class",
          },
        ],
        diagnostics: [],
        elapsedMs: 2,
        features: [
          {
            dependencies: [],
            exports: ["BILLING_REPO_TOKEN"],
            file: "src/features/billing/billing.feature.ts",
            global: false,
            line: 4,
            name: "billing",
            variableName: "billingFeature",
          },
        ],
        hasTypeScript: true,
        packageScope: "@rovixjs",
        projectRoot: tempDir,
        protocolVersion: "1.0.0",
        routes: [],
        rovixPackages: ["@rovixjs/core"],
        scannedFiles: 2,
        skippedFiles: 0,
        tokens: [
          {
            file: "src/features/billing/billing.feature.ts",
            line: 2,
            tokenName: "BillingRepo",
            variableName: "BILLING_REPO_TOKEN",
          },
        ],
        truncated: false,
      };

      let enabled = true;
      const provider = new RovixCompletionProvider(() => enabled);
      provider.setReport(report);

      const docForLine = (text: string): VsCodeTextDocument => ({
        getText: () => "",
        languageId: "typescript",
        lineAt: () => ({ text }),
        uri: { fsPath: serviceFile, scheme: "file", toString: () => "" },
      });

      const ctxItems = provider.provideCompletionItems(docForLine("  return ctx."), {
        character: 13,
        line: 0,
      });
      const jsonItem = ctxItems.find((i) => i.label === "json") as VsCodeCompletionItem;
      expect(jsonItem.isSnippet).toBe(true);
      expect(ctxItems.find((i) => i.label === "body")?.isSnippet).toBeUndefined();

      const providerInjectItems = provider.provideCompletionItems(docForLine("  inject: ["), {
        character: 11,
        line: 0,
      });
      expect(providerInjectItems.some((i) => i.label === "BILLING_REPO_TOKEN")).toBe(true);

      const containerGetItems = provider.provideCompletionItems(
        docForLine("  const svc = container.get(BI"),
        { character: 30, line: 0 },
      );
      expect(containerGetItems.some((i) => i.label === "BILLING_REPO_TOKEN")).toBe(true);

      const topItems = provider.provideCompletionItems(docForLine("const x = "), {
        character: 10,
        line: 0,
      });
      expect(topItems.some((i) => i.label === "defineFeature" && i.isSnippet === true)).toBe(true);
      expect(topItems.some((i) => i.label === "defineController" && i.isSnippet === true)).toBe(
        true,
      );
      expect(
        topItems.some((i) => i.label === "static readonly inject" && i.isSnippet === true),
      ).toBe(true);

      enabled = false;
      expect(
        provider.provideCompletionItems(docForLine("  return ctx."), { character: 13, line: 0 }),
      ).toEqual([]);

      const mock = createTestHost({ isTrusted: true, workspaceRoot: tempDir });
      const defProvider = new RovixTokenDefinitionProvider(mock.host);
      defProvider.setReport(report);

      const featureLoc = defProvider.provideDefinition(
        {
          getText: () => "billingFeature",
          languageId: "typescript",
          lineAt: () => ({ text: "features: [billingFeature]" }),
          uri: mock.host.uriFile(serviceFile),
        },
        { character: 14, line: 0 },
      );
      expect(featureLoc?.uri.fsPath).toBe(featureFile);
      expect(featureLoc?.range.start.line).toBe(3);

      const componentLoc = defProvider.provideDefinition(
        {
          getText: () => "BillingService",
          languageId: "typescript",
          lineAt: () => ({ text: "useClass: BillingService" }),
          uri: mock.host.uriFile(featureFile),
        },
        { character: 15, line: 0 },
      );
      expect(componentLoc?.uri.fsPath).toBe(serviceFile);
      expect(componentLoc?.range.start.line).toBe(4);

      const featuresTree = new RovixFeaturesTreeProvider(mock.host);
      featuresTree.setReport(report);
      const compNodes = featuresTree.getChildren({
        kind: "section",
        label: "Components (1)",
        section: "components",
      });
      const firstComp = compNodes[0];
      expect(firstComp).toBeDefined();
      if (firstComp === undefined) {
        throw new Error("Expected component node");
      }
      const compItem = featuresTree.getTreeItem(firstComp);
      expect(compItem.tooltip).toContain("Injects: BILLING_REPO_TOKEN");

      const routesTree = new RovixRoutesTreeProvider(mock.host);
      routesTree.setReport(report);
      expect(routesTree.getChildren()).toEqual([]);

      const collection = mock.host.languages.createDiagnosticCollection("rovixjs");
      expect(
        applyWorkspaceDiagnostics(mock.host, collection, tempDir, {
          inspectReport: {
            ...report,
            diagnostics: [
              {
                code: "BAD_PATH",
                column: 1,
                file: "../../outside.ts",
                line: 1,
                message: "Should be dropped",
                severity: "warn",
              },
            ],
          },
        }),
      ).toBe(0);
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("recovers cleanly from CLI failure and caches protocol check on silent refresh", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-p13-recover-"));
    try {
      const counterFile = join(tempDir, "count.txt");
      const modeFile = join(tempDir, "mode.txt");
      await writeFile(modeFile, "fail", "utf8");
      await writeFile(counterFile, "0", "utf8");

      const cliBin = join(tempDir, "cli.mjs");
      await writeFile(
        cliBin,
        `
import { readFileSync, writeFileSync } from "node:fs";
const cmd = process.argv[2];
if (cmd === "protocol") {
  const prev = Number(readFileSync(${JSON.stringify(counterFile)}, "utf8"));
  writeFileSync(${JSON.stringify(counterFile)}, String(prev + 1), "utf8");
  console.log(JSON.stringify({
    capabilities: { doctorJson: true, generateDryRun: true, generateJson: true, staticInspect: true, workspaceTrustSafe: true },
    cliVersion: "1.0.0", command: "protocol", commands: ["protocol", "inspect", "doctor"],
    generators: ["service"], protocolVersion: "1.0.0", styles: ["functional", "class"], supportedProtocolVersions: ["1.0.0"]
  }));
  process.exit(0);
}
if (cmd === "inspect") {
  const mode = readFileSync(${JSON.stringify(modeFile)}, "utf8").trim();
  if (mode === "fail") {
    console.error("temporary inspect failure");
    process.exit(1);
  }
  console.log(JSON.stringify({
    cliVersion: "1.0.0", command: "inspect", components: [], diagnostics: [], elapsedMs: 1,
    features: [], hasTypeScript: true, packageScope: "@rovixjs", projectRoot: ${JSON.stringify(tempDir)},
    protocolVersion: "1.0.0", routes: [], rovixPackages: ["@rovixjs/core"], scannedFiles: 1, skippedFiles: 0, tokens: [], truncated: false
  }));
  process.exit(0);
}
if (cmd === "doctor") {
  console.log(JSON.stringify({
    cliVersion: "1.0.0", command: "doctor",
    diagnostics: [{ category: "dependencies", file: ${JSON.stringify(join(tempDir, "package.json"))}, message: "Missing router", remediation: "Install router", status: "error", title: "Dependency" }],
    errorCount: 1, infoCount: 0, isHealthy: false, passCount: 0, projectRoot: ${JSON.stringify(tempDir)}, protocolVersion: "1.0.0", warnCount: 0
  }));
  process.exit(1);
}
`,
        "utf8",
      );
      await writeFile(
        join(tempDir, "package.json"),
        JSON.stringify({ dependencies: { "@rovixjs/core": "^1.0.0" }, name: "recover-app" }),
        "utf8",
      );

      const mock = createTestHost({
        cliPath: cliBin,
        isTrusted: true,
        workspaceRoot: tempDir,
      });

      const state = await activate({ subscriptions: [] }, mock.host);
      expect(state.lastInspectReport).toBeUndefined();
      expect(state.diagnosticsTree.getChildren()[0]?.source).toBe("inspect");

      await writeFile(modeFile, "ok", "utf8");
      const refreshed = await mock.host.commands.executeCommand<boolean>("rovix.refreshWorkspace");
      expect(refreshed).toBe(true);
      expect(state.lastInspectReport?.scannedFiles).toBe(1);

      const doctorOk = await mock.host.commands.executeCommand<boolean>("rovix.doctor");
      expect(doctorOk).toBe(true);
      expect(
        mock.warningMessages.some((m) => m.includes("Doctor scan completed with errors")),
      ).toBe(true);
    } finally {
      deactivate();
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("activates the compiled CommonJS bundle (dist/extension.cjs) end-to-end", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-p13-cjs-"));
    try {
      await writeFile(
        join(tempDir, "package.json"),
        JSON.stringify({ dependencies: {}, name: "plain-cjs-test" }),
        "utf8",
      );
      const mock = createTestHost({ isTrusted: true, workspaceRoot: tempDir });
      const require = createRequire(import.meta.url);
      const bundled = require(join(currentRepoRoot, "dist", "extension.cjs")) as {
        activate: (ctx: VsCodeExtensionContext, host: VsCodeHost) => Promise<unknown>;
        deactivate: () => void;
      };
      await bundled.activate({ subscriptions: [] }, mock.host);
      expect(mock.commands.has("rovix.generate")).toBe(true);
      expect(mock.commands.has("rovix.doctor")).toBe(true);
      bundled.deactivate();
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("resolves workspace CLI from ancestor node_modules without cliPath override", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-p13-resolve-"));
    try {
      const cliBin = join(tempDir, "node_modules", "@rovixjs-internal", "cli", "bin", "rovix.js");
      await mkdir(join(cliBin, ".."), { recursive: true });
      await writeFile(cliBin, "#!/usr/bin/env node\n", "utf8");
      const nested = join(tempDir, "apps", "backend");
      await mkdir(nested, { recursive: true });

      const resolved = await resolveCliExecutable(nested);
      expect(resolved.executable).toBe(process.execPath);
      expect(resolved.argsPrefix).toEqual([cliBin]);
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });
});
