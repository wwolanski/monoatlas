import { createRequire } from "node:module";
import path from "node:path";

import { getImportBoundaryPolicyRuleId } from "#src/features/analysis/infrastructure/eslint/import-boundary-policies.js";
import { isRuleExcepted } from "#src/features/repository/index.js";
import { getRuleControl } from "#src/features/rules/controls.js";

import type { Rule, Scope } from "eslint";

interface BoundaryOptions {
  ruleControls?: object;
  root?: string;
  severity?: "error" | "warning";
  registry?: unknown;
}
interface PolicyOptions {
  policies: unknown[];
  default?: string;
  checkAllOrigins?: boolean;
  checkUnknownLocals?: boolean;
  checkInternals?: boolean;
}
interface DependencyInput {
  node: Rule.Node;
  context: Rule.RuleContext;
  settings: object;
  dependency: {
    from: { file: { isIgnored: boolean } };
    to: { module: { origin: string }; file: { isUnknown: boolean; isIgnored: boolean }; element: { isUnknown: boolean } };
    dependency: { relationship: { to: string } };
  };
}
type PolicySchema = { properties?: { policies?: { items?: { properties?: Record<string, object> } } } };
const require = createRequire(import.meta.url);
const { ORIGINS_MAP, DEPENDENCY_RELATIONSHIPS_MAP } = require("@boundaries/elements") as {
  ORIGINS_MAP: {LOCAL: string}; DEPENDENCY_RELATIONSHIPS_MAP: {INTERNAL: string};
};
const { rules } = require("eslint-plugin-boundaries") as { rules: Record<string, Rule.RuleModule> };
const dependencies = rules.dependencies;
const providerRoot = path.dirname(require.resolve("eslint-plugin-boundaries"));
// The upstream rule exposes policy evaluation only inside its build. Use that
// evaluator's structured matched-policy index and keep its parsing behavior.
const { evaluatePolicies } = require(path.join(providerRoot, "Rules/Dependencies.js")) as {
  evaluatePolicies(this: void, policies: unknown[], dependency: DependencyInput["dependency"], matcher: object, settings: object): { allowed: boolean; ruleIndex: number | null };
};
const { dependencyRule } = require(path.join(providerRoot, "Rules/Support/DependencyRule.js")) as {
  dependencyRule(this: void, metadata: {ruleName: string; description: string}, handler: (input: DependencyInput) => void, options: {validate: boolean}): Rule.RuleModule;
};
const { getElementsMatcher } = require(path.join(providerRoot, "Elements/Elements.js")) as { getElementsMatcher(this: void, settings: object): object };

export const CONTROLLED_BOUNDARIES_PLUGIN_NAME = "monoatlas-boundaries";
export const CONTROLLED_BOUNDARIES_RULE_NAME = `${CONTROLLED_BOUNDARIES_PLUGIN_NAME}/dependencies`;
export const CONTROLLED_BOUNDARIES_WARNING_RULE_NAME = `${CONTROLLED_BOUNDARIES_PLUGIN_NAME}/dependencies-warning`;
export const BOUNDARIES_RULE_NAME = "boundaries/dependencies";

function allowed(ruleControls: object, ruleId: string, filePath: string, root: string) {
  const control = getRuleControl(ruleControls, ruleId);
  return control.enabled && !isRuleExcepted(ruleControls, ruleId, filePath, { root });
}

function matchesSeverity(ruleControls: object, ruleId: string, severity: string) {
  const configured = getRuleControl(ruleControls, ruleId).severity ?? "error";
  return (configured === "error" ? "error" : "warning") === severity;
}

function collectMessages(value: unknown, result: Record<string, string> = {}, seen = new Set<object>()) {
  if (!value || typeof value !== "object" || seen.has(value)) return result;
  seen.add(value);
  if ("code" in value && "message" in value && typeof value.code === "string" && typeof value.message === "string") {
    result[value.code] = value.message;
    return result;
  }
  for (const child of Object.values(value)) collectMessages(child, result, seen);
  return result;
}

function providerRuleMeta(messages: Record<string, string>) {
  const original = dependencies.meta;
  if (!original) throw new TypeError("Boundary provider metadata is missing.");
  const schema = structuredClone(original.schema);
  for (const optionSchema of schema as PolicySchema[]) {
    const policySchema = optionSchema.properties?.policies?.items;
    if (policySchema?.properties) policySchema.properties.monoatlasRuleId = { type: "string" };
  }
  return { ...original, schema, messages: { ...original.messages, ...messages } };
}

function contextWithOptions(context: Rule.RuleContext, options: PolicyOptions) {
  const wrapped = Object.create(context) as Rule.RuleContext;
  Object.defineProperty(wrapped, "options", { configurable: true, enumerable: true, value: [options] });
  return wrapped;
}

function isShadowedRequire(node: Rule.Node, sourceCode: Rule.RuleContext["sourceCode"]) {
  let call: Rule.Node | null = node?.parent;
  while (call && call.type !== "CallExpression") call = call.parent;
  if (call?.callee?.type !== "Identifier" || call.callee.name !== "require") return false;
  let scope: Scope.Scope | null = sourceCode.getScope?.(call) ?? sourceCode.scopeManager?.acquire(call);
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
}: BoundaryOptions = {}): Rule.RuleModule {
  const messages = collectMessages(registry);
  return {
    meta: providerRuleMeta(messages),
    create(context) {
      const [options] = context.options as PolicyOptions[];
      if (!options || !Array.isArray(options.policies)) return dependencies.create(context);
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
      }, ({ dependency, node, context: currentContext, settings }: DependencyInput) => {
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

export function createControlledBoundariesPlugin(options: BoundaryOptions): { rules: { dependencies: Rule.RuleModule; "dependencies-warning": Rule.RuleModule; }; } {
  return {
    rules: {
      dependencies: createControlledBoundariesRule({ ...options, severity: "error" }),
      "dependencies-warning": createControlledBoundariesRule({ ...options, severity: "warning" }),
    },
  };
}
