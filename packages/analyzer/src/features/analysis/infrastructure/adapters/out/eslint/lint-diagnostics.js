import path from "node:path";

import { eslintProviderIdentity, isInstalledEslintRule, isMonoAtlasEslintRule } from "#src/features/analysis/infrastructure/adapters/out/eslint/provider-rule-inspection.js";
import { createDiagnostic } from "#src/features/diagnostics/domain/diagnostic.js";
import { validateRuleData } from "#src/features/rules/domain/registry/inspect-rule.js";
import { collectRuleDefinitions } from "#src/features/rules/domain/registry/inspect-rule.js";
import { getRuleControl } from "#src/features/rules/domain/rule-controls.js";

function location(root, file, message) {
  if (!file) return undefined;
  return {
    file: path.relative(root, path.resolve(root, file)).split(path.sep).join("/"),
    ...Object.fromEntries(["line", "column", "endLine", "endColumn"]
      .filter((key) => Number.isInteger(message[key]) && message[key] > 0)
      .map((key) => [key, message[key]])),
  };
}

/** Normalize evidence, never parse a formatter's prose to count violations. */
export function lintDiagnostics(payload, { kind, root, registry, ruleControls }) {
  const definitions = collectRuleDefinitions(registry).map(({ definition }) => definition);
  const byCode = new Map(definitions.map((definition) => [definition.code, definition]));
  if (kind === "eslint") {
    if (!Array.isArray(payload)) throw new TypeError("ESLint must return a JSON array of file results");
    return payload.flatMap((file) => {
      if (typeof file.filePath !== "string" || !Array.isArray(file.messages)) throw new TypeError("Invalid ESLint file result");
      return file.messages.map((message) => {
        if (typeof message.message !== "string" || ![1, 2].includes(message.severity)) throw new TypeError("Invalid ESLint message");
        const fatal = message.fatal === true;
        const executorRule = ["monoatlas-boundaries/dependencies", "monoatlas-boundaries/dependencies-warning"].includes(message.ruleId)
          ? "boundaries/dependencies" : message.ruleId?.replace(/--monoatlas-(?:error|warning)$/, "");
        const candidates = definitions.filter((definition) => definition.executors.some((executor) =>
          executor.rule === executorRule && (!executor.messageIds || executor.messageIds.includes(message.messageId))));
        if (!fatal && candidates.length === 0 && definitions.some((definition) => definition.executors.some((executor) => executor.rule === executorRule))) {
          throw new TypeError(`Unmapped ESLint messageId for ${message.ruleId}/${message.messageId ?? "missing messageId"}`);
        }
        if (!fatal && candidates.length > 1) throw new TypeError(`Ambiguous ESLint diagnostic mapping for ${message.ruleId}/${message.messageId ?? "missing messageId"}`);
        if (!fatal && candidates.length === 0 && isMonoAtlasEslintRule(message.ruleId)) {
          throw new TypeError(`Unmapped MonoAtlas ESLint executor ${message.ruleId}/${message.messageId ?? "missing messageId"}`);
        }
        if (!fatal && candidates.length === 0 && !isInstalledEslintRule(message.ruleId)) {
          throw new TypeError(`Unknown ESLint provider rule ${message.ruleId ?? "<missing ruleId>"}`);
        }
        const definition = candidates[0];
        const ruleId = definition?.code ?? message.ruleId ?? "eslint/parsing-error";
        const providerMessageId = message.messageId?.startsWith(`${ruleId}::`)
          ? message.messageId.slice(ruleId.length + 2) : undefined;
        const configured = getRuleControl(ruleControls, ruleId).severity
          ?? (definition?.defaultSeverity === "info" ? "info" : null);
        return createDiagnostic({
          ruleId,
          capability: definition?.capability ?? `eslint.${message.ruleId ?? "parsing"}`,
          provider: message.oxlintRule ? { id: "oxlint", rule: message.oxlintRule }
            : { ...(definition?.provider ? { id: definition.provider } : eslintProviderIdentity(message.ruleId)), rule: message.ruleId ?? "parsing" },
          severity: configured ?? (message.severity === 2 ? "error" : "warning"),
          certainty: definition?.certainty ?? "deterministic",
          location: location(root, file.filePath, message),
          message: message.message,
          evidence: { fatal, ...(message.engine ? { engine: message.engine } : {}),
            ...(message.messageId ? { messageId: message.messageId } : {}), ...(providerMessageId ? { providerMessageId } : {}),
            ...(message.fix ? { fix: message.fix } : {}), ...(message.suggestions ? { suggestions: message.suggestions } : {}) },
          fix: { available: Boolean(message.fix || message.suggestions?.length), automatic: Boolean(message.fix) },
        });
      });
    });
  }
  if (!payload || !Array.isArray(payload.diagnostics)) throw new TypeError("Checker must return a diagnostics array");
  return payload.diagnostics.map((record) => {
    const definition = byCode.get(record.code);
    if (!definition) throw new TypeError(`Unregistered checker diagnostic: ${record.code}`);
    const values = { ...record, consumer: record.consumers?.[0] ?? "none" };
    const replacements = Object.fromEntries(Object.keys(definition.templateDataSchema.properties ?? {}).filter((key) => values[key] !== undefined).map((key) => [key, values[key]]));
    if (!record.message) validateRuleData(definition, replacements, "templateDataSchema");
    return createDiagnostic({
      ruleId: record.code,
      capability: definition.capability ?? `repository.${record.code}`,
      provider: { id: definition.provider ?? "monoatlas", rule: kind },
      severity: record.severity ?? getRuleControl(ruleControls, record.code).severity ?? definition.defaultSeverity,
      certainty: definition.certainty,
      location: location(root, record.file, record),
      message: record.message ?? definition.message.replaceAll(/\{\{(\w+)\}\}/g, (_, key) => replacements[key]),
      evidence: record,
      fix: { available: false, automatic: false },
    });
  });
}
