import { workspaceToolForExecutor } from "#src/features/analysis/application/command-selection.js";
import { stageExecutorState } from "#src/features/analysis/application/stages.js";
import type { EvidenceConfig, Inventory } from "#src/features/analysis/composition/evidence-applications.js";
import { executorKey, identity } from "#src/features/analysis/domain/evidence-plan.js";
import type { Binding, Executor, Obligation, Workspace } from "#src/features/analysis/domain/evidence-plan.js";
import type { RuleApplication } from "#src/features/rules/index.js";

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

function producer(input: PlanningInput, executor: Executor, obligation: Obligation, node?: Workspace) {
  const { provider, rule } = executor;
  const project = obligation.kind === "project" ? obligation.keys[0] : undefined;
  const lint = workspaceToolForExecutor(executor);
  const profile = input.config.model.applications.find((app) => app.workspaceId === node?.id)?.profile?.id;
  const client = profile === "react-client";
  const isPackage = node?.owner?.kind === "package";
  if (provider === "@vitest/eslint-plugin") {
    const testing = input.work.find((task) => task.id === "testing-static");
    if (testing) return testing;
  }
  if (provider === "typescript") {
    return input.work.find((task) => task.id === "typecheck-project" && task.context?.job?.projectId === project)
      ?? input.work.find((task) => task.id === "tools" && !task.context?.toolPart);
  }
  const id = ["workspace-graph", "operation-contracts", "package-ports-and-adapters", "codegraph-source-index", "configuration-anchors"].includes(rule) ? "repository"
    : rule.startsWith("testing-") || ["test-async-assertions", "playwright-async-operations"].includes(rule) ? "testing-static"
    : rule === "system-contract" ? "system" : rule === "server-architecture" ? "servers"
    : provider === "knip" ? "tools" : executor.integration === "repository-check" && rule !== "type-locality" ? "extensions"
    : profile === "node-server" && rule === "type-locality" ? "servers"
    : client ? "clients" : lint || isPackage && rule === "type-locality" ? "tools" : undefined;
  const part = provider === "knip" ? "knip" : isPackage ? "packages" : "lint";
  return input.work.find((task) => task.id === id &&
    (!task.context?.clientPart || task.context.clientPart === (lint ? "lint" : "native")) &&
    (!task.context?.toolPart || task.context.toolPart === part) &&
    (!task.context?.ownerWorkspaceIds || node && task.context.ownerWorkspaceIds.includes(node.id)));
}

export function bindExecutor(input: PlanningInput, application: RuleApplication, obligation: Obligation,
  { provider, integration, rule }: Executor, node?: Workspace): Binding {
  const executor = { provider, integration, rule };
  const group = executorKey(executor);
  const { config, command, eslintArgs } = input;
  const state = stageExecutorState(executor, { config: { ...config, ...config.tooling }, command, eslintArgs });
  if (node?.owner?.kind === "package" && rule === "type-locality") {
    const policy = config.model.packages.find((pkg) => pkg.workspaceId === node.id)?.policy;
    state.enabled = state.enabled && policy?.enabled === true && policy.typeLocality;
  }
  const selected = state.selected ?? null;
  const tool = workspaceToolForExecutor(executor) ?? provider;
  const service = input.toolchain?.providers.find((item) => item.name === tool &&
    (!item.project || item.project === obligation.keys[0]));
  const available = service ? service.compatible !== false && service.status !== "unavailable"
    : tool === "monoatlas" && selected !== null ? true : null;
  const job = producer(input, executor, obligation, node);
  const prerequisiteMissing = provider === "typescript" && obligation.kind === "project" &&
    input.projectRecords?.some((record) => record.executor.project === obligation.keys[0] && record.status === "prerequisite-missing");
  const reason = obligation.selection ?? (selected === null ? "UNKNOWN_EXECUTOR" : !selected ? "NOT_SELECTED"
    : !state.enabled ? "TOOL_DISABLED" : available === false ? "UNAVAILABLE_PROVIDER"
    : prerequisiteMissing ? "PREREQUISITE_MISSING" : !job ? "MISSING_PRODUCER" : null);
  const workId = reason ? null : job?.workId ?? null;
  const bindingId = identity("binding", obligation.obligationId, executor, application.parameters, workId);
  return { bindingId, applicationId: application.id, obligationId: obligation.obligationId,
    group, executor, selected, enabled: state.enabled, available, workId, reason };
}
