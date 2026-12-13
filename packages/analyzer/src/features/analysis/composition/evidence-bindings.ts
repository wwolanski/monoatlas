import { workspaceToolForExecutor } from "#src/features/analysis/application/command-selection.js";
import { stageExecutorState } from "#src/features/analysis/application/stages.js";
import type { EvidenceConfig, Inventory } from "#src/features/analysis/composition/evidence-applications.js";
import { executorKey, identity } from "#src/features/analysis/domain/evidence-plan.js";
import type { Binding, Executor, Obligation, Workspace } from "#src/features/analysis/domain/evidence-plan.js";
import { executorProducer, inspectedElement, type RuleApplication } from "#src/features/rules/index.js";

interface Work {
  workId: string;
  id: string;
  context?: { ownerWorkspaceIds?: string[]; clientPart?: string; toolPart?: string; job?: { projectId: string } };
}
export interface PlanningInput {
  config: EvidenceConfig;
  command: string;
  eslintArgs: string[];
  inventory: Inventory;
  projects: { path: string; workspaceId: string }[];
  scope: { full: boolean; selectedWorkspaceIds: string[] };
  toolchain?: { providers: { name: string; project?: string; compatible?: boolean | null; status?: string }[] };
  projectRecords?: readonly { executor: { provider?: string; project?: string }; status: string }[];
  work: Work[];
}

function producer(input: PlanningInput, executor: Executor, obligation: Obligation, node: Workspace | undefined,
  profile: string) {
  const { provider } = executor;
  const lint = workspaceToolForExecutor(executor);
  const isPackage = node?.owner?.kind === "package";
  // A system job collects evidence for the entire contract even when its
  // subjects belong to individual applications or packages.
  if (!node && obligation.kind === "repository" && executor.rule === "system-contract") {
    return input.work.find((task) => task.id === "system");
  }
  const id = executorProducer(obligation.ruleId, executor, profile,
    provider === "@vitest/eslint-plugin" && input.work.some((task) => task.id === "testing-static"));
  if (!id) return null;
  if (id === "typecheck-project") {
    const project = obligation.kind === "project" ? obligation.keys[0] : undefined;
    return input.work.find((task) => task.id === id && task.context?.job?.projectId === project)
      ?? input.work.find((task) => task.id === "tools" && !task.context?.toolPart);
  }
  const part = provider === "knip" ? "knip" : isPackage ? "packages" : "lint";
  return input.work.find((task) => task.id === id &&
    (!task.context?.clientPart || task.context.clientPart === (lint ? "lint" : "native")) &&
    (!task.context?.toolPart || task.context.toolPart === part) &&
    (!task.context?.ownerWorkspaceIds || node && task.context.ownerWorkspaceIds.includes(node.id)));
}

function ownerProfile(input: PlanningInput, node?: Workspace): string {
  if (!node) return "repository";
  if (node.owner?.kind === "package") return "package";
  return input.config.model.applications.find((app) => app.workspaceId === node.id)?.profile?.id ?? "repository";
}

export function bindExecutor(input: PlanningInput, application: RuleApplication, obligation: Obligation,
  { provider, integration, rule }: Executor, node?: Workspace): Binding {
  const executor = { provider, integration, rule };
  const group = executorKey(executor);
  const { config, command, eslintArgs } = input;
  const element = inspectedElement(application.ruleId, executor);
  const state = stageExecutorState(executor, { config: { ...config, ...config.tooling }, command, eslintArgs });
  const packagePolicy = node?.owner?.kind === "package"
    ? config.model.packages.find((pkg) => pkg.workspaceId === node.id)?.policy : undefined;
  const sourceLintElement = ["source", "sourceFile", "typeScriptSource", "typedExpression", "typeContract", "importSpecifier"]
    .includes(element ?? "");
  if (packagePolicy && workspaceToolForExecutor(executor) && sourceLintElement) {
    state.enabled = state.enabled && (packagePolicy.sourceLint ?? packagePolicy.enabled);
  }
  if (node?.owner?.kind === "package" && rule === "type-locality") {
    state.enabled = state.enabled && packagePolicy?.enabled === true && packagePolicy.typeLocality;
  }
  const selected = state.selected ?? null;
  const profile = ownerProfile(input, node);
  // The repository system-contract task collects its declared contract wholesale;
  // its evidence is then split by each rule application and owner.
  const supportsOwner = element === undefined ? null : !node && rule === "system-contract" ? true
    : executorProducer(application.ruleId, executor, profile) !== undefined;
  const tool = workspaceToolForExecutor(executor) ?? provider;
  const service = input.toolchain?.providers.find((item) => item.name === tool &&
    (!item.project || item.project === obligation.keys[0]));
  const available = service ? service.compatible !== false && service.status !== "unavailable"
    : tool === "monoatlas" && selected !== null ? true : null;
  const job = producer(input, executor, obligation, node, profile);
  const prerequisiteMissing = provider === "typescript" && obligation.kind === "project" &&
    input.projectRecords?.some((record) => record.executor.project === obligation.keys[0] && record.status === "prerequisite-missing");
  const reason = obligation.selection ?? (element === undefined ? "UNKNOWN_ELEMENT" : !supportsOwner ? "UNSUPPORTED_PROFILE"
    : selected === null ? "UNKNOWN_EXECUTOR" : !selected ? "NOT_SELECTED"
    : !state.enabled ? "TOOL_DISABLED" : available === false ? "UNAVAILABLE_PROVIDER"
    : prerequisiteMissing ? "PREREQUISITE_MISSING" : !job ? "MISSING_PRODUCER" : null);
  const workId = reason ? null : job?.workId ?? null;
  const bindingId = identity("binding", obligation.obligationId, executor, element ?? null, profile,
    supportsOwner, command, eslintArgs, application.parameters, workId);
  return { bindingId, applicationId: application.id, obligationId: obligation.obligationId,
    group, executor, element: element ?? null, profile, supportsOwner, command, flags: [...eslintArgs], selected,
    enabled: state.enabled, available, workId, reason };
}
