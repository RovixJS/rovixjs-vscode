import { stat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

import { DEFAULT_GENERATOR_TYPES, DEFAULT_PROGRAMMING_STYLES } from "./cli-protocol.js";
import {
  applyWorkspaceDiagnostics,
  type DiagnosticTreeEntry,
  type RovixDiagnosticsTreeProvider,
} from "./diagnostics.js";
import { findRelatedFiles } from "./navigation.js";
import { RovixCliClient, type CliCompatibilityResult } from "./protocol.js";
import {
  detectRovixWorkspace,
  evaluateWorkspaceTrust,
  UNTRUSTED_WORKSPACE_MESSAGE,
} from "./trust.js";

import type { GeneratorType, InspectReport, ProgrammingStyle } from "./cli-protocol.js";
import type { RovixCompletionProvider } from "./completion.js";
import type { RovixTokenDefinitionProvider } from "./navigation.js";
import type { RovixFeaturesTreeProvider, RovixRoutesTreeProvider } from "./routeTree.js";
import type { VsCodeDiagnosticCollection, VsCodeHost, VsCodeOutputChannel } from "./vscode-api.js";

export interface ExtensionState {
  readonly completionProvider: RovixCompletionProvider;
  readonly definitionProvider: RovixTokenDefinitionProvider;
  readonly diagnosticCollection: VsCodeDiagnosticCollection;
  readonly diagnosticsTree: RovixDiagnosticsTreeProvider;
  readonly featuresTree: RovixFeaturesTreeProvider;
  lastCompatibility?: CliCompatibilityResult | undefined;
  lastInspectReport?: InspectReport | undefined;
  readonly outputChannel: VsCodeOutputChannel;
  readonly routesTree: RovixRoutesTreeProvider;
}

export function getWorkspaceRoot(host: VsCodeHost): string | undefined {
  return host.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

export function createCliClientForWorkspace(
  host: VsCodeHost,
  workspaceRoot: string,
): RovixCliClient {
  const config = host.workspace.getConfiguration("rovix");
  const cliPath = config.get<string>("cliPath", "");
  return new RovixCliClient({
    configuredCliPath: cliPath.length > 0 ? cliPath : undefined,
    workspaceRoot,
  });
}

export async function refreshWorkspaceView(
  host: VsCodeHost,
  state: ExtensionState,
  options: {
    readonly includeDoctor?: boolean | undefined;
    readonly silent?: boolean | undefined;
  } = {},
): Promise<boolean> {
  const workspaceRoot = getWorkspaceRoot(host);
  if (workspaceRoot === undefined) {
    return false;
  }

  const trust = evaluateWorkspaceTrust(host.workspace.isTrusted);
  if (!trust.allowed) {
    state.routesTree.setReport(undefined);
    state.featuresTree.setReport(undefined);
    state.completionProvider.setReport(undefined);
    state.definitionProvider.setReport(undefined);
    state.diagnosticCollection.clear();
    state.diagnosticsTree.setEntries([
      {
        label: UNTRUSTED_WORKSPACE_MESSAGE,
        remediation: "Trust the workspace in VS Code to enable CLI inspection and generators.",
        severity: "warn",
        source: "trust",
      },
    ]);
    if (!options.silent) {
      await host.window.showWarningMessage(UNTRUSTED_WORKSPACE_MESSAGE);
    }
    return false;
  }

  const config = host.workspace.getConfiguration("rovix");
  const configuredCliPath = config.get<string>("cliPath", "");

  if (options.silent && configuredCliPath.trim().length === 0) {
    const detection = await detectRovixWorkspace(workspaceRoot);
    if (!detection.detected) {
      state.routesTree.setReport(undefined);
      state.featuresTree.setReport(undefined);
      state.completionProvider.setReport(undefined);
      state.definitionProvider.setReport(undefined);
      state.diagnosticCollection.clear();
      state.diagnosticsTree.setEntries([
        {
          label: detection.reason ?? "No RovixJS project detected in this workspace.",
          remediation: "Install @rovixjs/core or scaffold a project with create-rovixjs.",
          severity: "info",
          source: "inspect",
        },
      ]);
      return false;
    }
  }

  const client = createCliClientForWorkspace(host, workspaceRoot);
  const compat = await client.checkCompatibility();
  state.lastCompatibility = compat;

  if (!compat.compatible) {
    state.outputChannel.appendLine(`[compatibility] ${compat.message}`);
    state.diagnosticsTree.setEntries([
      {
        label: compat.message,
        remediation: compat.remediation,
        severity: "error",
        source: "compatibility",
      },
    ]);
    if (!options.silent) {
      await host.window.showErrorMessage(
        compat.remediation ? `${compat.message} ${compat.remediation}` : compat.message,
      );
    }
    return false;
  }

  const maxFiles = config.get<number>("maxInspectFiles", 500);
  const enableDiagnostics = config.get<boolean>("enableDiagnostics", true);

  const inspectResult = await client.inspect(maxFiles);
  if (!inspectResult.ok || inspectResult.data === undefined) {
    const errDetail = inspectResult.error ?? "Unknown error";
    state.outputChannel.appendLine(`[inspect] Failed: ${errDetail}`);
    state.routesTree.setReport(undefined);
    state.featuresTree.setReport(undefined);
    state.completionProvider.setReport(undefined);
    state.definitionProvider.setReport(undefined);
    state.diagnosticCollection.clear();
    state.diagnosticsTree.setEntries([
      {
        label: `Workspace inspection failed: ${errDetail}`,
        remediation: "Run 'rovix inspect --json' in the terminal or verify rovix.cliPath.",
        severity: "error",
        source: "inspect",
      },
    ]);
    return false;
  }

  const inspectReport = inspectResult.data;
  state.lastInspectReport = inspectReport;
  state.routesTree.setReport(inspectReport);
  state.featuresTree.setReport(inspectReport);
  state.completionProvider.setReport(inspectReport);
  state.definitionProvider.setReport(inspectReport);

  const doctorResult = options.includeDoctor ? await client.doctor() : undefined;
  const doctorReport = doctorResult?.data;

  if (enableDiagnostics) {
    applyWorkspaceDiagnostics(host, state.diagnosticCollection, workspaceRoot, {
      doctorReport,
      inspectReport,
    });
  } else {
    state.diagnosticCollection.clear();
  }

  const treeEntries: DiagnosticTreeEntry[] = [];
  for (const diag of inspectReport.diagnostics) {
    treeEntries.push({
      file: diag.file === "." ? undefined : join(inspectReport.projectRoot, diag.file),
      label: `${diag.code}: ${diag.message}`,
      remediation: diag.remediation,
      severity: diag.severity,
      source: "inspect",
    });
  }
  if (doctorReport !== undefined) {
    for (const diag of doctorReport.diagnostics) {
      treeEntries.push({
        file: diag.file,
        label: `${diag.title}: ${diag.message}`,
        remediation: diag.remediation,
        severity: diag.status,
        source: "doctor",
      });
    }
  }
  state.diagnosticsTree.setEntries(treeEntries);
  state.outputChannel.appendLine(
    `[inspect] Scanned ${String(inspectReport.scannedFiles)} file(s) in ${String(inspectReport.elapsedMs)}ms (${String(inspectReport.routes.length)} routes, ${String(inspectReport.features.length)} features).`,
  );

  return true;
}

async function resolveGenerateTargetDirectory(
  workspaceRoot: string,
  targetPath?: string,
): Promise<string | undefined> {
  if (targetPath === undefined || targetPath.trim().length === 0) {
    return undefined;
  }

  const resolvedTarget = resolve(targetPath);
  let targetDir = resolvedTarget;
  try {
    const info = await stat(resolvedTarget);
    if (!info.isDirectory()) {
      targetDir = dirname(resolvedTarget);
    }
  } catch {
    return undefined;
  }

  const rel = relative(resolve(workspaceRoot), targetDir);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    return undefined;
  }

  return targetDir;
}

export async function runGenerateCommand(
  host: VsCodeHost,
  state: ExtensionState,
  targetUri?: { readonly fsPath?: string | undefined },
): Promise<boolean> {
  const workspaceRoot = getWorkspaceRoot(host);
  if (workspaceRoot === undefined) {
    await host.window.showErrorMessage("Open a RovixJS workspace folder before generating files.");
    return false;
  }

  const trust = evaluateWorkspaceTrust(host.workspace.isTrusted);
  if (!trust.allowed) {
    await host.window.showWarningMessage(UNTRUSTED_WORKSPACE_MESSAGE);
    return false;
  }

  const client = createCliClientForWorkspace(host, workspaceRoot);
  const compat = await client.checkCompatibility();
  if (!compat.compatible) {
    await host.window.showErrorMessage(compat.message);
    return false;
  }

  const availableGenerators =
    compat.generators !== undefined && compat.generators.length > 0
      ? compat.generators
      : DEFAULT_GENERATOR_TYPES;
  const availableStyles =
    compat.styles !== undefined && compat.styles.length > 0
      ? compat.styles
      : DEFAULT_PROGRAMMING_STYLES;

  const pickedType = await host.window.showQuickPick(
    availableGenerators.map((type) => ({
      description: `Generate a RovixJS ${type}`,
      label: type,
      value: type,
    })),
    { placeHolder: "Select RovixJS component type to generate" },
  );
  if (pickedType === undefined) {
    return false;
  }
  const generatorType: GeneratorType = pickedType.value;

  const rawName = await host.window.showInputBox({
    placeHolder: "e.g. users or order-items",
    prompt: `Enter ${generatorType} name`,
  });
  if (rawName === undefined || rawName.trim().length === 0) {
    return false;
  }

  const config = host.workspace.getConfiguration("rovix");
  const defaultStyle = config.get<ProgrammingStyle>("preferredStyle", "functional");
  const pickedStyle = await host.window.showQuickPick(
    availableStyles.map((style) => ({
      description: style === defaultStyle ? "Configured default" : undefined,
      label: style,
      value: style,
    })),
    { placeHolder: "Select programming style" },
  );
  if (pickedStyle === undefined) {
    return false;
  }
  const style: ProgrammingStyle = pickedStyle.value;

  const customDir = await resolveGenerateTargetDirectory(workspaceRoot, targetUri?.fsPath);
  const genResult = await client.generate({
    directory: customDir,
    name: rawName.trim(),
    style,
    type: generatorType,
  });

  if (!genResult.ok || genResult.data === undefined || !genResult.data.success) {
    const errMsg = genResult.data?.error ?? genResult.error ?? "Generation failed.";
    await host.window.showErrorMessage(`RovixJS generate failed: ${errMsg}`);
    return false;
  }

  await refreshWorkspaceView(host, state, { silent: true });

  const firstFile = genResult.data.writtenFiles[0];
  if (firstFile !== undefined) {
    await host.window.showTextDocument(host.uriFile(join(workspaceRoot, firstFile)));
  }

  await host.window.showInformationMessage(
    `Generated ${generatorType} "${rawName.trim()}" (${String(genResult.data.writtenFiles.length)} file(s)).`,
  );
  return true;
}

export async function runDoctorCommand(host: VsCodeHost, state: ExtensionState): Promise<boolean> {
  const ok = await refreshWorkspaceView(host, state, { includeDoctor: true, silent: false });
  if (ok) {
    await host.window.showInformationMessage("RovixJS Doctor scan completed.");
  }
  return ok;
}

export async function runCheckCompatibilityCommand(
  host: VsCodeHost,
  state: ExtensionState,
): Promise<CliCompatibilityResult | undefined> {
  const workspaceRoot = getWorkspaceRoot(host);
  if (workspaceRoot === undefined) {
    await host.window.showErrorMessage("Open a workspace folder to check CLI compatibility.");
    return undefined;
  }

  const trust = evaluateWorkspaceTrust(host.workspace.isTrusted);
  if (!trust.allowed) {
    await host.window.showWarningMessage(UNTRUSTED_WORKSPACE_MESSAGE);
    return undefined;
  }

  const client = createCliClientForWorkspace(host, workspaceRoot);
  const compat = await client.checkCompatibility();
  state.lastCompatibility = compat;

  if (compat.compatible) {
    await host.window.showInformationMessage(compat.message);
  } else {
    await host.window.showErrorMessage(
      compat.remediation ? `${compat.message} ${compat.remediation}` : compat.message,
    );
  }
  return compat;
}

export async function runOpenRelatedFileCommand(host: VsCodeHost): Promise<boolean> {
  const activeFile = host.window.activeTextEditor?.document.uri.fsPath;
  if (activeFile === undefined) {
    await host.window.showInformationMessage("Open a RovixJS feature file to navigate.");
    return false;
  }

  const related = await findRelatedFiles(activeFile);
  if (related.length === 0) {
    await host.window.showInformationMessage("No related feature files found in this directory.");
    return false;
  }

  const picked = await host.window.showQuickPick(
    related.map((item) => ({
      description: item.role,
      label: item.label,
      value: item.absolutePath,
    })),
    { placeHolder: "Open related RovixJS file" },
  );
  if (picked === undefined) {
    return false;
  }

  await host.window.showTextDocument(host.uriFile(picked.value));
  return true;
}
