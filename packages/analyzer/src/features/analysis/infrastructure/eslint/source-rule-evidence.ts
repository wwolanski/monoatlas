import path from "node:path";

import { createExecutionRecord } from "#src/features/analysis/domain/execution-evidence.js";
import type { ExecutionRecord } from "#src/features/analysis/domain/execution-evidence.types.js";
import type { FileResult } from "#src/features/analysis/infrastructure/eslint/lint-diagnostics.types.js";
import { isTypeRuleFile } from "#src/features/analysis/infrastructure/eslint/rules/type-rules/type-file-utils.js";
import { isRuleEnabled } from "#src/features/rules/controls.js";
import { inspectedElement, type RuleRegistry } from "#src/features/rules/index.js";

interface Input {
  root: string;
  registry: RuleRegistry;
  ruleControls: unknown;
  controlsByFile: ReadonlyMap<string, unknown>;
  eslint: {
    calculateConfigForFile(file: string): Promise<{
      rules?: Readonly<Record<string, unknown>>;
      languageOptions?: { parserOptions?: { project?: unknown } };
    } | undefined>;
  };
}

const relative = (root: string, file: string) => path.relative(root, file).split(path.sep).join("/");

/** File-wide registrations can be attested by an effective configuration and
 * the corresponding successful file result. Role-gated adapters supply their
 * own observations after recognizing the role and resolving its dependencies. */
export async function sourceRuleEvidence({ root, registry, ruleControls, controlsByFile, eslint }: Input,
  results: readonly FileResult[], oxlint?: ReadonlyMap<string, { rules: readonly { id: string }[] }>,
  verified?: ReadonlyMap<string, Set<string>>): Promise<ExecutionRecord[]> {
  const registrations = Object.values(registry).flatMap((category) => Object.values(category).flatMap(({ code, executors }) =>
    executors.flatMap(({ provider, integration, rule }) => {
      const executor = { provider, integration, rule };
      const element = inspectedElement(code, executor);
      if (!["core-rule", "eslint-plugin", "custom-eslint-rule"].includes(integration) ||
        !(element === "source" || element === "typeContract" || element === "typedExpression" ||
          element === "typeScriptSource" || element === "importSpecifier" ||
          element === "browserModule" && integration === "eslint-plugin" || rule.startsWith("monoatlas-custom/"))) return [];
      return [{ code, executor, element }];
    })));
  const groups = new Map<string, ExecutionRecord>();
  for (const { filePath, messages, suppressedMessages } of results) {
    if (messages.some(({ fatal, ruleId }) => fatal || ruleId === null) || suppressedMessages?.length) continue;
    const file = path.resolve(root, filePath);
    const config = await eslint.calculateConfigForFile(file);
    if (!config) continue;
    const controls = controlsByFile.get(file) ?? ruleControls;
    const filename = relative(root, file);
    const oxlintRules = new Set(oxlint?.get(file)?.rules.map(({ id }) => id));
    for (const { code, executor, element } of registrations) {
      const setting = config.rules?.[executor.rule];
      const severity: unknown = Array.isArray(setting) ? setting[0] : setting;
      if (!severity || severity === "off" || !isRuleEnabled(controls, code, filename)) continue;
      if (!isTypeRuleFile(element, executor.rule, file)) continue;
      const project: unknown = config.languageOptions?.parserOptions?.project;
      if (element === "typedExpression" && typeof project !== "string") continue;
      const projectPath = typeof project === "string" ? relative(root, path.resolve(root, project)) : null;
      const engine = oxlintRules.has(executor.rule) && !verified?.get(file)?.has(executor.rule) ? "Oxlint" : "ESLint";
      const key = JSON.stringify([code, executor, engine, projectPath]);
      if (!groups.has(key)) {
        const identity = { ...executor, ...(projectPath ? { project: projectPath } : {}) };
        groups.set(key, createExecutionRecord({ executor: identity, ruleId: code, status: "completed",
          scope: { kind: "paths", coverage: "observed",
            description: `${engine} completed ${executor.rule} on the listed files${projectPath ? " using " + projectPath : ""}.` } }));
      }
      groups.get(key)!.scope.paths.push(filename);
    }
  }
  return [...groups.values()].map((record) => ({ ...record, scope: { ...record.scope, paths: record.scope.paths.sort() } }));
}
