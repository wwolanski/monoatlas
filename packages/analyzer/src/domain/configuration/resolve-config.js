import { resolveRepositoryModel } from "#src/domain/architecture/repository-model.js";
import { validateRepositoryModelConfig } from "#src/domain/architecture/repository-model.js";
import { ConfigurationContractError } from "#src/domain/configuration/explicit-config.js";

/** Every repository uses the same explicit owner model; readers never migrate it. */
export function resolveRepositoryConfig(parsed, directory) {
  if (parsed === undefined) throw new ConfigurationContractError([{
    field: ".repoatlas/config.yaml", code: "missing-configuration",
    message: "Repository configuration is missing; no checks have run.",
    hint: "Run repoatlas init, review the explicit owner declarations, then run check.",
  }]);
  const issues = validateRepositoryModelConfig(parsed);
  if (issues.length) throw new ConfigurationContractError(issues);
  const model = resolveRepositoryModel(parsed);
  return { ...structuredClone(parsed), root: directory, model };
}

export function validateExplicitRepositoryConfig(parsed) {
  return validateRepositoryModelConfig(parsed);
}

export function validateRepositoryConfigValues(parsed) {
  resolveRepositoryModel(parsed);
}
