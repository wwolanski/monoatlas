import { errorMessage } from "#src/features/analysis/application/observe-workspace.js";
import type { PreparedProviders, ProviderOutput, TestingReply, WorkspaceContext, WorkspaceOperations, WorkspaceReply } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { workspaceProviders } from "#src/features/analysis/application/ports/out/workspace-providers-port.js";
import type { FixOutcome, WorkspaceReadResult } from "#src/features/analysis/application/workspace-execution.types.js";
import { workspaceMeasure } from "#src/features/analysis/application/workspace-plan.js";
import type { WorkspaceFixPlan, WorkspaceReadPlan } from "#src/features/analysis/application/workspace-plan.types.js";
import { runExtensions, runRepositoryChecks } from "#src/features/analysis/application/workspace-repository-checks.js";
import { resolveRepositoryOwner } from "#src/features/architecture/index.js";

type RepositoryResult = ReturnType<typeof runRepositoryChecks>;
type ReadOperations = Parameters<typeof runRepositoryChecks>[0] & Parameters<typeof runExtensions>[0] &
  Pick<WorkspaceOperations, "measure" | "runProviders" | "runTesting" | "runTools" | "runClients" | "runServers" | "runSystem">;

export function testingReply(item: WorkspaceReply): item is TestingReply {
  return item.id === "testing-static";
}

/** Execute the selected work; callbacks retain their own results until all replies settle. */
export async function executeReadPlan(operations: ReadOperations, context: WorkspaceContext, plan: WorkspaceReadPlan,
  prepared?: PreparedProviders): Promise<WorkspaceReadResult> {
  const { config } = context;
  const { observation, performance, baseContext, testingContext, request } = plan;
  const measure = workspaceMeasure(operations, performance);
  const rulesForPath: Parameters<typeof runRepositoryChecks>[1]["rulesForPath"] = (filename, owner) => {
    if (owner?.kind === "repository") return config.tooling.rules;
    const resolved = owner?.applicationId ? owner : resolveRepositoryOwner(config.model, filename);
    const app = resolved.applicationId ? config.model.applications.find(({ id }) => id === resolved.applicationId) : null;
    return { ...config.tooling.rules, ...(app?.rules ?? {}) };
  };
  let repositoryResult: RepositoryResult | undefined;
  let extensionResult: ProviderOutput | undefined;
  const repository = () => {
    repositoryResult = runRepositoryChecks(operations, { context, baseContext, selected: observation.selected,
      codeGraphSelected: observation.codeGraphSelected, rulesForPath }, measure);
  };
  const extensions = async (signal?: AbortSignal) => {
    extensionResult = await runExtensions(operations, { ...context, inventory: observation.workspace }, measure, signal);
  };
  const replies: WorkspaceReply[] = [];
  if (!context.signal?.aborted && testingContext && !prepared && !operations.runProviders && operations.runTesting) {
    try {
      replies.push({ id: "testing-static", output: await measure("testing-static", () => operations.runTesting!({ ...testingContext, signal: context.signal })) });
    } catch (error) {
      replies.push({ id: "testing-static", error: { message: error instanceof Error ? error.message : String(error) } });
    }
  }
  if (!prepared && !context.signal?.aborted) {
    repository();
    if (!context.signal?.aborted) await extensions(context.signal);
  }
  if (prepared || (operations.runProviders && !context.signal?.aborted)) {
    try {
      replies.push(...(prepared ? await prepared.execute(repository, extensions) : await operations.runProviders!(request)));
    } catch (error) {
      replies.push(...request.tasks.map(({ id }) => ({ id, error: { code: "invalid-execution", message: errorMessage(error) } })));
    }
  } else {
    const providers = new Map(workspaceProviders(operations));
    for (const { id } of request.tasks) {
      if (context.signal?.aborted) break;
      if (id === "testing-static") continue;
      try {
        const run = providers.get(id);
        if (!run) throw new TypeError("Provider dispatch unavailable.");
        replies.push({ id, output: await measure(id, () => run({ ...baseContext })) });
      }
      catch (error) { replies.push({ id, error: { code: "provider-error", message: errorMessage(error) } }); }
    }
  }
  return { kind: "completed", context, plan, preparedProviders: prepared, repository: repositoryResult, extensions: extensionResult, replies };
}

/** Each write group is admitted at most once. The result is read again by the ordinary analysis path. */
export async function executeFixPlan(operations: Pick<WorkspaceOperations, "runTools" | "runClients" | "runProviders">,
  plan: WorkspaceFixPlan): Promise<FixOutcome> {
  const context = plan.context;
  const errors: FixOutcome["errors"] = [];
  const { lintFiles } = plan.observation;
  const runGroups = async (input: WorkspaceFixPlan["context"], observed?: Set<string>) => {
    for (const id of plan.groups) {
      if (context.signal?.aborted) break;
      try {
        let output: ProviderOutput;
        if ((context.execution !== undefined || context.signal !== undefined) && operations.runProviders) {
          const [response] = await operations.runProviders({ execution: context.execution, signal: context.signal,
            tasks: [{ id, context: { ...input } }] });
          if (response.error) { errors.push(response.error); continue; }
          if (testingReply(response)) throw new TypeError("Unexpected testing reply during lint autofix.");
          output = response.output;
        } else {
          const run = id === "tools" ? operations.runTools : operations.runClients;
          if (!run) throw new TypeError("Lint provider unavailable.");
          output = await run({ ...input });
        }
        errors.push(...output.errors);
        if (!observed) continue;
        for (const { executor, status, scope } of output.execution) {
          if (executor.provider !== "eslint" || executor.rule !== "eslint" || status !== "completed" || scope.coverage !== "observed") continue;
          for (const file of scope.paths) observed.add(file);
        }
      } catch (error) { errors.push({ code: "provider-error", message: errorMessage(error) }); }
    }
  };

  if (lintFiles) {
    // The inventory cannot certify a file's ESLint ignores or project membership.
    // Qualify the entire selection before admitting the first write.
    const observed = new Set<string>();
    await runGroups({ ...context, eslintArgs: context.eslintArgs?.filter((argument) => argument !== "--fix") }, observed);
    const missing = [...lintFiles].filter((file) => !observed.has(file));
    if (missing.length && !context.signal?.aborted) errors.push({ code: "invalid-file-selection", message: `ESLint preflight did not cover selected files: ${missing.join(", ")}.` });
  }
  if (!errors.length && !context.signal?.aborted) await runGroups(context);
  if (context.signal?.aborted) {
    const message = errorMessage(context.signal.reason ?? new Error("Lint autofix was aborted."));
    if (!errors.some((error) => error.message === message)) errors.push({ code: "provider-error", message });
  }
  return { errors, interrupted: Boolean(context.signal?.aborted) };
}
