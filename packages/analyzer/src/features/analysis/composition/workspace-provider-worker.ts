import type { ProviderContext } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import type { ProviderOperation } from "#src/features/analysis/application/ports/out/workspace-providers-port.types.js";
import { createRunProvider } from "#src/features/analysis/application/run-provider.js";
import { recordProviderObservations } from "#src/features/analysis/composition/provider-observations.js";
import type { Data } from "#src/features/analysis/domain/provider-protocol.types.js";
import { listenForProviderTasks } from "#src/features/analysis/infrastructure/adapters/in/provider-worker-adapter.js";
import type { runWorkspaceTypecheckProject } from "#src/features/analysis/infrastructure/typescript/typecheck-project.js";
import type { runWorkspaceTestingProvider } from "#src/features/testing/workspace.js";

interface WorkerInput extends Data {
  root: string;
  expectedRecordIds?: string[];
  ownerWorkspaceIds?: string[];
  clientPart?: string;
  toolPart?: string;
  timeoutMs?: number;
  cold?: boolean;
}
type WorkspaceProvider = ProviderOperation<ProviderContext, unknown>;
type LoadOperation = () => Promise<WorkspaceProvider>;
type TypecheckJob = NonNullable<Parameters<typeof runWorkspaceTypecheckProject>[0]>["job"];
type TestingInput = Parameters<typeof runWorkspaceTestingProvider>[0];

function record(value: unknown): value is Data {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item: unknown) => typeof item === "string");
}

function isWorkerInput(value: Data): value is WorkerInput {
  return typeof value.root === "string" && value.root.length > 0 &&
    (value.timeoutMs === undefined || typeof value.timeoutMs === "number" && Number.isFinite(value.timeoutMs)) &&
    (value.cold === undefined || typeof value.cold === "boolean") &&
    (value.expectedRecordIds === undefined || strings(value.expectedRecordIds)) &&
    (value.ownerWorkspaceIds === undefined || strings(value.ownerWorkspaceIds)) &&
    (value.clientPart === undefined || typeof value.clientPart === "string") &&
    (value.toolPart === undefined || typeof value.toolPart === "string");
}

// The parent resolves the model. Check the transported collections and routing
// fields here, allowing a partition to omit the graph or projects it never uses.
function isWorkspaceInput(value: WorkerInput): value is WorkerInput & ProviderContext {
  const { config, inventory, graph, projects, command, eslintArgs, analysisScope } = value;
  return record(config) && record(config.model) && record(inventory) &&
    Array.isArray(inventory.files) && inventory.files.every((file: unknown) => record(file) && typeof file.path === "string") &&
    (inventory.nodes === undefined || Array.isArray(inventory.nodes) && inventory.nodes.every(record)) &&
    (projects === undefined || Array.isArray(projects) && projects.every(record)) &&
    (graph === undefined || record(graph) && Array.isArray(graph.edges)) &&
    (analysisScope === undefined || record(analysisScope) && strings(analysisScope.selectedWorkspaceIds)) &&
    (command === undefined || typeof command === "string" && ["check", "repo", "lint", "dead-code", "typecheck"].includes(command)) &&
    (eslintArgs === undefined || strings(eslintArgs));
}

function isTestingInput(value: WorkerInput): value is WorkerInput & TestingInput {
  return isWorkspaceInput(value) && (value.cacheDirectory == null || typeof value.cacheDirectory === "string") &&
    (!(value.config.testingSystem ?? value.config.model.testingSystem) || record(value.graph));
}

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
function withResolver(load: LoadOperation): ProviderOperation<WorkerInput, unknown> {
  return async (context) => {
    if (!isWorkspaceInput(context)) throw new TypeError("Invalid workspace provider context.");
    const run = await load();
    const { createResolverContext } = await import("#src/features/repository/resolver.js");
    return run({ ...context, resolverContext: createResolverContext() });
  };
}

const runProvider = createRunProvider<WorkerInput, unknown>({
  runTools: withResolver(async () => (await import("#src/features/analysis/composition/workspace-tools.js")).runWorkspaceTools),
  runClients: withResolver(async () => (await import("#src/features/analysis/composition/workspace-client-analysis.js")).runWorkspaceClientAnalysis),
  runServers: withResolver(async () => (await import("#src/features/analysis/composition/workspace-server-analysis.js")).runWorkspaceServerAnalysis),
  runSystem: withResolver(async () => (await import("#src/features/analysis/composition/workspace-system-analysis.js")).runWorkspaceSystemAnalysis),
  async runTesting(context) {
    if (!isTestingInput(context)) throw new TypeError("Invalid testing provider context.");
    const { runWorkspaceTestingProvider } = await import("#src/features/testing/workspace.js");
    return runWorkspaceTestingProvider(context);
  },
  async runTypecheckProject({ root, job, timeoutMs, compiler, cold }) {
    const { runWorkspaceTypecheckProject } = await import("#src/features/analysis/infrastructure/typescript/typecheck-project.js");
    if (!isTypecheckJob(job) || compiler !== undefined && !isTypeScriptCompiler(compiler)) {
      throw new TypeError("TypeScript project worker requires a complete project plan and compiler.");
    }
    return runWorkspaceTypecheckProject({ root, job, timeoutMs, compiler, cold });
  },
});

listenForProviderTasks(async (id, context) => {
  if (!isWorkerInput(context)) throw new TypeError("Invalid provider context.");
  return recordProviderObservations(id, context, await runProvider(id, context));
});
