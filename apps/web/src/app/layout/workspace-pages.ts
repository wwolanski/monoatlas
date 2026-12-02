import { workspaceRoutes } from "@web/shared/lib/workspace-routes.js";

export const workspacePages = {
  structure: { href: workspaceRoutes.structure, label: "Structure", main: "Repository explorer", sidebar: "Configuration" },
  rules: { href: workspaceRoutes.rules, label: "Rules", main: "Rule catalog", sidebar: "Filters" },
  operations: { href: workspaceRoutes.operations, label: "Operations", main: "Repository operations", sidebar: "Commands" },
} as const;
