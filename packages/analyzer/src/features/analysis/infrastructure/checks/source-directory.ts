import fs from "node:fs";
import path from "node:path";

import { SOURCE_DIRECTORY_RULE_ID } from "#src/features/analysis/domain/provider-rules.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { isRuleEnabled } from "#src/features/repository/index.js";
import { getRuleControl } from "#src/features/rules/controls.js";

const DEFAULT_DIRECTORY = "src";

function normalizeDirectory(value: unknown) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new TypeError(
      `rules.${SOURCE_DIRECTORY_RULE_ID}.options.directory must be a non-empty repository-relative path`,
    );
  }

  const source = value.trim().replaceAll("\\", "/");
  if (
    path.posix.isAbsolute(source) ||
    source.startsWith("//") ||
    /^[A-Za-z]:\//.test(source)
  ) {
    throw new TypeError(
      `rules.${SOURCE_DIRECTORY_RULE_ID}.options.directory must be relative to the repository root`,
    );
  }
  if (/[?*\u005B\u005D{}]/.test(source)) {
    throw new TypeError(
      `rules.${SOURCE_DIRECTORY_RULE_ID}.options.directory must be a path, not a glob pattern`,
    );
  }

  const normalized = path.posix.normalize(source).replace(/^(?:\.\/)+/, "");
  if (normalized === ".." || normalized.startsWith("../")) {
    throw new TypeError(
      `rules.${SOURCE_DIRECTORY_RULE_ID}.options.directory must not escape the repository root`,
    );
  }
  return normalized || ".";
}

export function checkSourceDirectory({
  root = process.cwd(),
  defaultDirectory = DEFAULT_DIRECTORY,
  ruleControls = {},
}: { root?: string; defaultDirectory?: string; ruleControls?: object } = {}): ReturnType<typeof createDiagnostic>[] {
  const absoluteRoot = path.resolve(root);
  const control = getRuleControl(ruleControls, SOURCE_DIRECTORY_RULE_ID);
  if (!control.enabled) return [];
  for (const key of Object.keys(control.options)) {
    if (key !== "directory") {
      throw new TypeError(
        `rules.${SOURCE_DIRECTORY_RULE_ID}.options has unknown key "${key}"`,
      );
    }
  }

  const directory = normalizeDirectory(
    control.options.directory ?? defaultDirectory,
  );
  if (
    !isRuleEnabled(ruleControls, SOURCE_DIRECTORY_RULE_ID, directory, {
      root: absoluteRoot,
    })
  ) {
    return [];
  }

  const absolute = path.resolve(absoluteRoot, directory);
  let existsAsDirectory = false;
  try {
    existsAsDirectory = fs.statSync(absolute).isDirectory();
  } catch (error) {
    if (!(error instanceof Error && "code" in error) || error.code !== "ENOENT") throw error;
  }
  if (existsAsDirectory) return [];

  return [
    createDiagnostic({
      ruleId: SOURCE_DIRECTORY_RULE_ID,
      capability: "repository.structure.source-directory",
      provider: { id: "monoatlas", rule: "source-directory", version: "1" },
      severity: control.severity ?? "error",
      certainty: "deterministic",
      location: { file: directory },
      message:
        `Required source directory "${directory}" does not exist as a directory. ` +
        `Create it or set rules.${SOURCE_DIRECTORY_RULE_ID}.options.directory to the repository's source root.`,
      evidence: { directory, absolute },
      fix: { available: false, automatic: false },
    }),
  ];
}
