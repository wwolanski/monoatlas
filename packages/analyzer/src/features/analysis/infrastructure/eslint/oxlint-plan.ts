import fs from "node:fs";

import { oxlintConsistentTypeImportsRoute } from "#src/features/analysis/infrastructure/eslint/oxlint-consistent-type-imports.js";
import { dependsOnSharedLiveness, isExternalPluginRule, oxlintRule, ruleImplementation } from "#src/features/analysis/infrastructure/eslint/oxlint-rules.js";
import { isJsonData, oxlintBridgeSettings } from "#src/features/analysis/infrastructure/eslint/oxlint-settings.js";
import { inspectOxlintSource, lintSourceError } from "#src/features/analysis/infrastructure/eslint/oxlint-source.js";
import { createOxlintProjectLookup } from "#src/features/analysis/infrastructure/eslint/oxlint-tsconfig.js";
import { oxlintTypeAwareRoute, typeAwareRegistrationId } from "#src/features/analysis/infrastructure/eslint/oxlint-type-aware.js";
import type { RuleExecutor, RuleRegistry } from "#src/features/rules/index.js";
import { collectRuleDefinitions } from "#src/features/rules/validation.js";

type RuleSetting = string | number | readonly unknown[];
export interface OxlintRouteReason { code: string; kind: "capability" | "unsupported" | "configuration"; message: string }
interface OxlintLintRule { id: string; target: string; setting: RuleSetting; typeAware?: boolean; verificationReason?: OxlintRouteReason }
export interface OxlintFileScope {
  rules: OxlintLintRule[];
  globals: Record<string, "off" | "readonly" | "writable">;
  settings: Record<string, unknown>;
  languageOptions: Record<string, unknown>;
  ruleControls: unknown;
}
export interface OxlintFallbackPlan { wholeFile: boolean; reasons: Array<{ ids: string[]; reason: OxlintRouteReason }> }
export interface OxlintPlan {
  oxlint: Map<string, OxlintFileScope>;
  eslintFallback: Map<string, OxlintFallbackPlan>;
  invalidFiles: Array<{ filePath: string; messages: Array<{ ruleId: null; fatal: true; severity: 2; message: string; line?: number; column?: number }> }>;
}
interface EffectiveLintConfig {
  language?: unknown;
  processor?: unknown;
  plugins: Record<string, { languages?: Record<string, unknown>; rules?: Record<string, unknown> }>;
  languageOptions: {
    parser: { name?: string; latestEcmaVersion?: number; meta?: { name?: string; latestEcmaVersion?: number } };
    sourceType?: string;
    ecmaVersion?: number;
    parserOptions?: Record<string, unknown>;
    globals?: Record<string, unknown>;
  };
  rules?: Record<string, RuleSetting>;
  settings?: Record<string, unknown>;
}
type LintExecutor = Pick<RuleExecutor, "rule" | "messageIds">;
interface PlannedRoute { id: string; target?: string; setting?: RuleSetting; typeAware?: boolean; verificationReason?: OxlintRouteReason; reason?: OxlintRouteReason }

function reason(code: string, message: string): OxlintRouteReason {
  return { code, kind: "capability", message };
}

function isActiveRule(setting: RuleSetting): boolean {
  const severity: unknown = Array.isArray(setting) ? setting[0] : setting;
  return severity !== 0 && severity !== "off";
}

function languageFallback({ language, plugins, processor, languageOptions }: EffectiveLintConfig): OxlintRouteReason | null {
  const { parser, sourceType, ecmaVersion, parserOptions } = languageOptions;
  if (processor || language !== plugins["@"]?.languages?.js ||
      parser.name !== "espree" && parser.meta?.name !== "typescript-eslint/parser") {
    return reason("custom-parser-or-processor", "Oxlint does not execute ESLint languages, custom parsers, or processors.");
  }
  if (sourceType === "script") {
    return reason("script-source-type", "Oxlint infers its source type and cannot use the declared script grammar and global scope.");
  }
  if (parser.name === "espree" && parser.latestEcmaVersion !== undefined && ecmaVersion !== parser.latestEcmaVersion + 2009 ||
      parserOptions?.ecmaVersion !== undefined && parserOptions.ecmaVersion !== "latest") {
    return reason("ecmascript-version", "Oxlint has no ECMAScript version setting for this configured grammar and built-in environment.");
  }
  return null;
}

function fileFallback(config: EffectiveLintConfig, file: string): { reason?: OxlintRouteReason; invalid?: OxlintPlan["invalidFiles"][number] } {
  const languageReason = languageFallback(config);
  if (languageReason) return { reason: languageReason };
  let source;
  try {
    source = fs.readFileSync(file, "utf8");
  } catch (failure) {
    const message = failure instanceof Error ? failure.message : String(failure);
    return { invalid: lintSourceError(file, { message }, "Cannot read lint input: ") };
  }
  const { inlineConfiguration, invalid } = inspectOxlintSource(file, source, config.languageOptions);
  if (invalid) return { invalid };
  if (inlineConfiguration) {
    return { reason: reason("inline-configuration",
      "Oxlint 1.96 cannot turn off its own inline directives or inline global declarations.") };
  }
  return {};
}

function unsupportedRuleReason(config: EffectiveLintConfig, id: string, executor: LintExecutor | undefined, runtimeExtension: boolean): OxlintRouteReason {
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

function selectRule(config: EffectiveLintConfig, id: string, setting: RuleSetting, { file, root, registered, projectForFile, bridge, extensionModules, runtimeExtension }: {
  file: string; root: string; registered: Map<string, LintExecutor>; projectForFile: ReturnType<typeof createOxlintProjectLookup>;
  bridge: ReturnType<typeof oxlintBridgeSettings>; extensionModules: Record<string, unknown>; runtimeExtension: boolean;
}): PlannedRoute {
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
  if (target) return { id, target, setting, typeAware: Boolean(typed.route),
    verificationReason: route && "verificationReason" in route ? route.verificationReason : undefined };
  return { id, reason: typed.reason ?? imports.reason ?? unsupportedRuleReason(config, id, executor, runtimeExtension) };
}

function nativeGlobals(globals: Record<string, unknown> | undefined): OxlintFileScope["globals"] {
  return Object.fromEntries(Object.entries(globals ?? {}).map(([name, value]) => [name,
    value === "off" ? "off" : value === true || value === "writable" || value === "writeable" ? "writable" : "readonly"]));
}

export async function planOwnerLint({ eslint, files, registry, ruleControls, controlsByFile, root, extensionModules, runtimeExtension }: {
  eslint: { calculateConfigForFile(file: string): Promise<EffectiveLintConfig | undefined> };
  files: readonly string[]; registry: RuleRegistry; ruleControls: unknown; controlsByFile?: Map<string, unknown>;
  root: string; extensionModules: Record<string, unknown>; runtimeExtension: boolean;
}): Promise<OxlintPlan> {
  const registered = new Map<string, LintExecutor>();
  for (const { definition } of collectRuleDefinitions(registry)) {
    for (const executor of definition.executors) registered.set(executor.rule, executor);
  }
  const projectForFile = createOxlintProjectLookup();
  const effectiveConfigs = new WeakMap<object, { active: Array<[string, RuleSetting]>; bridge: ReturnType<typeof oxlintBridgeSettings>; globals: OxlintFileScope["globals"] }>();
  const oxlint = new Map<string, OxlintFileScope>();
  const eslintFallback = new Map<string, OxlintFallbackPlan>();
  const invalidFiles: OxlintPlan["invalidFiles"] = [];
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
        active: Object.entries(config.rules ?? {}).filter(([, setting]) => isActiveRule(setting)),
        bridge: oxlintBridgeSettings(config),
        globals: nativeGlobals(config.languageOptions.globals),
      });
    }
    const effective = effectiveConfigs.get(config);
    if (!effective) throw new Error("Failed to retain the effective Oxlint owner configuration.");
    const { active, bridge, globals } = effective;
    if (fileReason) {
      eslintFallback.set(file, { wholeFile: true, reasons: [{ ids: active.map(([id]) => id), reason: fileReason }] });
      continue;
    }
    const routes: PlannedRoute[] = active.map(([id, setting]) =>
      selectRule(config, id, setting, { file, root, registered, projectForFile, bridge, extensionModules, runtimeExtension }));
    const unavailable = routes.filter((route): route is PlannedRoute & { reason: OxlintRouteReason } =>
      route.reason !== undefined && route.reason.kind !== "capability");
    if (unavailable.length) {
      const details = unavailable.map(({ id, reason: unavailableReason }) => `${id}: ${unavailableReason.message}`).join(" ");
      invalidFiles.push(lintSourceError(file, new Error(details), "Cannot plan lint: "));
      continue;
    }
    const rules = routes.filter((route): route is PlannedRoute & { target: string; setting: RuleSetting } => route.target !== undefined && route.setting !== undefined);
    const reasons = routes.filter((route): route is PlannedRoute & { reason: OxlintRouteReason } => route.reason !== undefined)
      .map(({ id, reason }) => ({ ids: [id], reason }));
    if (reasons.length) eslintFallback.set(file, { wholeFile: !rules.length, reasons });
    if (rules.length || !reasons.length) {
      oxlint.set(file, { rules, globals, settings: bridge.settings,
        languageOptions: bridge.languageOptions, ruleControls: controlsByFile?.get(file) ?? ruleControls });
    }
  }
  return { oxlint, eslintFallback, invalidFiles };
}
