import type { defineRepoExtension, normalizeExtensionRules } from "#src/features/rules/validation.js";

export interface OwnerOptions {
  applicationId?: string;
  packageId?: string;
  typescriptProject?: string | null;
  clientRuntime?: boolean;
  packageRuntime?: { files: string[]; capabilities: readonly string[]; nonProduction?: boolean }[] | null;
}

export interface ConfigOptions extends OwnerOptions {
  config?: object;
  extension?: object | null;
}

export interface ExtensionRuleConfig<Config> {
  config: Config[];
  bindings: Map<string, Set<string>>;
  rules: ReturnType<typeof normalizeExtensionRules>;
}

export interface WorkspaceCustomization {
  directory: string;
  configPath: string;
  entryPath: string;
  extension: ReturnType<typeof defineRepoExtension>;
}
