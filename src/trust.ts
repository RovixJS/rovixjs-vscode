import { readFile } from "node:fs/promises";
import { join } from "node:path";

export interface WorkspaceTrustEvaluation {
  readonly allowed: boolean;
  readonly reason?: string | undefined;
}

export interface RovixWorkspaceDetection {
  readonly detected: boolean;
  readonly packageScope?: "@rovixjs" | "@rovixjs-internal" | undefined;
  readonly reason?: string | undefined;
}

export const UNTRUSTED_WORKSPACE_MESSAGE =
  "RovixJS CLI execution is disabled in Restricted Mode (untrusted workspace). Trust this workspace to run rovix inspect, doctor, and generate commands.";

/**
 * Evaluates whether the extension is permitted to invoke the local CLI binary.
 * Never executes project application code regardless of trust; even CLI invocation
 * requires an explicitly trusted workspace so workspace-local binaries cannot run unprompted.
 */
export function evaluateWorkspaceTrust(isTrusted: boolean): WorkspaceTrustEvaluation {
  if (!isTrusted) {
    return {
      allowed: false,
      reason: UNTRUSTED_WORKSPACE_MESSAGE,
    };
  }
  return { allowed: true };
}

export function assertTrustedWorkspace(isTrusted: boolean): void {
  const result = evaluateWorkspaceTrust(isTrusted);
  if (!result.allowed) {
    throw new Error(result.reason ?? UNTRUSTED_WORKSPACE_MESSAGE);
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Non-executing static check to determine whether a workspace root declares RovixJS dependencies.
 */
export async function detectRovixWorkspace(
  workspaceRoot: string,
): Promise<RovixWorkspaceDetection> {
  const pkgPath = join(workspaceRoot, "package.json");
  let raw: string;
  try {
    raw = await readFile(pkgPath, "utf8");
  } catch {
    return {
      detected: false,
      reason: "No package.json found in workspace root.",
    };
  }

  let pkg: unknown;
  try {
    pkg = JSON.parse(raw) as unknown;
  } catch {
    return {
      detected: false,
      reason: "Workspace package.json is not valid JSON.",
    };
  }

  if (!isPlainRecord(pkg)) {
    return {
      detected: false,
      reason: "Workspace package.json must be a JSON object.",
    };
  }

  const deps = isPlainRecord(pkg["dependencies"]) ? pkg["dependencies"] : {};
  const devDeps = isPlainRecord(pkg["devDependencies"]) ? pkg["devDependencies"] : {};
  const peerDeps = isPlainRecord(pkg["peerDependencies"]) ? pkg["peerDependencies"] : {};
  const keys = [...Object.keys(deps), ...Object.keys(devDeps), ...Object.keys(peerDeps)];

  if (keys.some((key) => key.startsWith("@rovixjs/"))) {
    return { detected: true, packageScope: "@rovixjs" };
  }
  if (keys.some((key) => key.startsWith("@rovixjs-internal/"))) {
    return { detected: true, packageScope: "@rovixjs-internal" };
  }

  return {
    detected: false,
    reason: "No @rovixjs/* or @rovixjs-internal/* dependencies found in package.json.",
  };
}
