import type { ProviderReply } from "#src/features/analysis/application/ports/out/types/provider-launch-port.js";
import type { WorkspaceContext, WorkspaceOperations, WorkspaceRecord } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import type { CachedOutput, ScheduledTask } from "#src/features/analysis/composition/provider-cache.types.js";
import { isProviderOutput } from "#src/features/analysis/domain/provider-protocol.js";
import { cacheDigest } from "#src/features/repository/cache.js";
interface Cache {
  dynamicInputs?: string | null;
  get(kind: string, key: string): unknown;
  put(kind: string, key: string, value: object): void;
  stats: { bypassed: Record<string, string> };
}
type Response = ProviderReply & { workId?: string; inputDigest?: string };
type Validate = (task: ScheduledTask, output: CachedOutput) => boolean;
interface Dispatch {
  tasks: ScheduledTask[];
  cache?: Cache | null;
  identity?: string | null;
  context: Pick<WorkspaceContext, "signal" | "extension"> & {
    config: { tooling: { tools: { knip?: { config?: string | null } } } };
  };
  run: (tasks: ScheduledTask[]) => Promise<Response[]>;
  validateExpectedRecords?: Validate;
}

const cacheableStatuses = new Set(["completed", "disabled", "not-selected", "not-applicable"]);
const CACHE_SCHEMA = 2;

function hasList<T>(value: readonly T[] | undefined): value is readonly T[] {
  return Array.isArray(value);
}

function emptyGroupDeclared(task: ScheduledTask) {
  // Disabled and unselected stages can still owe provider-level status records.
  if (task.context.expectedRecordIds?.length !== 0) return false;
  const { config, command } = task.context;
  const model = config?.model;
  const kind = taskKind(task);
  if (kind === "servers" || kind === "clients") {
    const profile = kind === "servers" ? "node-server" : "react-client";
    const scope = task.context.analysisScope;
    return hasList(model?.applications) && !model.applications.some((app) =>
      app.profile?.id === profile && (!scope || scope.full || scope.selectedWorkspaceIds.includes(app.workspaceId)));
  }
  if (kind === "system") return !!model && !model.system;
  if (kind === "tools:knip") return command === "typecheck";
  if (kind === "tools:packages") {
    const { analysisScope, ownerWorkspaceIds } = task.context;
    return hasList(model?.packages) && !model.packages.some((pkg) => {
      const owner = pkg.workspaceId ?? (pkg.owner && "workspaceId" in pkg.owner ? pkg.owner.workspaceId : "");
      return (!ownerWorkspaceIds || ownerWorkspaceIds.includes(owner)) &&
        (!analysisScope || analysisScope.full || analysisScope.selectedWorkspaceIds.includes(owner));
    });
  }
  return false;
}

// A producer may finish with explicit recognition limits for some paths.
// Only replay those limits as part of the verified observation, verbatim.
function observedLimit(task: ScheduledTask, record: WorkspaceRecord): boolean {
  const { executor, scope } = record;
  if (record.status !== "unknown" || record.error || scope.coverage !== "unknown") return false;
  if (task.id === "servers") return executor.rule === "server-architecture";
  if (task.id === "testing-static") {
    return executor.rule === "testing-system" || executor.rule === "testing-static-policy" &&
      executor.provider === "monoatlas" && scope.kind === "paths" && scope.paths.length > 0;
  }
  if (task.context.toolPart !== "packages" || !scope.paths.length) return false;
  return executor.rule === "eslint" || executor.provider === "oxlint" && executor.integration === "native" &&
    Boolean(record.ruleApplicationId) && scope.kind === "paths";
}

function complete(value: unknown, task: ScheduledTask, validateExpectedRecords?: Validate): value is CachedOutput {
  const output = value as CachedOutput;
  if (!isProviderOutput(task.id, task.context, output) || output.errors?.length) return false;
  if (!Array.isArray(task.context.expectedRecordIds) || typeof validateExpectedRecords !== "function" ||
    !validateExpectedRecords(task, output)) return false;
  const records = output.execution ?? output.records ?? (output.record && [output.record]);
  if (!Array.isArray(records) || !records.every((record) =>
    record && typeof record === "object" && (cacheableStatuses.has(record.status) ||
      output.observation && observedLimit(task, record)))) return false;
  if (records.length === 0 && !emptyGroupDeclared(task)) return false;
  return true;
}

function taskKind({ id, context }: ScheduledTask) {
  return context.toolPart ? `tools:${context.toolPart}` : context.clientPart ? `clients:${context.clientPart}` : id;
}

function requiresDeclaration(kind: string, context: Dispatch["context"]) {
  const { extension, config } = context;
  if (kind === "tools:knip") return /\.[cm]?[jt]s$/i.test(config.tooling.tools.knip?.config ?? "");
  if (["clients:lint", "tools:packages"].includes(kind)) {
    return Boolean(extension?.extendConfig || Object.keys(extension?.rules ?? {}).length);
  }
  return false;
}

/**
 * Resolve hits before scheduling. Misses retain their original queue and report positions.
 */
export async function runCachedProviders({ tasks, cache, identity, context, run, validateExpectedRecords }: Dispatch): Promise<Response[]> {
  if (!cache || !identity || context.signal?.aborted) return run(tasks);
  const dispatch = [...tasks];
  const missing = [];
  for (const [index, task] of tasks.entries()) {
    const kind = taskKind(task);
    const dynamic = requiresDeclaration(kind, context);
    const executionDigest = task.inputDigest ?? task.context.inputDigest;
    const local = !dynamic && task.cacheInput;
    const inputDigest = local || executionDigest;
    const expectedRecords = Array.isArray(task.context.expectedRecordIds);
    const key = typeof inputDigest !== "string" || !inputDigest || !expectedRecords ||
      typeof validateExpectedRecords !== "function" || dynamic && !cache.dynamicInputs
      ? null : cacheDigest(JSON.stringify([local ? "incremental-v1" : identity, kind, inputDigest, task.context.expectedRecordIds,
        dynamic ? cache.dynamicInputs : null]));
    const producerId = key ? cacheDigest(JSON.stringify([CACHE_SCHEMA, kind, key])) : null;
    const entry = key ? cache.get(kind, key) as Record<string, unknown> | null : null;
    if (producerId && entry?.schemaVersion === CACHE_SCHEMA && entry.producerId === producerId &&
      entry.inputDigest === inputDigest && JSON.stringify(entry.expectedRecordIds) === JSON.stringify(task.context.expectedRecordIds) &&
      complete(entry.output, task, validateExpectedRecords)) {
      dispatch[index] = { ...task, cached: {
        producerDigest: producerId, result: { id: task.id, output: entry.output, cacheHit: { producerId } },
      } };
    }
    else {
      if (!key) cache.stats.bypassed[kind] = dynamic && !cache.dynamicInputs ? "undeclared-dynamic-inputs"
        : !expectedRecords || typeof validateExpectedRecords !== "function" ? "missing-expected-records" : "missing-input-digest";
      missing.push({ task, index, key, kind, inputDigest, executionDigest, producerId });
    }
  }
  // The scheduler settles hits without leasing a worker or creating an attempt.
  const responses = await run(dispatch);
  for (const { index, key, kind, inputDigest, executionDigest, producerId, task } of missing) {
    const response = responses[index];
    if (task.skipWrite || !key || !response || response.id !== task.id || response.error || !complete(response.output, task, validateExpectedRecords)) continue;
    if (response.workId && task.workId && response.workId !== task.workId) continue;
    if (response.inputDigest && response.inputDigest !== executionDigest) continue;
    const { performance, syntaxCache, lintGroups, ...rest } = response.output;
    if (task.lintSnapshot && lintGroups) {
      cache.put("client-lint-groups", task.lintSnapshot.key, { ...task.lintSnapshot, lintGroups });
    }
    const output: CachedOutput = rest;
    void syntaxCache;
    if (performance) output.performance = { stages: [] };
    cache.put(kind, key, { schemaVersion: CACHE_SCHEMA, producerId, inputDigest,
      expectedRecordIds: task.context.expectedRecordIds, output });
  }
  return responses;
}

export function providerIdentity(
  cache: { snapshot: string; installation: unknown } | null,
  context: WorkspaceContext,
  { scope, dependencies, semanticFingerprint, toolchain }: Parameters<NonNullable<WorkspaceOperations["providerIdentity"]>>[0],
): string | null {
  if (!cache || !dependencies || !toolchain) return null;
  return cacheDigest(JSON.stringify([cache.snapshot, cache.installation, dependencies, semanticFingerprint, toolchain,
    context.command, context.eslintArgs, scope, context.execution?.timeoutMs, context.execution?.workerMemoryMb]));
}
