import { stat } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";

import {
  DEFAULT_GENERATOR_TYPES,
  DEFAULT_PROGRAMMING_STYLES,
  redactInspectSecrets,
  resolveSafeWorkspacePath,
  validateGeneratorInputName,
} from "./cli-protocol.js";
import {
  applyWorkspaceDiagnostics,
  type DiagnosticTreeEntry,
  type RovixDiagnosticsTreeProvider,
} from "./diagnostics.js";
import { findRelatedFiles } from "./navigation.js";
import {
  EXPECTED_CLI_PROTOCOL_MAJOR,
  EXTENSION_SUPPORTED_PROTOCOL_RANGE,
  RovixCliClient,
  type CliCompatibilityResult,
} from "./protocol.js";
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
  lastCompatCliPath?: string | undefined;
  lastCompatibility?: CliCompatibilityResult | undefined;
  lastDoctorHealthy?: boolean | undefined;
  lastInspectReport?: InspectReport | undefined;
  readonly outputChannel: VsCodeOutputChannel;
  readonly routesTree: RovixRoutesTreeProvider;
}

export function getWorkspaceRoot(host: VsCodeHost, candidatePath?: string): string | undefined {
  const folders = host.workspace.workspaceFolders;
  if (folders === undefined || folders.length === 0) {
    return undefined;
  }
  if (candidatePath !== undefined && candidatePath.length > 0) {
    for (const folder of folders) {
      if (resolveSafeWorkspacePath(folder.uri.fsPath, candidatePath) !== undefined) {
        return folder.uri.fsPath;
      }
    }
  }
  return folders[0]?.uri.fsPath;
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
  const canReuseCompatibility =
    options.silent === true &&
    state.lastCompatibility?.compatible === true &&
    state.lastCompatCliPath === configuredCliPath;

  if (!canReuseCompatibility) {
    const compat = await client.checkCompatibility();
    state.lastCompatibility = compat;
    state.lastCompatCliPath = configuredCliPath;

    if (!compat.compatible) {
      const safeMessage = redactInspectSecrets(compat.message);
      const safeRemediation =
        compat.remediation !== undefined ? redactInspectSecrets(compat.remediation) : undefined;
      state.outputChannel.appendLine(`[compatibility] ${safeMessage}`);
      state.diagnosticsTree.setEntries([
        {
          label: safeMessage,
          remediation: safeRemediation,
          severity: "error",
          source: "compatibility",
        },
      ]);
      if (!options.silent) {
        await host.window.showErrorMessage(
          safeRemediation ? `${safeMessage} ${safeRemediation}` : safeMessage,
        );
      }
      return false;
    }
  }

  const rawMaxFiles = config.get<number>("maxInspectFiles", 500);
  const maxFiles = Math.max(
    1,
    Math.min(5000, Math.floor(Number.isFinite(rawMaxFiles) ? rawMaxFiles : 500)),
  );
  const enableDiagnostics = config.get<boolean>("enableDiagnostics", true);

  const inspectResult = await client.inspect(maxFiles);
  if (!inspectResult.ok || inspectResult.data === undefined) {
    const errDetail = redactInspectSecrets(inspectResult.error ?? "Unknown error");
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
    if (!options.silent) {
      await host.window.showErrorMessage(`RovixJS inspection failed: ${errDetail}`);
    }
    return false;
  }

  const inspectReport = inspectResult.data;
  const rawProtocolVersion =
    typeof inspectReport.protocolVersion === "string" ? inspectReport.protocolVersion : "";
  const inspectMajorMatch = /^(\d+)\./.exec(rawProtocolVersion);
  const inspectMajor = inspectMajorMatch ? Number.parseInt(inspectMajorMatch[1] ?? "0", 10) : NaN;
  if (inspectMajor !== EXPECTED_CLI_PROTOCOL_MAJOR) {
    const mismatchMsg = `Incompatible CLI protocol version "${rawProtocolVersion}". Extension requires protocol ${EXTENSION_SUPPORTED_PROTOCOL_RANGE}.`;
    state.lastCompatibility = {
      cliVersion: inspectReport.cliVersion,
      compatible: false,
      message: mismatchMsg,
      protocolVersion: inspectReport.protocolVersion,
    };
    state.outputChannel.appendLine(`[compatibility] ${mismatchMsg}`);
    state.diagnosticsTree.setEntries([
      {
        label: mismatchMsg,
        severity: "error",
        source: "compatibility",
      },
    ]);
    return false;
  }

  state.lastInspectReport = inspectReport;
  state.routesTree.setReport(inspectReport);
  state.featuresTree.setReport(inspectReport);
  state.completionProvider.setReport(inspectReport);
  state.definitionProvider.setReport(inspectReport);

  const doctorResult = options.includeDoctor ? await client.doctor() : undefined;
  const doctorReport = doctorResult?.data;
  if (doctorReport !== undefined) {
    state.lastDoctorHealthy = doctorReport.isHealthy;
  } else if (options.includeDoctor) {
    state.lastDoctorHealthy = false;
  }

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
    const safeFile =
      diag.file === "."
        ? undefined
        : resolveSafeWorkspacePath(inspectReport.projectRoot, diag.file);
    treeEntries.push({
      column: diag.column,
      file: safeFile,
      label: redactInspectSecrets(`${diag.code}: ${diag.message}`),
      line: diag.line,
      remediation:
        diag.remediation !== undefined ? redactInspectSecrets(diag.remediation) : undefined,
      severity: diag.severity,
      source: "inspect",
    });
  }
  if (doctorReport !== undefined) {
    for (const diag of doctorReport.diagnostics) {
      const safeFile =
        diag.file !== undefined ? resolveSafeWorkspacePath(workspaceRoot, diag.file) : undefined;
      treeEntries.push({
        file: safeFile,
        label: redactInspectSecrets(`${diag.title}: ${diag.message}`),
        remediation:
          diag.remediation !== undefined ? redactInspectSecrets(diag.remediation) : undefined,
        severity: diag.status,
        source: "doctor",
      });
    }
  } else if (options.includeDoctor && doctorResult !== undefined && !doctorResult.ok) {
    const doctorErr = redactInspectSecrets(doctorResult.error ?? "Doctor execution failed.");
    state.outputChannel.appendLine(`[doctor] Failed: ${doctorErr}`);
    treeEntries.push({
      label: `Doctor scan failed: ${doctorErr}`,
      remediation: "Run 'rovix doctor --json' in the terminal to inspect details.",
      severity: "error",
      source: "doctor",
    });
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
  targetUri?: unknown,
): Promise<boolean> {
  const targetFsPath =
    typeof targetUri === "object" &&
    targetUri !== null &&
    "fsPath" in targetUri &&
    typeof (targetUri as { readonly fsPath?: unknown }).fsPath === "string"
      ? (targetUri as { readonly fsPath: string }).fsPath
      : undefined;

  const workspaceRoot = getWorkspaceRoot(host, targetFsPath);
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
    await host.window.showErrorMessage(redactInspectSecrets(compat.message));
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
    validateInput: (value) => validateGeneratorInputName(value),
  });
  if (rawName === undefined || rawName.trim().length === 0) {
    return false;
  }

  const trimmedName = rawName.trim();
  const nameError = validateGeneratorInputName(trimmedName);
  if (nameError !== undefined) {
    await host.window.showErrorMessage(`Invalid ${generatorType} name: ${nameError}`);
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

  const customDir = await resolveGenerateTargetDirectory(workspaceRoot, targetFsPath);
  const genResult = await client.generate({
    directory: customDir,
    name: trimmedName,
    style,
    type: generatorType,
  });

  if (!genResult.ok || genResult.data === undefined || !genResult.data.success) {
    const errMsg = redactInspectSecrets(
      genResult.data?.error ?? genResult.error ?? "Generation failed.",
    );
    await host.window.showErrorMessage(`RovixJS generate failed: ${errMsg}`);
    return false;
  }

  await refreshWorkspaceView(host, state, { silent: true });

  const firstFile = genResult.data.writtenFiles[0];
  if (firstFile !== undefined) {
    const safeFile = resolveSafeWorkspacePath(workspaceRoot, firstFile);
    if (safeFile !== undefined) {
      await host.window.showTextDocument(host.uriFile(safeFile));
    }
  }

  await host.window.showInformationMessage(
    `Generated ${generatorType} "${trimmedName}" (${String(genResult.data.writtenFiles.length)} file(s)).`,
  );
  return true;
}

export async function runDoctorCommand(host: VsCodeHost, state: ExtensionState): Promise<boolean> {
  const ok = await refreshWorkspaceView(host, state, { includeDoctor: true, silent: false });
  if (ok) {
    if (state.lastDoctorHealthy === false) {
      await host.window.showWarningMessage(
        "RovixJS Doctor scan completed with errors. Review Project Health for details.",
      );
    } else {
      await host.window.showInformationMessage("RovixJS Doctor scan completed.");
    }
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
