import { analyzeRepository as analyze } from "#src/application/analysis/analyze-repository.js";
import { createResolverContext } from "#src/infrastructure/repository/resolver-context.js";
import { resolveRepositoryRoot } from "#src/infrastructure/repository/repository-root.js";
import { loadConfig } from "#src/infrastructure/configuration/load-config.js";
import { loadWorkspaceCustomization } from "#src/infrastructure/extensions/load-extension.js";
import { validateConsumerTypeScript } from "#src/infrastructure/typescript/consumer-compiler.js";
import { analyzeRepositoryWorkspace } from "#src/composition/workspace-analysis.js";

/** Node composition; imported lazily by the public async entrypoint. */
export function analyzeRepository(options = {}) {
  return analyze({ createResolverContext, resolveRepositoryRoot, loadConfig,
    loadWorkspaceCustomization, validateTypeScript: validateConsumerTypeScript, analyzeWorkspace: analyzeRepositoryWorkspace,
  }, { root: process.cwd(), ...options });
}
