import path from "node:path";

import { createDiagnostic } from "#src/domain/diagnostics/diagnostic.js";
import { getRuleControl } from "#src/domain/rules/rule-controls.js";
import { collectRuleDefinitions } from "#src/domain/rules/registry/index.js";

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
        const code = message.message.match(/^([A-Za-z][A-Za-z0-9-]*-\d+)\s*:/)?.[1];
        const candidates = definitions.filter((definition) => definition.executors.some((executor) => executor.rule === message.ruleId));
        const definition = byCode.get(code) ?? (candidates.length === 1 ? candidates[0] : undefined);
        const ruleId = definition?.code ?? message.ruleId ?? "eslint/parsing-error";
        const configured = getRuleControl(ruleControls, ruleId).severity
          ?? (message.ruleId ? getRuleControl(ruleControls, message.ruleId).severity : null)
          ?? definition?.defaultSeverity;
        return createDiagnostic({
          ruleId,
          capability: definition?.capability ?? `eslint.${message.ruleId ?? "parsing"}`,
          provider: { id: definition?.provider ?? "eslint", rule: message.ruleId ?? "parsing" },
          severity: message.severity === 2 ? "error" : configured === "info" ? "info" : "warning",
          certainty: definition?.certainty ?? "deterministic",
          location: location(root, file.filePath, message),
          message: message.message,
          evidence: { fatal: message.fatal === true, ...(message.messageId ? { messageId: message.messageId } : {}) },
          fix: { available: Boolean(message.fix || message.suggestions?.length), automatic: Boolean(message.fix) },
        });
      });
    });
  }
  if (!payload || !Array.isArray(payload.diagnostics)) throw new TypeError("Checker must return a diagnostics array");
  return payload.diagnostics.map((record) => {
    const definition = byCode.get(record.code);
    if (!definition) throw new TypeError(`Unregistered checker diagnostic: ${record.code}`);
    const replacements = { name: record.name, consumer: record.consumers?.[0] ?? "none" };
    return createDiagnostic({
      ruleId: record.code,
      capability: definition.capability ?? `repository.${record.code}`,
      provider: { id: definition.provider ?? "repoatlas", rule: kind },
      severity: record.severity ?? getRuleControl(ruleControls, record.code).severity ?? definition.defaultSeverity,
      certainty: definition.certainty,
      location: location(root, record.file, record),
      message: record.message ?? definition.message.replaceAll(/\{\{(\w+)\}\}/g, (_, key) => replacements[key] ?? key),
      evidence: record,
      fix: { available: false, automatic: false },
    });
  });
}
