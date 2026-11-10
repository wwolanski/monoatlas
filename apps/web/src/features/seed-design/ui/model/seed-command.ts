import type { SeedCommandMode } from "@web/features/seed-design/ui/model/seed-command.types.js";

import type { RepositoryDesign, SeedDesign } from "@repoatlas/analyzer/architecture";

export function seedDesignCommand(design: SeedDesign | RepositoryDesign, mode: SeedCommandMode): string {
  const json = JSON.stringify(design, null, 2);
  return `repoatlas seed --design -${mode === "preview" ? " --dry-run" : ""} <<'REPOATLAS_DESIGN'\n${json}\nREPOATLAS_DESIGN`;
}
