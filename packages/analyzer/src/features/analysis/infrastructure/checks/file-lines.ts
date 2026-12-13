import fs from "node:fs";
import path from "node:path";

import { minimatch } from "minimatch";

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

export function codeFileInventory(repository: string, absoluteRoot: string, ignores: readonly string[], selectedFiles?: readonly string[]): {
  files: CodeFile[]; excludedTestDirectories: string[];
} {
  const files: CodeFile[] = [];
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
  return { files, excludedTestDirectories: [...TEST_DIRECTORY_NAMES] };
}

export function fileLineCount(absolute: string): number {
  const source = fs.readFileSync(absolute, "utf8");
  return source === "" ? 0 : source.split(/\r\n|\r|\n/).length - (/[\r\n]$/.test(source) ? 1 : 0);
}
