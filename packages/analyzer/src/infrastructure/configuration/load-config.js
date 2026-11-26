import { resolveRepositoryRoot } from "#src/infrastructure/repository/repository-root.js";
import { resolveRepositoryConfig } from "#src/domain/configuration/resolve-config.js";
import { loadConfigurationFiles } from "#src/infrastructure/configuration/configuration-files.js";

/** Read the configured contract without interpreting an unsupported architecture. */
export function readRepositoryConfig(cwd = process.cwd()) {
  const directory = resolveRepositoryRoot(cwd);
  const { parsed } = loadConfigurationFiles(directory);
  return { directory, parsed };
}

export function loadConfig(cwd = process.cwd()) {
  const { directory, parsed } = readRepositoryConfig(cwd);
  return resolveRepositoryConfig(parsed, directory);
}
