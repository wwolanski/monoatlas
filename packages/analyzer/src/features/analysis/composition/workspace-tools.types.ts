import type { ProviderOutput, Stage } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";

export interface ToolOutput extends ProviderOutput {
  limitations: string[];
  performance: { stages: Stage[] };
}
