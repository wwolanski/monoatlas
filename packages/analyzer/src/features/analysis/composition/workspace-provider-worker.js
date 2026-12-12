import { createRunProvider } from "#src/features/analysis/application/ports/in/run-provider.js";
import { listenForProviderTasks } from "#src/features/analysis/infrastructure/adapters/in/provider-worker.js";

// A worker loads only the selected provider. Resolver caches stay process-local.
function withResolver(load) {
  return async (context) => {
    const run = await load();
    const { createResolverContext } = await import("#src/features/repository/infrastructure/adapters/out/resolver-context.js");
    return run({ ...context, resolverContext: createResolverContext() });
  };
}

listenForProviderTasks(createRunProvider({
  runTools: withResolver(async () => (await import("#src/features/analysis/composition/workspace-tools.js")).runWorkspaceTools),
  runClients: withResolver(async () => (await import("#src/features/analysis/composition/workspace-client-analysis.js")).runWorkspaceClientAnalysis),
  runServers: withResolver(async () => (await import("#src/features/analysis/composition/workspace-server-analysis.js")).runWorkspaceServerAnalysis),
  runSystem: withResolver(async () => (await import("#src/features/analysis/composition/workspace-system-analysis.js")).runWorkspaceSystemAnalysis),
  async runTesting(context) {
    const { runWorkspaceTestingProvider } = await import("#src/features/testing/composition/workspace-testing-analysis.js");
    return runWorkspaceTestingProvider(context);
  },
  async runTypecheckProject({ root, job, timeoutMs, compiler }) {
    const { runWorkspaceTypecheckProject } = await import("#src/features/analysis/infrastructure/adapters/out/typescript/typecheck-project.js");
    return runWorkspaceTypecheckProject({ root, job, timeoutMs, compiler });
  },
}));
