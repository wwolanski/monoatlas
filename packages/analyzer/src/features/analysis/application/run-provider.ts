import type { RunProviderPort } from "#src/features/analysis/application/ports/in/types/run-provider-port.js";
import { workspaceProviders } from "#src/features/analysis/application/ports/out/workspace-providers-port.js";
import type { WorkspaceProviders, ProviderOperation } from "#src/features/analysis/application/ports/out/workspace-providers-port.types.js";

/** Run one named workspace provider, either locally or in an isolated worker. */
export function createRunProvider<Context, Result>(operations: WorkspaceProviders<Context, Result>): RunProviderPort<Context, Result> {
  const providers = new Map<string, ProviderOperation<Context, Result> | undefined>([
    ...workspaceProviders(operations),
    ["testing-static", operations.runTesting],
    ["typecheck-project", operations.runTypecheckProject],
  ]);
  return async (id: string, context: Context) => {
    const run = providers.get(id);
    if (!run) throw new TypeError(`Unsupported workspace provider "${id}".`);
    return run(context);
  };
}
