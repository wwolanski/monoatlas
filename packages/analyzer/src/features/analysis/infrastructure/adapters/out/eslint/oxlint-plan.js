import fs from "node:fs";

import { oxlintConsistentTypeImportsRoute } from "#src/features/analysis/infrastructure/adapters/out/eslint/oxlint-consistent-type-imports.js";
import { dependsOnSharedLiveness, isExternalPluginRule, oxlintRule, ruleImplementation } from "#src/features/analysis/infrastructure/adapters/out/eslint/oxlint-rules.js";
import { isJsonData, oxlintBridgeSettings } from "#src/features/analysis/infrastructure/adapters/out/eslint/oxlint-settings.js";
import { inspectOxlintSource, lintSourceError } from "#src/features/analysis/infrastructure/adapters/out/eslint/oxlint-source.js";
import { createOxlintProjectLookup } from "#src/features/analysis/infrastructure/adapters/out/eslint/oxlint-tsconfig.js";
import { oxlintTypeAwareRoute, typeAwareRegistrationId } from "#src/features/analysis/infrastructure/adapters/out/eslint/oxlint-type-aware.js";
import { collectRuleDefinitions } from "#src/features/rules/domain/registry/inspect-rule.js";

function reason(code, message) {
  return { code, kind: "capability", message };
}

function languageFallback({ language, plugins, processor, languageOptions }) {
  const { parser, sourceType, ecmaVersion, parserOptions } = languageOptions;
  if (processor || language !== plugins["@"]?.languages?.js ||
      parser.name !== "espree" && parser.meta?.name !== "typescript-eslint/parser") {
    return reason("custom-parser-or-processor", "Oxlint does not execute ESLint languages, custom parsers, or processors.");
  }
  if (sourceType === "script") {
    return reason("script-source-type", "Oxlint infers its source type and cannot use the declared script grammar and global scope.");
  }
  if (parser.name === "espree" && ecmaVersion !== parser.latestEcmaVersion + 2009 ||
      parserOptions?.ecmaVersion !== undefined && parserOptions.ecmaVersion !== "latest") {
    return reason("ecmascript-version", "Oxlint has no ECMAScript version setting for this configured grammar and built-in environment.");
  }
  return null;
}

function fileFallback(config, file) {
  const languageReason = languageFallback(config);
  if (languageReason) return { reason: languageReason };
  let source;
  try {
    source = fs.readFileSync(file, "utf8");
  } catch (error) {
    return { invalid: lintSourceError(file, error, "Cannot read lint input: ") };
  }
  const { inlineConfiguration, invalid } = inspectOxlintSource(file, source, config.languageOptions);
  if (invalid) return { invalid };
  if (inlineConfiguration) {
    return { reason: reason("inline-configuration",
      "Oxlint 1.96 cannot turn off its own inline directives or inline global declarations.") };
  }
  return {};
}

function unsupportedRuleReason(config, id, executor, runtimeExtension) {
  if (dependsOnSharedLiveness(id)) {
    return reason("shared-variable-usage", "The rule shares variable usage with a configured plugin that requires ESLint.");
  }
  const implementation = ruleImplementation(config, id);
  if (implementation?.meta?.docs?.requiresTypeChecking || /--monoatlas-(?:error|warning)$/u.test(id) && executor ||
      id === "@tanstack/query/no-void-query-fn" || id === "@tanstack/query/no-rest-destructuring") {
    return reason("typescript-eslint-parser-services-required", "The JavaScript rule needs TypeScript parser services unavailable in Oxlint.");
  }
  if (id.startsWith("monoatlas-custom/")) {
    return reason("extension-rule-module-required", "The extension rule has no standalone module that Oxlint can load in its plugin process.");
  }
  if (runtimeExtension && isExternalPluginRule(id)) {
    return reason("extension-plugin-instance", "The extendConfig callback supplies a live plugin without a module for Oxlint to load.");
  }
  return { code: "missing-oxlint-adapter", kind: "unsupported",
    message: "The active rule has no verified Oxlint implementation or ESLint exception." };
}

function selectRule(config, id, setting, { file, root, registered, projectForFile, bridge, extensionModules, runtimeExtension }) {
  const executor = registered.get(typeAwareRegistrationId(id));
  const inputs = { file, root, projectForFile, registered: Boolean(executor),
    hasMessageIds: Boolean(executor?.messageIds?.length) };
  const typed = oxlintTypeAwareRoute(config, id, inputs);
  const imports = oxlintConsistentTypeImportsRoute(config, id, inputs);
  const route = typed.route ?? imports.route;
  const target = route?.target ?? oxlintRule(config, id, Boolean(executor), file, extensionModules);
  if (!bridge.importResolver.supported && id.startsWith("import-x/")) {
    return { id, reason: reason("nonportable-import-resolver", bridge.importResolver.reason) };
  }
  if (target && (!isJsonData(setting) || target === "javascript" && !bridge.canBridge)) {
    return { id, reason: reason("nonportable-rule-context",
      "The rule options or JavaScript rule context contain runtime values that cannot cross the Oxlint process boundary.") };
  }
  if (target) return { id, target, setting, typeAware: Boolean(typed.route), verificationReason: route?.verificationReason };
  return { id, reason: typed.reason ?? imports.reason ?? unsupportedRuleReason(config, id, executor, runtimeExtension) };
}

function nativeGlobals(globals) {
  return Object.fromEntries(Object.entries(globals ?? {}).map(([name, value]) => [name,
    value === "off" ? "off" : value === true || value === "writable" || value === "writeable" ? "writable" : "readonly"]));
}

export async function planOwnerLint({ eslint, files, registry, ruleControls, controlsByFile, root, extensionModules, runtimeExtension }) {
  const registered = new Map(collectRuleDefinitions(registry).flatMap(({ definition }) =>
    definition.executors.map((executor) => [executor.rule, executor])));
  const projectForFile = createOxlintProjectLookup();
  const effectiveConfigs = new WeakMap();
  const oxlint = new Map();
  const eslintFallback = new Map();
  const invalidFiles = [];
  for (const file of new Set(files)) {
    const config = await eslint.calculateConfigForFile(file);
    if (!config) continue;
    const { reason: fileReason, invalid } = fileFallback(config, file);
    if (invalid) {
      invalidFiles.push(invalid);
      continue;
    }
    if (!effectiveConfigs.has(config)) {
      effectiveConfigs.set(config, {
        active: Object.entries(config.rules ?? {}).filter(([, setting]) => setting[0] !== 0),
        bridge: oxlintBridgeSettings(config),
        globals: nativeGlobals(config.languageOptions.globals),
      });
    }
    const { active, bridge, globals } = effectiveConfigs.get(config);
    if (fileReason) {
      eslintFallback.set(file, { wholeFile: true, reasons: [{ ids: active.map(([id]) => id), reason: fileReason }] });
      continue;
    }
    const routes = active.map(([id, setting]) =>
      selectRule(config, id, setting, { file, root, registered, projectForFile, bridge, extensionModules, runtimeExtension }));
    const unavailable = routes.filter(({ reason }) => reason && reason.kind !== "capability");
    if (unavailable.length) {
      const details = unavailable.map(({ id, reason: unavailableReason }) => `${id}: ${unavailableReason.message}`).join(" ");
      invalidFiles.push(lintSourceError(file, new Error(details), "Cannot plan lint: "));
      continue;
    }
    const rules = routes.filter(({ target }) => target);
    const reasons = routes.filter(({ reason }) => reason).map(({ id, reason }) => ({ ids: [id], reason }));
    if (reasons.length) eslintFallback.set(file, { wholeFile: !rules.length, reasons });
    if (rules.length || !reasons.length) {
      oxlint.set(file, { rules, globals, settings: bridge.settings,
        languageOptions: bridge.languageOptions, ruleControls: controlsByFile?.get(file) ?? ruleControls });
    }
  }
  return { oxlint, eslintFallback, invalidFiles };
}
