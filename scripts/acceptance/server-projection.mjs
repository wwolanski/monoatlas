import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

import { installedSeedFixture, runNode, runNpm } from "./fixtures/installed-seed.mjs";
import { updateSeedConfiguration } from "./fixtures/seeded-configuration.mjs";

const { scratch, install } = installedSeedFixture("server-projection");
function snapshot(root) {
  const result = {};
  function visit(directory, relative = "") {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) { result[name] = null; visit(absolute, name); }
      else if (entry.isFile()) result[name] = fs.readFileSync(absolute, "base64");
    }
  }
  visit(root);
  return result;
}
try {
  const tools = path.join(scratch, "tools");
  fs.mkdirSync(tools);
  fs.writeFileSync(path.join(tools, "package.json"), '{"name":"projection-consumer","version":"1.0.0","private":true,"type":"module"}\n');
  install(tools);
  const require = createRequire(path.join(tools, "package.json"));
  const architecturePath = require.resolve("@monoatlas/analyzer/architecture");
  assert.ok(architecturePath.startsWith(path.join(tools, "node_modules")));
  const architecture = await import(pathToFileURL(architecturePath));
  const workspace = await import(pathToFileURL(require.resolve("@monoatlas/analyzer/workspace")));
  const configApi = await import(pathToFileURL(require.resolve("@monoatlas/analyzer/config")));
  const cli = path.join(tools, "node_modules/@monoatlas/cli/bin/matlas.js");
  const root = path.join(scratch, "server");
  fs.mkdirSync(root);
  const design = architecture.createServerSeedDesign({ applicationId: "api", root: "server", units: ["orders"] });
  await workspace.seedWorkspace(root, { design });
  const route = { file: "src/app/plugins/custom/ready.ts", kind: "technical", method: "GET", url: "/ready", body: false, query: false, success: [], errors: [] };
  const authored = updateSeedConfiguration(configApi, root, (config) => { config.applications.api.architecture.extensions.http.routes.push(route); });
  const before = snapshot(root);
  const output = JSON.parse(runNode([cli, "directories", "--owner", "application:api", "--format", "json", "--full"], root));
  assert.deepEqual(snapshot(root), before, "directory projection must not write files");
  const api = architecture.projectServerDirectories(authored, "api");
  assert.deepEqual(output, api);
  assert.ok(output.directories.includes("server/src/app/plugins/custom"));
  assert.ok(output.architecture.fastify.routes.some((entry) => entry.url === "/ready"));
  assert.ok(architecture.createServerSeedProject(design).entries.length > 0);
  const customDesign = structuredClone(design);
  customDesign.architecture.extensions.http.routes.push(route);
  assert.throws(() => architecture.createServerSeedProject(customDesign), /template/i);
  fs.writeFileSync(path.join(root, "custom-design.json"), JSON.stringify(customDesign));
  const rejected = runNode([cli, "seed", "--design", "custom-design.json", "--dry-run", "--format", "json", "--full"], root, [1], true);
  assert.match(rejected, /template/i);

  const standalone = path.join(scratch, "standalone");
  fs.mkdirSync(standalone);
  await workspace.seedWorkspace(standalone, { design });
  updateSeedConfiguration(configApi, standalone, (config) => {
    config.tooling.tools.eslint.enabled = true;
    config.tooling.typescript.lintProject = null;
  });
  install(standalone);
  runNpm(["run", "build"], standalone);
  runNpm(["test"], standalone);
  const standaloneLint = JSON.parse(runNode([cli, "lint", "--eslint-only", "--format", "json", "--full"], standalone, [0, 1]));
  assert.deepEqual(standaloneLint.errors, []);
  assert.deepEqual(standaloneLint.diagnostics.filter(({ ruleId }) => ["@typescript-eslint/no-unused-vars", "@typescript-eslint/require-await", "TYPESCRIPT-001"].includes(ruleId)), []);
  assert.ok(standaloneLint.execution.records.some((entry) => entry.owner?.applicationId === "api" && entry.executor?.provider === "eslint" && entry.status === "completed"));

  const mixed = path.join(scratch, "mixed");
  fs.mkdirSync(mixed);
  await workspace.seedWorkspace(mixed, { design: architecture.createSystemSeedDesign() });
  updateSeedConfiguration(configApi, mixed, (config) => {
    config.tooling.tools.eslint.enabled = true;
    config.tooling.typescript.lintProject = null;
  });
  install(mixed);
  runNpm(["run", "build"], mixed);
  runNpm(["test"], mixed);
  const boundaries = JSON.parse(runNode([cli, "check", "--workers", "2", "--format", "json", "--full"], mixed, [0, 1]));
  // The full check also observes the two curried use cases covered in system-runtime.
  assert.ok(boundaries.ok || boundaries.status === "unknown" && boundaries.unknown.length > 0, boundaries.status);
  for (const fact of boundaries.unknown) {
    assert.equal(fact.reason, "unsupported-or-dynamic-composition-binding");
    assert.equal(fact.file, "apps/api/src/modules/notes/composition/fastify-plugin.ts");
    assert.equal(fact.parameter, 0);
    assert.match(fact.targetId, /#(?:createCreateNote|createListNotes)$/);
  }
  for (const entry of boundaries.execution.records.filter(({ status }) => status === "unknown")) {
    assert.ok(["BOUNDARY-020", "BOUNDARY-042", "BOUNDARY-052"].includes(entry.ruleId), entry.ruleId);
  }
  assert.deepEqual(boundaries.errors, []);
  assert.deepEqual(boundaries.diagnostics, []);
  assert.ok(boundaries.execution.records.some((entry) => entry.ruleId === "BOUNDARY-056" && entry.status === "completed"));
  const lint = JSON.parse(runNode([cli, "lint", "--eslint-only", "--format", "json", "--full"], mixed));
  assert.deepEqual(lint.errors, []);
  assert.deepEqual(lint.diagnostics, []);
  for (const applicationId of ["api", "client"]) {
    assert.ok(lint.execution.records.some((entry) => entry.owner?.applicationId === applicationId && entry.executor?.provider === "eslint" && entry.status === "completed"), `${applicationId} must actually run ESLint`);
  }
  process.stdout.write("Installed server directory projection and mixed-profile active lint passed.\n");
} finally {
  if (process.env.MONOATLAS_KEEP_SERVER_ACCEPTANCE === "1") process.stderr.write(`Retained ${scratch}\n`);
  else fs.rmSync(scratch, { recursive: true, force: true });
}
