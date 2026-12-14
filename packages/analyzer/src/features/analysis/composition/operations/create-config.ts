import type { ConfigOptions, ExtensionRuleConfig } from "#src/features/analysis/application/ports/out/types/provider-contracts-port.js";
import { ownerConfig, ownerContext } from "#src/features/analysis/infrastructure/eslint/create-config.js";
import { createExtensionPlugin } from "#src/features/analysis/infrastructure/eslint/extension-config.js";
import { defineRepoExtension, normalizeExtensionRules } from "#src/features/rules/validation.js";

import type { Linter } from "eslint";

export function createConfig({ config = {}, applicationId, packageId, typescriptProject, extension = null, clientRuntime = true, packageRuntime = null }: ConfigOptions = {}): Linter.Config[] {
  const normalizedExtension = extension === null ? null : defineRepoExtension(extension);
  return ownerConfig({ effectiveConfig: ownerContext(config, { applicationId, packageId, typescriptProject }),
    extension: normalizedExtension, clientRuntime, packageRuntime });
}

export function createExtensionRuleConfig(rules: unknown = {}): ExtensionRuleConfig<Linter.Config> {
  return createExtensionPlugin(normalizeExtensionRules(rules));
}
