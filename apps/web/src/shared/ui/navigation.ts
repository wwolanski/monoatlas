import { webRoutes } from "@web/shared/ui/routes.js";

import type { Page } from "@web/shared/ui/navigation.types.js";

export function currentPage(): Page {
  if (location.pathname === webRoutes.operations) return "operations";
  if (location.pathname === webRoutes.rules) return "rules";
  return "structure";
}

export function navigate(href: string): void {
  history.pushState(null, "", href);
  window.dispatchEvent(new Event("workspace-navigation"));
}
