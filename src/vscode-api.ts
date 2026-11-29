export interface VsCodeDisposable {
  dispose(): void;
}

export interface VsCodeUri {
  readonly fsPath: string;
  readonly scheme: string;
  toString(): string;
}

export interface VsCodePosition {
  readonly character: number;
  readonly line: number;
}

export interface VsCodeRange {
  readonly end: VsCodePosition;
  readonly start: VsCodePosition;
}

export interface VsCodeLocation {
  readonly range: VsCodeRange;
  readonly uri: VsCodeUri;
}

export type VsCodeDiagnosticSeverity = 0 | 1 | 2 | 3;

export interface VsCodeDiagnostic {
  code?: string | number | undefined;
  message: string;
  range: VsCodeRange;
  severity: VsCodeDiagnosticSeverity;
  source?: string | undefined;
}

export interface VsCodeDiagnosticCollection extends VsCodeDisposable {
  clear(): void;
  delete(uri: VsCodeUri): void;
  set(uri: VsCodeUri, diagnostics: readonly VsCodeDiagnostic[]): void;
}

export interface VsCodeTreeItem {
  collapsibleState?: 0 | 1 | 2 | undefined;
  command?:
    | {
        readonly arguments?: readonly unknown[] | undefined;
        readonly command: string;
        readonly title: string;
      }
    | undefined;
  contextValue?: string | undefined;
  description?: string | undefined;
  iconPath?: { readonly id: string } | undefined;
  label: string;
  resourceUri?: VsCodeUri | undefined;
  tooltip?: string | undefined;
}

export interface VsCodeEventEmitter<T> extends VsCodeDisposable {
  fire(data?: T): void;
}

export interface VsCodeTreeDataProvider<T> {
  getChildren(element?: T): Promise<readonly T[]> | readonly T[];
  getTreeItem(element: T): VsCodeTreeItem;
  readonly onDidChangeTreeData?:
    ((listener: (e: T | undefined) => void) => VsCodeDisposable) | undefined;
}

export interface VsCodeCompletionItem {
  detail?: string | undefined;
  documentation?: string | undefined;
  insertText?: string | undefined;
  readonly isSnippet?: boolean | undefined;
  kind?: number | undefined;
  label: string;
  sortText?: string | undefined;
}

export interface VsCodeTextLine {
  readonly text: string;
}

export interface VsCodeTextDocument {
  getText(range?: VsCodeRange): string;
  getWordRangeAtPosition?(position: VsCodePosition): VsCodeRange | undefined;
  readonly languageId: string;
  lineAt(line: number): VsCodeTextLine;
  readonly uri: VsCodeUri;
}

export interface VsCodeCompletionProvider {
  provideCompletionItems(
    document: VsCodeTextDocument,
    position: VsCodePosition,
  ): Promise<readonly VsCodeCompletionItem[]> | readonly VsCodeCompletionItem[];
}

export interface VsCodeDefinitionProvider {
  provideDefinition(
    document: VsCodeTextDocument,
    position: VsCodePosition,
  ): Promise<VsCodeLocation | undefined> | VsCodeLocation | undefined;
}

export interface VsCodeQuickPickItem {
  readonly description?: string | undefined;
  readonly detail?: string | undefined;
  readonly label: string;
  readonly value?: string | undefined;
}

export interface VsCodeWorkspaceFolder {
  readonly name: string;
  readonly uri: VsCodeUri;
}

export interface VsCodeWorkspaceConfiguration {
  get<T>(section: string, defaultValue: T): T;
}

export interface VsCodeOutputChannel extends VsCodeDisposable {
  appendLine(value: string): void;
  show(preserveFocus?: boolean): void;
}

export interface VsCodeFileSystemWatcher extends VsCodeDisposable {
  onDidChange(listener: (uri: VsCodeUri) => void): VsCodeDisposable;
  onDidCreate(listener: (uri: VsCodeUri) => void): VsCodeDisposable;
  onDidDelete(listener: (uri: VsCodeUri) => void): VsCodeDisposable;
}

export interface VsCodeExtensionContext {
  readonly subscriptions: VsCodeDisposable[];
}

export interface VsCodeHost {
  readonly commands: {
    executeCommand<T = unknown>(command: string, ...args: readonly unknown[]): Promise<T>;
    registerCommand(
      command: string,
      callback: (...args: readonly unknown[]) => unknown,
    ): VsCodeDisposable;
  };
  createTreeItem(label: string, collapsibleState?: 0 | 1 | 2): VsCodeTreeItem;
  readonly languages: {
    createDiagnosticCollection(name: string): VsCodeDiagnosticCollection;
    registerCompletionItemProvider(
      selector: readonly { readonly language: string; readonly scheme?: string }[],
      provider: VsCodeCompletionProvider,
      ...triggerCharacters: readonly string[]
    ): VsCodeDisposable;
    registerDefinitionProvider(
      selector: readonly { readonly language: string; readonly scheme?: string }[],
      provider: VsCodeDefinitionProvider,
    ): VsCodeDisposable;
  };
  readonly window: {
    readonly activeTextEditor?:
      | {
          readonly document: VsCodeTextDocument;
        }
      | undefined;
    createOutputChannel(name: string): VsCodeOutputChannel;
    registerTreeDataProvider<T>(
      viewId: string,
      provider: VsCodeTreeDataProvider<T>,
    ): VsCodeDisposable;
    showErrorMessage(message: string, ...items: readonly string[]): Promise<string | undefined>;
    showInformationMessage(
      message: string,
      ...items: readonly string[]
    ): Promise<string | undefined>;
    showInputBox(options: {
      readonly placeHolder?: string | undefined;
      readonly prompt?: string | undefined;
      readonly validateInput?: ((value: string) => string | undefined) | undefined;
      readonly value?: string | undefined;
    }): Promise<string | undefined>;
    showQuickPick<T extends VsCodeQuickPickItem>(
      items: readonly T[],
      options?: { readonly placeHolder?: string | undefined },
    ): Promise<T | undefined>;
    showTextDocument(
      uri: VsCodeUri,
      options?: { readonly selection?: VsCodeRange | undefined },
    ): Promise<unknown>;
    showWarningMessage(message: string, ...items: readonly string[]): Promise<string | undefined>;
  };
  readonly workspace: {
    createFileSystemWatcher(globPattern: string): VsCodeFileSystemWatcher;
    getConfiguration(section: string): VsCodeWorkspaceConfiguration;
    readonly isTrusted: boolean;
    onDidGrantWorkspaceTrust(listener: () => void): VsCodeDisposable;
    readonly workspaceFolders?: readonly VsCodeWorkspaceFolder[] | undefined;
  };
  uriFile(fsPath: string): VsCodeUri;
}
