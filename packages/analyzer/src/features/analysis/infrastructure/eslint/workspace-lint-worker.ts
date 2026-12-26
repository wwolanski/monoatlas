import fs from "node:fs";
import path from "node:path";

import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

import type { ExecutionRecord } from "#src/features/analysis/domain/execution-evidence.types.js";
import type { SourceLintInput } from "#src/features/analysis/domain/source-lint.types.js";
import { createCommonTypeScriptConfig } from "#src/features/analysis/infrastructure/eslint/base-eslint-config.js";
import { doubleAssertionRule } from "#src/features/analysis/infrastructure/eslint/double-assertion-config.js";
import { applyRuleControls } from "#src/features/analysis/infrastructure/eslint/eslint-rule-controls.js";
import { explicitExtensionOptions, noRelativeInternalImportsConfig } from "#src/features/analysis/infrastructure/eslint/eslint-rule-options.js";
import { ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE, drainRuleObservations } from "#src/features/analysis/infrastructure/eslint/execution-observation.js";
import { createExtensionPlugin } from "#src/features/analysis/infrastructure/eslint/extension-config.js";
import type { FileResult } from "#src/features/analysis/infrastructure/eslint/lint-diagnostics.types.js";
import { localArchitectureRules } from "#src/features/analysis/infrastructure/eslint/local-architecture-plugin.js";
import { lintOwnerFiles } from "#src/features/analysis/infrastructure/eslint/oxlint-runner.js";
import { createPortableEslintConfigs } from "#src/features/analysis/infrastructure/eslint/portable-eslint-config.js";
import relativeImportExtensionRule from "#src/features/analysis/infrastructure/eslint/rules/relative-imports/relative-import-extension.js";
import { sourceSyntaxConfig } from "#src/features/analysis/infrastructure/eslint/source-syntax-config.js";
import { loadExtensionAt, workspaceCustomizationEntry } from "#src/features/analysis/infrastructure/extensions/load-extension.js";
import { extensionExecutor, moduleEntryRules, moduleSourceRules, productionTypeRules } from "#src/features/architecture/contracts.js";
import type { RepositoryModel } from "#src/features/architecture/index.js";
import { createResolverContext } from "#src/features/repository/resolver.js";
import { normalizeRuleControls } from "#src/features/rules/controls.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";
import { defineRepoExtension, mergeRuleRegistries } from "#src/features/rules/validation.js";

import type { Linter } from "eslint";

interface WorkerInput {
  root: string;
  patterns: string[];
  typedPatterns: string[];
  ignored: string[];
  respectGitignore?: boolean;
  environment: string;
  ruleControls: Record<string, unknown>;
  importAlias?: string | null;
  importSourceFiles?: string | null;
  typescriptProject?: string | null;
  workspacePackages?: { name: string; root: string }[];
  application?: RepositoryModel["applications"][number];
  sourceLint?: SourceLintInput;
  syntaxOnly?: boolean;
  uiPolicyApplications?: {
    ruleId: string;
    target: { owner: string; paths: string[]; excludedPaths?: string[] };
    controls: { enabled: boolean; severity: string | null; exceptions?: string[] };
  }[];
  sourceRoot?: string | null;
  modulesRoot?: string | null;
}

async function createConfig({ root, patterns, typedPatterns, ignored, ruleControls,
  importAlias = null, importSourceFiles = null, typescriptProject = null,
  application, uiPolicyApplications = [], workspacePackages, sourceRoot = null, modulesRoot = null, environment, respectGitignore }: WorkerInput) {
  const extension = application
    ? (await loadExtensionAt(workspaceCustomizationEntry(root))).extension
    : defineRepoExtension({ name: "repository-custom-rules" });
  const extensionConfig = createExtensionPlugin(extension.rules);
  const registry = mergeRuleRegistries(lintMessageRegistry, extension.registry);
  const project = typescriptProject ? path.resolve(root, typescriptProject) : null;
  const settings = { monoatlas: { root, repositoryRoot: root, workspacePackages, respectGitignore,
    alias: importAlias, resolverContext: createResolverContext(),
    moduleResolutionProjects: project ? [project] : [],
    paths: { source: sourceRoot ? path.relative(root, sourceRoot).split(path.sep).join("/") || "." : null,
      features: modulesRoot, packages: null },
    ...(application ? { architecture: application.architecture } : {}),
    ...(application?.architecture && "entries" in application.architecture
      ? { publicEntrypoints: [application.architecture.entries.public] } : {}) } };
  const configs: object[] = [
    { ignores: ignored },
    js.configs.recommended,
    { files: patterns, languageOptions: { globals: environment === "client" ? globals.browser : globals.node,
      parserOptions: { ecmaFeatures: { jsx: true } } }, settings },
  ];
  if (typedPatterns.length) {
    if (application && project) configs.push(...createCommonTypeScriptConfig({ files: typedPatterns, root, project, ruleControls }).config);
    else configs.push({ files: typedPatterns, languageOptions: { parser: tseslint.parser },
      rules: { ...Object.fromEntries(Object.entries(tseslint.configs.eslintRecommended.rules ?? {})
        .filter(([, value]) => value === "off")), "no-unused-vars": "off" } });
    configs.push({ files: typedPatterns, rules: { "no-restricted-syntax": doubleAssertionRule } });
  }
  if (application) {
    configs.push({ files: patterns,
      plugins: { local: localArchitectureRules,
        "relative-import-extension": { rules: { "require-extension": relativeImportExtensionRule } } },
      rules: { [extensionExecutor]: ["error", explicitExtensionOptions(ruleControls)] } });
    if (sourceRoot && importSourceFiles) configs.push({
      files: [importSourceFiles],
      ignores: ["**/{__tests__,__mocks__,fixtures,mocks,test,tests,testing}/**"],
      rules: { ...moduleEntryRules, ...moduleSourceRules, ...productionTypeRules },
    });
    configs.push(...createPortableEslintConfigs({ root, application, ruleControls, manifest: typedPatterns, ignores: ignored, respectGitignore }));
  }
  for (const policy of uiPolicyApplications) {
    if (policy.ruleId !== "TYPESCRIPT-008" || policy.target.owner !== `application:${application?.id}` || !policy.target.paths.length) continue;
    const files = policy.target.paths.flatMap((entry) => {
      const base = entry.replaceAll("\\", "/").replace(/\/$/u, "");
      return base === "." ? ["**/*.{cts,mts,ts,tsx}"] : [`${base}/**/*.{cts,mts,ts,tsx}`];
    });
    const ignores = [...ignored, ...(policy.target.excludedPaths ?? [])]
      .flatMap((entry) => {
        const base = entry.replaceAll("\\", "/").replace(/\/$/u, "");
        return /[*?{}[\]]/u.test(base) ? [base] : [base, `${base}/**/*`];
      }).concat(policy.controls.exceptions ?? [], ["**/*.d.ts", "**/*.{spec,test}.{ts,tsx,mts,cts}", "**/{__tests__,__mocks__,fixtures,mocks,test,tests,testing}/**"]);
    const severity = !policy.controls.enabled ? "off"
      : policy.controls.severity === "warning" || policy.controls.severity === "info" ? "warn" : "error";
    configs.push({ files, ignores, rules: { "@typescript-eslint/switch-exhaustiveness-check": [severity, {
      allowDefaultCaseForExhaustiveSwitch: true,
      considerDefaultExhaustiveForUnions: false,
      requireDefaultForNonUnion: false,
    }] } });
  }
  if (typeof importAlias === "string" && typeof importSourceFiles === "string") {
    configs.push(noRelativeInternalImportsConfig({ alias: importAlias, sourceFiles: importSourceFiles, ruleControls }));
  }
  configs.push(...extensionConfig.config);

  const extendedConfig = typeof extension.extendConfig === "function"
    ? extension.extendConfig({
        config: configs,
        context: { root, repositoryRoot: root, patterns, typedPatterns, ignored,
          environment, application, sourceRoot, modulesRoot, typescriptProject, ruleControls },
        registry: { ...registry, lintMessageRegistry: registry },
      })
    : configs;
  if (!Array.isArray(extendedConfig)) throw new TypeError("monoatlas extension.extendConfig must return an ESLint config array");
  return {
    config: applyRuleControls(extendedConfig as Linter.Config[], normalizeRuleControls(ruleControls), registry, root,
      extensionConfig.bindings),
    registry,
    customRules: Object.values(extension.registry).flatMap((category) => Object.values(category)),
  };
}

const root = process.cwd();
const { files, fix, eslintOnly, timeoutMs, ...inputs } = JSON.parse(fs.readFileSync(0, "utf8")) as Omit<WorkerInput, "root"> & { files: string[]; fix?: boolean; eslintOnly?: boolean; timeoutMs?: number };
const controller = new AbortController();
process.once("SIGTERM", () => controller.abort());
process.env[ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE] = "1";
const { config, registry, customRules } = inputs.syntaxOnly
  ? { config: sourceSyntaxConfig(), registry: lintMessageRegistry, customRules: [] }
  : await createConfig({ root, ...inputs });
const { results, execution, errors }: { results: FileResult[]; execution: ExecutionRecord[]; errors: string[] } = await lintOwnerFiles({
  root, files, sourceLint: inputs.sourceLint, typescriptProject: inputs.typescriptProject, fix, eslintOnly, timeoutMs, signal: controller.signal, registry, ruleControls: inputs.ruleControls,
  config,
});
process.stdout.write(JSON.stringify({
  execution: [...execution, ...drainRuleObservations()], errors, customRules,
  results: results.map(({ filePath, messages, suppressedMessages }) => ({
    filePath, messages, suppressedMessages,
    ignored: messages.some(({ ruleId, message }) => ruleId === null && /file (?:was )?ignored/iu.test(message)),
  })),
}));
