import { isAbsolute, relative, resolve } from "node:path";

/**
 * Standalone RovixJS CLI JSON Protocol v1.0.0 contracts and fallback defaults.
 * Mirrors the versioned CLI contract exposed by @rovixjs/cli without importing
 * workspace-internal framework packages.
 */

export type CliCommand = "generate" | "doctor" | "inspect" | "protocol" | "help" | "version";

export type GeneratorType =
  | "controller"
  | "route"
  | "service"
  | "repository"
  | "middleware"
  | "guard"
  | "validator"
  | "feature";

export type ProgrammingStyle = "functional" | "class";

export const DEFAULT_GENERATOR_TYPES: readonly GeneratorType[] = [
  "controller",
  "route",
  "service",
  "repository",
  "middleware",
  "guard",
  "validator",
  "feature",
];

export const DEFAULT_PROGRAMMING_STYLES: readonly ProgrammingStyle[] = ["functional", "class"];

export interface CliProtocolCapabilities {
  readonly doctorJson: boolean;
  readonly generateDryRun: boolean;
  readonly generateJson: boolean;
  readonly staticInspect: boolean;
  readonly workspaceTrustSafe: boolean;
}

export interface CliProtocolHandshake {
  readonly capabilities: CliProtocolCapabilities;
  readonly cliVersion: string;
  readonly command: "protocol";
  readonly commands: readonly CliCommand[];
  readonly generators: readonly GeneratorType[];
  readonly protocolVersion: string;
  readonly styles: readonly ProgrammingStyle[];
  readonly supportedProtocolVersions: readonly string[];
}

export type DoctorDiagnosticStatus = "pass" | "warn" | "error" | "info";

export type DoctorCategory = "project" | "dependencies" | "configuration" | "structure" | "runtime";

export interface DoctorDiagnostic {
  readonly category: DoctorCategory;
  readonly file?: string | undefined;
  readonly message: string;
  readonly remediation?: string | undefined;
  readonly status: DoctorDiagnosticStatus;
  readonly title: string;
}

export interface DoctorReport {
  readonly diagnostics: readonly DoctorDiagnostic[];
  readonly errorCount: number;
  readonly infoCount: number;
  readonly isHealthy: boolean;
  readonly passCount: number;
  readonly projectRoot: string;
  readonly warnCount: number;
}

export type InspectedRouteSourceKind = "router" | "app" | "feature" | "route-class" | "controller";

export interface InspectedRoute {
  readonly column: number;
  readonly file: string;
  readonly fullPath: string;
  readonly handlerName?: string | undefined;
  readonly line: number;
  readonly method: string;
  readonly path: string;
  readonly sourceKind: InspectedRouteSourceKind;
}

export interface InspectedFeature {
  readonly dependencies: readonly string[];
  readonly exports: readonly string[];
  readonly file: string;
  readonly global: boolean;
  readonly line: number;
  readonly name: string;
  readonly variableName: string;
}

export interface InspectedToken {
  readonly file: string;
  readonly line: number;
  readonly tokenName: string;
  readonly variableName: string;
}

export type InspectedComponentKind = GeneratorType;

export interface InspectedComponent {
  readonly file: string;
  readonly injectTokens: readonly string[];
  readonly kind: InspectedComponentKind;
  readonly line: number;
  readonly name: string;
  readonly style: ProgrammingStyle;
}

export type InspectDiagnosticSeverity = "error" | "warn" | "info";

export interface InspectDiagnostic {
  readonly code: string;
  readonly column: number;
  readonly file: string;
  readonly line: number;
  readonly message: string;
  readonly remediation?: string | undefined;
  readonly severity: InspectDiagnosticSeverity;
}

export interface InspectReport {
  readonly cliVersion: string;
  readonly command: "inspect";
  readonly components: readonly InspectedComponent[];
  readonly diagnostics: readonly InspectDiagnostic[];
  readonly elapsedMs: number;
  readonly features: readonly InspectedFeature[];
  readonly hasTypeScript: boolean;
  readonly packageScope: "@rovixjs" | "@rovixjs-internal";
  readonly projectRoot: string;
  readonly protocolVersion: string;
  readonly routes: readonly InspectedRoute[];
  readonly rovixPackages: readonly string[];
  readonly scannedFiles: number;
  readonly skippedFiles: number;
  readonly tokens: readonly InspectedToken[];
  readonly truncated: boolean;
}

const SECRET_PATTERN =
  /((?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis|rediss|amqps?|https?):\/\/[^:\s"']+:[^@\s"']+@|Bearer\s+[A-Za-z0-9._-]+|(?:api[_-]?key|secret|password|token)\s*[:=]\s*["'][^"']{6,}["']|\b[A-Z0-9_]*(?:API_KEY|SECRET|PASSWORD|TOKEN)\s*=\s*[^\s"']{6,})/gi;

export function redactInspectSecrets(text: string): string {
  return text.replace(SECRET_PATTERN, (match) => {
    if (match.includes("://")) {
      return match.replace(/:\/\/([^:\s"']+):([^@\s"']+)@/, "://$1:***@");
    }
    if (match.toLowerCase().startsWith("bearer ")) {
      return "Bearer ***";
    }
    if (/[:=]\s*["']/.test(match)) {
      return match.replace(/[:=]\s*["'][^"']+["']/, '="***"');
    }
    return match.replace(/=\s*[^\s"']+/, "=***");
  });
}

const WINDOWS_RESERVED_NAMES = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;
const VALID_GENERATOR_NAME_REGEX = /^[A-Za-z0-9_-]+$/;

/**
 * Validates a RovixJS generator component name before passing it to the CLI subprocess.
 * Returns an error message when invalid, or undefined when valid.
 */
export function validateGeneratorInputName(name: string): string | undefined {
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    return "Component name must not be empty.";
  }
  if (trimmed.includes("\0")) {
    return "Component name must not contain null bytes.";
  }
  if (trimmed.includes("/") || trimmed.includes("\\") || trimmed.includes("..")) {
    return 'Component name must not contain path separators or ".." sequences.';
  }
  if (WINDOWS_RESERVED_NAMES.test(trimmed)) {
    return `Component name "${trimmed}" is a Windows reserved device name.`;
  }
  if (!VALID_GENERATOR_NAME_REGEX.test(trimmed)) {
    return "Component name may only contain letters, numbers, hyphens, and underscores.";
  }
  return undefined;
}

/**
 * Resolves a relative or absolute candidate path and ensures it stays within rootDir.
 * Returns undefined if the path escapes rootDir.
 */
export function resolveSafeWorkspacePath(
  rootDir: string,
  candidatePath: string,
): string | undefined {
  if (candidatePath.trim().length === 0 || candidatePath.includes("\0")) {
    return undefined;
  }
  const resolvedRoot = resolve(rootDir);
  const resolvedTarget = isAbsolute(candidatePath)
    ? resolve(candidatePath)
    : resolve(resolvedRoot, candidatePath);
  const rel = relative(resolvedRoot, resolvedTarget);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    return undefined;
  }
  return resolvedTarget;
}
