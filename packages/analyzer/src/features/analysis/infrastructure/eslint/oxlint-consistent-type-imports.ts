import { createOxlintProjectLookup } from "#src/features/analysis/infrastructure/eslint/oxlint-tsconfig.js";
import type { OxlintParserConfig, ProjectRouteReason } from "#src/features/analysis/infrastructure/eslint/oxlint-tsconfig.types.js";

const RULE_ID = "@typescript-eslint/consistent-type-imports";
interface ProjectLookup {
  explain(config: OxlintParserConfig, file: string, root: string, options: { typeAware: false }): { reason: ProjectRouteReason | null };
}
interface RouteOptions { file: string; root: string; projectForFile?: ProjectLookup }
type RouteResult = { route: { target: "javascript"; verifyWithEslintOnFinding: false } | null; reason: ProjectRouteReason | null };

/**
 * Run the upstream AST-only rule in Oxlint's compatibility plugin. Its only
 * parser services dependency is the two compiler flags used for decorator
 * metadata suppression; the adapter supplies those flags from the selected
 * TypeScript project.
 */
export function oxlintConsistentTypeImportsRoute(config: OxlintParserConfig, id: string, { file, root, projectForFile }: RouteOptions): RouteResult {
  if (id !== RULE_ID) return { route: null, reason: null };
  if (config.languageOptions?.parser?.meta?.name !== "typescript-eslint/parser") {
    return { route: null, reason: { code: "typescript-eslint-parser-required", kind: "capability",
      message: "The ESLint configuration uses a parser other than typescript-eslint/parser." } };
  }
  const { reason } = (projectForFile ?? createOxlintProjectLookup()).explain(config, file, root, { typeAware: false });
  if (reason) return { route: null, reason };
  return { route: {
    target: "javascript",
    verifyWithEslintOnFinding: false,
  }, reason: null };
}

export function oxlintConsistentTypeImportsRule(config: OxlintParserConfig, id: string, options: RouteOptions): RouteResult["route"] {
  return oxlintConsistentTypeImportsRoute(config, id, options).route;
}
