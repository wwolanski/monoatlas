import type { ProviderContext } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import type { mergePortGraphs } from "#src/features/analysis/composition/port-adapter-checks.js";
import { evaluateCompositionEntries } from "#src/features/analysis/composition/port-adapter-checks.js";
import type { Application, Evaluation, Server } from "#src/features/analysis/composition/workspace-server-analysis.types.js";
import { compositionEntriesAt } from "#src/features/architecture/index.js";
import { isRuleEnabled } from "#src/features/repository/index.js";
import type { collectServerPortAdapterFacts } from "#src/features/repository/typescript.js";

type BindingResults = Map<string, { paths: string[]; unknown: readonly { file?: string }[]; findings: readonly object[] }>;
interface ServerBindingContext {
  applicationsForRules: Application[]; testFiles: Set<string>; tooling: NonNullable<ProviderContext["config"]["tooling"]>;
  app: Server; repositoryRoot: string; portsAndAdapters: ReturnType<typeof collectServerPortAdapterFacts> | (ReturnType<typeof mergePortGraphs> & { contracts: undefined });
  portBindingResults: BindingResults; evaluation: Evaluation;
}

export function evaluateServerBindings({ applicationsForRules, testFiles, tooling, app, repositoryRoot, portsAndAdapters, portBindingResults, evaluation }: ServerBindingContext): void {
  for (const bindingApplication of applicationsForRules.filter(({ ruleId }) => ruleId === "BOUNDARY-063")) {
    const entries = compositionEntriesAt((bindingApplication.controls?.options?.entries ?? []) as { file: string; export: string }[], bindingApplication.paths)
      .filter(({ file }) => !testFiles.has(file));
    if (!entries.length) continue;
    const paths = [...new Set(entries.map(({ file }) => file))].sort();
    const rules = { ...tooling.rules, ...app.rules };
    const activeEntries = entries.filter(({ file }) => isRuleEnabled(rules, bindingApplication.ruleId, file, { root: repositoryRoot }));
    if (!activeEntries.length) {
      portBindingResults.set(bindingApplication.id, { paths, findings: [], unknown: [] });
      continue;
    }
    const unitId = bindingApplication.repositoryScope.kind === "business-unit" ? bindingApplication.repositoryScope.unitId : undefined;
    const boundary = (portsAndAdapters.boundaries ?? []).find((entry) => entry.nodeId === "feature.composition" &&
      entry.repositoryOwner && "applicationId" in entry.repositoryOwner && entry.repositoryOwner.applicationId === app.id &&
      "unitId" in entry.repositoryOwner && entry.repositoryOwner.unitId === unitId);
    if (!boundary) {
      const result = {
        findings: [],
        unknown: activeEntries.map((entry) => ({ owner: bindingApplication.repositoryOwner, file: entry.file,
          entry: entry.export, reason: "configured-composition-owner-boundary-not-observed" })),
        paths,
      };
      portBindingResults.set(bindingApplication.id, result);
      evaluation.unknown.push(...result.unknown.map((item) => ({ ...item, ruleId: "BOUNDARY-063" })));
      continue;
    }
    const result = evaluateCompositionEntries(portsAndAdapters, boundary.owner, activeEntries);
    portBindingResults.set(bindingApplication.id, { ...result, paths });
    evaluation.findings.push(...result.findings);
    evaluation.unknown.push(...result.unknown.map((item) => ({ ...item, ruleId: "BOUNDARY-063" })));
}
}
