import { join } from "node:path";

import { redactInspectSecrets, resolveSafeWorkspacePath } from "./cli-protocol.js";

import type { DoctorDiagnostic, DoctorReport, InspectReport } from "./cli-protocol.js";
import type {
  VsCodeDiagnostic,
  VsCodeDiagnosticCollection,
  VsCodeDiagnosticSeverity,
  VsCodeDisposable,
  VsCodeHost,
  VsCodeTreeDataProvider,
  VsCodeTreeItem,
} from "./vscode-api.js";

export interface DiagnosticsSnapshot {
  readonly doctorReport?: DoctorReport | undefined;
  readonly inspectReport?: InspectReport | undefined;
}

function mapDoctorSeverity(status: DoctorDiagnostic["status"]): VsCodeDiagnosticSeverity {
  switch (status) {
    case "error":
      return 0;
    case "warn":
      return 1;
    case "info":
    case "pass":
      return 2;
  }
}

function mapInspectSeverity(severity: "error" | "warn" | "info"): VsCodeDiagnosticSeverity {
  switch (severity) {
    case "error":
      return 0;
    case "warn":
      return 1;
    case "info":
      return 2;
  }
}

export function applyWorkspaceDiagnostics(
  host: VsCodeHost,
  collection: VsCodeDiagnosticCollection,
  workspaceRoot: string,
  snapshot: DiagnosticsSnapshot,
): number {
  collection.clear();
  const byFile = new Map<string, VsCodeDiagnostic[]>();

  const pushDiagnostic = (filePath: string, diag: VsCodeDiagnostic): void => {
    const existing = byFile.get(filePath);
    if (existing !== undefined) {
      existing.push(diag);
    } else {
      byFile.set(filePath, [diag]);
    }
  };

  if (snapshot.inspectReport !== undefined) {
    for (const diag of snapshot.inspectReport.diagnostics) {
      const targetFile =
        diag.file === "."
          ? join(workspaceRoot, "package.json")
          : resolveSafeWorkspacePath(snapshot.inspectReport.projectRoot, diag.file);
      if (targetFile === undefined) {
        continue;
      }
      const lineIdx = Math.max(0, diag.line - 1);
      const colIdx = Math.max(0, diag.column - 1);
      const message = diag.remediation
        ? `${redactInspectSecrets(diag.message)} Remediation: ${redactInspectSecrets(diag.remediation)}`
        : redactInspectSecrets(diag.message);

      pushDiagnostic(targetFile, {
        code: diag.code,
        message,
        range: {
          end: { character: colIdx + 1, line: lineIdx },
          start: { character: colIdx, line: lineIdx },
        },
        severity: mapInspectSeverity(diag.severity),
        source: "rovix-inspect",
      });
    }
  }

  if (snapshot.doctorReport !== undefined) {
    for (const diag of snapshot.doctorReport.diagnostics) {
      if (diag.status !== "error" && diag.status !== "warn") {
        continue;
      }
      const targetFile =
        diag.file !== undefined
          ? (resolveSafeWorkspacePath(workspaceRoot, diag.file) ??
            join(workspaceRoot, "package.json"))
          : join(workspaceRoot, "package.json");
      const message = diag.remediation
        ? `[${diag.title}] ${redactInspectSecrets(diag.message)} Remediation: ${redactInspectSecrets(diag.remediation)}`
        : `[${diag.title}] ${redactInspectSecrets(diag.message)}`;

      pushDiagnostic(targetFile, {
        code: `doctor:${diag.category}`,
        message,
        range: {
          end: { character: 1, line: 0 },
          start: { character: 0, line: 0 },
        },
        severity: mapDoctorSeverity(diag.status),
        source: "rovix-doctor",
      });
    }
  }

  let total = 0;
  for (const [filePath, diags] of byFile.entries()) {
    collection.set(host.uriFile(filePath), diags);
    total += diags.length;
  }

  return total;
}

export interface DiagnosticTreeEntry {
  readonly column?: number | undefined;
  readonly file?: string | undefined;
  readonly label: string;
  readonly line?: number | undefined;
  readonly remediation?: string | undefined;
  readonly severity: "pass" | "warn" | "error" | "info";
  readonly source: "doctor" | "inspect" | "trust" | "compatibility";
}

export class RovixDiagnosticsTreeProvider implements VsCodeTreeDataProvider<DiagnosticTreeEntry> {
  private entries: readonly DiagnosticTreeEntry[] = [];
  private readonly host: VsCodeHost;
  private readonly listeners = new Set<(e: DiagnosticTreeEntry | undefined) => void>();

  constructor(host: VsCodeHost) {
    this.host = host;
  }

  readonly onDidChangeTreeData = (
    listener: (e: DiagnosticTreeEntry | undefined) => void,
  ): VsCodeDisposable => {
    this.listeners.add(listener);
    return {
      dispose: () => {
        this.listeners.delete(listener);
      },
    };
  };

  setEntries(entries: readonly DiagnosticTreeEntry[]): void {
    this.entries = entries;
    for (const listener of this.listeners) {
      listener(undefined);
    }
  }

  getChildren(element?: DiagnosticTreeEntry): readonly DiagnosticTreeEntry[] {
    if (element !== undefined) {
      return [];
    }
    return this.entries;
  }

  getTreeItem(element: DiagnosticTreeEntry): VsCodeTreeItem {
    const safeLabel = redactInspectSecrets(element.label);
    const safeRemediation =
      element.remediation !== undefined ? redactInspectSecrets(element.remediation) : undefined;
    const item = this.host.createTreeItem(safeLabel, 0);
    item.description = `[${element.severity.toUpperCase()}] ${element.source}`;
    item.tooltip =
      safeRemediation !== undefined ? `${safeLabel}\nRemediation: ${safeRemediation}` : safeLabel;
    if (element.file !== undefined) {
      item.command = {
        arguments: [element.file, element.line ?? 1, element.column ?? 1],
        command: "rovix.navigateToLocation",
        title: "Open File",
      };
    }
    return item;
  }
}
