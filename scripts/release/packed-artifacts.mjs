import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { inventory, outputs } from "../build-output.mjs";

export const digest = filename => createHash("sha256").update(fs.readFileSync(filename)).digest("hex");
export const readJson = filename => JSON.parse(fs.readFileSync(filename, "utf8"));

export function declarationEntries(manifest) {
  const reports = new Map();
  function visit(specifier, branch, environment) {
    assert.match(branch.types, /^\.\/dist\/(?!.*\.\.)[\w./-]+\.d\.ts$/, specifier);
    assert.equal(branch.default, branch.types.replace(/\.d\.ts$/, ".js"), specifier);
    assert.ok(Object.keys(branch).indexOf("types") < Object.keys(branch).indexOf("default"), specifier);
    if (!reports.has(branch.types)) reports.set(branch.types, []);
    reports.get(branch.types).push({ specifier, environment });
  }
  for (const [entry, branch] of Object.entries(manifest.exports)) {
    const specifier = manifest.name + entry.slice(1);
    visit(specifier, branch, "node");
    if (typeof branch.browser === "object") {
      assert.equal(Object.keys(branch)[0], "browser", specifier);
      visit(specifier, branch.browser, "browser");
    } else if (branch.browser || specifier === "@monoatlas/cli/operations" || entry === "./run-events") {
      if (branch.browser) assert.equal(branch.browser, branch.default);
      visit(specifier, branch, "browser");
    }
  }
  return reports;
}

export function verifyContents({ name, files }, source, installed) {
  const packed = new Set(files.map(item => item.path));
  const launcher = "bin/matlas.js";
  const required = ["package.json", "README.md", name === "cli" ? launcher : "config.example.yaml"];
  const manifest = readJson(path.join(installed, "package.json"));
  assert.equal(manifest.name, `@monoatlas/${name}`);
  assert.deepEqual(manifest.imports, { [name === "cli" ? "#cli/*" : "#src/*"]: "./dist/*" });
  if (name === "cli") {
    assert.equal(manifest.bin.matlas.replace(/^\.\//, ""), launcher);
    assert.ok(files.find(item => item.path === launcher)?.mode & 0o111, "CLI bin requires executable mode");
    assert.match(fs.readFileSync(path.join(installed, launcher), "utf8"), /^#!\/usr\/bin\/env node/);
  } else assert.equal(manifest.main, "./dist/index.js");
  const { sources, declarations } = outputs(inventory(path.join(source, "src")), name === "analyzer");
  if (name === "analyzer") required.push("dist/runtime-files.json");
  for (const declaration of declarations) required.push("dist/" + declaration);
  for (const [file, original] of sources) {
    const runtime = "dist/" + file;
    required.push(runtime);
    if (file.endsWith(".json")) {
      assert.equal(digest(path.join(installed, runtime)), digest(path.join(source, "src", original)));
    } else {
      required.push(runtime + ".map");
      const declaration = file.replace(/\.(m?)js$/, ".d.$1ts");
      if (!declarations.includes(declaration) && fs.existsSync(path.join(source, "dist", declaration))) required.push("dist/" + declaration, "dist/" + declaration + ".map");
    }
  }
  for (const target of declarationEntries(manifest).keys()) required.push(target.slice(2));
  for (const item of required) assert.ok(packed.has(item), `Missing ${name}/${item}`);
  for (const item of packed) {
    assert.ok(required.includes(item), `Unexpected packed ${item}`);
    assert.doesNotMatch(item, /(^|\/)(?:fixtures|__tests__)(?:\/|$)|\.(?:test|spec)\.[jt]s$/);
    if (!item.startsWith("dist/")) continue;
    const filename = path.join(installed, item);
    assert.equal(digest(filename), digest(path.join(source, item)), `Installed file changed: ${item}`);
    if (item.endsWith(".map")) {
      const map = readJson(filename);
      assert.equal(map.file, path.basename(item, ".map"));
      assert.ok(packed.has(item.slice(0, -4)), `Orphan map ${item}`);
      assert.ok(map.sources.length > 0 && map.sources.every((src, index) =>
        !/^(?:[a-z]+:|[/\\])/i.test(src) && typeof map.sourcesContent?.[index] === "string"), `Unusable map ${item}`);
    } else if (/\.(?:m?js|d\.m?ts)$/.test(item)) {
      const text = fs.readFileSync(filename, "utf8");
      const map = text.match(/^\/\/# sourceMappingURL=(.+)$/m)?.[1];
      if (map || item.endsWith("js")) {
        assert.equal(map, path.basename(item) + ".map", item);
        assert.ok(packed.has(item + ".map"), `Missing map for ${item}`);
      }
      if (/\.d\.m?ts$/.test(item)) assert.doesNotMatch(text, /#tests\/|\/node_modules\/|[\\/]\.\.\/tests\//, item);
    }
  }
  return manifest;
}
