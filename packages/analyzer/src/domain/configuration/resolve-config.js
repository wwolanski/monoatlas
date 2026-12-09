import { hasAuthoredArchitecture, projectRepositoryArchitecture } from "#src/domain/architecture/owner-architecture-config.js";
import { resolveRepositoryModel, validateRepositoryModelConfig } from "#src/domain/architecture/repository-model.js";
import { ConfigurationContractError } from "#src/domain/configuration/explicit-config.js";

/** Every repository uses the same explicit owner model; readers never migrate it. */
export function resolveRepositoryConfig(parsed, directory, { ownerConfigurationVersion } = {}) {
  if (parsed === undefined) throw new ConfigurationContractError([{
    field: ".repoatlas/config.yaml", code: "missing-configuration",
    message: "Repository configuration is missing; no checks have run.",
    hint: "Run repoatlas init, review the explicit owner declarations, then run check.",
  }]);
  const issues = validateRepositoryModelConfig(parsed);
  if (issues.length) throw new ConfigurationContractError(issues);
  const model = resolveRepositoryModel(parsed);
  const authored = hasAuthoredArchitecture(parsed);
  const projected = authored ? projectRepositoryArchitecture(parsed) : parsed;
  const version = authored ? parsed.architectureVersion : ownerConfigurationVersion;
  const config = { ...structuredClone(projected), root: directory, model };
  // Source provenance accompanies the resolved view without entering copied declarations.
  if (version !== undefined) Object.defineProperty(config, "ownerConfigurationVersion", { value: version });
  return config;
}

export function validateExplicitRepositoryConfig(parsed) {
  return validateRepositoryModelConfig(parsed);
}

export function validateRepositoryConfigValues(parsed) {
  resolveRepositoryModel(parsed);
}
