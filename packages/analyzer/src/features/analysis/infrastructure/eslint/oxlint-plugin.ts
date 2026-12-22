import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";


import { drainRuleObservations } from "#src/features/analysis/infrastructure/eslint/execution-observation.js";
import { ruleImplementation } from "#src/features/analysis/infrastructure/eslint/oxlint-rules.js";
import { hasOxlintInlineConfiguration } from "#src/features/analysis/infrastructure/eslint/oxlint-source.js";
import { createResolverContext } from "#src/features/repository/resolver.js";

import type { Rule } from "eslint";
import type { CompilerOptions } from "typescript";

const typeImportsRule = "@typescript-eslint/consistent-type-imports";

type ExtensionModules = Record<string, string>;
type LanguageOptions = {
  parserOptions?: Record<string, unknown> & { tsconfigRootDir?: string };
};
type Settings = Record<string, unknown> & {
  monoatlas?: { resolverContext?: ReturnType<typeof createResolverContext> };
  boundaryMessages?: Record<string, string>;
};
interface PluginOptions {
  root: string;
  ruleControls: object;
  settings: Settings;
  extensionModules: ExtensionModules;
}
interface FileScope {
  files: string[];
  settings: Settings;
  languageOptions: LanguageOptions;
  rules: Record<string, [number, ...unknown[]]>;
  ruleControls: object;
}
interface PluginRequest {
  root: string;
  aliases: Record<string, string>;
  scopes: FileScope[];
  extensionModules: ExtensionModules;
}
interface FileConfig extends Pick<FileScope, "rules" | "settings" | "languageOptions"> {
  plugins: Record<string, unknown>;
  compilerOptions?: CompilerOptions;
}
interface Report {
  file: string;
  alias: string;
  ruleId: string;
  severity: number;
  message: string;
  messageId?: string;
  fix?: Rule.Fix;
  suggestions?: { desc: string; fix: Rule.Fix; messageId?: string }[];
}
interface Plugin {
  meta: { name: string };
  rules: Record<string, Rule.RuleModule>;
}
type Factory = (options: PluginOptions, names: string[]) => Promise<unknown>;
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
function isStringRecord(value: unknown): value is Record<string, string> {
  return isRecord(value) && Object.values(value).every((entry) => typeof entry === "string");
}
function parsePluginRequest(value: unknown): PluginRequest {
  if (!isRecord(value) || typeof value.root !== "string" || !isStringRecord(value.aliases) ||
      !isStringRecord(value.extensionModules) || !Array.isArray(value.scopes)) {
    throw new Error("Invalid Oxlint plugin request.");
  }
  const scopes = value.scopes.filter((scope): scope is FileScope => isRecord(scope) &&
    Array.isArray(scope.files) && scope.files.every((file) => typeof file === "string") &&
    isRecord(scope.settings) && isRecord(scope.languageOptions) && isRecord(scope.rules) && isRecord(scope.ruleControls) &&
    Object.values(scope.rules).every((setting) => Array.isArray(setting) && typeof setting[0] === "number"));
  if (scopes.length !== value.scopes.length) throw new Error("Invalid Oxlint plugin scope.");
  return { root: value.root, aliases: value.aliases, scopes, extensionModules: value.extensionModules };
}

const pluginFactories: Record<string, Factory> = {
  local: async () => (await import("#src/features/analysis/infrastructure/eslint/local-architecture-plugin.js")).localArchitectureRules,
  "internal-import-alias": async () => ({
    rules: { "no-relative-imports": (await import("#src/features/analysis/infrastructure/eslint/rules/relative-imports/no-relative-internal-imports.js")).default },
  }),
  "relative-import-extension": async () => ({
    rules: { "require-extension": (await import("#src/features/analysis/infrastructure/eslint/rules/relative-imports/relative-import-extension.js")).default },
  }),
  react: async () => (await import("eslint-plugin-react")).default,
  "react-refresh": async () => (await import("eslint-plugin-react-refresh")).default,
  "monoatlas-react-hooks": async (options) =>
    (await import("#src/features/analysis/infrastructure/eslint/react-provider-adapter.js")).createReactProviderAdapter(options),
  "monoatlas-presentation": async () => {
    const { styleBehaviorSelectorRule, presentationSignalRule, hostPreferenceRule } =
      await import("#src/features/analysis/infrastructure/eslint/rules/architecture/ui-presentation-policy.js");
    return { rules: {
      "behavioral-selectors": styleBehaviorSelectorRule,
      "raw-signals": presentationSignalRule,
      "host-preference-keys": hostPreferenceRule,
    } };
  },
  "import-x": async ({ settings }) =>
    (await import("#src/features/analysis/infrastructure/eslint/oxlint-import-x-plugin.js")).createOxlintImportXPlugin(settings),
  "monoatlas-boundaries": async ({ root, ruleControls, settings }) => {
    const registry = Object.entries(settings.boundaryMessages ?? {}).map(([code, message]) => ({ code, message }));
    return (await import("#src/features/analysis/infrastructure/eslint/controlled-boundaries.js"))
      .createControlledBoundariesPlugin({ root, ruleControls, registry });
  },
  "monoatlas-custom": async ({ extensionModules }, names) => ({
    rules: Object.fromEntries(await Promise.all(names.map(async (name) => {
      const location = extensionModules[name];
      if (!location) throw new Error(`Missing custom rule module: ${name}`);
      const loaded: unknown = await import(pathToFileURL(location).href);
      if (!isRecord(loaded) || !("default" in loaded)) throw new Error(`Custom rule module has no default export: ${name}`);
      return [name, loaded.default] as const;
    }))),
  }),
  "@tanstack/query": async () => (await import("@tanstack/eslint-plugin-query")).default,
  "@typescript-eslint": async () => (await import("typescript-eslint")).default.plugin,
  "monoatlas-xstate": async (options) =>
    (await import("#src/features/analysis/infrastructure/eslint/xstate-eslint-config.js")).createMappedXstatePlugin(options),
  vitest: async (options) =>
    (await import("#src/features/analysis/infrastructure/eslint/vitest-eslint-config.js")).createMappedVitestPlugin(options),
};

async function fileScopes(root: string, scopes: FileScope[], extensionModules: ExtensionModules) {
  const configs = new Map<string, FileConfig>();
  const resolverContext = createResolverContext();
  const projectOptions = new Map<string, CompilerOptions>();
  for (const { files, rules, settings, languageOptions, ruleControls } of scopes) {
    const namespaces = Map.groupBy(Object.keys(rules).filter((id) => id.includes("/")),
      (id) => id.slice(0, id.lastIndexOf("/")));
    const pluginEntries = await Promise.all([...namespaces].map(async ([name, ids]) => {
      const factory = pluginFactories[name];
      if (!factory) throw new Error(`Unsupported Oxlint plugin namespace: ${name}`);
      return [name, await factory({ root, ruleControls, extensionModules, settings }, ids.map((id) => id.slice(name.length + 1)))] as const;
    }));
    const plugins: Record<string, unknown> = Object.fromEntries(pluginEntries);
    const parserOptions = languageOptions.parserOptions ?? {};
    const needsCompilerOptions = namespaces.has("relative-import-extension") || Object.hasOwn(rules, typeImportsRule);
    const project = needsCompilerOptions && typeof parserOptions.project === "string"
      ? path.resolve(parserOptions.tsconfigRootDir ?? root, parserOptions.project) : null;
    if (project) {
      if (!projectOptions.has(project)) {
        const { default: typescript } = await import("typescript");
        const parsed = typescript.getParsedCommandLineOfConfigFile(project, {}, {
          ...typescript.sys,
          onUnRecoverableConfigFileDiagnostic() {},
        });
        if (!parsed || parsed.errors.length) throw new Error(`Cannot resolve compiler options for Oxlint rules from ${project}.`);
        projectOptions.set(project, parsed.options);
      }
    }
    if (settings.monoatlas) settings.monoatlas.resolverContext = resolverContext;
    const config: FileConfig = { rules, plugins, settings, languageOptions, compilerOptions: project ? projectOptions.get(project) : undefined };
    for (const file of files) configs.set(file, config);
  }
  return configs;
}

function typeImportsSourceCode(sourceCode: Rule.RuleContext["sourceCode"], { compilerOptions, languageOptions }: FileConfig): Rule.RuleContext["sourceCode"] {
  const parserOptions = languageOptions.parserOptions ?? {};
  // This AST rule reads only the decorator flags. The maps let the upstream
  // parser-services guard run without supplying a TypeScript program.
  return Object.create(sourceCode, { parserServices: { value: {
    esTreeNodeToTSNodeMap: new WeakMap(),
    tsNodeToESTreeNodeMap: new WeakMap(),
    emitDecoratorMetadata: compilerOptions?.emitDecoratorMetadata ?? parserOptions.emitDecoratorMetadata === true,
    experimentalDecorators: compilerOptions?.experimentalDecorators ?? parserOptions.experimentalDecorators === true,
  } } }) as Rule.RuleContext["sourceCode"];
}

function ruleMessage(rule: Rule.RuleModule, { message, messageId, data }: {
  message?: string; messageId?: string; data?: Record<string, unknown>;
}) {
  const template = messageId ? rule.meta?.messages?.[messageId] : message;
  if (typeof template !== "string") throw new TypeError(`Invalid rule report message: ${messageId}`);
  return template.replace(/\{\{\s*([^{}]+?)\s*\}\}/gu, (token: string, key: string) =>
    data && Object.hasOwn(data, key) ? String(data[key]) : token);
}

function reportLocation(descriptor: Rule.ReportDescriptor) {
  const loc = "loc" in descriptor ? descriptor.loc : descriptor.node.loc;
  const start = loc && "start" in loc ? loc.start : loc;
  const end = loc && "end" in loc ? loc.end : undefined;
  return {
    line: start?.line,
    column: start && start.column + 1,
    ...(end ? { endLine: end.line, endColumn: end.column + 1 } : {}),
  };
}

function combinedFix(fixes: Rule.Fix[], source: string): Rule.Fix {
  const sorted = fixes.toSorted((left, right) => left.range[0] - right.range[0] || left.range[1] - right.range[1]);
  const start = sorted[0].range[0];
  let end = start;
  let text = "";
  for (const edit of sorted) {
    const [from, to] = edit.range;
    if (from < end) throw new Error("Overlapping edits in an Oxlint report.");
    text += source.slice(end, from) + edit.text;
    end = to;
  }
  return { range: [start, end], text };
}

function captureFix(edit: Rule.ReportFixer, context: Rule.RuleContext, receive: (edit: Rule.Fix) => void): Rule.ReportFixer {
  return (fixer) => {
    const output = edit(fixer);
    if (!output) return null;
    const fixes = Symbol.iterator in output ? Array.from(output).filter(Boolean) : [output];
    if (fixes.length) receive(combinedFix(fixes, context.sourceCode.text));
    return fixes;
  };
}

function captureReport({ context, rule, descriptor, report, index }: {
  context: Rule.RuleContext; rule: Rule.RuleModule; descriptor: Rule.ReportDescriptor; report: Report; index: number;
}) {
  const fix = typeof descriptor.fix === "function" ? captureFix(descriptor.fix, context, (edit) => {
    report.fix = edit;
  }) : undefined;
  const suggest = descriptor.suggest?.map((suggestion) => {
    const { data, fix } = suggestion;
    const desc = "desc" in suggestion ? suggestion.desc : undefined;
    const messageId = "messageId" in suggestion ? suggestion.messageId : undefined;
    const description = ruleMessage(rule, { message: desc, messageId, data });
    return { desc: description, fix: captureFix(fix, context, (edit) => {
      report.suggestions ??= [];
      report.suggestions.push({ desc: description, fix: edit, ...(messageId ? { messageId } : {}) });
    }) };
  });
  const location = "node" in descriptor ? { node: descriptor.node } : { loc: descriptor.loc };
  const loc = "loc" in descriptor ? descriptor.loc : undefined;
  context.report({ ...location, ...(loc ? { loc } : {}), message: String(index), fix, suggest });
}

/** Reuse the shipped ESLint-style rules with Oxlint's AST and traversal. */
export async function createOxlintPlugin(requestFile: string | URL, metadataFile: string | URL): Promise<Plugin> {
  const request: unknown = JSON.parse(fs.readFileSync(requestFile, "utf8"));
  const { root, aliases, scopes, extensionModules } = parsePluginRequest(request);
  const rules: Plugin["rules"] = {};
  const reports: Report[] = [];
  const files: string[] = [];
  const unsafeFiles: string[] = [];
  if (Object.keys(aliases).length) {
    const configs = await fileScopes(root, scopes, extensionModules);
    for (const [alias, id] of Object.entries(aliases)) {
      rules[alias] = {
        meta: { fixable: "code", hasSuggestions: true },
        create(context) {
          const file = path.resolve(root, context.filename);
          const selected = configs.get(file);
          if (!selected?.rules[id]) throw new Error(`Invalid Oxlint rule scope: ${id} in ${file}`);
          const [severity, ...options] = selected.rules[id];
          const implementation = ruleImplementation(selected, id);
          if (typeof implementation?.create !== "function" || severity === 0) throw new Error(`Invalid Oxlint rule scope: ${id} in ${file}`);
          const rule = implementation as Rule.RuleModule;
          const proxy = Object.create(context, {
            id: { value: id },
            options: { value: options },
            settings: { value: selected.settings ?? {} },
            languageOptions: { value: selected.languageOptions },
            monoatlasCompilerOptions: { value: selected.compilerOptions },
            ...(id === typeImportsRule ? { sourceCode: { value: typeImportsSourceCode(context.sourceCode, selected) } } : {}),
            report: { value: (descriptor: Rule.ReportDescriptor) => {
              const messageId = "messageId" in descriptor ? descriptor.messageId : undefined;
              const report = { file, alias, ruleId: id, severity, ...reportLocation(descriptor),
                message: ruleMessage(rule, descriptor), ...(messageId ? { messageId } : {}) };
              const index = reports.push(report) - 1;
              captureReport({ context, rule, descriptor, report, index });
            } },
          }) as Rule.RuleContext;
          return rule.create(proxy);
        },
      };
    }
  }

  rules.coverage = {
    create(context) {
      return { "Program:exit"() {
        const file = path.resolve(root, context.filename);
        files.push(file);
        if (hasOxlintInlineConfiguration(context.sourceCode.getAllComments())) unsafeFiles.push(file);
      } };
    },
  };
  process.once("exit", () => {
    fs.writeFileSync(metadataFile, JSON.stringify({ files, unsafeFiles, reports, execution: drainRuleObservations() }));
  });
  return { meta: { name: "monoatlas-compat" }, rules };
}
