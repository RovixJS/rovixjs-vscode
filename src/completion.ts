import type { InspectReport } from "./cli-protocol.js";
import type {
  VsCodeCompletionItem,
  VsCodeCompletionProvider,
  VsCodePosition,
  VsCodeTextDocument,
} from "./vscode-api.js";

const ROUTE_CONTEXT_COMPLETIONS: readonly VsCodeCompletionItem[] = [
  {
    detail: "RovixJS RouteContext",
    documentation: "Return a JSON HttpResponse with automatic content-type header.",
    insertText: "json(${1:data}, ${2:200})",
    isSnippet: true,
    kind: 2,
    label: "json",
    sortText: "01_json",
  },
  {
    detail: "RovixJS RouteContext",
    documentation: "Return a plain-text HttpResponse.",
    insertText: "text(${1:body}, ${2:200})",
    isSnippet: true,
    kind: 2,
    label: "text",
    sortText: "02_text",
  },
  {
    detail: "RovixJS RouteContext",
    documentation: "Return an HTML HttpResponse.",
    insertText: "html(${1:markup}, ${2:200})",
    isSnippet: true,
    kind: 2,
    label: "html",
    sortText: "03_html",
  },
  {
    detail: "RovixJS RouteContext",
    documentation: "Return an empty HttpResponse (default 204 No Content).",
    insertText: "empty(${1:204})",
    isSnippet: true,
    kind: 2,
    label: "empty",
    sortText: "04_empty",
  },
  {
    detail: "RovixJS RouteContext",
    documentation: "Return an HTTP redirect response.",
    insertText: "redirect(${1:location}, ${2:302})",
    isSnippet: true,
    kind: 2,
    label: "redirect",
    sortText: "05_redirect",
  },
  {
    detail: "RovixJS RouteContext",
    documentation: "Parse and return the request body as JSON (cached single-read).",
    insertText: "readJson<${1:unknown}>()",
    isSnippet: true,
    kind: 2,
    label: "readJson",
    sortText: "06_readJson",
  },
  {
    detail: "RovixJS RouteContext",
    documentation: "Read a route parameter by name from the null-prototype params record.",
    insertText: 'getParam("${1:id}")',
    isSnippet: true,
    kind: 2,
    label: "getParam",
    sortText: "07_getParam",
  },
  {
    detail: "RovixJS RouteContext",
    documentation: "Read a single query string parameter value.",
    insertText: 'getQuery("${1:page}")',
    isSnippet: true,
    kind: 2,
    label: "getQuery",
    sortText: "08_getQuery",
  },
  {
    detail: "RovixJS RouteContext",
    documentation: "Read a case-insensitive request header value.",
    insertText: 'getHeader("${1:authorization}")',
    isSnippet: true,
    kind: 2,
    label: "getHeader",
    sortText: "09_getHeader",
  },
  {
    detail: "RovixJS RouteContext",
    documentation: "Read all values for a repeated query string parameter.",
    insertText: 'getQueryAll("${1:tag}")',
    isSnippet: true,
    kind: 2,
    label: "getQueryAll",
    sortText: "10_getQueryAll",
  },
  {
    detail: "RovixJS RouteContext",
    documentation: "Read the request body as plain text.",
    insertText: "readText()",
    kind: 2,
    label: "readText",
    sortText: "11_readText",
  },
  {
    detail: "RovixJS RouteContext",
    documentation: "Parse an application/x-www-form-urlencoded request body.",
    insertText: "readUrlEncoded()",
    kind: 2,
    label: "readUrlEncoded",
    sortText: "12_readUrlEncoded",
  },
  {
    detail: "RovixJS RouteContext",
    documentation: "Parse a multipart/form-data request body including file parts.",
    insertText: "readMultipart()",
    kind: 2,
    label: "readMultipart",
    sortText: "13_readMultipart",
  },
  {
    detail: "RovixJS RouteContext",
    documentation: "Frozen null-prototype record of decoded route parameters.",
    insertText: 'params["${1:id}"]',
    isSnippet: true,
    kind: 10,
    label: "params",
    sortText: "14_params",
  },
  {
    detail: "RovixJS RouteContext",
    documentation: "Pre-parsed request body when bodyParser is enabled.",
    insertText: "body",
    kind: 10,
    label: "body",
    sortText: "15_body",
  },
];

const FRAMEWORK_TOP_LEVEL_COMPLETIONS: readonly VsCodeCompletionItem[] = [
  {
    detail: "RovixJS Core DI",
    documentation: "Create a branded, type-safe DI provider token.",
    insertText: 'createToken<${1:ServiceType}>("${2:TokenName}")',
    isSnippet: true,
    kind: 3,
    label: "createToken",
  },
  {
    detail: "RovixJS Core Features",
    documentation: "Define an encapsulated RovixJS domain feature.",
    insertText:
      'defineFeature({\n  name: "${1:feature-name}",\n  providers: [${2}],\n  exports: [${3}],\n})',
    isSnippet: true,
    kind: 3,
    label: "defineFeature",
  },
  {
    detail: "RovixJS Router",
    documentation: "Define a declarative route controller with prefix and action map.",
    insertText:
      'defineController({\n  prefix: "/api/${1:resource}",\n  controller: ${2:ResourceController},\n  routes: {\n    "GET /": "list",\n  },\n})',
    isSnippet: true,
    kind: 3,
    label: "defineController",
  },
  {
    detail: "RovixJS Core DI",
    documentation: "Define a class, factory, value, or alias DI provider.",
    insertText:
      'defineProvider({\n  provide: ${1:TOKEN},\n  useClass: ${2:ImplementationClass},\n  inject: [${3}],\n  scope: "${4:singleton}",\n})',
    isSnippet: true,
    kind: 3,
    label: "defineProvider",
  },
  {
    detail: "RovixJS Constructor DI",
    documentation: "Declare explicit zero-reflection constructor dependencies.",
    insertText: "static readonly inject = [${1:TOKEN}] as const;",
    isSnippet: true,
    kind: 14,
    label: "static readonly inject",
  },
  {
    detail: "RovixJS Node Application",
    documentation: "Create a Node.js HTTP application with Core lifecycle and routing.",
    insertText:
      "createNodeHttpApplication({\n  bodyParser: true,\n  routes: (routes) => {\n    ${1}\n  },\n})",
    isSnippet: true,
    kind: 3,
    label: "createNodeHttpApplication",
  },
  {
    detail: "RovixJS Security",
    documentation: "Compose security headers, CORS, body limits, and rate limiting.",
    insertText: 'securityPreset({\n  cors: { origin: "${1:*}" },\n})',
    isSnippet: true,
    kind: 3,
    label: "securityPreset",
  },
];

export class RovixCompletionProvider implements VsCodeCompletionProvider {
  private readonly isEnabled: () => boolean;
  private report: InspectReport | undefined;

  constructor(isEnabled: () => boolean = () => true) {
    this.isEnabled = isEnabled;
  }

  setReport(report: InspectReport | undefined): void {
    this.report = report;
  }

  provideCompletionItems(
    document: VsCodeTextDocument,
    position: VsCodePosition,
  ): readonly VsCodeCompletionItem[] {
    if (!this.isEnabled()) {
      return [];
    }

    const linePrefix = document.lineAt(position.line).text.slice(0, position.character);
    const items: VsCodeCompletionItem[] = [];

    if (/(?:ctx|context)\.[A-Za-z0-9_$]*$/.test(linePrefix)) {
      items.push(...ROUTE_CONTEXT_COMPLETIONS);
      return items;
    }

    if (
      /(?:inject\s*[:=]\s*\[[^\]]*|container\.get\(\s*[A-Za-z0-9_$]*|(?:provide|useExisting)\s*:\s*[A-Za-z0-9_$]*|exports\s*:\s*\[[^\]]*)$/.test(
        linePrefix,
      ) &&
      this.report
    ) {
      for (const token of this.report.tokens) {
        items.push({
          detail: `DI Token (${token.file}:${String(token.line)})`,
          documentation: `Token "${token.tokenName}"`,
          insertText: token.variableName,
          kind: 6,
          label: token.variableName,
          sortText: `00_${token.variableName}`,
        });
      }
      return items;
    }

    items.push(...FRAMEWORK_TOP_LEVEL_COMPLETIONS);

    if (this.report !== undefined) {
      for (const token of this.report.tokens) {
        items.push({
          detail: `Workspace DI Token (${token.file})`,
          documentation: `Token "${token.tokenName}"`,
          insertText: token.variableName,
          kind: 6,
          label: token.variableName,
        });
      }
    }

    return items;
  }
}
