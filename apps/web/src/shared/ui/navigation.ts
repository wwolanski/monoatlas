import { workspaceRoutes } from "@monoatlas/workspace-routes";

import type { Page } from "@web/shared/ui/navigation.types.js";

export function currentPage(): Page {
  if (location.pathname === workspaceRoutes.operations) return "operations";
  if (location.pathname === workspaceRoutes.rules) return "rules";
  return "structure";
}

export function navigate(href: string): void {
  history.pushState(null, "", href);
  window.dispatchEvent(new Event("workspace-navigation"));
}
