import type { CachedOutput, ScheduledTask } from "#src/features/analysis/composition/provider-cache.types.js";
import { cacheDigest } from "#src/features/repository/cache.js";

type Context = Pick<ScheduledTask["context"], "expectedRecordIds" | "toolPart" | "clientPart" | "ownerWorkspaceIds">;

function completedStage(id: string, context: Context, records: NonNullable<CachedOutput["execution"]>) {
  const { toolPart, clientPart, ownerWorkspaceIds } = context;
  if (id === "servers") return records.some(({ executor }) => executor.rule === "server-architecture");
  if (id === "testing-static") return records.some(({ executor }) => executor.rule === "testing-system");
  if (id === "tools" && toolPart === "knip") {
    const [record] = records;
    return records.length === 1 && record.executor.provider === "knip" && record.executor.rule === "knip" &&
      record.executor.integration === "cli" && record.scope.kind === "repository";
  }
  const lint = new Set<string>();
  const locality = new Set<string>();
  for (const { owner, executor } of records) {
    if (!owner || typeof owner === "string" || !owner.workspaceId) continue;
    if (executor.provider === "eslint" && executor.integration === "command" && executor.rule === "eslint") lint.add(owner.workspaceId);
    if (executor.provider === "monoatlas" && executor.rule === "type-locality") locality.add(owner.workspaceId);
  }
  if (id === "tools" && toolPart === "lint") return lint.size > 0;
  if (!ownerWorkspaceIds?.length) return false;
  if (id === "tools" && toolPart === "packages") {
    return ownerWorkspaceIds.every((owner) => lint.has(owner) && locality.has(owner));
  }
  if (id !== "clients") return false;
  return ownerWorkspaceIds.every((owner) => clientPart === "native" ? locality.has(owner) : clientPart === "lint" && lint.has(owner));
}

// These producers report the scope they actually inspected. A clean Knip run,
// for example, supplies no per-file records. Bind their entire return to the
// requested plan before transport, including any explicit gaps in coverage.
function observationDigest(id: string, context: Context, output: CachedOutput) {
  const { expectedRecordIds, toolPart, clientPart, ownerWorkspaceIds } = context;
  const records = output.execution ?? output.records;
  if (!Array.isArray(expectedRecordIds) || !records?.length || output.errors?.length) return;
  if (!completedStage(id, context, records)) return;
  return cacheDigest(JSON.stringify([id, toolPart, clientPart, ownerWorkspaceIds, expectedRecordIds, records]));
}

export function recordProviderObservations(id: string, context: Context, value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const observation = observationDigest(id, context, value);
  return observation ? { ...value, observation } : value;
}

export function matchesProviderObservations(task: ScheduledTask, output: CachedOutput): boolean {
  return typeof output.observation === "string" && output.observation === observationDigest(task.id, task.context, output);
}
