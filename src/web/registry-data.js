import { lintMessageRegistry } from "#src/registry/message-registry.js";

const DIRECTORY_LABELS = {
  architecture: "Architecture",
  project: "Project",
  quality: "Quality",
  "relative-imports": "Relative imports",
  types: "Types",
  typescript: "TypeScript",
  tests: "Tests",
};

function humanizeIdentifier(value) {
  return value
    .replaceAll(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replaceAll(/[-_]+/g, " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

function getPrefix(code, fallback) {
  return code?.split("-")[0] ?? fallback.toUpperCase();
}

function toDirectoryName(value) {
  return String(value)
    .replaceAll(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase();
}

function getExecutorText(executors) {
  return executors
    .map((executor) => [executor.provider, executor.integration]
      .filter(Boolean)
      .join(" · "))
    .join(" | ");
}

export function getRegistryRows(registry = lintMessageRegistry) {
  return Object.entries(registry).flatMap(
    ([registryCategory, messages], directoryOrder) => {
      const directory = toDirectoryName(registryCategory);
      const directoryLabel =
        DIRECTORY_LABELS[directory] ?? humanizeIdentifier(registryCategory);

      return Object.entries(messages).map(([name, definition]) => {
        const prefix = getPrefix(definition.code, registryCategory);
        const executors = Array.isArray(definition.executors)
          ? definition.executors
          : [];
        const files = [
          ...new Set(executors.map((executor) => executor.file).filter(Boolean)),
        ];
        const rules = [
          ...new Set(executors.map((executor) => executor.rule).filter(Boolean)),
        ];
        const configuration = definition.configuration ?? {};

        return {
          id: definition.code ?? `${prefix}-${name}`,
          code: definition.code ?? "—",
          name,
          displayName: humanizeIdentifier(name),
          prefix,
          category: directoryLabel,
          registryCategory,
          directory,
          directoryLabel,
          directoryOrder,
          summary: definition.summary ?? definition.message?.split("\n")[0] ?? "",
          capability: definition.capability ?? "",
          certainty: definition.certainty ?? "deterministic",
          tags: definition.tags ?? [],
          packageRule: (definition.tags ?? []).includes("packages"),
          metadataText: [
            definition.capability,
            definition.certainty,
            ...(definition.tags ?? []),
          ].filter(Boolean).join(" | "),
          reason: definition.reason ?? "",
          details: definition.details ?? [],
          fix: definition.fix ?? "",
          executors,
          executorText: getExecutorText(executors),
          files,
          fileText: files.join(" | "),
          rules,
          ruleText: rules.join(" | "),
          configuration: {
            path: `rules.${definition.code}`,
            defaults: {
              enabled: true,
              severity: definition.defaultSeverity ?? "error",
              exceptions: [],
            },
            options: configuration.optionsSchema?.properties ?? {},
            inputs: configuration.inputs ?? [],
            examples: configuration.examples ?? [],
          },
        };
      });
    },
  );
}

export { DIRECTORY_LABELS, humanizeIdentifier };
