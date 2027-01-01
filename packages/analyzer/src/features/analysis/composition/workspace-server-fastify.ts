import type { ProviderContext, WorkspaceGraph } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import type { resolverOptions } from "#src/features/analysis/composition/workspace-cache.js";
import type { Server, UnknownEntry } from "#src/features/analysis/composition/workspace-server-analysis.types.js";
import { collectFastifyKnipEntries } from "#src/features/repository/observations.js";
import { collectFastifyFacts } from "#src/features/repository/typescript.js";
import { getRuleControl } from "#src/features/rules/controls.js";

interface Failure { field?: string; path?: string; message: string; ruleIds?: string[] }

interface FastifyContext {
  app: Server; repositoryRoot: string; productionFiles: string[]; graph: WorkspaceGraph;
  tooling: NonNullable<ProviderContext["config"]["tooling"]>; options: ReturnType<typeof resolverOptions>;
}

type FastifyFacts = ReturnType<typeof collectFastifyFacts>;
type FastifyEvidence = Pick<FastifyFacts, "routes" | "registrations" | "lifecycle"> & Partial<FastifyFacts> & {
  errors: Failure[]; unknown: UnknownEntry[]; openapiExport?: FastifyFacts; loggingBootstrap?: object;
};

export function collectServerFastifyEvidence({ app, repositoryRoot, productionFiles, graph, tooling, options }: FastifyContext): {
  fastifyFacts: FastifyEvidence; knipFacts: ReturnType<typeof collectFastifyKnipEntries>;
} {
  let fastifyFacts: FastifyEvidence = { routes: [], registrations: [], lifecycle: [], unknown: [], errors: [] };
  if (app.architecture.fastify || getRuleControl({ ...tooling.rules, ...app.rules }, "HTTP-009").enabled) {
    const source = { root: repositoryRoot, files: productionFiles, application: app, graph: graph as WorkspaceGraph & NonNullable<Parameters<typeof collectFastifyFacts>[0]>["graph"],
      settings: { ...tooling, root: repositoryRoot, resolverContext: options.resolverContext } };
    fastifyFacts = collectFastifyFacts(source);
    const exportEntry = app.architecture.fastify?.options?.openapiExport?.entry;
    if (exportEntry) fastifyFacts.openapiExport = collectFastifyFacts({ ...source, entry: exportEntry, entryOnly: true });
    const bootstrap = app.architecture.logging?.bootstrap;
    if (bootstrap && app.architecture.logging?.requests) {
      const observed = collectFastifyFacts({ ...source, bootstrap, entryOnly: true });
      fastifyFacts.loggingBootstrap = { entryObserved: "entryObserved" in observed ? observed.entryObserved : undefined, logging: observed.logging };
    }
  }
  const knipFacts = app.architecture.fastify
    ? collectFastifyKnipEntries({ root: repositoryRoot, tooling: tooling as Parameters<typeof collectFastifyKnipEntries>[0]["tooling"], application: app })
    : { entries: undefined, unknown: [], errors: [] };
  return { fastifyFacts, knipFacts };
}
