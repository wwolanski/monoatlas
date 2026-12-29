import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

import { installedSeedFixture, runNode } from "./fixtures/installed-seed.mjs";

const { scratch, install } = installedSeedFixture("client-starters");
const installer = path.join(scratch, "installer");
const consumer = path.join(scratch, "consumer");
let passed = false;


function write(root, relative, contents) {
  const target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
}

try {
  fs.mkdirSync(installer, { recursive: true });
  fs.mkdirSync(consumer, { recursive: true });
  fs.writeFileSync(path.join(installer, "package.json"), '{"private":true}\n');
  install(installer);

  const installerRequire = createRequire(path.join(installer, "package.json"));
  const architecture = await import(pathToFileURL(installerRequire.resolve("@monoatlas/analyzer/architecture")).href);
  const design = architecture.createSeedDesign({ featureNames: ["orders", "billing"], selection: {
    starters: false,
    storage: [{ owner: "orders", enabled: true }, { owner: "billing", enabled: false }],
  } });
  const directProject = architecture.createSeedProject(design);
  const expectedStorage = ["client/src/features/orders/infrastructure/storage/storage.ts"];
  const directPaths = directProject.entries.map((entry) => entry.path);
  assert.ok(expectedStorage.every((entry) => directPaths.includes(entry)));
  assert.ok(!directPaths.includes("client/src/features/billing/infrastructure/storage/storage.ts"));
  assert.ok(!directPaths.includes("client/src/features/orders/ui/components/greeting-form.tsx"));
  assert.ok(!directPaths.includes("client/src/features/billing/ui/components/greeting-form.tsx"));

  const designPath = path.join(consumer, "client-seed.json");
  write(consumer, "client-seed.json", `${JSON.stringify(design, null, 2)}\n`);
  const cli = path.join(installer, "node_modules/@monoatlas/cli/bin/matlas.js");
  const command = (args) => JSON.parse(runNode([cli, ...args, "--format", "json", "--full"], consumer));
  const preview = command(["seed", "--design", designPath, "--dry-run"]);
  const seed = command(["seed", "--design", designPath]);
  assert.deepEqual(seed.projection, preview.projection);
  for (const relative of expectedStorage) assert.ok(fs.existsSync(path.join(consumer, relative)), `missing ${relative}`);
  assert.ok(!fs.existsSync(path.join(consumer, "client/src/features/billing/infrastructure/storage/storage.ts")));
  assert.ok(!fs.existsSync(path.join(consumer, "client/src/features/billing/infrastructure/storage")));

  const manifestPath = path.join(consumer, "client/package.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.equal(manifest.devDependencies.jsdom, "27.4.0");
  assert.equal(Object.hasOwn(manifest.devDependencies, "parse5"), false);
  assert.match(fs.readFileSync(path.join(consumer, "client/vitest.config.js"), "utf8"), /environment: "jsdom"/);
  write(consumer, "client/tests/src/jsdom-smoke.unit.test.ts", `import { expect, test } from "vitest";\n\ntest("uses jsdom to parse generated client markup", () => {\n  const main = document.createElement("main");\n  main.innerHTML = "<p>DOM ready</p>";\n  expect(main.querySelector("p")?.textContent).toBe("DOM ready");\n});\n`);
  install(path.join(consumer, "client"));
  const clientRoot = path.join(consumer, "client");
  runNode([path.join(consumer, "node_modules/vitest/vitest.mjs"), "run", "--config", "vitest.config.js"], clientRoot);
  const installedCli = path.join(consumer, "node_modules/@monoatlas/cli/bin/matlas.js");
  const dependencyReport = JSON.parse(runNode([installedCli, "check", "--format", "json", "--full"], consumer));
  assert.equal((dependencyReport.diagnostics ?? []).some(({ ruleId, evidence }) =>
    ["DEPS-009", "DEPS-010"].includes(ruleId) && evidence?.package === "jsdom"), false);
  const clientRequire = createRequire(path.join(clientRoot, "package.json"));
  const jsdomRequire = createRequire(clientRequire.resolve("jsdom"));
  const parse5Entry = jsdomRequire.resolve("parse5");
  const parse5Manifest = JSON.parse(fs.readFileSync(path.resolve(path.dirname(parse5Entry), "../package.json"), "utf8"));
  const [major, minor, patch] = parse5Manifest.version.split(".").map(Number);
  assert.ok(major === 8 && (minor > 1 || (minor === 1 && patch >= 1)), `expected fixed parse5 8.1.1 or later; got ${parse5Manifest.version}`);

  console.log(`PASS installed client seed storage matches preview and write; Vitest runs jsdom and the installed check accepts parse5 ${parse5Manifest.version}`);
  passed = true;
} finally {
  if (passed) fs.rmSync(scratch, { recursive: true, force: true });
  else console.error(`Client starter acceptance files retained at ${scratch}`);
}
