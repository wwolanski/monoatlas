import { hasArchitectureVersion, isArchitectureDefaultsConfig } from "#src/features/architecture/index.js";
import { resolveRepositoryConfig } from "#src/features/configuration/domain/resolve-config.js";
import type { ResolvedRepositoryConfig } from "#src/features/configuration/domain/resolve-config.types.js";
import { hasOpenApiProjection, loadConfigurationFiles, stripOpenApiProjection } from "#src/features/configuration/infrastructure/files/configuration-files.js";
import { resolveRepositoryRoot } from "#src/features/repository/index.js";

/** Read the configured contract without interpreting an unsupported architecture. */
export function readConfiguration(cwd: string): {
  files: ReturnType<typeof loadConfigurationFiles>["files"];
  state: { directory: string; parsed: unknown; authored?: unknown; configurationMounts?: readonly { file: string; keys: readonly (string | number)[] }[] };
} {
  const directory = resolveRepositoryRoot(cwd);
  const { files, parsed, authored: canonicalAuthored } = loadConfigurationFiles(directory);
  const projected = hasOpenApiProjection(parsed);
  return { files, state: { directory, parsed, configurationMounts: [...files].map(([file, entry]) => ({ file, keys: entry.keys })), ...(canonicalAuthored ? { authored: canonicalAuthored }
    : projected ? { authored: stripOpenApiProjection(parsed) } : {}) } };
}

export function readRepositoryConfigWith(useReadConfiguration: typeof readConfiguration, cwd = process.cwd()): { directory: string; parsed: unknown; authored?: unknown; configurationMounts?: readonly { file: string; keys: readonly (string | number)[] }[] } {
  return useReadConfiguration(cwd).state;
}

export function loadConfigWith(useReadConfiguration: typeof readConfiguration, cwd = process.cwd()): ResolvedRepositoryConfig {
  const { files, state: { directory, parsed, authored, configurationMounts } } = useReadConfiguration(cwd);
  const config = resolveRepositoryConfig(parsed, directory, {
    ownerConfigurationVersion: hasArchitectureVersion(authored) && typeof authored.architectureVersion === "number" ? authored.architectureVersion : undefined,
  });
  // Keep the original documents out of serialized configuration and provider jobs.
  Object.defineProperty(config, "configurationSources", { value: new Map(
    [...files].map(([file, { source }]) => [file, source]),
  ) });
  if (isArchitectureDefaultsConfig(authored)) Object.defineProperties(config, {
    configurationAuthored: { value: authored },
    configurationMounts: { value: configurationMounts },
  });
  return config;
}
