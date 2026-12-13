import type { Owner } from "#src/features/analysis/domain/evidence-plan.types.js";
import type { CompilerRuntime } from "#src/features/analysis/infrastructure/typescript/typecheck-cache.types.js";

export interface TypecheckJob {
  projectId: string;
  configPath?: string;
  options: { incremental?: boolean; composite?: boolean };
  references: string[];
  owner: Owner;
  controls: object;
  severity?: "error" | "warning" | "info" | null;
  paths: string[];
  compiler?: CompilerRuntime;
  identity: { contentFingerprint?: string | null } | null;
  context?: { cold?: boolean };
}
