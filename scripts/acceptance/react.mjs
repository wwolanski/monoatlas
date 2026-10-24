import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-react-acceptance-"));
let consumer = path.join(scratch, "consumer");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
fs.mkdirSync(consumer);
let passed = false;
function run(executable, args, cwd = consumer, status = 0) {
  const result = spawnSync(executable, args, { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024,
    timeout: 180_000, env: { ...process.env, CI: "1", NO_COLOR: "1" } });
  if (result.error) throw result.error;
  assert.equal(result.status, status, `${executable} ${args.join(" ")}\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}
const localCli = path.join(repository, "packages/cli/bin/repoatlas.js");
let cli = localCli;
const command = (args, status = 0) => JSON.parse(run(process.execPath, [cli, ...args, "--format", "json"], consumer, status));
const analyze = (args = ["check"], status = 0) => {
  const result = command(args, status);
  assert.deepEqual(result.errors, []);
  return result;
};
const clean = () => assert.deepEqual(analyze().diagnostics, []);
const write = (name, contents) => fs.writeFileSync(path.join(consumer, name), contents);

try {
  run("git", ["init", "--quiet"]);
  const preview = command(["seed", "--feature", "orders", "--dry-run"]);
  assert.deepEqual(fs.readdirSync(consumer), [".git"]);
  const seed = command(["seed", "--feature", "orders"]);
  assert.deepEqual(seed.projection, preview.projection);
  assert.equal(fs.existsSync(path.join(consumer, "node_modules")), false);
  console.log("PASS React seed and dry-run agree; dependencies are not installed implicitly");

  const tarballs = ["analyzer", "cli"].map((name) => {
    const result = JSON.parse(run(npm, ["pack", "--json", "--pack-destination", scratch],
      path.join(repository, "packages", name)));
    return path.join(scratch, result[0].filename);
  });
  // Install the consumer's pinned stack and the current unpublished packages.
  // --no-save preserves the generated manifest; no symlink to workspace node_modules.
  run(npm, ["install", "--no-audit", "--no-fund", "--no-save", "--no-package-lock",
    ...(process.env.REPOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []), ...tarballs]);
  cli = path.join(consumer, "node_modules/@repoatlas/cli/bin/repoatlas.js");
  clean();
  run(npm, ["run", "build"]);
  run(npm, ["test"]);
  run(npm, ["run", "test:e2e"]);
  console.log("PASS installed tarballs: complete check, production build and Chromium UI interaction");

  const domain = "client/src/features/orders/domain/forbidden-react.ts";
  write(domain, 'import { useState } from "react";\nvoid useState;\n');
  let result = analyze(["lint", "--eslint-only"], 1);
  assert.deepEqual(result.diagnostics.map(({ ruleId, location }) => [ruleId, location.file]), [["ARCH-012", domain]]);
  fs.rmSync(path.join(consumer, domain));
  const component = "client/src/features/orders/ui/components/greeting-form.tsx";
  const original = fs.readFileSync(path.join(consumer, component), "utf8");
  write(component, original.replace('const [name, setName] = useState("");',
    'if (inputId) { useState(""); }\n  const [name, setName] = useState("");'));
  result = analyze(["lint", "--eslint-only"], 1);
  assert.deepEqual(result.diagnostics.map(({ ruleId, location }) => [ruleId, location.file]),
    [["REACT-001", component]]);
  write(component, original);
  const unsafeRender = "client/src/features/orders/ui/components/unsafe-render.tsx";
  write(unsafeRender, `import type { ReactElement } from "react";

export function UnsafeRender(): ReactElement {
  return <span>{Math.random()}</span>;
}
`);
  result = analyze(["lint", "--eslint-only"], 1);
  assert.deepEqual(result.diagnostics.map(({ ruleId, location }) => [ruleId, location.file]),
    [["REACT-012", unsafeRender]]);
  assert.equal(result.diagnostics[0].certainty, "static-approximation");
  fs.rmSync(path.join(consumer, unsafeRender));
  clean();
  console.log("PASS framework boundary, React hook and compiler-analysis violations are detected, corrected code is clean");

  write("change.request.json", JSON.stringify({ kind: "add-feature", feature: "billing" }));
  const plan = command(["plan", "change.request.json", "--save", "change.plan.json"]);
  assert.equal(plan.status, "reviewable");
  assert.equal(command(["validate-plan", "change.plan.json"]).valid, true);
  assert.equal(command(["apply", "change.plan.json", "--dry-run"]).ok, true);
  assert.equal(fs.existsSync(path.join(consumer, "client/src/features/billing")), false);
  assert.equal(command(["apply", "change.plan.json"]).ok, true);
  assert.equal(fs.readFileSync(path.join(consumer, component), "utf8"), original);
  clean();
  run(npm, ["run", "build"]);
  run(npm, ["test"]);
  run(npm, ["run", "test:e2e"]);
  console.log("PASS structural change through installed CLI preserves the working React app");

  const installedModules = path.join(consumer, "node_modules");
  const { createSeedDesign } = await import(pathToFileURL(path.join(installedModules,
    "@repoatlas/analyzer/src/public/architecture.js")).href);
  consumer = path.join(scratch, "custom-paths");
  fs.mkdirSync(consumer);
  run("git", ["init", "--quiet"]);
  const design = createSeedDesign({ runtime: "react-vite", featureNames: ["orders", "billing"],
    applications: { client: { kind: "react-client", root: "web/client" } },
    architecture: { layers: { domain: "business", application: "logic", ui: "presentation" },
      extensions: { "backend-integration": true, "client-state": true },
      decisions: { "use-case-organization": "read-write" } },
    selection: { examples: [{ id: "inventory-reservation", owner: "orders" }] },
  });
  write("design.json", JSON.stringify(design));
  const customPreview = command(["seed", "--design", "design.json", "--dry-run"]);
  assert.equal(fs.existsSync(path.join(consumer, "client")), false);
  assert.deepEqual(command(["seed", "--design", "design.json"]).projection, customPreview.projection);
  // This variation reuses the independently installed stack, with another source tree.
  fs.symlinkSync(installedModules, path.join(consumer, "node_modules"), "junction");
  assert.match(fs.readFileSync(path.join(consumer, "web/client/src/features/orders/index.ts"), "utf8"), /reserveStock/);
  clean();
  run(npm, ["run", "build"]);
  run(npm, ["test"]);
  run(npm, ["run", "test:e2e"]);
  console.log("PASS packaged seed with multiple features, custom paths/layers, extensions and a selected domain example");
  passed = true;
  console.log("React consumer acceptance passed.");
} finally {
  if (process.env.REPOATLAS_ACCEPTANCE_KEEP === "1" || !passed) {
    console.log(`Consumer and evidence retained at ${scratch}`);
  } else fs.rmSync(scratch, { recursive: true, force: true });
}
