import type { ProviderContext, WorkspaceScope } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import type { mergePortGraphs } from "#src/features/analysis/composition/port-adapter-checks.js";
import { checkWorkspacePortRealizationApplications } from "#src/features/analysis/composition/workspace-port-realization.js";
import type { Application, Server } from "#src/features/analysis/composition/workspace-server-analysis.types.js";
import { extensionRuleApplications, projectOwnerArchitectureChoices } from "#src/features/architecture/inspection.js";
import type { collectServerPortAdapterFacts } from "#src/features/repository/typescript.js";

export function evaluateServerPortRealization({ app, applicationsForRules, realizationApplications, portsAndAdapters, command, analysisScope }: {
  app: Server; applicationsForRules: Application[]; realizationApplications: ReturnType<typeof extensionRuleApplications>;
  portsAndAdapters: ReturnType<typeof collectServerPortAdapterFacts> | (ReturnType<typeof mergePortGraphs> & { contracts: undefined });
  command: string; analysisScope?: WorkspaceScope;
}): ReturnType<typeof checkWorkspacePortRealizationApplications> {
  const ownerRealizationApplications = realizationApplications.filter(({ repositoryOwner }) =>
    repositoryOwner.kind === "business-unit" && repositoryOwner.applicationId === app.id);
  const legacyPortEntries = applicationsForRules.filter(({ ruleId }) => ruleId === "BOUNDARY-063")
    .flatMap(({ controls }) => {
      const entries = controls.options.entries;
      return Array.isArray(entries) ? entries.filter((entry): entry is { file: string; export: string } =>
        Boolean(entry) && typeof entry === "object" && typeof (entry as { file?: unknown }).file === "string" &&
        typeof (entry as { export?: unknown }).export === "string") : [];
    });
  return checkWorkspacePortRealizationApplications({ graph: portsAndAdapters,
    applications: ownerRealizationApplications, boundary063Entries: legacyPortEntries,
    fullCheck: command === "check" && analysisScope?.full === true });
}

export function selectServerRealizationApplications(model: ProviderContext["config"]["model"], config: ProviderContext["config"]): ReturnType<typeof extensionRuleApplications> {
  const ownerChoices = projectOwnerArchitectureChoices({ applications: model?.applications ?? [], packages: model?.packages ?? [], config });
  return extensionRuleApplications(model, ownerChoices).filter(({ extension }) => extension === "ports-and-adapters");
}
