import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { inventory, validatorDeclaration } from "../../scripts/build-output.mjs";

function project(root, filename) {
  const config = ts.readConfigFile(path.join(root, filename), ts.sys.readFile);
  expect(config.error).toBeUndefined();
  const { options, fileNames, errors } = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
  expect(errors).toEqual([]);
  expect(options.strict).toBe(true);
  expect(options.noCheck).not.toBe(true);
  return { options, files: new Set(fileNames.map(file => path.normalize(file))) };
}

describe("strict package projects", () => {
  it.each(["analyzer", "cli"])("checks every implementation and test helper in %s", (pkg) => {
    const root = path.resolve(import.meta.dirname, "../../packages", pkg);
    const check = project(root, "tsconfig.json");
    const build = project(root, "tsconfig.build.json");
    expect(check.options.allowJs).not.toBe(true);
    expect(check.options.noEmit).toBe(true);
    expect(build.options.allowJs).not.toBe(true);
    expect(build.options.noEmitOnError).toBe(true);
    const files = ["src", "tests"].flatMap(area =>
      inventory(path.join(root, area)).map(file => area + "/" + file));
    for (const file of files) {
      // These projects intentionally contain invalid imports for lint fixtures.
      if (pkg === "analyzer" && /^tests\/fixtures\/(?:eslint-rules|shared\/eslint-project)\//.test(file)) continue;
      if (!/\.[cm]?[jt]sx?$/.test(file)) continue;
      expect(file).toMatch(/\.m?ts$/);
      expect(/\.d\.m?ts$/.test(file), file).toBe(pkg === "analyzer" && file === "src/" + validatorDeclaration);
      const filename = path.join(root, file);
      expect(check.files.has(filename), file).toBe(true);
      expect(build.files.has(filename), file).toBe(file.startsWith("src/"));
      expect(fs.readFileSync(filename, "utf8"), file).not.toMatch(/^\s*(?:\/\/\/?|\/\*+)\s*@ts-(?:nocheck|ignore)\b/m);
    }
  });

  it("checks declarations used by package tests outside the package workspaces", () => {
    const root = path.resolve(import.meta.dirname, "../..");
    const { files, options } = project(root, "tsconfig.tooling.json");
    expect(options.noEmit).toBe(true);
    expect(options.skipLibCheck).not.toBe(true);
    const declarations = [".monoatlas/rules", "scripts", "tests/support"].flatMap(area =>
      inventory(path.join(root, area)).filter(file => /\.d\.m?ts$/.test(file)).map(file => path.join(root, area, file)));
    expect(files).toEqual(new Set(declarations));
  });

  it("checks the executable launcher separately", () => {
    const root = path.resolve(import.meta.dirname, "../../packages/cli");
    const { files, options } = project(root, "tsconfig.bin.json");
    expect(options.checkJs).toBe(true);
    expect(files).toEqual(new Set([path.join(root, "bin/matlas.js")]));
  });
});
