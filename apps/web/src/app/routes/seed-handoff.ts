import { workspaceRoutes } from "@monoatlas/workspace-routes";

import { navigate } from "@web/shared/ui/navigation.js";

import type { RepositoryDesign } from "@monoatlas/analyzer/architecture";

const storageKey = "monoatlas.explorer.operations.seed-design.v1";

export function openSeedPreview(design: RepositoryDesign): void {
  sessionStorage.setItem(storageKey, JSON.stringify(design));
  const query = new URLSearchParams({ command: "seed", design: "-", format: "json", "dry-run": "true", draft: design.fingerprint });
  navigate(`${workspaceRoutes.operations}?${query}`);
}

export function readSeedPreview(): string {
  const fingerprint = new URLSearchParams(window.location.search).get("draft");
  if (!fingerprint) return "";
  try {
    const source = sessionStorage.getItem(storageKey);
    if (!source) return "";
    const value: unknown = JSON.parse(source);
    if (typeof value !== "object" || value === null || !("fingerprint" in value) || value.fingerprint !== fingerprint) return "";
    return JSON.stringify(value, null, 2);
  } catch { return ""; }
}
