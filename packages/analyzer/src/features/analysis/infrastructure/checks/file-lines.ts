import fs from "node:fs";
import path from "node:path";

import { minimatch } from "minimatch";

import { observeRepositorySelection } from "#src/features/repository/selection.js";
import type { RepositorySelection } from "#src/features/repository/selection.js";

interface CodeFile { absolute: string; relative: string }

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
]);

function normalizePath(value: string) {
  return value.replaceAll(path.sep, "/");
}

// Only unclassified directory walks need the additional "testing" heuristic.
// Workspace inventories already separate test-only files from product features.
const WALK_TEST_DIRECTORIES = new Set([...TEST_DIRECTORY_NAMES, "testing"]);

function shouldSkipDirectory(name: string, excluded: ReadonlySet<string>) {
  return (
    name.startsWith(".") ||
    name === "node_modules" ||
    excluded.has(name)
  );
}

function collectCodeFiles(root: string, directory: string, ignores: readonly string[], files: CodeFile[], selection?: RepositorySelection) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const absolute = path.join(directory, entry.name);
    const relative = normalizePath(path.relative(root, absolute));
    if (ignores.some((pattern) => minimatch(relative, pattern, { dot: true }))) {
      continue;
    }
    if (selection && !selection.classify(relative, { directory: entry.isDirectory() }).visible &&
        !(entry.isDirectory() && selection.mayTraverse(relative))) continue;
    if (entry.isDirectory()) {
      if (!shouldSkipDirectory(entry.name, WALK_TEST_DIRECTORIES)) {
        collectCodeFiles(root, absolute, ignores, files, selection);
      }
    } else if (CODE_EXTENSIONS.has(path.extname(entry.name))) {
      files.push({ absolute, relative });
    }
  }
}

export function codeFileInventory(repository: string, absoluteRoot: string, ignores: readonly string[], selectedFiles?: readonly string[], respectGitignore?: boolean): {
  files: CodeFile[]; excludedTestDirectories: string[];
} {
  const files: CodeFile[] = [];
  if (selectedFiles) {
    for (const file of new Set(selectedFiles)) {
      const absolute = path.resolve(repository, file);
      const local = normalizePath(path.relative(absoluteRoot, absolute));
      const relative = normalizePath(path.relative(repository, absolute));
      if (path.isAbsolute(local) || local.startsWith("../") || local.split("/").slice(0, -1).some(name => shouldSkipDirectory(name, TEST_DIRECTORY_NAMES)) ||
          !CODE_EXTENSIONS.has(path.extname(file)) || ignores.some((pattern) => minimatch(relative, pattern, { dot: true }))) continue;
      files.push({ absolute, relative });
    }
  } else collectCodeFiles(repository, absoluteRoot, ignores, files, respectGitignore !== false ? observeRepositorySelection(repository, { respectGitignore }) : undefined);
  return { files, excludedTestDirectories: [...(selectedFiles ? TEST_DIRECTORY_NAMES : WALK_TEST_DIRECTORIES)] };
}

export function fileLineCount(absolute: string): number {
  const source = fs.readFileSync(absolute, "utf8");
  return source === "" ? 0 : source.split(/\r\n|\r|\n/).length - (/[\r\n]$/.test(source) ? 1 : 0);
}
