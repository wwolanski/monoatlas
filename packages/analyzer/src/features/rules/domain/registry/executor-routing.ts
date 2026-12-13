import {
  type ArchitectureElement, elementSupportsOwner, graphRuleElement, lintElement, moduleRules,
  systemRuleElement, workspaceProfiles,
} from "#src/features/architecture/contracts.js";
import { lintToolForRuleExecutor } from "#src/features/architecture/primitives.js";
import { clientStageExecutors } from "#src/features/rules/domain/registry/client-stage-executors.js";
import type { RuleDefinition, RuleExecutor } from "#src/features/rules/domain/registry/model.js";

type Workspace = keyof typeof workspaceProfiles;
type Producer = "clients" | "servers" | "tools" | "system" | "repository" | "extensions" | "typecheck-project" | "testing-static";
type Executor = Pick<RuleExecutor, "provider" | "integration" | "rule">;
const clientChecks = new Set(Object.values(clientStageExecutors).flat().map(({ rule }) => rule));

/** Resolve the element inspected by the registration before considering any worker. */
function inspectedElement(code: string, executor: Executor): ArchitectureElement | undefined {
  const { provider, integration, rule } = executor;
  if (lintToolForRuleExecutor(executor)) {
    const element = lintElement(executor);
    // The local and graph implementations of a package import inspect the same edge.
    return element && Object.hasOwn(moduleRules, rule) ? graphRuleElement(code) ?? element : element;
  }
  if (integration === "cli" && (provider === "typescript" || provider === "knip")) return "project";
  if (integration === "repository-check") return rule === "type-locality" ? "workspace" : "source";
  if (provider !== "monoatlas" || integration !== "native") return;
  if (clientChecks.has(rule)) return "clientModule";
  switch (rule) {
    case "configuration-anchors": case "codegraph-source-index": return "repositoryConfiguration";
    case "workspace-graph": return graphRuleElement(code);
    case "operation-contracts": return "source";
    case "package-ports-and-adapters": return "packageFeature";
    case "system-contract": return systemRuleElement(code);
    case "server-architecture": return "serverModule";
    case "testing-system": case "testing-quality/node-test": case "testing-quality/playwright":
    case "test-evidence": case "test-async-assertions": case "playwright-async-operations": return "testSuite";
  }
}

/** Worker selection cannot extend the ownership of the inspected element. */
export function executorProducer(code: string, executor: Executor, profile: string, testing = true): Producer | undefined {
  const element = inspectedElement(code, executor);
  if (!element || !elementSupportsOwner(element, profile)) return;
  const { provider, integration, rule } = executor;
  if (provider === "typescript") return "typecheck-project";
  if (provider === "knip") return "tools";
  if (provider === "@vitest/eslint-plugin" && testing) return "testing-static";
  if (lintToolForRuleExecutor(executor)) return profile === workspaceProfiles.client ? "clients" : "tools";
  if (integration === "repository-check" && rule !== "type-locality") return "extensions";
  if (rule === "system-contract") return "system";
  if (element === "testSuite") return "testing-static";
  if (element === "serverModule") return "servers";
  if (element === "clientModule") return "clients";
  if (rule === "type-locality") {
    if (profile === workspaceProfiles.package) return "tools";
    return profile === workspaceProfiles.server ? "servers" : "clients";
  }
  return "repository";
}

export function ruleWorkspaces({ code, executors }: Pick<RuleDefinition, "code" | "executors">): Workspace[] {
  if (!executors.length) throw new RangeError("Missing executor for " + code);
  const elements = executors.map((executor) => {
    const element = inspectedElement(code, executor);
    if (!element) throw new RangeError(`Missing architecture element for ${code} (${executor.provider}/${executor.rule})`);
    return element;
  });
  return (Object.keys(workspaceProfiles) as Workspace[]).filter((workspace) =>
    elements.some((element) => elementSupportsOwner(element, workspaceProfiles[workspace])));
}
