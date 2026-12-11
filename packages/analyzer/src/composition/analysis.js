import { analyzeRepository as analyze } from "#src/application/analysis/analyze-repository.js";
import { analyzeRepositoryWorkspace } from "#src/composition/workspace-analysis.js";
import { loadConfig } from "#src/infrastructure/configuration/load-config.js";
import { loadWorkspaceCustomization } from "#src/infrastructure/extensions/load-extension.js";
import { resolveRepositoryRoot } from "#src/infrastructure/repository/repository-root.js";
import { createResolverContext } from "#src/infrastructure/repository/resolver-context.js";
import { validateConsumerTypeScript } from "#src/infrastructure/typescript/consumer-compiler.js";

/** Node composition; imported lazily by the public async entrypoint. */
export function analyzeRepository(options = {}) {
  return analyze({ createResolverContext, resolveRepositoryRoot, loadConfig,
    loadWorkspaceCustomization, validateTypeScript: validateConsumerTypeScript,
    analyzeWorkspace: (context) => analyzeRepositoryWorkspace(context, options.onCheckResources),
  }, { root: process.cwd(), ...options });
}
