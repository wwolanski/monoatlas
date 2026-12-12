import { analyzeRepository as analyze } from "#src/features/analysis/application/analyze-repository.js";
import { analyzeRepositoryWorkspace } from "#src/features/analysis/composition/workspace-analysis.js";
import { loadWorkspaceCustomization } from "#src/features/analysis/infrastructure/adapters/out/extensions/load-extension.js";
import { validateTypeScriptAdapter } from "#src/features/analysis/infrastructure/adapters/out/typescript/typescript-validation-adapter.js";
import { loadConfig } from "#src/features/configuration/infrastructure/adapters/out/load-config.js";
import { resolveRepositoryRoot } from "#src/features/repository/infrastructure/adapters/out/repository-root.js";
import { createResolverContext } from "#src/features/repository/infrastructure/adapters/out/resolver-context.js";

/** Node composition; imported lazily by the public async entrypoint. */
export function analyzeRepository(options = {}) {
  return analyze({ createResolverContext, resolveRepositoryRoot, loadConfig,
    loadWorkspaceCustomization, validateTypeScript: validateTypeScriptAdapter,
    analyzeWorkspace: (context) => analyzeRepositoryWorkspace(context, options.onCheckResources),
  }, { root: process.cwd(), ...options });
}
