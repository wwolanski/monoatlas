import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { compileFunction } from "node:vm";

import { createUpstreamRuleAdapter } from "#src/features/analysis/infrastructure/eslint/upstream-rule-adapter.js";
import type { RuleMapping } from "#src/features/analysis/infrastructure/eslint/upstream-rule-adapter.types.js";

import type { Linter, Rule } from "eslint";

const require = createRequire(import.meta.url);
const providerVersion = "7.1.1";
const providerHash = "d401e94560ab2660e40fe59a3408828b96d78e9929a22358386aa51acbe32e2b";
const providerSourceFile = require.resolve("eslint-plugin-react-hooks/cjs/eslint-plugin-react-hooks.development.js");

function insertFieldsAfterLines(source: string, insertions: { line: number; expected: string; fields: string[] }[]) {
  const lines = source.split("\n");
  for (const { line, expected, fields } of [...insertions].sort((a, b) => b.line - a.line)) {
    if (!lines[line - 1]?.includes(expected)) {
      throw new Error(`React Hooks ${providerVersion} provider source changed at line ${line}`);
    }
    if (fields.length === 1 && fields[0].startsWith("__REPLACE__")) {
      lines[line - 1] = fields[0].slice("__REPLACE__".length);
      continue;
    }
    lines.splice(line, 0, ...fields);
  }
  return lines.join("\n");
}

function instrumentReactProvider(source: string) {
  const hash = createHash("sha256").update(source).digest("hex");
  if (hash !== providerHash) {
    throw new Error(`Unsupported eslint-plugin-react-hooks source (${providerVersion}); expected pinned SHA-256 ${providerHash}, received ${hash}`);
  }

  const insertions = [
    ...([
      [55215, "context.report({", "REACT-020", "useInTry"],
      [55222, "context.report({", "REACT-017", "loopOrder"],
      [55233, "context.report({", "REACT-019", "asyncOwner"],
      [55319, "context.report({", "REACT-021", "effectEventCallBoundary"],
      [55328, "context.report({", "REACT-021", "effectEventEscape"],
    ] as const).map(([line, expected, ruleId, providerMessageId]) => ({
      line,
      expected,
      fields: [`                monoatlasRuleId: "${ruleId}",`, `                monoatlasProviderMessageId: "${providerMessageId}",`],
    })),
    ...([
      [55250, "context.report({ node: hook, message });", "REACT-017", "conditionalOrder"],
      [55261, "context.report({ node: hook, message });", "REACT-018", "classOwner"],
      [55270, "context.report({ node: hook, message });", "REACT-018", "ordinaryFunctionOwner"],
      [55276, "context.report({ node: hook, message });", "REACT-018", "moduleOwner"],
      [55283, "context.report({ node: hook, message });", "REACT-018", "callbackOwner"],
    ] as const).map(([line, expected, ruleId, providerMessageId]) => ({
      line,
      expected,
      fields: [`__REPLACE__context.report({ monoatlasRuleId: "${ruleId}", monoatlasProviderMessageId: "${providerMessageId}", node: hook, message });`],
    })),
    ...([
      [132, "reportProblem({", "REACT-025", "asyncEffect"],
      [417, "reportProblem({", "REACT-026", "cleanupRef"],
      [432, "reportProblem({", "REACT-027", "staleAssignment"],
      [492, "reportProblem({", "REACT-031", "setStateWithoutDependencies"],
      [522, "reportProblem({", "REACT-024", "nonArrayDependencies"],
      [539, "reportProblem({", "REACT-024", "spreadDependency"],
      [549, "reportProblem({", "REACT-023", "effectEventDependency"],
      [573, "reportProblem({", "REACT-023", "invariantDependency"],
      [581, "reportProblem({", "REACT-023", "invariantDependency"],
      [589, "reportProblem({", "REACT-024", "complexDependency"],
      [942, "reportProblem({", "REACT-028", "missingCallback"],
      [950, "reportProblem({", "REACT-028", "missingDependenciesArgument"],
      [964, "reportProblem({", "REACT-028", "missingDependenciesArgument"],
      [1003, "reportProblem({", "REACT-029", "unknownCallback"],
      [1031, "reportProblem({", "REACT-029", "unknownCallback"],
      [1037, "reportProblem({", "REACT-022", "missingCallbackDependency"],
    ] as const).map(([line, expected, ruleId, providerMessageId]) => ({
      line,
      expected,
      fields: [`                    monoatlasRuleId: "${ruleId}",`, `                    monoatlasProviderMessageId: "${providerMessageId}",`],
    })),
    {
      line: 669,
      expected: "reportProblem({",
      fields: [
        "                    monoatlasRuleId: 'REACT-030',",
        "                    monoatlasProviderMessageId: 'unstableConstruction',",
      ],
    },
    {
      line: 907,
      expected: "reportProblem({",
      fields: [
        "                monoatlasRoutes: [",
        "                    ...(missingDependencies.size > 0 ? [{",
        "                        ruleId: 'REACT-022',",
        "                        providerMessageId: 'missingDependencies',",
        "                        message: `React Hook ${getSourceCode().getText(reactiveHook)} has ${getWarningMessage(missingDependencies, 'a', 'missing', 'include')}`",
        "                    }] : []),",
        "                    ...(unnecessaryDependencies.size + duplicateDependencies.size > 0 ? [{",
        "                        ruleId: 'REACT-023',",
        "                        providerMessageId: 'dependencySets',",
        "                        message: `React Hook ${getSourceCode().getText(reactiveHook)} has ${[getWarningMessage(unnecessaryDependencies, 'an', 'unnecessary', 'exclude'), getWarningMessage(duplicateDependencies, 'a', 'duplicate', 'omit')].filter(Boolean).join(' Also, ')}`",
        "                    }] : []),",
        "                ],",
      ],
    },
    {
      line: 52036,
      expected: "context.report({",
      fields: ["                        ...resolveMonoAtlasCompilerRoute(detail),"],
    },
    ...([
      [42537, "REACT-032", "missingMemoCallback"],
      [42564, "REACT-033", "invalidMemoDependencies"],
      [42580, "REACT-033", "invalidMemoDependencies"],
      [42634, "REACT-032", "missingMemoCallback"],
      [46048, "REACT-034", "memoCallbackParameters"],
      [46060, "REACT-035", "asyncMemoCallback"],
      [46123, "REACT-036", "outerAssignment"],
    ] as const).map(([line, ruleId, providerMessageId]) => ({
      line,
      expected: "category: ErrorCategory.UseMemo,",
      fields: [`            monoatlasRuleId: '${ruleId}',`, `            monoatlasProviderMessageId: '${providerMessageId}',`],
    })),
    ...([
      [45007, "REACT-037", "refRead"],
      [45177, "REACT-037", "refRead"],
      [45283, "REACT-037", "refRead"],
      [45299, "REACT-037", "refRead"],
      [45316, "REACT-037", "refRead"],
      [45330, "REACT-038", "refWrite"],
      [45345, "REACT-037", "refRead"],
    ] as const).map(([line, ruleId, providerMessageId]) => ({
      line,
      expected: "category: ErrorCategory.Refs,",
      fields: [`                monoatlasRuleId: '${ruleId}',`, `                monoatlasProviderMessageId: '${providerMessageId}',`],
    })),
  ];

  let instrumented = insertFieldsAfterLines(source, insertions);
  instrumented = instrumented.replace(
    "function makeRule(rule) {",
    `function resolveMonoAtlasCompilerRoute(detail) {\n    if (detail.category === ErrorCategory.UseMemo || detail.category === ErrorCategory.Refs) {\n        return { monoatlasRuleId: detail.options.monoatlasRuleId, monoatlasProviderMessageId: detail.options.monoatlasProviderMessageId };\n    }\n    return {};\n}\nfunction makeRule(rule) {`,
  );
  return instrumented;
}

function loadInstrumentedReactHooks() {
  const packageJson = require("eslint-plugin-react-hooks/package.json") as {version: string};
  if (packageJson.version !== providerVersion) {
    throw new Error(`Expected eslint-plugin-react-hooks ${providerVersion}; found ${packageJson.version}`);
  }
  const source = readFileSync(providerSourceFile, "utf8");
  const code = instrumentReactProvider(source);
  const commonjsModule = { exports: {}, filename: providerSourceFile, loaded: false };
  const wrapper = compileFunction(code, ["exports", "require", "module", "__filename", "__dirname"], { filename: providerSourceFile });
  Reflect.apply(wrapper, undefined, [commonjsModule.exports, createRequire(providerSourceFile), commonjsModule, providerSourceFile, path.dirname(providerSourceFile)]);
  commonjsModule.loaded = true;
  return commonjsModule.exports as { configs: { flat: { recommended: { rules: Linter.RulesRecord } } }; rules: Record<string, Rule.RuleModule> };
}

const reactHooks = loadInstrumentedReactHooks();
export const reactProviderRecommendedRules = Object.freeze({ ...reactHooks.configs.flat.recommended.rules });

type ReactMapping = RuleMapping & { publicIds: string[] };
const split = (publicIds: string[], providerMessageIds: Record<string, string[]> = {}): ReactMapping => ({ publicIds, providerMessageIds, mapReport: ({ descriptor }) => {
  if (Array.isArray(descriptor.monoatlasRoutes)) return descriptor.monoatlasRoutes;
  if (descriptor.monoatlasRuleId) return [{ ruleId: descriptor.monoatlasRuleId, providerMessageId: descriptor.monoatlasProviderMessageId }];
  throw new Error("Pinned React provider report did not carry a structured MonoAtlas route");
} });
const fixed = (id: string): ReactMapping => ({ publicIds: [id], mapReport: () => id });

const mappings = {
  "rules-of-hooks": split(["REACT-017", "REACT-018", "REACT-019", "REACT-020", "REACT-021"], {
    "REACT-017": ["loopOrder", "conditionalOrder"],
    "REACT-018": ["classOwner", "ordinaryFunctionOwner", "moduleOwner", "callbackOwner"],
    "REACT-019": ["asyncOwner"],
    "REACT-020": ["useInTry"],
    "REACT-021": ["effectEventCallBoundary", "effectEventEscape"],
  }),
  "exhaustive-deps": split(["REACT-022", "REACT-023", "REACT-024", "REACT-025", "REACT-026", "REACT-027", "REACT-028", "REACT-029", "REACT-030", "REACT-031"], {
    "REACT-022": ["missingDependencies", "missingCallbackDependency"],
    "REACT-023": ["unnecessaryDependencies", "duplicateDependencies", "invariantDependency", "effectEventDependency", "dependencySets"],
    "REACT-024": ["nonArrayDependencies", "spreadDependency", "complexDependency"],
    "REACT-025": ["asyncEffect"],
    "REACT-026": ["cleanupRef"],
    "REACT-027": ["staleAssignment"],
    "REACT-028": ["missingCallback", "missingDependenciesArgument"],
    "REACT-029": ["unknownCallback"],
    "REACT-030": ["unstableConstruction"],
    "REACT-031": ["setStateWithoutDependencies"],
  }),
  "static-components": fixed("REACT-003"),
  "use-memo": split(["REACT-032", "REACT-033", "REACT-034", "REACT-035", "REACT-036"], {
    "REACT-032": ["missingMemoCallback"],
    "REACT-033": ["invalidMemoDependencies"],
    "REACT-034": ["memoCallbackParameters"],
    "REACT-035": ["asyncMemoCallback"],
    "REACT-036": ["outerAssignment"],
  }),
  "preserve-manual-memoization": fixed("REACT-005"),
  "incompatible-library": fixed("REACT-006"),
  immutability: fixed("REACT-007"),
  globals: fixed("REACT-008"),
  refs: split(["REACT-037", "REACT-038"], {
    "REACT-037": ["refRead"],
    "REACT-038": ["refWrite"],
  }),
  "set-state-in-effect": fixed("REACT-010"),
  "error-boundaries": fixed("REACT-011"),
  purity: fixed("REACT-012"),
  "set-state-in-render": fixed("REACT-013"),
  "unsupported-syntax": fixed("REACT-014"),
  config: fixed("REACT-015"),
  gating: fixed("REACT-016"),
};

/** Plugin namespace installed by create-base-eslint-config for React checks. */
export function createReactProviderAdapter({ ruleControls, root }: { ruleControls: object; root: string }): ReturnType<typeof createUpstreamRuleAdapter> {
  return createUpstreamRuleAdapter({ plugin: reactHooks, namespace: "monoatlas-react-hooks", mappings, ruleControls, root });
}

export const reactProviderMappings = mappings;
