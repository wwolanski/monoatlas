import type {
  ArchitectureNodeInspection, ControlExecutor, ExecutionEvidence, ControlCoverage,
} from "#src/features/architecture/index.js";
import { getControlCoverage as implementGetControlCoverage } from "#src/features/inspection/domain/control-coverage.js";
import type { CoverageAssessmentEvidence } from "#src/features/inspection/domain/control-coverage.types.js";
import type {
  RuleApplicationModel,
} from "#src/features/rules/index.js";

export const getControlCoverage: (options?: {
  rules?: readonly string[]; reviews?: ArchitectureNodeInspection["reviews"]; path?: string | null;
  definitions?: readonly { readonly code: string; readonly capability?: string | null; readonly certainty?: string;
    readonly defaultSeverity?: string; readonly executors: readonly ControlExecutor[] }[];
  controls?: Readonly<Record<string, { readonly enabled: boolean; readonly severity?: string | null; readonly exceptions?: readonly string[] }>> | null;
  exceptedRules?: readonly string[]; ignored?: boolean; ignoredRules?: readonly string[]; availableExecutors?: readonly ControlExecutor[] | null; unknownExecutors?: readonly ControlExecutor[];
  providerStates?: Readonly<Record<string, { readonly enabled?: boolean; readonly selected?: boolean }>>;
  execution?: ExecutionEvidence | null; diagnostics?: ControlCoverage["rules"][number]["findings"];
  ruleApplications?: RuleApplicationModel | null;
  assessmentEvidence?: CoverageAssessmentEvidence | null;
}) => ControlCoverage = implementGetControlCoverage;
