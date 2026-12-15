/*
 * @scenario-id monoatlas-analyzer-workspace-configure-architecture-plan
 * @targets package:analyzer
 * @scenario creates a missing global stylesheet with valid CSS and parents, while dry-run leaves the workspace untouched
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: creates a missing global stylesheet with valid CSS and parents, while dry-run leaves the workspace untouched
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import postcss from "postcss";
import { afterEach, describe, expect, it } from "vitest";
import { stringify } from "yaml";

import { readFixtureYaml } from "#tests/support/changes-documents.js";
import { applyRepositoryChangePlan } from "@monoatlas/analyzer";
import { materializeArchitecture, materializeRepositoryConfig } from "@monoatlas/analyzer/architecture";
import { planRepositoryChange, recoverRepositoryChangePlan, validateRepositoryChangePlan } from "@monoatlas/analyzer/workspace";

const roots: string[] = [];

function createRoot(options: { architecture?: Parameters<typeof materializeArchitecture>[0] } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-configure-architecture-"));
  roots.push(root);
  const applications = { client: { workspaceId: "client", profile: { id: "react-client", version: 1 },
    units: ["orders"], architecture: materializeArchitecture(options.architecture ?? { extensions: { "global-styles": false } }, { featureNames: ["orders"] }),
    testing: null, scaffolding: null, rules: {} } };
  const config = materializeRepositoryConfig({ workspaces: { client: { root: "client", manifest: "client/package.json" } },
    applications, packages: {}, unmanaged: {} });
  write(root, ".monoatlas/config.yaml", stringify(config));
  write(root, "package.json", `${JSON.stringify({ name: "fixture", private: true, type: "module", workspaces: ["client"] }, null, 2)}\n`);
  write(root, "client/package.json", `${JSON.stringify({ name: "@example/client", private: true, type: "module" }, null, 2)}\n`);
  write(root, "client/tsconfig.json", `${JSON.stringify({ compilerOptions: { composite: true, jsx: "react-jsx" }, include: ["src"] }, null, 2)}\n`);
  write(root, "client/src/main.tsx", "export {};\n");
  write(root, "client/src/app/main.tsx", "export {};\n");
  write(root, "client/src/features/orders/index.ts", "export {};\n");
  return root;
}

function write(root: string, file: string, contents: string) {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
  return target;
}

function readConfig(root: string) {
  return readFixtureYaml<{
    applications: { client: { architecture: { decisions: Record<string, string | null>; extensions: Record<string, boolean> } } };
  }>(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8"));
}

function snapshot(root: string) {
  const result: [string, string, (Buffer | string)?][] = [];
  const visit = (directory: string) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const absolute = path.join(directory, entry.name);
      const relative = path.relative(root, absolute).split(path.sep).join("/");
      if (entry.isSymbolicLink()) result.push([relative, "symlink", fs.readlinkSync(absolute)]);
      else if (entry.isDirectory()) {
        result.push([relative, "directory"]);
        visit(absolute);
      } else result.push([relative, "file", fs.readFileSync(absolute)]);
    }
  };
  visit(root);
  return result;
}

function stylesRequest(extension?: boolean, organization?: string) {
  return {
    kind: "configure-architecture",
    scope: { kind: "application", applicationId: "client" },
    ...(extension === undefined ? {} : { extensions: { "global-styles": extension } }),
    ...(organization === undefined ? {} : { decisions: { "global-style-organization": organization } }),
  };
}

async function interruptAfterGlobalStylesFile(root: string, plan: ReturnType<typeof planRepositoryChange>) {
  const entry = fileURLToPath(new URL("../../../dist/index.js", import.meta.url));
  const script = "import fs from 'node:fs'; const original = fs.linkSync; " +
    "fs.linkSync = (from, to) => { original(from, to); if (to.endsWith('/globals.css')) process.exit(71); }; " +
    "const api = await import(" + JSON.stringify(pathToFileURL(entry).href) + "); " +
    "await api.applyRepositoryChangePlan({ root: " + JSON.stringify(root) + ", plan: " + JSON.stringify(plan) + " });";
  const child = spawn(globalThis.process.execPath, ["--input-type=module"], { stdio: ["pipe", "pipe", "pipe"] });
  child.stdin.end(script);
  let stderr = "";
  child.stderr.on("data", (data) => { stderr += data; });
  const exit = await new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", resolve);
  });
  expect(stderr).toBe("");
  expect(exit).toBe(71);
}

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("configure-architecture repository transitions", () => {
  it("creates a missing global stylesheet with valid CSS and parents, while dry-run leaves the workspace untouched", async () => {
    const root = createRoot();
    fs.rmSync(path.join(root, "client/src/shared/ui"), { recursive: true, force: true });
    const before = snapshot(root);
    const plan = planRepositoryChange({ root, change: stylesRequest(true, "split") });
    const globalsPath = "client/src/shared/ui/styles/globals.css";
    const operation = plan.operations.find((entry) => entry.kind === "create-file" && entry.path === globalsPath);

    expect(plan.architectureReview?.contractTransition).toMatchObject({ id: "global-styles" });
    expect(plan.scope.path).toBe("client/src/shared/ui/styles");
    if (typeof operation?.contents !== "string") throw new Error("Expected generated stylesheet");
    expect(() => postcss.parse(operation.contents!, { from: globalsPath })).not.toThrow();
    expect(plan.operations).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "create-directory", path: "client/src/shared/ui" }),
      expect.objectContaining({ kind: "create-directory", path: "client/src/shared/ui/styles" }),
      expect.objectContaining({ kind: "update-config", path: ".monoatlas/config.yaml" }),
    ]));
    expect(plan.operations.some((entry) => entry.path.endsWith(".css") && entry.path !== globalsPath)).toBe(false);
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(true);
    expect(await applyRepositoryChangePlan({ root, plan, dryRun: true })).toMatchObject({ ok: true, status: "dry-run" });
    expect(snapshot(root)).toEqual(before);

    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "requires-work" });
    expect(fs.readFileSync(path.join(root, globalsPath), "utf8")).toBe(operation.contents);
    expect(readConfig(root).applications.client.architecture.decisions["global-style-organization"]).toBe("split");
  }, 30000);

  it("preserves existing CSS across single-to-split, split-to-single, and disable transitions", async () => {
    const root = createRoot();
    const globals = "client/src/shared/ui/styles/globals.css";
    const custom = "client/src/shared/ui/styles/custom.css";
    write(root, globals, ":root { color-scheme: dark; }\n");
    write(root, custom, ".custom { color: teal; }\n");
    const expected = new Map([globals, custom].map((file) => [file, fs.readFileSync(path.join(root, file))]));

    const enable = planRepositoryChange({ root, change: stylesRequest(true, "single-file") });
    expect(enable.blockers).toEqual([]);
    expect(enable.operations.some((entry) => entry.kind === "create-file" && entry.path === globals)).toBe(false);
    expect(await applyRepositoryChangePlan({ root, plan: enable })).toMatchObject({ ok: true, status: "requires-work" });

    const unchanged = planRepositoryChange({ root, change: stylesRequest(true, "single-file") });
    expect(unchanged.status).toBe("manual");
    expect(unchanged.operations).toEqual([]);
    expect(unchanged.tasks.map((entry) => entry.code)).toEqual(expect.arrayContaining([
      "review-global-style-ownership", "reconcile-global-style-imports", "verify-style-behavior",
    ]));

    const split = planRepositoryChange({ root, change: stylesRequest(undefined, "split") });
    expect(split.architectureReview?.contractTransition).toMatchObject({ id: "global-styles" });
    expect(split.operations.map((entry) => entry.kind)).toEqual(["update-config"]);
    expect(await applyRepositoryChangePlan({ root, plan: split })).toMatchObject({ ok: true, status: "requires-work" });

    const single = planRepositoryChange({ root, change: stylesRequest(undefined, "single-file") });
    expect(single.operations.map((entry) => entry.kind)).toEqual(["update-config"]);
    expect(await applyRepositoryChangePlan({ root, plan: single })).toMatchObject({ ok: true, status: "requires-work" });
    expect(readConfig(root).applications.client.architecture.decisions["global-style-organization"]).toBe("single-file");

    const disable = planRepositoryChange({ root, change: stylesRequest(false) });
    expect(disable.operations.map((entry) => entry.kind)).toEqual(["update-config"]);
    expect(await applyRepositoryChangePlan({ root, plan: disable })).toMatchObject({ ok: true, status: "requires-work" });
    expect(readConfig(root).applications.client.architecture.extensions["global-styles"]).toBe(false);
    for (const [file, bytes] of expected) expect(fs.readFileSync(path.join(root, file)).equals(bytes), file).toBe(true);
  }, 30000);

  it("uses observed imports and required boundaries when planning the global stylesheet", () => {
    const root = createRoot();
    const imported = "client/src/shared/ui/styles/custom.css";
    write(root, imported, ".custom { color: teal; }\n");
    write(root, "client/src/main.tsx", 'import "./shared/ui/styles/custom.css";\n');
    const plan = planRepositoryChange({ root, change: stylesRequest(true, "split") });
    expect(plan.preconditions.map((entry) => entry.path)).toContain(imported);
    expect(plan.impact.imports).toContainEqual(expect.objectContaining({
      path: "client/src/main.tsx", specifier: "./shared/ui/styles/custom.css",
    }));
    expect(plan.operations).toContainEqual(expect.objectContaining({
      kind: "create-file", path: "client/src/shared/ui/styles/globals.css", automatic: true,
    }));
  });

  it("invalidates plans for CSS or incoming importer changes and rejects target path collisions", async () => {
    const root = createRoot();
    const globals = "client/src/shared/ui/styles/globals.css";
    write(root, globals, ":root { color-scheme: dark; }\n");
    const plan = planRepositoryChange({ root, change: stylesRequest(true, "split") });
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(true);
    write(root, "client/src/main.tsx", 'import "./shared/ui/styles/globals.css";\n');
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(false);
    const refreshed = planRepositoryChange({ root, change: stylesRequest(true, "split") });
    write(root, globals, ":root { color-scheme: light; }\n");
    expect(validateRepositoryChangePlan({ root, plan: refreshed }).valid).toBe(false);

    const collisionRoot = createRoot();
    const collisionPath = path.join(collisionRoot, globals);
    fs.mkdirSync(collisionPath, { recursive: true });
    write(collisionRoot, globals + "/user-file.txt", "keep this directory\n");
    const collisionBefore = snapshot(collisionRoot);
    const collision = planRepositoryChange({ root: collisionRoot, change: stylesRequest(true, "split") });
    expect(collision.blockers).toContainEqual(expect.objectContaining({ code: "path-collision", path: globals }));
    expect(await applyRepositoryChangePlan({ root: collisionRoot, plan: collision })).toMatchObject({ ok: false, status: "rejected" });
    expect(snapshot(collisionRoot)).toEqual(collisionBefore);
  }, 30000);

  it("rejects invalid scopes, unsupported choices, unrelated requests, and policy edits", () => {
    const root = createRoot();
    const invalid = [
      { ...stylesRequest(true, "split"), scope: { kind: "feature", feature: "orders" } },
      { ...stylesRequest(true, "split"), feature: "orders" },
      stylesRequest(true, "distributed"),
      { ...stylesRequest(true, "split"), decisions: { "api-operations": "read-write" } },
      { ...stylesRequest(true, "split"), extensions: { "global-styles": true, "ports-and-adapters": true } },
      { ...stylesRequest(true, "split"), policy: { tools: { eslint: { enabled: false } } } },
    ];
    for (const change of invalid) expect(() => planRepositoryChange({ root, change })).toThrow(TypeError);
  });

  it("refuses replay after a managed configuration change and keeps user edits during interrupted recovery", async () => {
    const root = createRoot();
    const globals = "client/src/shared/ui/styles/globals.css";
    const plan = planRepositoryChange({ root, change: stylesRequest(true, "split") });
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "requires-work" });
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const managed = readConfig(root);
    managed.applications.client.architecture.decisions["global-style-organization"] = "single-file";
    fs.writeFileSync(configPath, stringify(managed));
    const applied = fs.readFileSync(configPath, "utf8");
    const replay = await applyRepositoryChangePlan({ root, plan });
    expect(replay).toMatchObject({ ok: false, status: "rejected" });
    expect(fs.readFileSync(configPath, "utf8")).toBe(applied);

    const interruptedRoot = createRoot();
    const interruptedPlan = planRepositoryChange({ root: interruptedRoot, change: stylesRequest(true, "split") });
    const baseline = fs.readFileSync(path.join(interruptedRoot, ".monoatlas/config.yaml"), "utf8");
    await interruptAfterGlobalStylesFile(interruptedRoot, interruptedPlan);
    const userEdit = "/* keep user work */\n";
    fs.appendFileSync(path.join(interruptedRoot, globals), userEdit);
    const recovered = recoverRepositoryChangePlan({ root: interruptedRoot, plan: interruptedPlan });
    expect(recovered).toMatchObject({ ok: false, status: "recovery-required" });
    expect(recovered.issues).toContainEqual(expect.objectContaining({ path: globals }));
    expect(fs.readFileSync(path.join(interruptedRoot, globals), "utf8")).toContain(userEdit);
    expect(fs.readFileSync(path.join(interruptedRoot, ".monoatlas/config.yaml"), "utf8")).toBe(baseline);
  }, 30000);

  it("dry-runs and rolls back an interrupted global stylesheet write before reapplying a fresh plan", async () => {
    const root = createRoot();
    const globals = "client/src/shared/ui/styles/globals.css";
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const baseline = fs.readFileSync(configPath, "utf8");
    const plan = planRepositoryChange({ root, change: stylesRequest(true, "split") });
    await interruptAfterGlobalStylesFile(root, plan);
    const interrupted = snapshot(root);
    expect(fs.existsSync(path.join(root, globals))).toBe(true);

    expect(recoverRepositoryChangePlan({ root, plan, dryRun: true })).toMatchObject({ ok: true, status: "dry-run" });
    expect(snapshot(root)).toEqual(interrupted);
    expect(recoverRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "rolled-back" });
    expect(fs.existsSync(path.join(root, globals))).toBe(false);
    expect(fs.readFileSync(configPath, "utf8")).toBe(baseline);

    const refreshed = planRepositoryChange({ root, change: stylesRequest(true, "split") });
    expect(await applyRepositoryChangePlan({ root, plan: refreshed })).toMatchObject({ ok: true, status: "requires-work" });
    expect(await applyRepositoryChangePlan({ root, plan: refreshed })).toMatchObject({ ok: true, status: "requires-work" });
    expect(fs.existsSync(path.join(root, globals))).toBe(true);
  }, 30000);
});
