import { cacheDigest } from "#src/features/repository/infrastructure/adapters/out/analysis-snapshot.js";

const incomplete = new Set(["failed", "cancelled", "timed-out", "aborted"]);

function complete(output) {
  if (!output || output.errors?.length || !Array.isArray(output.diagnostics)) return false;
  const records = output.execution ?? output.records ?? (output.record && [output.record]);
  return Array.isArray(records) && records.every((record) => !incomplete.has(record.status));
}

function taskKind({ id, context }) {
  return context.toolPart ? `tools:${context.toolPart}` : context.clientPart ? `clients:${context.clientPart}` : id;
}

function requiresDeclaration(kind, context) {
  const { extension, config } = context;
  if (kind === "tools:knip") return /\.[cm]?[jt]s$/i.test(config.tooling.tools.knip?.config ?? "");
  if (["clients:lint", "tools:packages"].includes(kind)) {
    return Boolean(extension?.extendConfig || Object.keys(extension?.rules ?? {}).length);
  }
  return false;
}

/** Resolve hits before scheduling. Misses retain their original queue and report positions. */
export async function runCachedProviders({ tasks, cache, identity, context, run }) {
  if (!identity || context.signal?.aborted) return run(tasks);
  const responses = [];
  const missing = [];
  for (const [index, task] of tasks.entries()) {
    const kind = taskKind(task);
    const dynamic = requiresDeclaration(kind, context);
    const key = dynamic && !cache.dynamicInputs ? null : cacheDigest(JSON.stringify([
      identity, task.context.ownerWorkspaceIds, task.context.job?.projectId,
      dynamic ? cache.dynamicInputs : null,
    ]));
    const output = key && cache.get(kind, key);
    if (complete(output)) responses[index] = { id: task.id, output };
    else {
      if (!key) cache.stats.bypassed[kind] = "undeclared-dynamic-inputs";
      missing.push({ task, index, key, kind });
    }
  }
  // An empty pool still validates execution settings and AbortSignal.
  const results = await run(missing.map(({ task }) => task));
  for (const [position, { index, key, kind }] of missing.entries()) {
    const response = results[position];
    responses[index] = response;
    if (!key || response.error || !complete(response.output)) continue;
    const { performance, syntaxCache, ...output } = response.output;
    void syntaxCache;
    if (performance) output.performance = { stages: [] };
    cache.put(kind, key, output);
  }
  return responses;
}

export function providerIdentity(cache, context, { scope, dependencies, toolchain }) {
  if (!cache || !dependencies || !toolchain) return null;
  return cacheDigest(JSON.stringify([cache.snapshot, cache.installation, dependencies, toolchain,
    context.command, context.eslintArgs, scope, context.execution?.timeoutMs, context.execution?.workerMemoryMb]));
}
