import {
  hasAuthoredArchitecture, projectRepositoryArchitecture, resolveRepositoryModel,
  validateRepositoryModelConfig,
} from "#src/features/architecture/index.js";
import type {
  AuthoredRepositoryConfig, RepositoryModel, RepositoryModelConfig, RepositoryModelIssue,
} from "#src/features/architecture/index.js";
import { ConfigurationContractError } from "#src/features/configuration/domain/explicit-config.js";


type ValidatedTooling = RepositoryModelConfig["tooling"] & {
  readonly rules: Readonly<Record<string, unknown>>;
  readonly tools: { readonly output: { readonly format: string } };
};
type ValidatedInput = (AuthoredRepositoryConfig | RepositoryModelConfig) & { readonly tooling: ValidatedTooling };

export type ResolvedRepositoryConfig = RepositoryModelConfig & {
  readonly tooling: ValidatedTooling;
  root: string;
  model: RepositoryModel;
  readonly ownerConfigurationVersion?: number;
};

function validateInput(input: unknown): asserts input is ValidatedInput {
  const issues = validateRepositoryModelConfig(input);
  if (issues.length) throw new ConfigurationContractError(issues);
}

function authoredInput(input: ValidatedInput): input is ValidatedInput & AuthoredRepositoryConfig {
  return hasAuthoredArchitecture(input);
}

/** Every repository uses the same explicit owner model. Readers never migrate it. */
export function resolveRepositoryConfig(parsed: unknown, directory: string,
  { ownerConfigurationVersion }: { ownerConfigurationVersion?: number } = {}): ResolvedRepositoryConfig {
  if (parsed === undefined) throw new ConfigurationContractError([{
    field: ".monoatlas/config.yaml", code: "missing-configuration",
    message: "Repository configuration is missing; no checks have run.",
    hint: "Run matlas init, review the explicit owner declarations, then run check.",
  }]);
  validateInput(parsed);
  const model = resolveRepositoryModel(parsed);
  const authored = authoredInput(parsed);
  const projected = authored ? { ...projectRepositoryArchitecture(parsed), tooling: parsed.tooling } : parsed;
  const version = authored ? parsed.architectureVersion : ownerConfigurationVersion;
  const config = { ...structuredClone(projected), root: directory, model };
  // Source provenance accompanies the resolved view without entering copied declarations.
  if (version !== undefined) Object.defineProperty(config, "ownerConfigurationVersion", { value: version });
  return config;
}

export function validateExplicitRepositoryConfig(parsed: unknown): readonly RepositoryModelIssue[] {
  return validateRepositoryModelConfig(parsed);
}

export function validateRepositoryConfigValues(parsed: unknown): void {
  resolveRepositoryModel(parsed);
}
