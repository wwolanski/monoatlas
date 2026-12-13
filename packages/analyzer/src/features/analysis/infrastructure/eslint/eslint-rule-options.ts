import path from "node:path";

import tseslint from "typescript-eslint";

import noRelativeInternalImports from "#src/features/analysis/infrastructure/eslint/rules/relative-imports/no-relative-internal-imports.js";
import { aliasExecutor } from "#src/features/architecture/contracts.js";
import { getRuleControl } from "#src/features/rules/controls.js";

const NO_RELATIVE_INTERNAL_IMPORTS_RULE_ID = "IMPORT-002";
const NO_RELATIVE_INTERNAL_IMPORTS_OPTION_KEYS = new Set([
  "canonicalAlias",
  "files",
  "relativePolicy",
]);
const EXPLICIT_EXTENSION_RULE_ID = "IMPORT-001";
const EXPLICIT_EXTENSION_OPTION_KEYS = new Set([
  "assetExtensions",
  "extensionMap",
]);
const PUBLIC_ENTRYPOINT_OPTION_KEYS = new Set(["entrypoints"]);

function normalizeImportRuleFiles(value: unknown, defaultFiles: string[]) {
  if (value === undefined) return defaultFiles;
  if (!Array.isArray(value) || value.length === 0) {
    throw new TypeError(
      `rules.${NO_RELATIVE_INTERNAL_IMPORTS_RULE_ID}.options.files must be a non-empty array of repository-relative globs`,
    );
  }

  return value.map((pattern, index) => {
    if (typeof pattern !== "string" || pattern.trim() === "") {
      throw new TypeError(
        `rules.${NO_RELATIVE_INTERNAL_IMPORTS_RULE_ID}.options.files[${index}] must be a non-empty string`,
      );
    }
    const normalized = pattern.trim().replaceAll("\\", "/").replace(/^\.\//, "");
    if (
      normalized.startsWith("!") ||
      path.posix.isAbsolute(normalized) ||
      normalized.startsWith("//") ||
      /^[A-Za-z]:\//.test(normalized)
    ) {
      throw new TypeError(
        `rules.${NO_RELATIVE_INTERNAL_IMPORTS_RULE_ID}.options.files[${index}] must be a non-negated glob relative to the repository root`,
      );
    }
    if (/(?:^|\/)\.\.(?:\/|$)/.test(normalized)) {
      throw new TypeError(
        `rules.${NO_RELATIVE_INTERNAL_IMPORTS_RULE_ID}.options.files[${index}] must not escape the repository root`,
      );
    }
    const pathPrefix = normalized.split(/[?*\u005B{]/, 1)[0];
    const normalizedPrefix = path.posix.normalize(pathPrefix || ".");
    if (normalizedPrefix === ".." || normalizedPrefix.startsWith("../")) {
      throw new TypeError(
        `rules.${NO_RELATIVE_INTERNAL_IMPORTS_RULE_ID}.options.files[${index}] must not escape the repository root`,
      );
    }
    return normalized;
  });
}

export function noRelativeInternalImportsConfig({ alias, sourceFiles, ruleControls }: { alias: string | null; sourceFiles: string; ruleControls: unknown }): {
  files: string[];
  languageOptions: { parser: typeof tseslint.parser };
  plugins: { "internal-import-alias": {rules: {"no-relative-imports": typeof noRelativeInternalImports}} };
  rules: { "internal-import-alias/no-relative-imports": ["error", {canonicalAlias: string; relativePolicy: string}] };
} {
  const control = getRuleControl(ruleControls, NO_RELATIVE_INTERNAL_IMPORTS_RULE_ID);
  for (const key of Object.keys(control.options)) {
    if (!NO_RELATIVE_INTERNAL_IMPORTS_OPTION_KEYS.has(key)) {
      throw new TypeError(
        `rules.${NO_RELATIVE_INTERNAL_IMPORTS_RULE_ID}.options has unknown key "${key}"`,
      );
    }
  }

  const canonicalAlias = control.options.canonicalAlias ?? alias;
  const normalizedAlias = typeof canonicalAlias === "string"
    ? canonicalAlias.trim().replace(/\/+$/, "")
    : "";
  if (
    typeof canonicalAlias !== "string" ||
    normalizedAlias === "" ||
    normalizedAlias.startsWith("/") ||
    /^\.{1,2}(?:\/|$)/.test(normalizedAlias)
  ) {
    throw new TypeError(
      `rules.${NO_RELATIVE_INTERNAL_IMPORTS_RULE_ID}.options.canonicalAlias must be a non-relative, non-empty string`,
    );
  }

  const relativePolicy = control.options.relativePolicy ?? "forbid-all";
  if (relativePolicy !== "forbid-all" && relativePolicy !== "allow-within-module") {
    throw new TypeError(
      `rules.${NO_RELATIVE_INTERNAL_IMPORTS_RULE_ID}.options.relativePolicy must be "forbid-all" or "allow-within-module"`,
    );
  }

  return {
    files: normalizeImportRuleFiles(control.options.files, [sourceFiles]),
    languageOptions: { parser: tseslint.parser },
    plugins: {
      "internal-import-alias": {
        rules: { "no-relative-imports": noRelativeInternalImports },
      },
    },
    rules: {
      [aliasExecutor]: [
        "error",
        { canonicalAlias: normalizedAlias, relativePolicy },
      ],
    },
  };
}

export function explicitExtensionOptions(ruleControls: unknown): { assetExtensions?: string | undefined; extensionMap?: object | undefined; } {
  const control = getRuleControl(ruleControls, EXPLICIT_EXTENSION_RULE_ID);
  for (const key of Object.keys(control.options)) {
    if (!EXPLICIT_EXTENSION_OPTION_KEYS.has(key)) {
      throw new TypeError(
        `rules.${EXPLICIT_EXTENSION_RULE_ID}.options has unknown key "${key}"`,
      );
    }
  }

  const { assetExtensions, extensionMap } = control.options;
  if (assetExtensions !== undefined && assetExtensions !== "preserve") {
    throw new TypeError(
      `rules.${EXPLICIT_EXTENSION_RULE_ID}.options.assetExtensions must be "preserve"`,
    );
  }
  if (
    extensionMap !== undefined &&
    (extensionMap === null || typeof extensionMap !== "object" ||
      Array.isArray(extensionMap) || Object.keys(extensionMap).length === 0)
  ) {
    throw new TypeError(
      `rules.${EXPLICIT_EXTENSION_RULE_ID}.options.extensionMap must be a non-empty mapping`,
    );
  }
  for (const [sourceExtension, specifierExtension] of Object.entries(extensionMap ?? {})) {
    if (
      !/^\.[A-Za-z0-9]+$/.test(sourceExtension) ||
      typeof specifierExtension !== "string" ||
      !/^\.[A-Za-z0-9]+$/.test(specifierExtension)
    ) {
      throw new TypeError(
        `rules.${EXPLICIT_EXTENSION_RULE_ID}.options.extensionMap must map dot-prefixed source extensions to dot-prefixed specifier extensions`,
      );
    }
  }

  return {
    ...(extensionMap === undefined ? {} : { extensionMap }),
    ...(assetExtensions === undefined ? {} : { assetExtensions }),
  };
}

export function publicEntrypointOptions(ruleControls: unknown, ruleId: string): { entrypoints?: undefined; } | { entrypoints: string[]; } {
  const control = getRuleControl(ruleControls, ruleId);
  for (const key of Object.keys(control.options)) {
    if (!PUBLIC_ENTRYPOINT_OPTION_KEYS.has(key)) {
      throw new TypeError(`rules.${ruleId}.options has unknown key "${key}"`);
    }
  }
  const { entrypoints } = control.options;
  if (entrypoints === undefined) return {};
  if (!Array.isArray(entrypoints) || entrypoints.length === 0) {
    throw new TypeError(`rules.${ruleId}.options.entrypoints must be a non-empty array`);
  }
  const normalized = entrypoints.map((entrypoint, index) => {
    if (typeof entrypoint !== "string" || entrypoint.trim() === "") {
      throw new TypeError(`rules.${ruleId}.options.entrypoints[${index}] must be a non-empty string`);
    }
    const sourceValue = entrypoint.trim().replaceAll("\\", "/").replace(/^\.\//, "");
    const value = path.posix.normalize(sourceValue);
    if (
      path.posix.isAbsolute(value) || /^[A-Za-z]:\//.test(value) ||
      /(?:^|\/)\.\.(?:\/|$)/.test(sourceValue) || value === "."
    ) {
      throw new TypeError(`rules.${ruleId}.options.entrypoints[${index}] must be relative to a module root`);
    }
    if ([...value].some((character) => "*?{}[]".includes(character))) {
      throw new TypeError(
        `rules.${ruleId}.options.entrypoints[${index}] must be a concrete path without glob characters`,
      );
    }
    return value;
  });
  if (new Set(normalized).size !== normalized.length) {
    throw new TypeError(`rules.${ruleId}.options.entrypoints must not contain duplicates`);
  }
  return { entrypoints: normalized };
}
