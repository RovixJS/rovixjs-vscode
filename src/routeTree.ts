import { resolveSafeWorkspacePath } from "./cli-protocol.js";

import type {
  InspectedComponent,
  InspectedFeature,
  InspectedRoute,
  InspectedToken,
  InspectReport,
} from "./cli-protocol.js";
import type {
  VsCodeDisposable,
  VsCodeHost,
  VsCodeTreeDataProvider,
  VsCodeTreeItem,
} from "./vscode-api.js";

export type RouteTreeNode =
  | {
      readonly file: string;
      readonly kind: "group";
      readonly label: string;
      readonly routes: readonly InspectedRoute[];
    }
  | {
      readonly kind: "route";
      readonly route: InspectedRoute;
    };

export type FeatureTreeNode =
  | {
      readonly kind: "section";
      readonly label: string;
      readonly section: "features" | "tokens" | "components";
    }
  | {
      readonly feature: InspectedFeature;
      readonly kind: "feature";
    }
  | {
      readonly kind: "token";
      readonly token: InspectedToken;
    }
  | {
      readonly component: InspectedComponent;
      readonly kind: "component";
    };

export function buildRouteTreeGroups(routes: readonly InspectedRoute[]): readonly RouteTreeNode[] {
  const byFile = new Map<string, InspectedRoute[]>();
  for (const route of routes) {
    const existing = byFile.get(route.file);
    if (existing !== undefined) {
      existing.push(route);
    } else {
      byFile.set(route.file, [route]);
    }
  }

  const groups: RouteTreeNode[] = [];
  const sortedFiles = [...byFile.keys()].sort((a, b) => a.localeCompare(b));
  for (const file of sortedFiles) {
    const fileRoutes = [...(byFile.get(file) ?? [])].sort((a, b) => a.line - b.line);
    groups.push({
      file,
      kind: "group",
      label: file,
      routes: fileRoutes,
    });
  }

  return groups;
}

export class RovixRoutesTreeProvider implements VsCodeTreeDataProvider<RouteTreeNode> {
  private readonly host: VsCodeHost;
  private readonly listeners = new Set<(e: RouteTreeNode | undefined) => void>();
  private report: InspectReport | undefined;

  constructor(host: VsCodeHost) {
    this.host = host;
  }

  readonly onDidChangeTreeData = (
    listener: (e: RouteTreeNode | undefined) => void,
  ): VsCodeDisposable => {
    this.listeners.add(listener);
    return {
      dispose: () => {
        this.listeners.delete(listener);
      },
    };
  };

  setReport(report: InspectReport | undefined): void {
    this.report = report;
    for (const listener of this.listeners) {
      listener(undefined);
    }
  }

  getChildren(element?: RouteTreeNode): readonly RouteTreeNode[] {
    if (this.report === undefined) {
      return [];
    }
    if (element === undefined) {
      return buildRouteTreeGroups(this.report.routes);
    }
    if (element.kind === "group") {
      return element.routes.map((route) => ({ kind: "route", route }));
    }
    return [];
  }

  getTreeItem(element: RouteTreeNode): VsCodeTreeItem {
    if (element.kind === "group") {
      const item = this.host.createTreeItem(element.label, 2);
      item.description = `${String(element.routes.length)} route(s)`;
      item.contextValue = "rovixRouteGroup";
      return item;
    }

    const { route } = element;
    const item = this.host.createTreeItem(`${route.method} ${route.fullPath}`, 0);
    item.description = route.handlerName
      ? `${route.handlerName} (:${String(route.line)})`
      : `:${String(route.line)}`;
    item.tooltip = `${route.method} ${route.fullPath}\n${route.file}:${String(route.line)} (${route.sourceKind})`;
    item.contextValue = "rovixRoute";
    if (this.report !== undefined) {
      const targetPath = resolveSafeWorkspacePath(this.report.projectRoot, route.file);
      if (targetPath !== undefined) {
        item.command = {
          arguments: [targetPath, route.line, route.column],
          command: "rovix.navigateToLocation",
          title: "Open Route",
        };
      }
    }
    return item;
  }
}

export class RovixFeaturesTreeProvider implements VsCodeTreeDataProvider<FeatureTreeNode> {
  private readonly host: VsCodeHost;
  private readonly listeners = new Set<(e: FeatureTreeNode | undefined) => void>();
  private report: InspectReport | undefined;

  constructor(host: VsCodeHost) {
    this.host = host;
  }

  readonly onDidChangeTreeData = (
    listener: (e: FeatureTreeNode | undefined) => void,
  ): VsCodeDisposable => {
    this.listeners.add(listener);
    return {
      dispose: () => {
        this.listeners.delete(listener);
      },
    };
  };

  setReport(report: InspectReport | undefined): void {
    this.report = report;
    for (const listener of this.listeners) {
      listener(undefined);
    }
  }

  getChildren(element?: FeatureTreeNode): readonly FeatureTreeNode[] {
    if (this.report === undefined) {
      return [];
    }

    if (element === undefined) {
      const sections: FeatureTreeNode[] = [];
      if (this.report.features.length > 0) {
        sections.push({
          kind: "section",
          label: `Features (${String(this.report.features.length)})`,
          section: "features",
        });
      }
      if (this.report.tokens.length > 0) {
        sections.push({
          kind: "section",
          label: `DI Tokens (${String(this.report.tokens.length)})`,
          section: "tokens",
        });
      }
      if (this.report.components.length > 0) {
        sections.push({
          kind: "section",
          label: `Components (${String(this.report.components.length)})`,
          section: "components",
        });
      }
      return sections;
    }

    if (element.kind === "section") {
      if (element.section === "features") {
        return this.report.features.map((feature) => ({ feature, kind: "feature" }));
      }
      if (element.section === "tokens") {
        return this.report.tokens.map((token) => ({ kind: "token", token }));
      }
      return this.report.components.map((component) => ({ component, kind: "component" }));
    }

    return [];
  }

  getTreeItem(element: FeatureTreeNode): VsCodeTreeItem {
    if (element.kind === "section") {
      return this.host.createTreeItem(element.label, 2);
    }

    if (element.kind === "feature") {
      const item = this.host.createTreeItem(element.feature.name, 0);
      item.description = `${element.feature.file}:${String(element.feature.line)}`;
      item.tooltip = `Feature "${element.feature.name}"\nExports: ${element.feature.exports.join(", ") || "none"}`;
      if (this.report !== undefined) {
        const targetPath = resolveSafeWorkspacePath(this.report.projectRoot, element.feature.file);
        if (targetPath !== undefined) {
          item.command = {
            arguments: [targetPath, element.feature.line, 1],
            command: "rovix.navigateToLocation",
            title: "Open Feature",
          };
        }
      }
      return item;
    }

    if (element.kind === "token") {
      const item = this.host.createTreeItem(element.token.variableName, 0);
      item.description = `"${element.token.tokenName}"`;
      item.tooltip = `createToken("${element.token.tokenName}") in ${element.token.file}:${String(element.token.line)}`;
      if (this.report !== undefined) {
        const targetPath = resolveSafeWorkspacePath(this.report.projectRoot, element.token.file);
        if (targetPath !== undefined) {
          item.command = {
            arguments: [targetPath, element.token.line, 1],
            command: "rovix.navigateToLocation",
            title: "Open Token",
          };
        }
      }
      return item;
    }

    const { component } = element;
    const item = this.host.createTreeItem(component.name, 0);
    item.description = `${component.kind} (${component.style})`;
    const injectSuffix =
      component.injectTokens.length > 0 ? `\nInjects: ${component.injectTokens.join(", ")}` : "";
    item.tooltip = `${component.name} [${component.kind}] in ${component.file}:${String(component.line)}${injectSuffix}`;
    if (this.report !== undefined) {
      const targetPath = resolveSafeWorkspacePath(this.report.projectRoot, component.file);
      if (targetPath !== undefined) {
        item.command = {
          arguments: [targetPath, component.line, 1],
          command: "rovix.navigateToLocation",
          title: "Open Component",
        };
      }
    }
    return item;
  }
}
