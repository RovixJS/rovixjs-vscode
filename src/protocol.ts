import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import { createRequire } from "node:module";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";

import {
  redactInspectSecrets,
  type CliProtocolHandshake,
  type DoctorReport,
  type GeneratorType,
  type InspectReport,
  type ProgrammingStyle,
} from "./cli-protocol.js";

const execFileAsync = promisify(execFile);

export const EXPECTED_CLI_PROTOCOL_MAJOR = 1;
export const EXTENSION_SUPPORTED_PROTOCOL_RANGE = "^1.0.0";
const DEFAULT_CLI_TIMEOUT_MS = 15_000;
const MAX_CLI_BUFFER_BYTES = 4 * 1024 * 1024;

export interface CliCompatibilityResult {
  readonly cliVersion?: string | undefined;
  readonly compatible: boolean;
  readonly generators?: readonly GeneratorType[] | undefined;
  readonly message: string;
  readonly protocolVersion?: string | undefined;
  readonly remediation?: string | undefined;
  readonly styles?: readonly ProgrammingStyle[] | undefined;
}

export interface CliCommandResult<T> {
  readonly data?: T | undefined;
  readonly error?: string | undefined;
  readonly exitCode: number;
  readonly ok: boolean;
}

export interface GenerateCliInput {
  readonly directory?: string | undefined;
  readonly dryRun?: boolean | undefined;
  readonly name: string;
  readonly overwrite?: boolean | undefined;
  readonly style?: ProgrammingStyle | undefined;
  readonly type: GeneratorType;
}

export interface GenerateCliJsonPayload {
  readonly cliVersion: string;
  readonly command: "generate";
  readonly dryRun: boolean;
  readonly error?: string | undefined;
  readonly files: readonly { readonly content: string; readonly path: string }[];
  readonly name: string;
  readonly protocolVersion: string;
  readonly skippedFiles: readonly string[];
  readonly style?: ProgrammingStyle | undefined;
  readonly success: boolean;
  readonly type: GeneratorType;
  readonly writtenFiles: readonly string[];
}

export type DoctorCliJsonPayload = DoctorReport & {
  readonly cliVersion?: string | undefined;
  readonly command?: "doctor" | undefined;
  readonly protocolVersion?: string | undefined;
};

function parseSemverMajorMinor(version: string): { major: number; minor: number } | undefined {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version.trim());
  if (!match) {
    return undefined;
  }
  return {
    major: Number.parseInt(match[1] ?? "0", 10),
    minor: Number.parseInt(match[2] ?? "0", 10),
  };
}

export function checkProtocolCompatibility(
  handshake: CliProtocolHandshake,
): CliCompatibilityResult {
  const parsed = parseSemverMajorMinor(handshake.protocolVersion);
  if (!parsed) {
    return {
      cliVersion: handshake.cliVersion,
      compatible: false,
      message: `Unrecognized CLI protocol version "${handshake.protocolVersion}".`,
      protocolVersion: handshake.protocolVersion,
      remediation: "Upgrade @rovixjs/cli to a version supporting protocol 1.x.",
    };
  }

  if (parsed.major !== EXPECTED_CLI_PROTOCOL_MAJOR) {
    return {
      cliVersion: handshake.cliVersion,
      compatible: false,
      message: `Incompatible CLI protocol version "${handshake.protocolVersion}". Extension requires protocol ${EXTENSION_SUPPORTED_PROTOCOL_RANGE}.`,
      protocolVersion: handshake.protocolVersion,
      remediation:
        parsed.major < EXPECTED_CLI_PROTOCOL_MAJOR
          ? "Upgrade @rovixjs/cli in this project to match the extension."
          : "Update the RovixJS VS Code extension to support the newer CLI protocol.",
    };
  }

  if (!handshake.capabilities.staticInspect) {
    return {
      cliVersion: handshake.cliVersion,
      compatible: false,
      message: `CLI v${handshake.cliVersion} does not support staticInspect capability required by this extension.`,
      protocolVersion: handshake.protocolVersion,
      remediation: "Upgrade @rovixjs/cli to a version supporting staticInspect.",
    };
  }

  return {
    cliVersion: handshake.cliVersion,
    compatible: true,
    generators: handshake.generators,
    message: `CLI v${handshake.cliVersion} (protocol v${handshake.protocolVersion}) is compatible.`,
    protocolVersion: handshake.protocolVersion,
    styles: handshake.styles,
  };
}

export type CliRunnerFn = (
  command: string,
  args: readonly string[],
  cwd: string,
) => Promise<{ readonly exitCode: number; readonly stderr: string; readonly stdout: string }>;

const UNSAFE_WINDOWS_BATCH_CHARS = /[\r\n\0&|<>^%!"]/;

function quoteWindowsBatchToken(token: string): string {
  return /\s/.test(token) ? `"${token}"` : token;
}

async function defaultCliRunner(
  command: string,
  args: readonly string[],
  cwd: string,
): Promise<{ readonly exitCode: number; readonly stderr: string; readonly stdout: string }> {
  try {
    const needsWindowsBatchShell = process.platform === "win32" && /\.(?:cmd|bat)$/i.test(command);
    if (needsWindowsBatchShell) {
      for (const token of [command, ...args]) {
        if (UNSAFE_WINDOWS_BATCH_CHARS.test(token)) {
          return {
            exitCode: 1,
            stderr: "Refused to execute Windows batch CLI with unsafe shell characters.",
            stdout: "",
          };
        }
      }
      const cmdExe = process.env["ComSpec"] ?? "cmd.exe";
      const commandLine = [command, ...args].map(quoteWindowsBatchToken).join(" ");
      const result = await execFileAsync(cmdExe, ["/d", "/s", "/c", `"${commandLine}"`], {
        cwd,
        encoding: "utf8",
        maxBuffer: MAX_CLI_BUFFER_BYTES,
        shell: false,
        timeout: DEFAULT_CLI_TIMEOUT_MS,
        windowsHide: true,
        windowsVerbatimArguments: true,
      });
      return {
        exitCode: 0,
        stderr: result.stderr,
        stdout: result.stdout,
      };
    }

    const result = await execFileAsync(command, [...args], {
      cwd,
      encoding: "utf8",
      maxBuffer: MAX_CLI_BUFFER_BYTES,
      shell: false,
      timeout: DEFAULT_CLI_TIMEOUT_MS,
      windowsHide: true,
    });
    return {
      exitCode: 0,
      stderr: result.stderr,
      stdout: result.stdout,
    };
  } catch (error: unknown) {
    const err = error as {
      code?: number | string | undefined;
      killed?: boolean | undefined;
      message?: string | undefined;
      stderr?: string | undefined;
      stdout?: string | undefined;
    };
    const exitCode = typeof err.code === "number" ? err.code : 1;
    const isTimeout = err.killed === true || err.code === "ETIMEDOUT";
    const rawDetail = isTimeout
      ? `RovixJS CLI command timed out after ${String(DEFAULT_CLI_TIMEOUT_MS)}ms.`
      : (err.stderr ?? err.message ?? "CLI execution failed");
    return {
      exitCode,
      stderr: redactInspectSecrets(rawDetail),
      stdout: err.stdout ?? "",
    };
  }
}

export async function resolveCliExecutable(
  workspaceRoot: string,
  configuredCliPath?: string,
): Promise<{ readonly argsPrefix: readonly string[]; readonly executable: string }> {
  if (configuredCliPath !== undefined && configuredCliPath.trim().length > 0) {
    const trimmed = configuredCliPath.trim();
    const hasPathSeparator = trimmed.includes("/") || trimmed.includes("\\");
    const resolvedConfigured =
      hasPathSeparator && !isAbsolute(trimmed) ? resolve(workspaceRoot, trimmed) : trimmed;
    if (trimmed.endsWith(".js") || trimmed.endsWith(".mjs")) {
      return { argsPrefix: [resolvedConfigured], executable: process.execPath };
    }
    return { argsPrefix: [], executable: resolvedConfigured };
  }

  let currentDir = resolve(workspaceRoot);
  for (;;) {
    for (const scopeDir of ["@rovixjs", "@rovixjs-internal"]) {
      const candidate = join(currentDir, "node_modules", scopeDir, "cli", "bin", "rovix.js");
      try {
        await access(candidate);
        return { argsPrefix: [candidate], executable: process.execPath };
      } catch {
        // Continue walking ancestor node_modules
      }
    }

    const parentDir = dirname(currentDir);
    if (parentDir === currentDir) {
      break;
    }
    currentDir = parentDir;
  }

  const require = createRequire(import.meta.url);
  for (const pkgName of ["@rovixjs/cli/package.json", "@rovixjs-internal/cli/package.json"]) {
    try {
      const pkgJsonPath = require.resolve(pkgName);
      const binPath = join(dirname(pkgJsonPath), "bin", "rovix.js");
      await access(binPath);
      return { argsPrefix: [binPath], executable: process.execPath };
    } catch {
      // Not resolved via extension dependencies
    }
  }

  if (process.platform === "win32") {
    const pathEntries = (process.env["PATH"] ?? "").split(delimiter).filter(Boolean);
    for (const dir of pathEntries) {
      for (const scopeDir of ["@rovixjs", "@rovixjs-internal"]) {
        const globalJs = join(dir, "node_modules", scopeDir, "cli", "bin", "rovix.js");
        try {
          await access(globalJs);
          return { argsPrefix: [globalJs], executable: process.execPath };
        } catch {
          // Continue searching PATH entries
        }
      }
    }
  }

  return {
    argsPrefix: [],
    executable: process.platform === "win32" ? "rovix.cmd" : "rovix",
  };
}

export function parseJsonOutput(rawStdout: string): unknown {
  const trimmed = rawStdout.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace < firstBrace) {
    return undefined;
  }
  try {
    return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1)) as unknown;
  } catch {
    return undefined;
  }
}

export class RovixCliClient {
  private readonly configuredCliPath: string | undefined;
  private readonly runner: CliRunnerFn;
  private readonly workspaceRoot: string;

  constructor(options: {
    readonly configuredCliPath?: string | undefined;
    readonly runner?: CliRunnerFn | undefined;
    readonly workspaceRoot: string;
  }) {
    this.workspaceRoot = options.workspaceRoot;
    this.configuredCliPath = options.configuredCliPath;
    this.runner = options.runner ?? defaultCliRunner;
  }

  private async invoke<T>(cliArgs: readonly string[]): Promise<CliCommandResult<T>> {
    const resolved = await resolveCliExecutable(this.workspaceRoot, this.configuredCliPath);
    const fullArgs = [...resolved.argsPrefix, ...cliArgs];
    const execResult = await this.runner(resolved.executable, fullArgs, this.workspaceRoot);

    const parsed = parseJsonOutput(execResult.stdout) as T | undefined;
    if (parsed !== undefined) {
      return {
        data: parsed,
        exitCode: execResult.exitCode,
        ok: execResult.exitCode === 0,
      };
    }

    const detail = execResult.stderr.trim() || execResult.stdout.trim() || "Empty CLI response.";
    return {
      error: redactInspectSecrets(detail),
      exitCode: execResult.exitCode,
      ok: false,
    };
  }

  async checkCompatibility(): Promise<CliCompatibilityResult> {
    const res = await this.invoke<CliProtocolHandshake>(["protocol", "--json"]);
    if (!res.ok || res.data === undefined) {
      const rawError = res.error ?? "";
      const isMissingExecutable =
        /\bENOENT\b/i.test(rawError) ||
        /not recognized as an internal or external command/i.test(rawError) ||
        /command not found/i.test(rawError) ||
        /Cannot find module/i.test(rawError);
      return {
        compatible: false,
        message: isMissingExecutable
          ? `RovixJS CLI executable was not found. (${rawError})`
          : rawError ||
            "Failed to query rovix CLI protocol handshake. Ensure @rovixjs/cli is installed.",
        remediation:
          "Install @rovixjs/cli as a devDependency or configure 'rovix.cliPath' in VS Code settings.",
      };
    }

    if (typeof res.data.protocolVersion !== "string") {
      return {
        compatible: false,
        message: "CLI did not return a valid protocolVersion.",
        remediation: "Upgrade @rovixjs/cli to a version that implements `rovix protocol --json`.",
      };
    }

    return checkProtocolCompatibility(res.data);
  }

  async inspect(maxFiles = 500): Promise<CliCommandResult<InspectReport>> {
    const clampedMaxFiles = Math.max(
      1,
      Math.min(5000, Math.floor(Number.isFinite(maxFiles) ? maxFiles : 500)),
    );
    return this.invoke<InspectReport>([
      "inspect",
      "--cwd",
      this.workspaceRoot,
      "--max-files",
      String(clampedMaxFiles),
      "--json",
    ]);
  }

  async doctor(): Promise<CliCommandResult<DoctorCliJsonPayload>> {
    return this.invoke<DoctorCliJsonPayload>(["doctor", "--cwd", this.workspaceRoot, "--json"]);
  }

  async generate(input: GenerateCliInput): Promise<CliCommandResult<GenerateCliJsonPayload>> {
    const args: string[] = [
      "generate",
      input.type,
      input.name,
      "--cwd",
      this.workspaceRoot,
      "--json",
    ];
    if (input.style !== undefined) {
      args.push("--style", input.style);
    }
    if (input.directory !== undefined && input.directory.trim().length > 0) {
      args.push("--directory", input.directory.trim());
    }
    if (input.overwrite) {
      args.push("--overwrite");
    }
    if (input.dryRun) {
      args.push("--dry-run");
    }
    return this.invoke<GenerateCliJsonPayload>(args);
  }
}
