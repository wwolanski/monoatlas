import boundaries from "eslint-plugin-boundaries";

import { getRuleControl } from "#src/domain/rules/rule-controls.js";
import { isRuleExcepted } from "#src/infrastructure/repository/rule-controls.js";
import { isUnshadowedRequire } from "#src/infrastructure/repository/module-dependency-visitors.js";

/**
 * The portable registry describes boundary diagnostics by their stable code
 * (for example ARCH-007), while eslint-plugin-boundaries executes all of them
 * through one rule.  Keep the public boundaries options intact and filter
 * only the policies that are disabled for the current file.
 */
export const CONTROLLED_BOUNDARIES_PLUGIN_NAME = "repoatlas-boundaries";
export const CONTROLLED_BOUNDARIES_RULE_NAME = `${CONTROLLED_BOUNDARIES_PLUGIN_NAME}/dependencies`;
export const CONTROLLED_BOUNDARIES_WARNING_RULE_NAME = `${CONTROLLED_BOUNDARIES_PLUGIN_NAME}/dependencies-warning`;
export const BOUNDARIES_RULE_NAME = "boundaries/dependencies";

const POLICY_CODE_PATTERN = /^([A-Za-z][A-Za-z0-9-]*-\d+)\s*:/;

function policyCode(policy) {
  if (typeof policy?.message !== "string") return null;
  return policy.message.match(POLICY_CODE_PATTERN)?.[1] ?? null;
}

function ruleIsAllowed(ruleControls, ruleId, filePath, root) {
  const control = getRuleControl(ruleControls, ruleId);
  if (!control.enabled) return false;
  return !isRuleExcepted(ruleControls, ruleId, filePath, { root });
}

function policySeverity(ruleControls, code) {
  if (!code) return "error";
  const severity = getRuleControl(ruleControls, code).severity ?? "error";
  return severity === "error" ? "error" : "warning";
}

function filteredPolicies(
  policies,
  { ruleControls, filePath, root, severity },
) {
  const boundaryRuleEnabled =
    ruleIsAllowed(ruleControls, BOUNDARIES_RULE_NAME, filePath, root) &&
    ruleIsAllowed(ruleControls, CONTROLLED_BOUNDARIES_RULE_NAME, filePath, root);

  if (!boundaryRuleEnabled) return [];

  return policies.filter((policy) => {
    const code = policyCode(policy);
    return (
      (!code || ruleIsAllowed(ruleControls, code, filePath, root)) &&
      policySeverity(ruleControls, code) === severity
    );
  });
}

function contextWithOptions(context, options) {
  const wrapped = Object.create(context);
  Object.defineProperty(wrapped, "options", {
    configurable: true,
    enumerable: true,
    value: options,
    writable: false,
  });
  return wrapped;
}

/**
 * Wrap eslint-plugin-boundaries' dependencies rule without changing its
 * schema or its option shape.  The wrapper is deliberately a plugin rule
 * instead of an ESLint `off` override: one boundaries invocation contains
 * multiple RepoAtlas policies and each policy needs an independent control.
 */
export function createControlledBoundariesRule({
  ruleControls = {},
  root = process.cwd(),
  severity = "error",
} = {}) {
  const originalRule = boundaries.rules.dependencies;

  return {
    meta: originalRule.meta,
    create(context) {
      const options = context.options ?? [];
      const [ruleOptions, ...restOptions] = options;
      const policies = ruleOptions?.policies;

      if (!ruleOptions || !Array.isArray(policies)) {
        return originalRule.create(context);
      }

      const filtered = filteredPolicies(policies, {
        ruleControls,
        filePath: context.filename,
        root,
        severity,
      });

      // The boundaries rule treats every default other than "allow" as a
      // default deny.  Keep delegating in that case even when all explicit
      // policies were filtered out, because the delegate still has work to
      // do for dependencies which did not match a policy.  With an allowing
      // default and no remaining policies, the rule is a guaranteed no-op;
      // avoid constructing the expensive plugin visitor for this file.
      if (filtered.length === 0 && ruleOptions.default === "allow") {
        return {};
      }

      const optionsForFile = [
        {
          ...ruleOptions,
          policies: filtered,
        },
        ...restOptions,
      ];

      const visitors = originalRule.create(contextWithOptions(context, optionsForFile));
      return Object.fromEntries(Object.entries(visitors).map(([selector, visit]) => [
        selector,
        (node, ...args) => {
          const parent = node.parent;
          if (parent?.type === "CallExpression" && parent.callee.type === "Identifier" &&
            parent.callee.name === "require" && !isUnshadowedRequire(parent, context)) return;
          return visit(node, ...args);
        },
      ]));
    },
  };
}

export function createControlledBoundariesPlugin(options) {
  return {
    rules: {
      dependencies: createControlledBoundariesRule({
        ...options,
        severity: "error",
      }),
      "dependencies-warning": createControlledBoundariesRule({
        ...options,
        severity: "warning",
      }),
    },
  };
}
