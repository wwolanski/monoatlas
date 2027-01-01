import path from "node:path";

import { sourceLintMessage } from "#src/features/analysis/domain/source-lint.js";
import type { FileResult, Position, Registry } from "#src/features/analysis/infrastructure/eslint/lint-diagnostics.types.js";
import { eslintProviderIdentity, isInstalledEslintRule, isMonoAtlasEslintRule } from "#src/features/analysis/infrastructure/eslint/provider-rule-inspection.js";
import { isSourceLintExecutor } from "#src/features/architecture/contracts.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { getRuleControl } from "#src/features/rules/controls.js";
import { collectRuleDefinitions, validateRuleData } from "#src/features/rules/validation.js";

type CheckerRecord = Position & Record<string, unknown> & {
  code: string; file?: string; consumers?: string[]; message?: string; severity?: "info" | "warning" | "error";
};
type EslintMessage = FileResult["messages"][number];
type Certainty = Parameters<typeof createDiagnostic>[0]["certainty"];
type Definition = Registry[string][string];

function matchingEslintDefinitions(definitions: Definition[], executorRule: string | undefined, sourceApplication: unknown) {
  return definitions.filter((definition) => definition.executors.some((executor) =>
    executor.rule === executorRule && isSourceLintExecutor(executor) === Boolean(sourceApplication)));
}

function matchingEslintMessages(definitions: Definition[], executorRule: string | undefined, messageId: string | undefined) {
  return definitions.filter((definition) => definition.executors.some((executor) =>
    executor.rule === executorRule && (!executor.messageIds || executor.messageIds.includes(messageId ?? ""))));
}

function location(root: string, file: string | undefined, message: Position) {
  if (!file) return undefined;
  return {
    file: path.relative(root, path.resolve(root, file)).split(path.sep).join("/"),
    ...Object.fromEntries((["line", "column", "endLine", "endColumn"] as const)
      .filter((key) => Number.isInteger(message[key]) && (message[key] ?? 0) > 0)
      .map((key) => [key, message[key]])),
  };
}

/** Normalize evidence, never parse a formatter's prose to count violations. */
export function lintDiagnostics(payload: FileResult[] | { diagnostics: CheckerRecord[] }, { kind, root, registry, ruleControls }: { kind: string; root: string; registry: Registry; ruleControls?: unknown }): ReturnType<typeof createDiagnostic>[] {
  const definitions = collectRuleDefinitions(registry).map(({ definition }) => definition);
  const byCode = new Map(definitions.map((definition) => [definition.code, definition]));
  if (kind === "eslint") return eslintDiagnostics(payload, { root, ruleControls, definitions });
  if (!payload || Array.isArray(payload) || !Array.isArray(payload.diagnostics)) throw new TypeError("Checker must return a diagnostics array");
  return payload.diagnostics.map((record) => {
    const definition = byCode.get(record.code);
    if (!definition) throw new TypeError(`Unregistered checker diagnostic: ${record.code}`);
    const values: Record<string, unknown> = { ...record, consumer: record.consumers?.[0] ?? "none" };
    const replacements = Object.fromEntries(Object.keys(definition.templateDataSchema.properties ?? {}).filter((key) => values[key] !== undefined).map((key) => [key, values[key]]));
    if (!record.message) validateRuleData(definition, replacements, "templateDataSchema");
    return createDiagnostic({
      ruleId: record.code,
      capability: definition.capability ?? `repository.${record.code}`,
      provider: { id: definition.provider ?? "monoatlas", rule: kind },
      severity: record.severity ?? getRuleControl(ruleControls, record.code).severity ?? definition.defaultSeverity,
      certainty: definition.certainty as Certainty,
      location: location(root, record.file, record),
      message: record.message ?? definition.message.replaceAll(/\{\{(\w+)\}\}/g, (_, key: string) => String(replacements[key])),
      evidence: record,
      fix: { available: false, automatic: false },
    });
  });
}

function eslintDiagnostics(payload: FileResult[] | { diagnostics: CheckerRecord[] }, {
  root, ruleControls, definitions,
}: { root: string; ruleControls?: unknown; definitions: Definition[] }): ReturnType<typeof createDiagnostic>[] {
  if (!Array.isArray(payload)) throw new TypeError("ESLint must return a JSON array of file results");
  return payload.flatMap((file) => {
    if (typeof file.filePath !== "string" || !Array.isArray(file.messages)) throw new TypeError("Invalid ESLint file result");
    return file.messages.map((message) => eslintMessageDiagnostic(message, file.filePath, { root, ruleControls, definitions }));
  });
}

function eslintMessageDiagnostic(message: EslintMessage, file: string, {
  root, ruleControls, definitions,
}: { root: string; ruleControls?: unknown; definitions: Definition[] }) {
  if (typeof message.message !== "string" || ![1, 2].includes(message.severity)) throw new TypeError("Invalid ESLint message");
  const executorRule = ["monoatlas-boundaries/dependencies", "monoatlas-boundaries/dependencies-warning"].includes(message.ruleId ?? "")
    ? "boundaries/dependencies" : message.ruleId?.replace(/--monoatlas-(?:error|warning)$/, "");
  const definition = resolveEslintDefinition(message, executorRule, definitions);
  if (message.sourceApplication && (!definition || message.oxlintRule !== executorRule)) throw new TypeError("Unregistered native source diagnostic " + executorRule);
  const registered = definition?.executors.find((executor) => executor.rule === executorRule &&
    (!executor.messageIds || executor.messageIds.includes(message.messageId ?? "")));
  const logicalExecutor = registered && { provider: registered.provider, integration: registered.integration, rule: registered.rule };
  const ruleId = definition?.code ?? message.ruleId ?? "eslint/parsing-error";
  const providerMessageId = message.messageId?.startsWith(`${ruleId}::`) ? message.messageId.slice(ruleId.length + 2) : undefined;
  const configured = getRuleControl(ruleControls, ruleId).severity ?? (definition?.defaultSeverity === "info" ? "info" : null);
  return createDiagnostic({
    ruleId,
    capability: definition?.capability ?? `eslint.${message.ruleId ?? "parsing"}`,
    provider: message.oxlintRule ? { id: "oxlint", rule: message.oxlintRule }
      : { ...(definition?.provider ? { id: definition.provider } : eslintProviderIdentity(message.ruleId)), rule: message.ruleId ?? "parsing" },
    severity: configured ?? (message.severity === 2 ? "error" : "warning"),
    certainty: (definition?.certainty ?? "deterministic") as Certainty,
    location: location(root, file, message),
    message: message.sourceApplication ? sourceLintMessage(definition, message.message, message.measurement) : message.message,
    evidence: { fatal: message.fatal === true, ...(message.sourceApplication ? { ruleApplicationId: message.sourceApplication, providerMessage: message.message, ...(message.measurement ? { measurement: message.measurement } : {}) } : {}), ...(logicalExecutor ? { logicalExecutor } : {}), ...(message.engine ? { engine: message.engine } : {}),
      ...(message.messageId ? { messageId: message.messageId } : {}), ...(providerMessageId ? { providerMessageId } : {}),
      ...(message.fix ? { fix: message.fix } : {}), ...(message.suggestions ? { suggestions: message.suggestions } : {}) },
    fix: { available: Boolean(message.fix || message.suggestions?.length), automatic: Boolean(message.fix) },
  });
}

function resolveEslintDefinition(message: EslintMessage, executorRule: string | undefined, definitions: Definition[]) {
  const fatal = message.fatal === true;
  const matching = matchingEslintDefinitions(definitions, executorRule, message.sourceApplication);
  const candidates = matchingEslintMessages(matching, executorRule, message.messageId);
  if (!fatal && candidates.length === 0 && matching.length) {
    throw new TypeError(`Unmapped ESLint messageId for ${message.ruleId}/${message.messageId ?? "missing messageId"}`);
  }
  if (!fatal && candidates.length > 1) throw new TypeError(`Ambiguous ESLint diagnostic mapping for ${message.ruleId}/${message.messageId ?? "missing messageId"}`);
  if (!fatal && candidates.length === 0 && isMonoAtlasEslintRule(message.ruleId)) {
    throw new TypeError(`Unmapped MonoAtlas ESLint executor ${message.ruleId}/${message.messageId ?? "missing messageId"}`);
  }
  if (!fatal && candidates.length === 0 && !isInstalledEslintRule(message.ruleId)) {
    throw new TypeError(`Unknown ESLint provider rule ${message.ruleId ?? "<missing ruleId>"}`);
  }
  return candidates[0];
}
