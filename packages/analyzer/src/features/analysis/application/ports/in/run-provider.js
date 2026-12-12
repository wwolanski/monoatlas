import { workspaceProviders } from "#src/features/analysis/application/ports/out/workspace-providers.js";

/** Run one named workspace provider, either locally or in an isolated worker. */
export function createRunProvider(operations) {
  const providers = new Map([
    ...workspaceProviders(operations),
    ["testing-static", operations.runTesting],
    ["typecheck-project", operations.runTypecheckProject],
  ]);
  return async (id, context) => {
    const run = providers.get(id);
    if (!run) throw new TypeError(`Unsupported workspace provider "${id}".`);
    return run(context);
  };
}
