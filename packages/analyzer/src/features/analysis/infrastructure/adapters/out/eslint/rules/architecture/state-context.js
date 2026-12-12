import path from "node:path";

import { resolveStateFile } from "#src/features/analysis/infrastructure/adapters/out/eslint/state-contract-settings.js";
import { classifyTestFile } from "#src/features/repository/infrastructure/adapters/out/test-policy.js";

export function stateContext(context) {
  const settings = context.settings?.monoatlas;
  if (!settings?.architecture || !settings.paths?.features) return null;
  const cwd = context.cwd ?? process.cwd();
  const raw = context.physicalFilename ?? context.filename;
  if (!raw || raw.startsWith("<")) return null;
  const filename = path.resolve(cwd, raw);
  if (classifyTestFile(filename, settings, cwd)) return null;
  return resolveStateFile({ settings, cwd, filename });
}

export function variableFor(node, context) {
  let scope = context.sourceCode.getScope(node);
  while (scope) {
    const variable = scope.set.get(node.name);
    if (variable) return variable;
    scope = scope.upper;
  }
  return null;
}

export function propertyName(node) {
  return node.computed ? node.property.type === "Literal" ? node.property.value : null : node.property.name;
}

export function unwrap(node) {
  while (node && ["TSAsExpression", "TSSatisfiesExpression", "TSTypeAssertion", "TSNonNullExpression", "ChainExpression", "AwaitExpression"].includes(node.type)) node = node.expression ?? node.argument;
  return node;
}
