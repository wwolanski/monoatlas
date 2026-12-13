import type { RepositoryModel, RepositoryModelConfig } from "#src/features/architecture/index.js";

export type ValidatedTooling = RepositoryModelConfig["tooling"] & {
  readonly rules: Readonly<Record<string, unknown>>;
  readonly tools: { readonly output: { readonly format: string } };
};

export type ResolvedRepositoryConfig = RepositoryModelConfig & {
  readonly tooling: ValidatedTooling;
  root: string;
  model: RepositoryModel;
  readonly ownerConfigurationVersion?: number;
};
