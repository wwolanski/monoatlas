import type { SeedCommandMode } from "@web/features/seed-design/ui/model/seed-command.types.js";

import type { RepositoryDesign, RepositoryDesignV3, SeedDesign } from "@monoatlas/analyzer/architecture";

export function seedDesignCommand(design: SeedDesign | RepositoryDesign | RepositoryDesignV3, mode: SeedCommandMode): string {
  const json = JSON.stringify(design, null, 2);
  return `matlas seed --design -${mode === "preview" ? " --dry-run" : ""} <<'MONOATLAS_DESIGN'\n${json}\nMONOATLAS_DESIGN`;
}
