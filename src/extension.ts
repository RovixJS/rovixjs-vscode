import { createRequire } from "node:module";

import { resolveSafeWorkspacePath } from "./cli-protocol.js";
import {
  refreshWorkspaceView,
  runCheckCompatibilityCommand,
  runDoctorCommand,
  runGenerateCommand,
  runOpenRelatedFileCommand,
  type ExtensionState,
} from "./commands.js";
import { RovixCompletionProvider } from "./completion.js";
import { RovixDiagnosticsTreeProvider } from "./diagnostics.js";
import { RovixTokenDefinitionProvider } from "./navigation.js";
import { RovixFeaturesTreeProvider, RovixRoutesTreeProvider } from "./routeTree.js";

import type {
  VsCodeCompletionItem,
  VsCodeDisposable,
  VsCodeExtensionContext,
  VsCodeHost,
  VsCodeLocation,
  VsCodePosition,
  VsCodeRange,
  VsCodeTextDocument,
  VsCodeTreeItem,
  VsCodeUri,
} from "./vscode-api.js";

const DEFAULT_REFRESH_DEBOUNCE_MS = 350;

let activeState: ExtensionState | undefined;
let activeRefreshTimer: ReturnType<typeof setTimeout> | undefined;
let activeRefreshPromise: Promise<boolean> | undefined;

interface NativeVsCodeModule {
  readonly CompletionItem: new (label: string, kind?: number) => VsCodeCompletionItem;
  readonly Diagnostic: new (
    range: VsCodeRange,
    message: string,
    severity?: number,
  ) => {
    code?: string | number | undefined;
    message: string;
    range: VsCodeRange;
    severity: number;
    source?: string | undefined;
  };
  readonly Location: new (uri: VsCodeUri, range: VsCodeRange) => VsCodeLocation;
  readonly Position: new (line: number, character: number) => VsCodePosition;
  readonly Range: new (start: VsCodePosition, end: VsCodePosition) => VsCodeRange;
  readonly SnippetString: new (value?: string) => unknown;
  readonly TreeItem: new (label: string, collapsibleState?: 0 | 1 | 2) => VsCodeTreeItem;
  readonly Uri: {
    file(path: string): VsCodeUri;
  };
  readonly commands: VsCodeHost["commands"];
  readonly languages: {
    createDiagnosticCollection(name: string): {
      clear(): void;
      delete(uri: VsCodeUri): void;
      dispose(): void;
      set(uri: VsCodeUri, diagnostics: readonly unknown[]): void;
    };
    registerCompletionItemProvider(
      selector: readonly { readonly language: string; readonly scheme?: string }[],
      provider: {
        provideCompletionItems(
          document: VsCodeTextDocument,
          position: VsCodePosition,
        ): Promise<readonly unknown[]> | readonly unknown[];
      },
      ...triggerCharacters: readonly string[]
    ): VsCodeDisposable;
    registerDefinitionProvider(
      selector: readonly { readonly language: string; readonly scheme?: string }[],
      provider: {
        provideDefinition(
          document: VsCodeTextDocument,
          position: VsCodePosition,
        ): Promise<VsCodeLocation | undefined> | VsCodeLocation | undefined;
      },
    ): VsCodeDisposable;
  };
  readonly window: VsCodeHost["window"];
  readonly workspace: VsCodeHost["workspace"];
}

function createNativeVsCodeHost(): VsCodeHost {
  const require = createRequire(import.meta.url);
  const vs = require("vscode") as NativeVsCodeModule;

  return {
    commands: vs.commands,
    createTreeItem(label: string, collapsibleState?: 0 | 1 | 2): VsCodeTreeItem {
      return new vs.TreeItem(label, collapsibleState);
    },
    languages: {
      createDiagnosticCollection(name: string) {
        const inner = vs.languages.createDiagnosticCollection(name);
        return {
          clear: () => {
            inner.clear();
          },
          delete: (uri) => {
            inner.delete(uri);
          },
          dispose: () => {
            inner.dispose();
          },
          set: (uri, diagnostics) => {
            const nativeDiags = diagnostics.map((diag) => {
              const range = new vs.Range(
                new vs.Position(diag.range.start.line, diag.range.start.character),
                new vs.Position(diag.range.end.line, diag.range.end.character),
              );
              const native = new vs.Diagnostic(range, diag.message, diag.severity);
              native.code = diag.code;
              native.source = diag.source;
              return native;
            });
            inner.set(uri, nativeDiags);
          },
        };
      },
      registerCompletionItemProvider(selector, provider, ...triggerCharacters) {
        return vs.languages.registerCompletionItemProvider(
          selector,
          {
            async provideCompletionItems(document, position) {
              const items = await provider.provideCompletionItems(document, position);
              return items.map((item) => {
                const native = new vs.CompletionItem(item.label, item.kind);
                native.detail = item.detail;
                native.documentation = item.documentation;
                native.insertText =
                  item.isSnippet === true && item.insertText !== undefined
                    ? (new vs.SnippetString(item.insertText) as string)
                    : item.insertText;
                native.sortText = item.sortText;
                return native;
              });
            },
          },
          ...triggerCharacters,
        );
      },
      registerDefinitionProvider(selector, provider) {
        return vs.languages.registerDefinitionProvider(selector, {
          async provideDefinition(document, position) {
            const loc = await provider.provideDefinition(document, position);
            if (loc === undefined) return undefined;
            const range = new vs.Range(
              new vs.Position(loc.range.start.line, loc.range.start.character),
              new vs.Position(loc.range.end.line, loc.range.end.character),
            );
            return new vs.Location(loc.uri, range);
          },
        });
      },
    },
    uriFile(fsPath: string): VsCodeUri {
      return vs.Uri.file(fsPath);
    },
    window: vs.window,
    workspace: vs.workspace,
  };
}

const IGNORED_WATCH_SEGMENTS = /[\\/](?:node_modules|dist|\.git|coverage|\.artifacts)[\\/]/;

function shouldRefreshForUri(uri: VsCodeUri): boolean {
  return !IGNORED_WATCH_SEGMENTS.test(uri.fsPath);
}

export async function activate(
  context: VsCodeExtensionContext,
  injectedHost?: VsCodeHost,
): Promise<ExtensionState> {
  if (activeRefreshTimer !== undefined) {
    clearTimeout(activeRefreshTimer);
    activeRefreshTimer = undefined;
  }

  const host = injectedHost ?? createNativeVsCodeHost();
  const outputChannel = host.window.createOutputChannel("RovixJS");
  const diagnosticCollection = host.languages.createDiagnosticCollection("rovixjs");
  const routesTree = new RovixRoutesTreeProvider(host);
  const featuresTree = new RovixFeaturesTreeProvider(host);
  const diagnosticsTree = new RovixDiagnosticsTreeProvider(host);
  const completionProvider = new RovixCompletionProvider(() =>
    host.workspace.getConfiguration("rovix").get<boolean>("enableCompletions", true),
  );
  const definitionProvider = new RovixTokenDefinitionProvider(host);

  const state: ExtensionState = {
    completionProvider,
    definitionProvider,
    diagnosticCollection,
    diagnosticsTree,
    featuresTree,
    outputChannel,
    routesTree,
  };
  activeState = state;

  const runTrackedRefresh = (options: {
    readonly includeDoctor?: boolean | undefined;
    readonly silent?: boolean | undefined;
  }): Promise<boolean> => {
    const promise = refreshWorkspaceView(host, state, options).finally(() => {
      if (activeRefreshPromise === promise) {
        activeRefreshPromise = undefined;
      }
    });
    activeRefreshPromise = promise;
    return promise;
  };

  const scheduleRefresh = (): void => {
    if (activeRefreshTimer !== undefined) {
      clearTimeout(activeRefreshTimer);
    }
    activeRefreshTimer = setTimeout(() => {
      activeRefreshTimer = undefined;
      void runTrackedRefresh({ silent: true });
    }, DEFAULT_REFRESH_DEBOUNCE_MS);
  };

  const docSelector = [
    { language: "typescript", scheme: "file" },
    { language: "javascript", scheme: "file" },
  ] as const;

  context.subscriptions.push(
    outputChannel,
    diagnosticCollection,
    host.window.registerTreeDataProvider("rovixRoutes", routesTree),
    host.window.registerTreeDataProvider("rovixFeatures", featuresTree),
    host.window.registerTreeDataProvider("rovixDiagnostics", diagnosticsTree),
    host.languages.registerCompletionItemProvider(docSelector, completionProvider, ".", "["),
    host.languages.registerDefinitionProvider(docSelector, definitionProvider),
    host.commands.registerCommand("rovix.refreshWorkspace", () =>
      refreshWorkspaceView(host, state, { includeDoctor: false, silent: false }),
    ),
    host.commands.registerCommand("rovix.doctor", () => runDoctorCommand(host, state)),
    host.commands.registerCommand("rovix.generate", (targetUri?: unknown) =>
      runGenerateCommand(host, state, targetUri),
    ),
    host.commands.registerCommand("rovix.checkCliCompatibility", () =>
      runCheckCompatibilityCommand(host, state),
    ),
    host.commands.registerCommand("rovix.openRelatedFile", () => runOpenRelatedFileCommand(host)),
    host.commands.registerCommand(
      "rovix.navigateToLocation",
      async (filePath: unknown, line: unknown, column: unknown) => {
        if (typeof filePath !== "string" || filePath.trim().length === 0) return;
        const folders = host.workspace.workspaceFolders;
        let resolvedPath = filePath;
        if (folders !== undefined && folders.length > 0) {
          const safeInFolder = folders
            .map((folder) => resolveSafeWorkspacePath(folder.uri.fsPath, filePath))
            .find((candidate): candidate is string => candidate !== undefined);
          if (safeInFolder === undefined) {
            return;
          }
          resolvedPath = safeInFolder;
        }
        const lineIdx =
          typeof line === "number" && Number.isFinite(line) && line > 0 ? Math.floor(line) - 1 : 0;
        const colIdx =
          typeof column === "number" && Number.isFinite(column) && column > 0
            ? Math.floor(column) - 1
            : 0;
        const uri = host.uriFile(resolvedPath);
        await host.window.showTextDocument(uri, {
          selection: {
            end: { character: colIdx, line: lineIdx },
            start: { character: colIdx, line: lineIdx },
          },
        });
      },
    ),
    host.workspace.onDidGrantWorkspaceTrust(() => {
      void runTrackedRefresh({ includeDoctor: true, silent: true });
    }),
  );

  const watcher = host.workspace.createFileSystemWatcher("**/*.{ts,mts,js,mjs}");
  const onWatchEvent = (uri: VsCodeUri): void => {
    if (shouldRefreshForUri(uri)) {
      scheduleRefresh();
    }
  };
  context.subscriptions.push(
    watcher,
    watcher.onDidChange(onWatchEvent),
    watcher.onDidCreate(onWatchEvent),
    watcher.onDidDelete(onWatchEvent),
  );

  await runTrackedRefresh({ includeDoctor: false, silent: true });
  return state;
}

export function deactivate(): void {
  if (activeRefreshTimer !== undefined) {
    clearTimeout(activeRefreshTimer);
    activeRefreshTimer = undefined;
  }
  activeRefreshPromise = undefined;
  activeState = undefined;
}

export async function waitForPendingRefresh(): Promise<void> {
  if (activeRefreshPromise !== undefined) {
    await activeRefreshPromise;
  }
}

export function getActiveExtensionState(): ExtensionState | undefined {
  return activeState;
}
