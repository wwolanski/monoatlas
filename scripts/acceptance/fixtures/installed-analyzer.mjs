import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** Resolve public analyzer entries only from the isolated installed package. */
export async function loadInstalledAnalyzer(installer, entry) {
  assert.ok(/^@monoatlas\/analyzer\/[a-z][a-z0-9-]*$/.test(entry), `Expected a public analyzer subpath: ${entry}`);
  const packageRoot = path.join(fs.realpathSync(installer), "node_modules", "@monoatlas", "analyzer");
  assert.equal(fs.realpathSync(packageRoot), packageRoot, "Expected a direct installation of the analyzer package");
  const resolved = fs.realpathSync(createRequire(path.join(installer, "package.json")).resolve(entry));
  const relative = path.relative(packageRoot, resolved);
  assert.ok(relative && !relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative),
    `Analyzer entry must resolve within the installed package: ${resolved}`);
  return import(pathToFileURL(resolved).href);
}
