import { analyzeRepository as analyze } from "#src/application/analysis/analyze-repository.js";
import { analysisStages } from "#src/application/analysis/stages.js";
import { createResolverContext } from "#src/infrastructure/repository/resolver-context.js";
import { resolveRepositoryRoot } from "#src/infrastructure/repository/repository-root.js";
import { loadConfig } from "#src/infrastructure/configuration/load-config.js";
import { validateRepositoryLayout } from "#src/infrastructure/configuration/validate-layout.js";
import { loadWorkspaceCustomization } from "#src/infrastructure/extensions/load-extension.js";
import { repositoryControlCoverage } from "#src/infrastructure/repository/control-coverage.js";
import { runProviderStage } from "#src/infrastructure/repository/analysis-stage.js";
import { runLintStage } from "#src/infrastructure/eslint/analysis-stage.js";
import { checkFileLines } from "#src/infrastructure/repository/checks/file-lines.js";
import { checkSourceDirectory } from "#src/infrastructure/repository/checks/source-directory.js";
import { checkTestOnlyPublicExports } from "#src/infrastructure/repository/checks/test-only-public-exports.js";
import { checkLibraryDependencies } from "#src/infrastructure/repository/checks/library-dependencies.js";
import { checkReactPlatform, reactPlatformScope } from "#src/infrastructure/repository/checks/react-platform.js";
import { checkReferenceStructure } from "#src/infrastructure/repository/checks/reference-structure.js";
import { checkStyles } from "#src/infrastructure/repository/checks/styles.js";
import { checkClientTesting } from "#src/infrastructure/repository/checks/client-testing.js";
import { runTypecheck } from "#src/infrastructure/typescript/typecheck.js";
import { validateConsumerTypeScript } from "#src/infrastructure/typescript/consumer-compiler.js";
import { runKnip } from "#src/infrastructure/knip/knip.js";
import { ruleApplicationReferences } from "#src/infrastructure/repository/rule-application-context.js";
import { packageRoleContexts } from "#src/infrastructure/repository/package-context.js";
import { resolveRuleApplications } from "#src/composition/rule-applications.js";
import { runPortAdapterObservationStage } from "#src/infrastructure/repository/port-adapter-observation.js";
import { analyzeRepositoryWorkspace } from "#src/composition/workspace-analysis.js";

const providers = {
  "client-testing": ({ config }, evidence) => checkClientTesting(config, { onEvidence: (name, value) => { evidence[name] = value; } }),
  "react-platform": ({ root, config }) => checkReactPlatform({ root, paths: config.paths, ruleControls: config.rules }),
  "reference-structure": ({ config }, evidence) => checkReferenceStructure(config, { onEvidence: (value) => { evidence.reference = value; } }),
  "style-policy": ({ config }, evidence) => checkStyles(config, { onEvidence: ({ ruleId, paths, coverage }) => {
    evidence[ruleId] = { paths, coverage };
  } }),
  "source-directory": ({ root, config }) => checkSourceDirectory({ root, defaultDirectory: config.paths.source, ruleControls: config.rules }),
  "file-lines": ({ root, config }) => checkFileLines({ root, ignores: config.ignores, ruleControls: config.rules }),
  "test-public-api": ({ root, config, resolverContext }) => checkTestOnlyPublicExports({ root, resolverContext,
    paths: config.paths, testing: config.testing, alias: config.alias, ignores: config.ignores, ruleControls: config.rules }),
  "library-dependencies": ({ config }) => checkLibraryDependencies(config),
  typecheck: ({ root, config }) => runTypecheck({ root, ...config.tools.typecheck, ruleControls: config.rules }),
  "dead-code": ({ root, config }, evidence) => runKnip({ root, ...config.tools.knip, ruleControls: config.rules, ignores: config.ignores, repositoryConfig: config,
    onEvidence: ({ version, mode }) => { evidence.scopeDescription = `Knip ${version} completed in ${mode} mode using ${config.tools.knip.config}; command outcome only, per-path coverage is not reported.`; } }),
};

const stages = analysisStages.map((stage) => ({ ...stage,
  run: stage.id === "lint" ? (context, progress) => runLintStage(stage, context, progress)
    : stage.id === "port-adapter-relations" ? runPortAdapterObservationStage
    : (context, progress) => runProviderStage(stage, {
      ...context, reactPlatformScope: () => reactPlatformScope({ root: context.root, paths: context.config.paths }),
    }, (evidence) => providers[stage.id](context, evidence), progress),
}));

/** Node composition; imported lazily by the public async entrypoint. */
export function analyzeRepository(options = {}) {
  return analyze({ createResolverContext, resolveRepositoryRoot, loadConfig, validateRepositoryLayout,
    loadWorkspaceCustomization, validateTypeScript: validateConsumerTypeScript, repositoryControlCoverage, stages, analyzeWorkspace: analyzeRepositoryWorkspace,
    resolveRuleApplications: ({ config, registry }) => resolveRuleApplications({ references: ruleApplicationReferences(config), packageRoles: packageRoleContexts(config, config.root), rules: config.rules, registry }),
  }, { root: process.cwd(), ...options });
}
