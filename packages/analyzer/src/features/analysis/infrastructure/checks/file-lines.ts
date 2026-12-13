import fs from "node:fs";
import path from "node:path";

import { minimatch } from "minimatch";

import { FILE_LINES_RULE_ID } from "#src/features/analysis/domain/provider-rules.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { isRuleEnabled } from "#src/features/repository/index.js";
import { getRuleControl } from "#src/features/rules/controls.js";

interface CodeFile { absolute: string; relative: string }

const DEFAULT_MAX_LINES = 999;
const CODE_EXTENSIONS = new Set([
  ".cjs",
  ".css",
  ".cts",
  ".go",
  ".html",
  ".java",
  ".js",
  ".jsx",
  ".kt",
  ".mjs",
  ".mts",
  ".php",
  ".py",
  ".rb",
  ".rs",
  ".scss",
  ".sh",
  ".svelte",
  ".ts",
  ".tsx",
  ".vue",
]);
const TEST_DIRECTORY_NAMES = new Set([
  "__tests__",
  "__mocks__",
  "fixtures",
  "mocks",
  "test",
  "tests",
  "testing",
]);

function normalizePath(value: string) {
  return value.replaceAll(path.sep, "/");
}

function shouldSkipDirectory(name: string) {
  return (
    name.startsWith(".") ||
    name === "node_modules" ||
    TEST_DIRECTORY_NAMES.has(name)
  );
}

function collectCodeFiles(root: string, directory: string, ignores: readonly string[], files: CodeFile[]) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const absolute = path.join(directory, entry.name);
    const relative = normalizePath(path.relative(root, absolute));
    if (ignores.some((pattern) => minimatch(relative, pattern, { dot: true }))) {
      continue;
    }
    if (entry.isDirectory()) {
      if (!shouldSkipDirectory(entry.name)) {
        collectCodeFiles(root, absolute, ignores, files);
      }
    } else if (CODE_EXTENSIONS.has(path.extname(entry.name))) {
      files.push({ absolute, relative });
    }
  }
}

export function checkFileLines({
  root = process.cwd(),
  ignores = [],
  ruleControls = {},
  repositoryRoot = root,
  files: selectedFiles,
  onEvidence,
}: {
  root?: string; ignores?: readonly string[]; ruleControls?: object;
  repositoryRoot?: string; files?: readonly string[]; onEvidence?: (paths: string[]) => void;
} = {}): ReturnType<typeof createDiagnostic>[] {
  const absoluteRoot = path.resolve(root);
  const control = getRuleControl(ruleControls, FILE_LINES_RULE_ID);
  if (!control.enabled) return [];
  for (const key of Object.keys(control.options)) {
    if (key !== "maxLines") {
      throw new TypeError(
        `rules.${FILE_LINES_RULE_ID}.options has unknown key "${key}"`,
      );
    }
  }
  const maxLines = control.options?.maxLines ?? DEFAULT_MAX_LINES;
  if (typeof maxLines !== "number" || !Number.isInteger(maxLines) || maxLines < 1) {
    throw new TypeError(
      `rules.${FILE_LINES_RULE_ID}.options.maxLines must be a positive integer`,
    );
  }
  const severity = control.severity ?? "warning";
  const files: CodeFile[] = [];
  const repository = path.resolve(repositoryRoot);
  if (selectedFiles) {
    for (const file of new Set(selectedFiles)) {
      const absolute = path.resolve(repository, file);
      const local = normalizePath(path.relative(absoluteRoot, absolute));
      const relative = normalizePath(path.relative(repository, absolute));
      if (path.isAbsolute(local) || local.startsWith("../") || local.split("/").slice(0, -1).some(shouldSkipDirectory) ||
          !CODE_EXTENSIONS.has(path.extname(file)) || ignores.some((pattern) => minimatch(relative, pattern, { dot: true }))) continue;
      files.push({ absolute, relative });
    }
  } else collectCodeFiles(repository, absoluteRoot, ignores, files);
  const observed: string[] = [];

  const findings = files.flatMap(({ absolute, relative }) => {
    if (
      !isRuleEnabled(ruleControls, FILE_LINES_RULE_ID, relative, {
        root: repository,
      })
    ) {
      return [];
    }
    const source = fs.readFileSync(absolute, "utf8");
    observed.push(relative);
    const lines =
      source === ""
        ? 0
        : source.split(/\r\n|\r|\n/).length - (/[\r\n]$/.test(source) ? 1 : 0);
    if (lines <= maxLines) return [];
    return [
      createDiagnostic({
        ruleId: FILE_LINES_RULE_ID,
        capability: "code.file.lines",
        provider: { id: "monoatlas", rule: "file-lines", version: "1" },
        severity,
        certainty: "heuristic",
        location: { file: relative, line: 1, column: 1 },
        measured: { value: lines, unit: "lines", warningThreshold: maxLines },
        message:
          `File ${relative} has ${lines} lines (configured limit: ${maxLines}). ` +
          "Assess whether its scope should be split into smaller files. If the file has one cohesive responsibility, add this path to QUALITY-001 exceptions instead of splitting it artificially.",
        evidence: { excludedTestDirectories: [...TEST_DIRECTORY_NAMES] },
        fix: { available: false, automatic: false },
      }),
    ];
  });
  onEvidence?.(observed);
  return findings;
}
