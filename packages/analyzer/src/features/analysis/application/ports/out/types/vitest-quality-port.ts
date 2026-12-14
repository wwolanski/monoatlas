import type { ExecutionRecord } from "#src/features/analysis/domain/execution-evidence.types.js";
import type { ReferenceArchitecturePaths, RepositoryModel, TestingSystemDeclaration } from "#src/features/architecture/index.js";
import type { createDiagnostic } from "#src/features/diagnostics/index.js";

export interface VitestQualityInput {
  root: string;
  config: {
    model: Pick<RepositoryModel, "applications" | "testingSystem">;
    tooling: { rules?: Record<string, unknown> };
    testingSystem?: TestingSystemDeclaration;
    paths?: ReferenceArchitecturePaths;
    testing?: { client?: object | null; packages?: readonly object[] };
  };
  inventory?: {
    files?: readonly {
      owner?: string | null;
      language?: string;
      path: string;
      executable?: boolean;
      candidate?: boolean;
      runner?: string;
      assignedSuites?: readonly string[];
    }[];
  };
  standalone?: boolean;
  signal?: AbortSignal;
}

export interface VitestQualityResult {
  diagnostics: ReturnType<typeof createDiagnostic>[];
  records: (ExecutionRecord & { owner?: string })[];
  limitations: string[];
  capability: {
    status: string;
    owners: { owner: string; status: string; files: string[]; suites: string[] }[];
  };
}
