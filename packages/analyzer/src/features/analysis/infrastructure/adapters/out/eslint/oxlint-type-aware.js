import { isDeepStrictEqual } from "node:util";

import { oxlintOwnedTypeScriptProject } from "#src/features/analysis/infrastructure/adapters/out/eslint/oxlint-tsconfig.js";

const nativeTypeAwareRules = new Set([
  "consistent-return", "no-base-to-string", "no-deprecated", "no-for-in-array",
  "no-generated-empty-object-type", "no-implied-eval", "no-mixed-enums",
  "no-redundant-type-constituents", "no-unsafe-argument",
  "no-unsafe-call", "no-unsafe-member-access", "no-unsafe-return",
  "no-unsafe-type-assertion", "no-unsafe-unary-minus", "only-throw-error",
  "prefer-promise-reject-errors", "prefer-readonly-parameter-types", "related-getter-setter-pairs",
  "require-array-sort-compare", "restrict-plus-operands", "restrict-template-expressions",
]);
const verifyThroughEslint = new Set([
  "await-thenable", "consistent-type-exports", "no-array-delete", "no-duplicate-type-constituents",
  "no-floating-promises", "no-misused-promises", "no-unsafe-assignment", "no-unsafe-enum-comparison",
  "no-unnecessary-type-assertion", "require-await", "unbound-method",
]);
const misusedPromises = "@typescript-eslint/no-misused-promises";
const misusedPromisesChannels = [misusedPromises, `${misusedPromises}--monoatlas-error`, `${misusedPromises}--monoatlas-warning`];
// These option shapes were compared between Oxlint 1.96.0's configuration
// schema and typescript-eslint 8.70.0's rule schemas. Keep this explicit so a
// new upstream or native option is not silently treated as equivalent.
const matchingNativeOptions = {
  "consistent-return": ["treatUndefinedAsUnspecified"],
  "consistent-type-exports": ["fixMixedExportsWithInlineTypeSpecifier"],
  "no-base-to-string": ["checkUnknown", "ignoredTypeNames"],
  "no-deprecated": ["allow"],
  "no-duplicate-type-constituents": ["ignoreIntersections", "ignoreUnions"],
  "no-floating-promises": ["allowForKnownSafeCalls", "allowForKnownSafePromises", "checkThenables", "ignoreIIFE", "ignoreVoid"],
  "no-misused-promises": ["checksConditionals", "checksSpreads", "checksVoidReturn"],
  "no-unsafe-member-access": ["allowOptionalChaining"],
  "no-unnecessary-type-assertion": ["checkLiteralConstAssertions", "typesToIgnore"],
  "only-throw-error": ["allow", "allowRethrowing", "allowThrowingAny", "allowThrowingUnknown"],
  "prefer-promise-reject-errors": ["allow", "allowEmptyReject", "allowThrowingAny", "allowThrowingUnknown"],
  "prefer-readonly-parameter-types": ["allow", "checkParameterProperties", "ignoreInferredTypes", "treatMethodsAsReadonly"],
  "require-array-sort-compare": ["ignoreStringArrays"],
  "restrict-plus-operands": ["allowAny", "allowBoolean", "allowNullish", "allowNumberAndString", "allowRegExp", "skipCompoundAssignments"],
  "restrict-template-expressions": ["allow", "allowAny", "allowArray", "allowBoolean", "allowNever", "allowNullish", "allowNumber", "allowRegExp"],
  "unbound-method": ["ignoreStatic"],
};

export function typeAwareRegistrationId(id) {
  return misusedPromisesChannels.includes(id) ? misusedPromises : id;
}

function configuredOptions(config, id) {
  const setting = config.rules?.[id];
  return Array.isArray(setting) ? setting[1] ?? {} : {};
}

function optionKeysMatch(name, options) {
  if (!options || typeof options !== "object" || Array.isArray(options)) return false;
  const allowed = matchingNativeOptions[name] ?? [];
  return Object.keys(options).every((key) => allowed.includes(key));
}

function hasCompatibleOptions(config, id, name) {
  return optionKeysMatch(name, configuredOptions(config, id));
}

function compatibleMisusedPromisesChannels(config) {
  const active = misusedPromisesChannels.filter((channel) => {
    const setting = config.rules?.[channel];
    return setting !== undefined && (Array.isArray(setting) ? setting[0] !== 0 : setting !== "off" && setting !== 0);
  });
  if (!active.every((channel) => hasCompatibleOptions(config, channel, "no-misused-promises"))) {
    return { compatible: false, channels: active };
  }
  const defaults = config.plugins?.["@typescript-eslint"]?.rules?.["no-misused-promises"]?.defaultOptions?.[0];
  const effective = active.map((channel) => ({ ...defaults, ...configuredOptions(config, channel) }));
  return { compatible: effective.every((options) => isDeepStrictEqual(options, effective[0])), channels: active };
}

const noRoute = { route: null, reason: null };

function fallback(code, kind, message) {
  return { route: null, reason: { code, kind, message } };
}

/** Explain when a type-aware rule can use Oxlint without changing its contract. */
export function oxlintTypeAwareRoute(config, id, { file, root, registered, hasMessageIds, projectForFile }) {
  const [namespace, name] = typeAwareRegistrationId(id).split("/");
  if (namespace !== "@typescript-eslint" || !nativeTypeAwareRules.has(name) && !verifyThroughEslint.has(name)) return noRoute;
  const verifyWithEslintOnFinding = verifyThroughEslint.has(name);
  if (!hasCompatibleOptions(config, id, name)) {
    return fallback("unsupported-rule-options", "capability",
      `Oxlint's native ${name} rule cannot preserve the configured typescript-eslint option keys.`);
  }
  if (name === "no-misused-promises") {
    const channels = compatibleMisusedPromisesChannels(config);
    if (!channels.compatible) {
      return fallback("no-misused-promises-channel-options-conflict", "capability",
        `Oxlint can run no-misused-promises once, but active channels have different options: ${channels.channels.join(", ")}.`);
    }
    if (!registered || !hasMessageIds) {
      return fallback("upstream-message-registry-required", "capability",
        "Oxlint's native rule cannot preserve this MonoAtlas rule's message registry or configured channels.");
    }
  }
  if (!verifyWithEslintOnFinding && registered && hasMessageIds) {
    return fallback("upstream-message-registry-required", "capability",
      "Oxlint's native rule cannot emit the registered typescript-eslint message IDs required by this rule.");
  }
  const rule = config.plugins?.[namespace]?.rules?.[name];
  if (!rule?.create) {
    return fallback("eslint-rule-unavailable", "configuration",
      `The selected typescript-eslint plugin does not provide the ${name} rule.`);
  }
  if (!verifyWithEslintOnFinding && (rule.meta?.fixable || rule.meta?.hasSuggestions)) {
    return fallback("upstream-remediation-required", "capability",
      `The ${name} rule provides upstream fixes or suggestions that Oxlint's native rule cannot preserve.`);
  }
  if (config.languageOptions?.parser?.meta?.name !== "typescript-eslint/parser") {
    return fallback("typescript-eslint-parser-services-required", "capability",
      "The ESLint configuration does not use the TypeScript parser required to prove typed file membership.");
  }
  const projectResolution = projectForFile?.explain
    ? projectForFile.explain(config, file, root)
    : { project: (projectForFile ?? oxlintOwnedTypeScriptProject)(config, file, root), reason: null };
  if (!projectResolution.project) {
    return { route: null, reason: projectResolution.reason ?? {
      code: "typescript-project-selection-unproven", kind: "capability",
      message: "The selected TypeScript project and file membership cannot be proven equivalent for Oxlint.",
    } };
  }
  return { route: {
    target: `typescript/${name}`,
    verifyWithEslintOnFinding,
    ...(verifyWithEslintOnFinding ? { verificationReason: {
      code: "upstream-diagnostic-contract",
      message: "ESLint restores typescript-eslint message IDs, fixes, suggestions, and MonoAtlas diagnostic mappings for Oxlint findings.",
    } } : {}),
  }, reason: null };
}

/** Use type-aware native rules only when ESLint and Oxlint select the same project. */
export function oxlintTypeAwareRule(config, id, options) {
  return oxlintTypeAwareRoute(config, id, options).route;
}
