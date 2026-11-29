import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import {
  activate,
  deactivate,
  findRelatedFiles,
  type VsCodeDisposable,
  type VsCodeHost,
  type VsCodeQuickPickItem,
  type VsCodeUri,
} from "../src/index.js";

const currentDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(currentDir, "..");
const frameworkRoot = resolve(repoRoot, "..", "rovixjs");
const frameworkCliBin = join(frameworkRoot, "packages", "cli", "bin", "rovix.js");
const frameworkCoreDts = join(frameworkRoot, "packages", "core", "dist", "index.d.ts");
const hasRealFramework = existsSync(frameworkCliBin) && existsSync(frameworkCoreDts);

const FRAMEWORK_PACKAGES = [
  "cli",
  "core",
  "http",
  "node",
  "router",
  "security",
  "validation",
] as const;

async function linkRealFrameworkPackages(projectDir: string): Promise<void> {
  const scopeDir = join(projectDir, "node_modules", "@rovixjs-internal");
  await mkdir(scopeDir, { recursive: true });
  const linkType = process.platform === "win32" ? "junction" : "dir";
  for (const pkg of FRAMEWORK_PACKAGES) {
    const src = join(frameworkRoot, "packages", pkg);
    const dest = join(scopeDir, pkg);
    await symlink(src, dest, linkType);
  }
}

function compileTypeScriptFiles(
  filePaths: readonly string[],
  extraOptions: ts.CompilerOptions = {},
): readonly string[] {
  const program = ts.createProgram([...filePaths], {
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
    ...extraOptions,
  });
  return ts
    .getPreEmitDiagnostics(program)
    .map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
}

function createRealCliHost(options: {
  readonly activeFile?: string;
  readonly inputBoxResponse?: string;
  readonly quickPickResponses?: readonly string[];
  readonly workspaceRoot: string;
}): {
  errorMessages: string[];
  host: VsCodeHost;
  infoMessages: string[];
  openedFiles: string[];
  queueInputs: (name: string, picks: readonly string[]) => void;
  warningMessages: string[];
} {
  const commands = new Map<string, (...args: readonly unknown[]) => unknown>();
  const infoMessages: string[] = [];
  const warningMessages: string[] = [];
  const errorMessages: string[] = [];
  const openedFiles: string[] = [];
  const quickPickQueue = [...(options.quickPickResponses ?? [])];
  let currentInput = options.inputBoxResponse;

  const uriFile = (fsPath: string): VsCodeUri => ({
    fsPath,
    scheme: "file",
    toString: () => `file://${fsPath}`,
  });
  const noopDisposable: VsCodeDisposable = { dispose: () => undefined };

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
          clear: () => undefined,
          delete: () => undefined,
          dispose: () => undefined,
          set: () => undefined,
        };
      },
      registerCompletionItemProvider: () => noopDisposable,
      registerDefinitionProvider: () => noopDisposable,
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
      registerTreeDataProvider: () => noopDisposable,
      showErrorMessage(msg) {
        errorMessages.push(msg);
        return Promise.resolve(undefined);
      },
      showInformationMessage(msg) {
        infoMessages.push(msg);
        return Promise.resolve(undefined);
      },
      showInputBox() {
        return Promise.resolve(currentInput);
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
      showWarningMessage(msg) {
        warningMessages.push(msg);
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
          get<T>(_key: string, defaultValue: T): T {
            return defaultValue;
          },
        };
      },
      isTrusted: true,
      onDidGrantWorkspaceTrust: () => noopDisposable,
      workspaceFolders: [{ name: "real-fixture", uri: uriFile(options.workspaceRoot) }],
    },
  };

  return {
    errorMessages,
    host,
    infoMessages,
    openedFiles,
    queueInputs: (name: string, picks: readonly string[]) => {
      currentInput = name;
      quickPickQueue.push(...picks);
    },
    warningMessages,
  };
}

describe.runIf(hasRealFramework)("Real RovixJS Framework Compatibility (Phase D)", () => {
  it("inspects, doctors, generates, and compiles a real Functional API RovixJS project", async () => {
    const projectDir = await mkdtemp(join(tmpdir(), "rovix-real-fn-"));
    try {
      await linkRealFrameworkPackages(projectDir);
      await writeFile(
        join(projectDir, "package.json"),
        JSON.stringify({
          dependencies: {
            "@rovixjs-internal/core": "0.0.0",
            "@rovixjs-internal/http": "0.0.0",
            "@rovixjs-internal/node": "0.0.0",
            "@rovixjs-internal/router": "0.0.0",
            "@rovixjs-internal/security": "0.0.0",
            "@rovixjs-internal/validation": "0.0.0",
          },
          devDependencies: {
            "@rovixjs-internal/cli": "0.0.0",
            typescript: "^6.0.0",
          },
          name: "real-functional-app",
          type: "module",
        }),
        "utf8",
      );
      await writeFile(
        join(projectDir, "tsconfig.json"),
        JSON.stringify({
          compilerOptions: {
            exactOptionalPropertyTypes: true,
            module: "NodeNext",
            moduleResolution: "NodeNext",
            noUncheckedIndexedAccess: true,
            strict: true,
            target: "ES2022",
          },
          include: ["src/**/*.ts"],
        }),
        "utf8",
      );
      await writeFile(join(projectDir, ".env.example"), "PORT=3000\n", "utf8");

      const ordersDir = join(projectDir, "src", "features", "orders");
      await mkdir(ordersDir, { recursive: true });
      const ordersFeatureFile = join(ordersDir, "orders.feature.ts");
      await writeFile(
        ordersFeatureFile,
        `import { createToken, defineFeature, defineProvider, type ProviderDefinition } from "@rovixjs-internal/core";
import type { HttpResponse } from "@rovixjs-internal/http";
import type { NodeHttpRequest } from "@rovixjs-internal/node";
import type { RouteRegistry } from "@rovixjs-internal/router";

export interface OrdersRepo {
  list(): readonly string[];
}

export const ORDERS_REPO_TOKEN = createToken<OrdersRepo>("OrdersRepo");

export const ordersFeature = defineFeature({
  name: "orders",
  providers: [
    defineProvider({
      provide: ORDERS_REPO_TOKEN,
      useValue: { list: () => ["order-1"] },
    }) as ProviderDefinition,
  ],
  exports: [ORDERS_REPO_TOKEN],
});

export function registerOrdersRoutes(routes: RouteRegistry<NodeHttpRequest>): void {
  routes.group("/api/orders", (g) => {
    g.get("/", (ctx): HttpResponse => {
      return ctx.json({ items: [] });
    });
    g.post("/", async (ctx): Promise<HttpResponse> => {
      const payload = await ctx.readJson<{ readonly item: string }>();
      return ctx.json({ created: payload.item }, 201);
    });
  });
}
`,
        "utf8",
      );

      const appFile = join(projectDir, "src", "app.ts");
      await writeFile(
        appFile,
        `import { createNodeHttpApplication } from "@rovixjs-internal/node";
import { createHttpErrorHandler } from "@rovixjs-internal/http";
import { securityPreset } from "@rovixjs-internal/security";
import { ordersFeature, registerOrdersRoutes } from "./features/orders/orders.feature.js";

export function createApp() {
  return createNodeHttpApplication({
    bodyParser: true,
    features: [ordersFeature],
    http: {
      handleRequestError: createHttpErrorHandler({ environment: "development" }),
      host: "127.0.0.1",
      port: 3000,
    },
    routes: (routes) => {
      routes.use(securityPreset());
      registerOrdersRoutes(routes);
    },
  });
}
`,
        "utf8",
      );

      const mock = createRealCliHost({
        activeFile: ordersFeatureFile,
        workspaceRoot: projectDir,
      });

      const state = await activate({ subscriptions: [] }, mock.host);
      expect(state.lastCompatibility?.compatible).toBe(true);
      expect(state.lastInspectReport?.packageScope).toBe("@rovixjs-internal");
      expect(state.lastInspectReport?.routes.map((r) => `${r.method} ${r.fullPath}`)).toEqual([
        "GET /api/orders",
        "POST /api/orders",
      ]);
      expect(state.lastInspectReport?.features[0]?.name).toBe("orders");
      expect(state.lastInspectReport?.tokens[0]?.variableName).toBe("ORDERS_REPO_TOKEN");

      const doctorOk = await mock.host.commands.executeCommand<boolean>("rovix.doctor");
      expect(doctorOk).toBe(true);
      expect(state.lastDoctorHealthy).toBe(true);

      const generatedTargets: [string, string][] = [
        ["controller", "payments"],
        ["service", "payments"],
        ["middleware", "audit-log"],
        ["guard", "session"],
        ["feature", "catalog"],
        ["validator", "create-order"],
      ];

      for (const [genType, genName] of generatedTargets) {
        mock.queueInputs(genName, [genType, "functional"]);
        const ok = await mock.host.commands.executeCommand<boolean>("rovix.generate");
        expect(ok).toBe(true);
      }
      expect(mock.errorMessages).toEqual([]);

      const related = await findRelatedFiles(
        join(projectDir, "src", "features", "payments", "payments.controller.ts"),
      );
      expect(related.map((r) => r.label)).toContain("payments.service.ts");

      const completionItems = state.completionProvider.provideCompletionItems(
        {
          getText: () => "",
          languageId: "typescript",
          lineAt: () => ({ text: "  inject: [" }),
          uri: mock.host.uriFile(appFile),
        },
        { character: 11, line: 0 },
      );
      expect(completionItems.some((i) => i.label === "ORDERS_REPO_TOKEN")).toBe(true);

      const defLoc = state.definitionProvider.provideDefinition(
        {
          getText: () => "ORDERS_REPO_TOKEN",
          languageId: "typescript",
          lineAt: () => ({ text: "exports: [ORDERS_REPO_TOKEN]" }),
          uri: mock.host.uriFile(appFile),
        },
        { character: 14, line: 0 },
      );
      expect(defLoc?.uri.fsPath).toBe(ordersFeatureFile);

      const filesToCompile = [
        appFile,
        ordersFeatureFile,
        join(projectDir, "src", "features", "payments", "payments.controller.ts"),
        join(projectDir, "src", "features", "payments", "payments.service.ts"),
        join(projectDir, "src", "middleware", "audit-log.middleware.ts"),
        join(projectDir, "src", "guards", "session.guard.ts"),
        join(projectDir, "src", "features", "catalog", "catalog.feature.ts"),
        join(projectDir, "src", "validators", "create-order.validator.ts"),
      ];
      expect(compileTypeScriptFiles(filesToCompile)).toEqual([]);
    } finally {
      deactivate();
      await rm(projectDir, { force: true, recursive: true });
    }
  }, 30_000);

  it("inspects, generates, and compiles a real Class API RovixJS project with constructor DI", async () => {
    const projectDir = await mkdtemp(join(tmpdir(), "rovix-real-class-"));
    try {
      await linkRealFrameworkPackages(projectDir);
      await writeFile(
        join(projectDir, "package.json"),
        JSON.stringify({
          dependencies: {
            "@rovixjs-internal/core": "0.0.0",
            "@rovixjs-internal/http": "0.0.0",
            "@rovixjs-internal/node": "0.0.0",
            "@rovixjs-internal/router": "0.0.0",
            "@rovixjs-internal/validation": "0.0.0",
          },
          devDependencies: {
            "@rovixjs-internal/cli": "0.0.0",
            typescript: "^6.0.0",
          },
          name: "real-class-app",
          type: "module",
        }),
        "utf8",
      );
      await writeFile(join(projectDir, ".env.example"), "PORT=3000\n", "utf8");

      const usersDir = join(projectDir, "src", "features", "users");
      await mkdir(usersDir, { recursive: true });

      const tokensFile = join(usersDir, "users.tokens.ts");
      const serviceFile = join(usersDir, "users.service.ts");
      const controllerFile = join(usersDir, "users.controller.ts");
      const routeClassFile = join(usersDir, "users.route.ts");
      const featureFile = join(usersDir, "users.feature.ts");
      const appFile = join(projectDir, "src", "app.ts");

      await writeFile(
        tokensFile,
        `import { createToken } from "@rovixjs-internal/core";

export interface UsersStore {
  list(): readonly string[];
}

export const USERS_STORE_TOKEN = createToken<UsersStore>("UsersStore");
export const USERS_SERVICE_TOKEN = createToken<UsersServiceContract>("UsersService");

export interface UsersServiceContract {
  findAll(): readonly string[];
}
`,
        "utf8",
      );

      await writeFile(
        serviceFile,
        `import { USERS_STORE_TOKEN, type UsersStore } from "./users.tokens.js";

export class UsersService {
  static readonly inject = [USERS_STORE_TOKEN] as const;

  private readonly store: UsersStore;

  constructor(store: UsersStore) {
    this.store = store;
  }

  findAll(): readonly string[] {
    return this.store.list();
  }
}
`,
        "utf8",
      );

      await writeFile(
        controllerFile,
        `import type { HttpResponse } from "@rovixjs-internal/http";
import type { NodeHttpRequest } from "@rovixjs-internal/node";
import { defineController, type RouteContext } from "@rovixjs-internal/router";
import { USERS_SERVICE_TOKEN, type UsersServiceContract } from "./users.tokens.js";

export class UsersController {
  static readonly inject = [USERS_SERVICE_TOKEN] as const;

  private readonly service: UsersServiceContract;

  constructor(service: UsersServiceContract) {
    this.service = service;
  }

  list(ctx: RouteContext<NodeHttpRequest>): HttpResponse {
    return ctx.json({ users: this.service.findAll() });
  }
}

export const usersControllerDef = defineController({
  prefix: "/api/users",
  controller: UsersController as never,
  routes: {
    "GET /": "list",
  },
});
`,
        "utf8",
      );

      await writeFile(
        routeClassFile,
        `import type { HttpResponse } from "@rovixjs-internal/http";
import type { NodeHttpRequest } from "@rovixjs-internal/node";
import type { RouteContext } from "@rovixjs-internal/router";

export class HealthRoute {
  static readonly prefix = "/api/health";
  static readonly routes = {
    "GET /": "check",
  } as const;

  check(ctx: RouteContext<NodeHttpRequest>): HttpResponse {
    return ctx.json({ healthy: true });
  }
}
`,
        "utf8",
      );

      await writeFile(
        featureFile,
        `import { defineFeature, defineProvider, type ProviderDefinition } from "@rovixjs-internal/core";
import { UsersController } from "./users.controller.js";
import { UsersService } from "./users.service.js";
import { USERS_SERVICE_TOKEN, USERS_STORE_TOKEN } from "./users.tokens.js";

export const usersFeature = defineFeature({
  name: "users",
  providers: [
    defineProvider({
      provide: USERS_STORE_TOKEN,
      useValue: { list: () => ["alice"] },
    }) as ProviderDefinition,
    defineProvider({
      provide: USERS_SERVICE_TOKEN,
      useClass: UsersService as never,
      inject: [USERS_STORE_TOKEN],
    }) as ProviderDefinition,
    UsersController as never,
  ],
  exports: [USERS_SERVICE_TOKEN],
});
`,
        "utf8",
      );

      await writeFile(
        appFile,
        `import { createNodeHttpApplication } from "@rovixjs-internal/node";
import { HealthRoute } from "./features/users/users.route.js";
import { usersControllerDef } from "./features/users/users.controller.js";
import { usersFeature } from "./features/users/users.feature.js";

export function createClassApp() {
  return createNodeHttpApplication({
    features: [usersFeature],
    routes: (routes) => {
      routes.controller(usersControllerDef);
      routes.controller(HealthRoute);
    },
  });
}
`,
        "utf8",
      );

      const mock = createRealCliHost({
        activeFile: controllerFile,
        workspaceRoot: projectDir,
      });

      const state = await activate({ subscriptions: [] }, mock.host);
      expect(state.lastCompatibility?.compatible).toBe(true);
      expect(state.lastInspectReport?.routes.map((r) => `${r.method} ${r.fullPath}`)).toEqual([
        "GET /api/users",
        "GET /api/health",
      ]);

      const serviceComp = state.lastInspectReport?.components.find(
        (c) => c.name === "UsersService",
      );
      expect(serviceComp?.style).toBe("class");
      expect(serviceComp?.injectTokens).toEqual(["USERS_STORE_TOKEN"]);

      const ctrlComp = state.lastInspectReport?.components.find(
        (c) => c.name === "UsersController",
      );
      expect(ctrlComp?.style).toBe("class");
      expect(ctrlComp?.injectTokens).toEqual(["USERS_SERVICE_TOKEN"]);

      const defLoc = state.definitionProvider.provideDefinition(
        {
          getText: () => "UsersService",
          languageId: "typescript",
          lineAt: () => ({ text: "useClass: UsersService" }),
          uri: mock.host.uriFile(featureFile),
        },
        { character: 12, line: 0 },
      );
      expect(defLoc?.uri.fsPath).toBe(serviceFile);

      const classTargets: [string, string][] = [
        ["controller", "invoices"],
        ["service", "invoices"],
        ["repository", "invoices"],
        ["route", "invoices"],
        ["middleware", "metrics"],
        ["guard", "admin"],
        ["validator", "update-user"],
      ];

      for (const [genType, genName] of classTargets) {
        mock.queueInputs(genName, [genType, "class"]);
        const ok = await mock.host.commands.executeCommand<boolean>("rovix.generate");
        expect(ok).toBe(true);
      }
      expect(mock.errorMessages).toEqual([]);

      const filesToCompile = [
        appFile,
        tokensFile,
        serviceFile,
        controllerFile,
        routeClassFile,
        featureFile,
        join(projectDir, "src", "features", "invoices", "invoices.controller.ts"),
        join(projectDir, "src", "features", "invoices", "invoices.service.ts"),
        join(projectDir, "src", "features", "invoices", "invoices.repository.ts"),
        join(projectDir, "src", "features", "invoices", "invoices.route.ts"),
        join(projectDir, "src", "middleware", "metrics.middleware.ts"),
        join(projectDir, "src", "guards", "admin.guard.ts"),
        join(projectDir, "src", "validators", "update-user.validator.ts"),
      ];
      expect(compileTypeScriptFiles(filesToCompile)).toEqual([]);
    } finally {
      deactivate();
      await rm(projectDir, { force: true, recursive: true });
    }
  }, 30_000);

  it("compiles all VS Code snippets directly against real built RovixJS declaration files", async () => {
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

    const tempDir = await mkdtemp(join(tmpdir(), "rovix-real-snippets-"));
    try {
      await linkRealFrameworkPackages(tempDir);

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

      const filePaths: string[] = [];
      for (const [i, [title, def]] of Object.entries(snippets).entries()) {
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

      const diagnostics = compileTypeScriptFiles(filePaths, {
        paths: {
          "@rovixjs/*": [join(tempDir, "node_modules/@rovixjs-internal/*/dist/index.d.ts")],
        },
      });
      expect(diagnostics).toEqual([]);
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  }, 30_000);
});
