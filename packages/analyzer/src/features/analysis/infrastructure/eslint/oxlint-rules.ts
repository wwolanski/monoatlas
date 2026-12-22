import js from "@eslint/js";
import { builtinRules } from "eslint/use-at-your-own-risk";

// Use native rules where the current ESLint profile does not expose a fix or
// suggestion to MonoAtlas callers. Registered rules keep their message IDs.
const nativeCore = new Set([
  "constructor-super", "for-direction", "getter-return", "no-async-promise-executor",
  "no-class-assign", "no-compare-neg-zero", "no-cond-assign", "no-const-assign",
  "no-constant-binary-expression", "no-constant-condition", "no-debugger",
  "no-delete-var", "no-dupe-class-members", "no-dupe-else-if", "no-dupe-keys",
  "no-duplicate-case", "no-empty-character-class", "no-ex-assign", "no-fallthrough",
  "no-func-assign", "no-global-assign", "no-import-assign", "no-invalid-regexp",
  "no-irregular-whitespace", "no-loss-of-precision", "no-new-native-nonconstructor",
  "no-obj-calls", "no-redeclare", "no-self-assign", "no-setter-return",
  "no-shadow-restricted-names", "no-sparse-arrays", "no-this-before-super", "no-undef",
  "no-unexpected-multiline", "no-unreachable", "no-unsafe-finally",
  "no-unsafe-optional-chaining", "no-unused-private-class-members",
  "no-useless-backreference", "no-useless-catch", "no-with", "prefer-rest-params",
  "prefer-spread", "require-yield",
]);
const nativeTypeScript = new Set([
  "no-duplicate-enum-values", "no-misused-new", "no-namespace", "no-require-imports",
  "no-this-alias", "no-unsafe-declaration-merging", "no-unsafe-function-type",
  "triple-slash-reference",
]);
const nativeReact = new Set([
  "jsx-key", "jsx-no-comment-textnodes", "jsx-no-duplicate-props", "jsx-no-undef",
  "no-children-prop", "no-danger-with-children", "no-direct-mutation-state",
  "no-find-dom-node", "no-is-mounted", "no-render-return-value", "no-string-refs",
  "no-unsafe", "react-in-jsx-scope", "require-render-return",
]);

const jsNamespaces = new Set(["internal-import-alias", "local", "monoatlas-boundaries", "monoatlas-presentation", "monoatlas-react-hooks", "monoatlas-xstate", "react-refresh", "vitest"]);
const jsCore = new Set([...Object.keys(js.configs.recommended.rules), "no-restricted-syntax", "no-var", "prefer-const"]);
const sharedLiveness = new Set(["no-unused-vars", "@typescript-eslint/no-unused-vars", "react/jsx-uses-vars", "react/jsx-uses-react"]);
const knownProviders = new Set([
  ...jsNamespaces, "boundaries", "import-x", "react", "@typescript-eslint",
  "@tanstack/query", "granular-selectors", "relative-import-extension",
]);
const jsReact = new Set(["display-name", "no-deprecated", "no-unescaped-entities", "no-unknown-property", "prop-types"]);
const jsQuery = new Set(["exhaustive-deps", "stable-query-client", "no-unstable-deps",
  "infinite-query-property-order", "mutation-property-order"]);
const jsTypeScript = new Set([
  "ban-ts-comment", "explicit-module-boundary-types", "no-array-constructor", "no-empty-object-type", "no-explicit-any",
  "no-extra-non-null-assertion", "no-non-null-asserted-optional-chain", "no-unnecessary-type-constraint",
  "no-unused-expressions", "no-wrapper-object-types", "prefer-as-const", "prefer-namespace-keyword",
]);

interface RuleImplementation { create?: unknown; meta?: { fixable?: string; hasSuggestions?: boolean; docs?: { requiresTypeChecking?: boolean } } }
interface OxlintRuleConfig {
  rules?: Record<string, unknown>;
  plugins?: Record<string, unknown>;
  settings?: Record<string, unknown>;
  languageOptions: { parserOptions?: Record<string, unknown> };
}
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

export function ruleImplementation(config: OxlintRuleConfig, id: string): RuleImplementation | undefined {
  const slash = id.lastIndexOf("/");
  const plugin = slash < 0 ? null : config.plugins?.[id.slice(0, slash)];
  const rules = isRecord(plugin) && isRecord(plugin.rules) ? plugin.rules : null;
  const candidate: unknown = slash < 0 ? builtinRules.get(id) : rules?.[id.slice(slash + 1)];
  return isRecord(candidate) ? candidate : undefined;
}

export const dependsOnSharedLiveness = (id: string): boolean => sharedLiveness.has(id);
export const isExternalPluginRule = (id: string): boolean => id.includes("/") && !knownProviders.has(id.slice(0, id.lastIndexOf("/")));

function canShareLiveness(config: OxlintRuleConfig, extensionModules: Record<string, unknown>): boolean {
  return Object.entries(config.rules ?? {}).every(([id, setting]) => {
    const level: unknown = Array.isArray(setting) ? setting[0] : setting;
    if (level === 0 || level === "off" || !id.includes("/")) return true;
    const slash = id.lastIndexOf("/");
    const namespace = id.slice(0, slash);
    return knownProviders.has(namespace) ||
      namespace === "monoatlas-custom" && Object.hasOwn(extensionModules, id.slice(slash + 1));
  });
}

export function oxlintRule(config: OxlintRuleConfig, id: string, registered: boolean, _file: string,
  extensionModules: Record<string, unknown> = {}): string | null {
  const rule = ruleImplementation(config, id);
  if (!rule?.create) return null;
  // Oxlint shares markVariableAsUsed between JavaScript rules. Keep the JSX
  // producers and their unused-variable consumers in the same pass.
  if (sharedLiveness.has(id)) return canShareLiveness(config, extensionModules) ? "javascript" : null;
  const slash = id.lastIndexOf("/");
  const namespace = slash < 0 ? "" : id.slice(0, slash);
  const name = id.slice(slash + 1);
  const reactConfig = config.settings?.react;
  const reactSettings = Object.entries(isRecord(reactConfig) ? reactConfig : {});
  const standardReact = reactSettings.every(([key, value]) => key === "version" && value === "detect");
  if (!registered && !rule.meta?.fixable && !rule.meta?.hasSuggestions) {
    if (!namespace && nativeCore.has(name)) return `eslint/${name}`;
    if (namespace === "@typescript-eslint" && nativeTypeScript.has(name)) return `typescript/${name}`;
    if (namespace === "react" && standardReact && nativeReact.has(name)) return id;
  }
  const { project, projectService, programs } = config.languageOptions.parserOptions ?? {};
  const explicitCompilerOptions = !projectService && !programs && (!project || typeof project === "string");
  if (jsNamespaces.has(namespace) || (!namespace && jsCore.has(name)) ||
      namespace === "monoatlas-custom" && Object.hasOwn(extensionModules, name) ||
      namespace === "react" && (jsReact.has(name) || nativeReact.has(name)) ||
      namespace === "@tanstack/query" && (jsQuery.has(name) ||
        name === "no-rest-destructuring" && explicitCompilerOptions && !project) ||
      namespace === "@typescript-eslint" && jsTypeScript.has(name) ||
      namespace === "import-x" && (name === "no-unresolved" || name === "order") ||
      id === "relative-import-extension/require-extension" && explicitCompilerOptions) return "javascript";
  return null;
}
