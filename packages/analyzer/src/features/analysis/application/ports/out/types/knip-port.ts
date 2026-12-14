import type { Execute } from "#src/features/analysis/application/ports/out/types/tool-execution-port.js";
import type { KNIP_ISSUE_RULES, KNIP_UNMAPPED_ISSUE_TYPES } from "#src/features/analysis/domain/provider-rules.js";
import type { ArchitectureInput, NormalizedArchitecture, ReferenceArchitecturePaths } from "#src/features/architecture/index.js";
import type { createDiagnostic } from "#src/features/diagnostics/index.js";

export interface KnipResult { diagnostics: ReturnType<typeof createDiagnostic>[]; scaffoldFiles: { file: string; status: string }[] }

export interface Item { name?: string; specifier?: string; line?: number; col?: number }
type IssueType = keyof typeof KNIP_ISSUE_RULES | typeof KNIP_UNMAPPED_ISSUE_TYPES[number];
type Issue = { file?: string } & Partial<Record<IssueType, (Item | Item[])[]>>;
export interface KnipReport { issues: Issue[] }
interface Scaffold {
  architecture?: ArchitectureInput | NormalizedArchitecture;
  paths: ReferenceArchitecturePaths;
  testing?: { client?: unknown; packages?: readonly unknown[] };
  selection?: object;
  scaffolding?: { selection?: object };
  includeRoots?: string[];
}
export interface ReportOptions {
  root?: string;
  ruleControls?: object;
  ignores?: readonly string[];
  version?: string;
  scaffoldSettings?: Scaffold | null;
  includeUnmappedIssues?: boolean;
}
export interface RunOptions extends Pick<ReportOptions, "root" | "ruleControls" | "ignores"> {
  config?: string;
  directory?: string | null;
  project?: string | null;
  analysis?: unknown;
  repositoryConfig?: Scaffold | null;
  onEvidence?: (value: { version: string; mode: string }) => void;
  execute?: Execute;
}
