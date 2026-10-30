import { resolveRepositoryConfig as resolveClientConfig } from "#src/domain/configuration/repository-config.js";
import { resolveRepositoryModel } from "#src/domain/architecture/repository-model.js";
import { validateRepositoryModelConfig } from "#src/domain/architecture/repository-model.js";
import { validateExplicitRepositoryConfig as validateClientConfig } from "#src/domain/configuration/explicit-config.js";
import { validateRepositoryConfigValues as validateClientValues } from "#src/domain/configuration/repository-config.js";

/** Each version is interpreted by its own explicit contract, without migration. */
export function resolveRepositoryConfig(parsed, directory) {
  if (parsed?.configVersion !== 2) return resolveClientConfig(parsed, directory);
  const model = resolveRepositoryModel(parsed);
  return { ...structuredClone(parsed), root: directory, model };
}

export function validateExplicitRepositoryConfig(parsed, options) {
  return parsed?.configVersion === 2 ? validateRepositoryModelConfig(parsed) : validateClientConfig(parsed, options);
}

export function validateRepositoryConfigValues(parsed) {
  if (parsed?.configVersion === 2) { resolveRepositoryModel(parsed); return; }
  validateClientValues(parsed);
}
