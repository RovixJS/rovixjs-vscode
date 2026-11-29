import { access, readdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import { resolveSafeWorkspacePath } from "./cli-protocol.js";

import type { InspectReport } from "./cli-protocol.js";
import type {
  VsCodeDefinitionProvider,
  VsCodeHost,
  VsCodeLocation,
  VsCodePosition,
  VsCodeTextDocument,
} from "./vscode-api.js";

const FEATURE_ROLES = [
  "feature",
  "route",
  "controller",
  "service",
  "repository",
  "validator",
  "middleware",
  "guard",
  "test",
  "spec",
] as const;

const SOURCE_EXTENSIONS = [".ts", ".mts", ".js", ".mjs"] as const;

export interface RelatedFileCandidate {
  readonly absolutePath: string;
  readonly label: string;
  readonly role: string;
}

export function extractFeatureStem(filePath: string): string {
  const fileName = basename(filePath);
  for (const role of FEATURE_ROLES) {
    for (const ext of SOURCE_EXTENSIONS) {
      const suffix = `.${role}${ext}`;
      if (fileName.endsWith(suffix)) {
        return fileName.slice(0, fileName.length - suffix.length);
      }
    }
  }
  return fileName.replace(/\.(?:ts|mts|js|mjs)$/, "");
}

export async function findRelatedFiles(
  currentFilePath: string,
): Promise<readonly RelatedFileCandidate[]> {
  const dir = dirname(currentFilePath);
  const currentBase = basename(currentFilePath);
  const stem = extractFeatureStem(currentFilePath);

  const candidates: RelatedFileCandidate[] = [];
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return [];
  }

  for (const entry of entries.sort()) {
    if (entry === currentBase) continue;
    let matchedRole: string | undefined;
    for (const role of FEATURE_ROLES) {
      for (const ext of SOURCE_EXTENSIONS) {
        if (entry === `${stem}.${role}${ext}`) {
          matchedRole = role;
          break;
        }
      }
      if (matchedRole !== undefined) break;
    }
    if (matchedRole === undefined) continue;

    const full = join(dir, entry);
    try {
      await access(full);
      candidates.push({
        absolutePath: full,
        label: entry,
        role: matchedRole,
      });
    } catch {
      // Ignore inaccessible files
    }
  }

  return candidates;
}

export class RovixTokenDefinitionProvider implements VsCodeDefinitionProvider {
  private readonly host: VsCodeHost;
  private report: InspectReport | undefined;

  constructor(host: VsCodeHost) {
    this.host = host;
  }

  setReport(report: InspectReport | undefined): void {
    this.report = report;
  }

  provideDefinition(
    document: VsCodeTextDocument,
    position: VsCodePosition,
  ): VsCodeLocation | undefined {
    if (this.report === undefined) {
      return undefined;
    }

    const lineText = document.lineAt(position.line).text;
    const wordRange = document.getWordRangeAtPosition?.(position);
    let symbol = "";
    if (wordRange !== undefined) {
      symbol = document.getText(wordRange);
    } else {
      const left = lineText.slice(0, position.character).match(/[A-Za-z0-9_$]+$/)?.[0] ?? "";
      const right = lineText.slice(position.character).match(/^[A-Za-z0-9_$]+/)?.[0] ?? "";
      symbol = `${left}${right}`;
    }

    if (symbol.length === 0) {
      return undefined;
    }

    const token = this.report.tokens.find((t) => t.variableName === symbol);
    if (token !== undefined) {
      const targetPath = resolveSafeWorkspacePath(this.report.projectRoot, token.file);
      if (targetPath === undefined) return undefined;
      const lineIndex = Math.max(0, token.line - 1);
      return {
        range: {
          end: { character: 0, line: lineIndex },
          start: { character: 0, line: lineIndex },
        },
        uri: this.host.uriFile(targetPath),
      };
    }

    const component = this.report.components.find((c) => c.name === symbol);
    if (component !== undefined) {
      const targetPath = resolveSafeWorkspacePath(this.report.projectRoot, component.file);
      if (targetPath === undefined) return undefined;
      const lineIndex = Math.max(0, component.line - 1);
      return {
        range: {
          end: { character: 0, line: lineIndex },
          start: { character: 0, line: lineIndex },
        },
        uri: this.host.uriFile(targetPath),
      };
    }

    const feature = this.report.features.find((f) => f.variableName === symbol);
    if (feature !== undefined) {
      const targetPath = resolveSafeWorkspacePath(this.report.projectRoot, feature.file);
      if (targetPath === undefined) return undefined;
      const lineIndex = Math.max(0, feature.line - 1);
      return {
        range: {
          end: { character: 0, line: lineIndex },
          start: { character: 0, line: lineIndex },
        },
        uri: this.host.uriFile(targetPath),
      };
    }

    return undefined;
  }
}
