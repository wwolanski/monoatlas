import type { ConfigOptions, ExtensionRuleConfig } from "#src/features/analysis/application/ports/out/types/provider-contracts-port.js";
import { ownerConfig, ownerContext } from "#src/features/analysis/infrastructure/eslint/create-config.js";
import { createExtensionPlugin } from "#src/features/analysis/infrastructure/eslint/extension-config.js";
import { resolveRepositoryModel } from "#src/features/architecture/index.js";
import { resolveUiPolicies } from "#src/features/architecture/inspection.js";
import { defineRepoExtension, normalizeExtensionRules } from "#src/features/rules/validation.js";

import type { Linter } from "eslint";

export function createConfig({ config = {}, applicationId, packageId, typescriptProject, extension = null, clientRuntime = true, packageRuntime = null }: ConfigOptions = {}): Linter.Config[] {
  const normalizedExtension = extension === null ? null : defineRepoExtension(extension);
  const { root, model: providedModel, ...authoredConfig } = config as Record<string, unknown> & { root?: unknown; model?: unknown };
  void root;
  void providedModel;
  const uiPolicyApplications = resolveUiPolicies(resolveRepositoryModel(authoredConfig)).applications;
  return ownerConfig({ effectiveConfig: ownerContext(config, { applicationId, packageId, typescriptProject }),
    extension: normalizedExtension, clientRuntime, packageRuntime, uiPolicyApplications, applicationId, packageId });
}

export function createExtensionRuleConfig(rules: unknown = {}): ExtensionRuleConfig<Linter.Config> {
  return createExtensionPlugin(normalizeExtensionRules(rules));
}
