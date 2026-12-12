import type { SeedCommandMode } from "@explorer/features/seed-design/ui/model/seed-command.types.js";

import type { RepositoryDesign, SeedDesign } from "@monoatlas/analyzer/architecture";

export function seedDesignCommand(design: SeedDesign | RepositoryDesign, mode: SeedCommandMode): string {
  const json = JSON.stringify(design, null, 2);
  return `matlas seed --design -${mode === "preview" ? " --dry-run" : ""} <<'MONOATLAS_DESIGN'\n${json}\nMONOATLAS_DESIGN`;
}
