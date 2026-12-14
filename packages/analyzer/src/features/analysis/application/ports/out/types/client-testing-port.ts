import type { ReferenceArchitecturePaths } from "#src/features/architecture/index.js";
import type { createDiagnostic } from "#src/features/diagnostics/index.js";

export type Scope = "layout" | "tooling";
export type Diagnostic = ReturnType<typeof createDiagnostic>;
type Declaration = { owners?: readonly { testRoot?: string }[] };
export interface Config {
  root?: string;
  paths?: ReferenceArchitecturePaths;
  testing?: { client?: unknown; packages?: readonly { path: string }[] | null };
  ignores?: readonly string[];
  rules?: object;
  testingSystem?: Declaration;
  model?: { testingSystem?: Declaration };
}
export interface TestPlan {
  root: string;
  source: string;
  manifest: string;
  setupFile: string | null;
  configFile: string | null;
  mirrorRoot?: string;
  supportRoot: string;
  dependencies: Record<string, string>;
  requiredFiles?: readonly string[];
  checkLayout?: boolean;
  checkMirror?: boolean;
}
export type PlanOptions = { onEvidence?: (name: Scope, detail: { paths: string[]; coverage: string }) => void;
  plan: TestPlan; kind: string; onInstalledPair?: () => void };
