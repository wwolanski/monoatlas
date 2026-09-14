import { lintMessageRegistry } from "#src/registry/index.js";

const CATEGORY_LABELS = {
  ARCH: "Architecture",
  IMPORT: "Imports",
  DEAD: "Dead code",
  DEPS: "Dependencies",
  QUALITY: "Quality signals",
  TYPECHECK: "Type checking",
  TYPE: "Types",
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

function getExecutorText(executors) {
  return executors
    .map((executor) => [executor.provider, executor.integration]
      .filter(Boolean)
      .join(" · "))
    .join(" | ");
}

export function getRegistryRows(registry = lintMessageRegistry) {
  return Object.entries(registry).flatMap(([registryCategory, messages]) =>
    Object.entries(messages).map(([name, definition]) => {
      const prefix = getPrefix(definition.code, registryCategory);
      const executors = Array.isArray(definition.executors)
        ? definition.executors
        : [];
      const files = [...new Set(executors.map((executor) => executor.file).filter(Boolean))];
      const rules = [...new Set(executors.map((executor) => executor.rule).filter(Boolean))];

      return {
        id: definition.code ?? `${prefix}-${name}`,
        code: definition.code ?? "—",
        name,
        displayName: humanizeIdentifier(name),
        prefix,
        category: CATEGORY_LABELS[prefix] ?? humanizeIdentifier(registryCategory),
        registryCategory,
        summary: definition.summary ?? definition.message?.split("\n")[0] ?? "",
        capability: definition.capability ?? "",
        certainty: definition.certainty ?? "deterministic",
        tags: definition.tags ?? [],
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
      };
    }),
  );
}

export { CATEGORY_LABELS, humanizeIdentifier };
