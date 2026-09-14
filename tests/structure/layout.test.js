import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const root = process.cwd();
const testsRoot = path.join(root, "tests");

function filesBelow(directory, suffix) {
  if (!fs.existsSync(directory)) return [];

  const files = [];
  const visit = (currentDirectory) => {
    for (const entry of fs.readdirSync(currentDirectory, {
      withFileTypes: true,
    })) {
      const entryPath = path.join(currentDirectory, entry.name);
      if (entry.isDirectory()) visit(entryPath);
      if (entry.isFile() && entry.name.endsWith(suffix)) {
        files.push(
          path.relative(directory, entryPath).split(path.sep).join("/"),
        );
      }
    }
  };

  visit(directory);
  return files.sort();
}

describe("test layout", () => {
  it("mirrors every registry module with exactly one dedicated test file", () => {
    const sourceFiles = filesBelow(path.join(root, "src/registry"), ".js");
    const testFiles = filesBelow(path.join(testsRoot, "registry"), ".test.js");
    const expectedTestFiles = sourceFiles.map((file) =>
      file.replace(/\.js$/, ".test.js"),
    );

    expect(testFiles).toEqual(expectedTestFiles);
  });

  it("keeps test files out of the tests root", () => {
    const rootTestFiles = fs
      .readdirSync(testsRoot, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".test.js"))
      .map((entry) => entry.name);

    expect(rootTestFiles).toEqual([]);
  });

  it("uses kebab-case test file names", () => {
    const testFiles = filesBelow(testsRoot, ".test.js");

    for (const file of testFiles) {
      expect(path.basename(file), file).toMatch(
        /^[a-z0-9]+(?:-[a-z0-9]+)*\.test\.js$/,
      );
    }
  });

  it("imports production modules through the source alias", () => {
    const testCodeFiles = filesBelow(testsRoot, ".js").filter(
      (file) => !file.startsWith("fixtures/"),
    );

    for (const file of testCodeFiles) {
      const source = fs.readFileSync(path.join(testsRoot, file), "utf8");
      expect(source, file).not.toMatch(
        /(?:from\s+|import\s*\()["'][^"']*(?:^|\/)src\//m,
      );
    }
  });

  it("keeps production module dependencies root-based", () => {
    const productionFiles = [
      ...filesBelow(path.join(root, "src"), ".js"),
      ...filesBelow(path.join(root, "src"), ".mjs"),
    ];

    for (const file of productionFiles) {
      const source = fs.readFileSync(path.join(root, "src", file), "utf8");
      expect(source, file).not.toMatch(
        /\bfrom\s*["']\.{1,2}\//,
      );
      expect(source, file).not.toMatch(
        /^\s*import\s*["']\.{1,2}\//m,
      );
    }
  });
});
