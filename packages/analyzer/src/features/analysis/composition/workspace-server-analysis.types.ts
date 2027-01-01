import type { ProviderOutput } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import type { mergePortGraphs } from "#src/features/analysis/composition/port-adapter-checks.js";
import type { recordServerExecution } from "#src/features/analysis/composition/workspace-server-execution.js";
import type { Owner } from "#src/features/analysis/domain/evidence-plan.types.js";
import type { evaluateServerArchitecture } from "#src/features/architecture/index.js";
import type { collectFastifyFacts, collectServerRuntimeFacts, collectServerStorageFacts } from "#src/features/repository/typescript.js";
import type { composeServerRuleApplications } from "#src/features/rules/applications.js";

export type Server = Parameters<typeof evaluateServerArchitecture>[0]["application"];
export type Application = ReturnType<typeof composeServerRuleApplications>[number];
type ScopedOwner = Owner & { unitId?: string };
export interface UnknownEntry {
  applicationId?: string;
  ruleIds?: readonly string[];
  ruleId?: string;
  rule?: string;
  reachable?: boolean;
  path?: string | null;
  file?: string;
  repositoryOwner?: ScopedOwner;
  owner?: ScopedOwner | string | null;
  reason?: string | null;
}
export interface Finding {
  ruleId: string;
  details?: string;
  path?: string;
  line?: number;
  column?: number;
  severity?: string;
  templateData?: unknown;
  method?: string;
  url?: string;
}

export interface Evaluation { findings: Finding[]; unknown: UnknownEntry[] }

interface ApplicationResult {
  id: string;
  owner: Owner;
  status: "not-run" | "error" | "unknown" | "observed";
  findings: Finding[];
  unknown: UnknownEntry[];
  storage?: ReturnType<typeof collectServerStorageFacts>;
  fastify?: Partial<ReturnType<typeof collectFastifyFacts>> & { openapi?: object };
  schedule?: ReturnType<typeof collectServerRuntimeFacts>["schedule"];
  workers?: ReturnType<typeof collectServerRuntimeFacts>["workers"];
}


export interface ServerAnalysis extends ProviderOutput {
  execution: ReturnType<typeof recordServerExecution>[];
  unknown: UnknownEntry[];
  limitations: { code: string; owner: Owner; message: string }[];
  server: { portsAndAdapters: ReturnType<typeof mergePortGraphs>; applications: ApplicationResult[] };
}
