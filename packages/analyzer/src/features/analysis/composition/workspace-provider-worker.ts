import type { WorkspaceContext, WorkspaceGraph, WorkspaceInventory, WorkspaceProject, WorkspaceScope } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import type { ProviderOperation } from "#src/features/analysis/application/ports/out/workspace-providers-port.types.js";
import { createRunProvider } from "#src/features/analysis/application/run-provider.js";
import { recordProviderObservations } from "#src/features/analysis/composition/provider-observations.js";
import { listenForProviderTasks } from "#src/features/analysis/infrastructure/adapters/in/provider-worker-adapter.js";
import type { runWorkspaceTypecheckProject } from "#src/features/analysis/infrastructure/typescript/typecheck-project.js";

interface WorkerContext extends WorkspaceContext {
  expectedRecordIds?: string[];
  inventory: WorkspaceInventory;
  projects: WorkspaceProject[];
  graph: WorkspaceGraph;
  analysisScope: WorkspaceScope;
  ownerWorkspaceIds?: string[];
  clientPart?: string;
  toolchain?: object;
  write?: (message: string) => void;
  writeOutput?: (message: string) => void;
  job?: unknown;
  timeoutMs?: number;
  compiler?: unknown;
  cold?: boolean;
}
type WorkerResult = unknown;
type WorkspaceProvider = ProviderOperation<WorkerContext, WorkerResult>;
type LoadOperation = () => Promise<WorkspaceProvider>;
type TypecheckJob = NonNullable<Parameters<typeof runWorkspaceTypecheckProject>[0]>["job"];

function isTypeScriptCompiler(value: unknown): value is { binary: string; version: string } {
  return typeof value === "object" && value !== null && "binary" in value && typeof value.binary === "string" &&
    "version" in value && typeof value.version === "string";
}

function isTypecheckJob(value: unknown): value is TypecheckJob {
  if (typeof value !== "object" || value === null || !("projectId" in value) || typeof value.projectId !== "string" ||
      ("configPath" in value && typeof value.configPath !== "string") || !("options" in value) ||
      typeof value.options !== "object" || value.options === null || !("references" in value) || !Array.isArray(value.references) ||
      !value.references.every((item: unknown) => typeof item === "string") ||
      !("paths" in value) || !Array.isArray(value.paths) || !value.paths.every((item: unknown) => typeof item === "string") ||
      !("owner" in value) || typeof value.owner !== "object" || value.owner === null ||
      !("controls" in value) || typeof value.controls !== "object" || value.controls === null ||
      !("identity" in value) || (value.identity !== null && (typeof value.identity !== "object" ||
        ("contentFingerprint" in value.identity && value.identity.contentFingerprint != null && typeof value.identity.contentFingerprint !== "string")))) return false;
  if ("incremental" in value.options && typeof value.options.incremental !== "boolean") return false;
  if ("composite" in value.options && typeof value.options.composite !== "boolean") return false;
  if ("severity" in value && value.severity != null && typeof value.severity !== "string") return false;
  return !("compiler" in value) || value.compiler === undefined || isTypeScriptCompiler(value.compiler);
}

// A worker loads only the selected provider. Resolver caches stay process-local.
function withResolver(load: LoadOperation): ProviderOperation<WorkerContext, WorkerResult> {
  return async (context) => {
    const run = await load();
    const { createResolverContext } = await import("#src/features/repository/resolver.js");
    return run({ ...context, resolverContext: createResolverContext() });
  };
}

const runProvider = createRunProvider<WorkerContext, WorkerResult>({
  runTools: withResolver(async () => (await import("#src/features/analysis/composition/workspace-tools.js")).runWorkspaceTools),
  runClients: withResolver(async () => (await import("#src/features/analysis/composition/workspace-client-analysis.js")).runWorkspaceClientAnalysis),
  runServers: withResolver(async () => (await import("#src/features/analysis/composition/workspace-server-analysis.js")).runWorkspaceServerAnalysis),
  runSystem: withResolver(async () => (await import("#src/features/analysis/composition/workspace-system-analysis.js")).runWorkspaceSystemAnalysis),
  async runTesting(context) {
    const { runWorkspaceTestingProvider } = await import("#src/features/testing/workspace.js");
    return runWorkspaceTestingProvider(context as WorkerContext & Parameters<typeof runWorkspaceTestingProvider>[0]);
  },
  async runTypecheckProject({ root, job, timeoutMs, compiler, cold }) {
    const { runWorkspaceTypecheckProject } = await import("#src/features/analysis/infrastructure/typescript/typecheck-project.js");
    if (!isTypecheckJob(job) || compiler !== undefined && !isTypeScriptCompiler(compiler)) {
      throw new TypeError("TypeScript project worker requires a complete project plan and compiler.");
    }
    return runWorkspaceTypecheckProject({ root, job, timeoutMs, compiler, cold });
  },
});

listenForProviderTasks<WorkerContext>(async (id, context) =>
  recordProviderObservations(id, context, await runProvider(id, context)));
