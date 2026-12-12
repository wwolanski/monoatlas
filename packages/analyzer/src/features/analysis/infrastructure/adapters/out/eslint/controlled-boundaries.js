import { createRequire } from "node:module";
import path from "node:path";

import boundaries from "eslint-plugin-boundaries";

import { getImportBoundaryPolicyRuleId } from "#src/features/analysis/infrastructure/adapters/out/eslint/import-boundary-policies.js";
import { isRuleExcepted } from "#src/features/repository/infrastructure/adapters/out/rule-controls.js";
import { getRuleControl } from "#src/features/rules/domain/rule-controls.js";

const require = createRequire(import.meta.url);
const providerRoot = path.dirname(require.resolve("eslint-plugin-boundaries"));
// The upstream rule exposes policy evaluation only inside its build. Use that
// evaluator's structured matched-policy index and keep its parsing behavior.
const { evaluatePolicies } = require(path.join(providerRoot, "Rules/Dependencies.js"));
const { dependencyRule } = require(path.join(providerRoot, "Rules/Support/DependencyRule.js"));
const { getElementsMatcher } = require(path.join(providerRoot, "Elements/Elements.js"));
const { ORIGINS_MAP, DEPENDENCY_RELATIONSHIPS_MAP } = require("@boundaries/elements");

export const CONTROLLED_BOUNDARIES_PLUGIN_NAME = "monoatlas-boundaries";
export const CONTROLLED_BOUNDARIES_RULE_NAME = `${CONTROLLED_BOUNDARIES_PLUGIN_NAME}/dependencies`;
export const CONTROLLED_BOUNDARIES_WARNING_RULE_NAME = `${CONTROLLED_BOUNDARIES_PLUGIN_NAME}/dependencies-warning`;
export const BOUNDARIES_RULE_NAME = "boundaries/dependencies";

function allowed(ruleControls, ruleId, filePath, root) {
  const control = getRuleControl(ruleControls, ruleId);
  return control.enabled && !isRuleExcepted(ruleControls, ruleId, filePath, { root });
}

function matchesSeverity(ruleControls, ruleId, severity) {
  const configured = getRuleControl(ruleControls, ruleId).severity ?? "error";
  return (configured === "error" ? "error" : "warning") === severity;
}

function collectMessages(value, result = {}, seen = new Set()) {
  if (!value || typeof value !== "object" || seen.has(value)) return result;
  seen.add(value);
  if (typeof value.code === "string" && typeof value.message === "string") {
    result[value.code] = value.message;
    return result;
  }
  for (const child of Object.values(value)) collectMessages(child, result, seen);
  return result;
}

function providerRuleMeta(messages) {
  const original = boundaries.rules.dependencies.meta;
  const schema = structuredClone(original.schema);
  for (const optionSchema of schema) {
    const policySchema = optionSchema.properties?.policies?.items;
    if (policySchema?.properties) policySchema.properties.monoatlasRuleId = { type: "string" };
  }
  return { ...original, schema, messages: { ...original.messages, ...messages } };
}

function contextWithOptions(context, options) {
  const wrapped = Object.create(context);
  Object.defineProperty(wrapped, "options", { configurable: true, enumerable: true, value: [options] });
  return wrapped;
}

function isShadowedRequire(node, sourceCode) {
  let call = node?.parent;
  while (call && call.type !== "CallExpression") call = call.parent;
  if (call?.callee?.type !== "Identifier" || call.callee.name !== "require") return false;
  let scope = sourceCode.getScope?.(call) ?? sourceCode.scopeManager?.acquire(call);
  while (scope) {
    const variable = scope.set?.get("require");
    if (variable) return variable.defs.length > 0;
    scope = scope.upper;
  }
  return false;
}

/** Wrap the provider's dependency visitor while retaining the matched policy index as data. */
export function createControlledBoundariesRule({
  ruleControls = {},
  root = process.cwd(),
  severity = "error",
  registry,
} = {}) {
  const messages = collectMessages(registry);
  return {
    meta: providerRuleMeta(messages),
    create(context) {
      const [options] = context.options ?? [];
      if (!options || !Array.isArray(options.policies)) return boundaries.rules.dependencies.create(context);
      const filePath = context.physicalFilename ?? context.filename;
      const policies = options.policies.filter((policy) => {
        const ruleId = getImportBoundaryPolicyRuleId(policy);
        return ruleId && allowed(ruleControls, ruleId, filePath, root) && matchesSeverity(ruleControls, ruleId, severity);
      });
      if (!policies.length && options.default === "allow") return {};
      const optionsForEvaluation = { ...options, policies };

      return dependencyRule({
        ruleName: severity === "error" ? CONTROLLED_BOUNDARIES_RULE_NAME : CONTROLLED_BOUNDARIES_WARNING_RULE_NAME,
        description: "Check architecture dependencies with public MonoAtlas rule IDs",
      }, ({ dependency, node, context: currentContext, settings }) => {
        const checkAllOrigins = optionsForEvaluation.checkAllOrigins ?? false;
        const checkUnknownLocals = optionsForEvaluation.checkUnknownLocals ?? false;
        const checkInternals = optionsForEvaluation.checkInternals ?? false;
        if (isShadowedRequire(node, currentContext.sourceCode)) return;
        const isLocalDependency = dependency.to.module.origin === ORIGINS_MAP.LOCAL;
        const isUnknownLocalDependency = isLocalDependency && dependency.to.file.isUnknown && dependency.to.element.isUnknown;
        const isInternalDependency = dependency.dependency.relationship.to === DEPENDENCY_RELATIONSHIPS_MAP.INTERNAL;
        if (dependency.to.file.isIgnored && isLocalDependency || dependency.from.file.isIgnored ||
            !(checkAllOrigins || isLocalDependency) || !(checkUnknownLocals || !isUnknownLocalDependency) ||
            !(checkInternals || !isInternalDependency)) return;

        const match = evaluatePolicies(policies, dependency, getElementsMatcher(settings), settings);
        if (match.allowed || match.ruleIndex === null) {
          if (match.ruleIndex === null && optionsForEvaluation.default !== "allow") {
            currentContext.report({ node, message: "This dependency does not match an allowed architecture policy." });
          }
          return;
        }
        const policy = policies[match.ruleIndex];
        const ruleId = getImportBoundaryPolicyRuleId(policy);
        if (!ruleId) throw new TypeError("A matched architecture dependency policy has no public rule ID.");
        currentContext.report({ node, messageId: ruleId });
      }, { validate: false }).create(contextWithOptions(context, optionsForEvaluation));
    },
  };
}

export function createControlledBoundariesPlugin(options) {
  return {
    rules: {
      dependencies: createControlledBoundariesRule({ ...options, severity: "error" }),
      "dependencies-warning": createControlledBoundariesRule({ ...options, severity: "warning" }),
    },
  };
}
