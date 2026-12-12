import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { drainRuleObservations } from "#src/features/analysis/infrastructure/adapters/out/eslint/execution-observation.js";
import { ruleImplementation } from "#src/features/analysis/infrastructure/adapters/out/eslint/oxlint-rules.js";
import { hasOxlintInlineConfiguration } from "#src/features/analysis/infrastructure/adapters/out/eslint/oxlint-source.js";
import { createResolverContext } from "#src/features/repository/infrastructure/adapters/out/resolver-context.js";

const typeImportsRule = "@typescript-eslint/consistent-type-imports";

const pluginFactories = {
  local: async () => (await import("#src/features/analysis/infrastructure/adapters/out/eslint/local-architecture-plugin.js")).localArchitectureRules,
  "internal-import-alias": async () => ({
    rules: { "no-relative-imports": (await import("#src/features/analysis/infrastructure/adapters/out/eslint/rules/relative-imports/no-relative-internal-imports.js")).default },
  }),
  "relative-import-extension": async () => ({
    rules: { "require-extension": (await import("#src/features/analysis/infrastructure/adapters/out/eslint/rules/relative-imports/relative-import-extension.js")).default },
  }),
  react: async () => (await import("eslint-plugin-react")).default,
  "react-refresh": async () => (await import("eslint-plugin-react-refresh")).default,
  "monoatlas-react-hooks": async (options) =>
    (await import("#src/features/analysis/infrastructure/adapters/out/eslint/react-provider-adapter.js")).createReactProviderAdapter(options),
  "import-x": async ({ settings }) =>
    (await import("#src/features/analysis/infrastructure/adapters/out/eslint/oxlint-import-x-plugin.js")).createOxlintImportXPlugin(settings),
  "monoatlas-boundaries": async ({ root, ruleControls, settings }) => {
    const registry = Object.entries(settings.boundaryMessages ?? {}).map(([code, message]) => ({ code, message }));
    return (await import("#src/features/analysis/infrastructure/adapters/out/eslint/controlled-boundaries.js"))
      .createControlledBoundariesPlugin({ root, ruleControls, registry });
  },
  "monoatlas-custom": async ({ extensionModules }, names) => ({
    rules: Object.fromEntries(await Promise.all(names.map(async (name) =>
      [name, (await import(pathToFileURL(extensionModules[name]).href)).default]))),
  }),
  "@tanstack/query": async () => (await import("@tanstack/eslint-plugin-query")).default,
  "@typescript-eslint": async () => (await import("typescript-eslint")).default.plugin,
  "monoatlas-xstate": async (options) =>
    (await import("#src/features/analysis/infrastructure/adapters/out/eslint/xstate-eslint-config.js")).createMappedXstatePlugin(options),
  vitest: async (options) =>
    (await import("#src/features/analysis/infrastructure/adapters/out/eslint/vitest-eslint-config.js")).createMappedVitestPlugin(options),
};

async function fileScopes(root, scopes, extensionModules) {
  const configs = new Map();
  const resolverContext = createResolverContext();
  const projectOptions = new Map();
  for (const { files, rules, settings, languageOptions, ruleControls } of scopes) {
    const namespaces = Map.groupBy(Object.keys(rules).filter((id) => id.includes("/")),
      (id) => id.slice(0, id.lastIndexOf("/")));
    const plugins = Object.fromEntries(await Promise.all([...namespaces].map(async ([name, ids]) =>
      [name, await pluginFactories[name]({ root, ruleControls, extensionModules, settings }, ids.map((id) => id.slice(name.length + 1)))])));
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
    const config = { rules, plugins, settings, languageOptions, compilerOptions: projectOptions.get(project) };
    for (const file of files) configs.set(file, config);
  }
  return configs;
}

function typeImportsSourceCode(sourceCode, { compilerOptions, languageOptions }) {
  const parserOptions = languageOptions.parserOptions ?? {};
  // This AST rule reads only the decorator flags. The maps let the upstream
  // parser-services guard run without supplying a TypeScript program.
  return Object.create(sourceCode, { parserServices: { value: {
    esTreeNodeToTSNodeMap: new WeakMap(),
    tsNodeToESTreeNodeMap: new WeakMap(),
    emitDecoratorMetadata: compilerOptions?.emitDecoratorMetadata ?? parserOptions.emitDecoratorMetadata === true,
    experimentalDecorators: compilerOptions?.experimentalDecorators ?? parserOptions.experimentalDecorators === true,
  } } });
}

function ruleMessage(rule, { message, messageId, data }) {
  const template = messageId ? rule.meta?.messages?.[messageId] : message;
  if (typeof template !== "string") throw new TypeError(`Invalid rule report message: ${messageId}`);
  return template.replace(/\{\{\s*([^{}]+?)\s*\}\}/gu, (token, key) =>
    Object.hasOwn(data ?? {}, key) ? String(data[key]) : token);
}

function reportLocation({ node, loc }) {
  const start = loc?.start ?? loc ?? node?.loc?.start;
  const end = loc ? loc.end : node?.loc?.end;
  return {
    line: start?.line,
    column: start && start.column + 1,
    ...(end ? { endLine: end.line, endColumn: end.column + 1 } : {}),
  };
}

function combinedFix(fixes, source) {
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

function captureFix(edit, context, receive) {
  return (fixer) => {
    const output = edit(fixer);
    if (!output) return null;
    const fixes = Symbol.iterator in output ? Array.from(output).filter(Boolean) : [output];
    if (fixes.length) receive(combinedFix(fixes, context.sourceCode.text));
    return fixes;
  };
}

function captureReport({ context, rule, descriptor, report, index }) {
  const fix = typeof descriptor.fix === "function" ? captureFix(descriptor.fix, context, (edit) => {
    report.fix = edit;
  }) : undefined;
  const suggest = descriptor.suggest?.map(({ desc, messageId, data, fix }) => {
    const description = ruleMessage(rule, { message: desc, messageId, data });
    return { desc: description, fix: captureFix(fix, context, (edit) => {
      report.suggestions ??= [];
      report.suggestions.push({ desc: description, fix: edit, ...(messageId ? { messageId } : {}) });
    }) };
  });
  context.report({ node: descriptor.node, loc: descriptor.loc, message: String(index), fix, suggest });
}

/** Reuse the shipped ESLint-style rules with Oxlint's AST and traversal. */
export async function createOxlintPlugin(requestFile, metadataFile) {
  const { root, aliases, scopes, extensionModules } = JSON.parse(fs.readFileSync(requestFile, "utf8"));
  const rules = {};
  const reports = [];
  const files = [];
  const unsafeFiles = [];
  if (Object.keys(aliases).length) {
    const configs = await fileScopes(root, scopes, extensionModules);
    for (const [alias, id] of Object.entries(aliases)) {
      rules[alias] = {
        meta: { fixable: "code", hasSuggestions: true },
        create(context) {
          const file = path.resolve(root, context.filename);
          const selected = configs.get(file);
          const [severity, ...options] = selected.rules[id];
          const rule = ruleImplementation(selected, id);
          if (!rule?.create || severity === 0) throw new Error(`Invalid Oxlint rule scope: ${id} in ${file}`);
          const proxy = Object.create(context, {
            id: { value: id },
            options: { value: options },
            settings: { value: selected.settings ?? {} },
            languageOptions: { value: selected.languageOptions },
            monoatlasCompilerOptions: { value: selected.compilerOptions },
            ...(id === typeImportsRule ? { sourceCode: { value: typeImportsSourceCode(context.sourceCode, selected) } } : {}),
            report: { value: (descriptor) => {
              const { messageId } = descriptor;
              const report = { file, alias, ruleId: id, severity, ...reportLocation(descriptor),
                message: ruleMessage(rule, descriptor), ...(messageId ? { messageId } : {}) };
              const index = reports.push(report) - 1;
              captureReport({ context, rule, descriptor, report, index });
            } },
          });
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
