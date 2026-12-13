import { hasAuthoredArchitecture } from "#src/features/architecture/index.js";
import { resolveRepositoryConfig, type ResolvedRepositoryConfig } from "#src/features/configuration/domain/resolve-config.js";
import { hasOpenApiProjection, loadConfigurationFiles, stripOpenApiProjection } from "#src/features/configuration/infrastructure/files/configuration-files.js";
import { resolveRepositoryRoot } from "#src/features/repository/index.js";

/** Read the configured contract without interpreting an unsupported architecture. */
function readConfiguration(cwd: string) {
  const directory = resolveRepositoryRoot(cwd);
  const { files, parsed, authored: canonicalAuthored } = loadConfigurationFiles(directory);
  const projected = hasOpenApiProjection(parsed);
  return { files, state: { directory, parsed, ...(canonicalAuthored ? { authored: canonicalAuthored }
    : projected ? { authored: stripOpenApiProjection(parsed) } : {}) } };
}

export function readRepositoryConfig(cwd = process.cwd()): { directory: string; parsed: unknown; authored?: unknown } {
  return readConfiguration(cwd).state;
}

export function loadConfig(cwd = process.cwd()): ResolvedRepositoryConfig {
  const { files, state: { directory, parsed, authored } } = readConfiguration(cwd);
  const config = resolveRepositoryConfig(parsed, directory, {
    ownerConfigurationVersion: hasAuthoredArchitecture(authored) ? authored.architectureVersion : undefined,
  });
  // Keep the original documents out of serialized configuration and provider jobs.
  Object.defineProperty(config, "configurationSources", { value: new Map(
    [...files].map(([file, { source }]) => [file, source]),
  ) });
  return config;
}
