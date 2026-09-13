import { lintMessageRegistry } from "../registry/index.js";

const CATEGORY_LABELS = {
  ARCH: "Architecture",
  IMPORT: "Imports",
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
    .map((executor) => [executor.kind, executor.plugin]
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
