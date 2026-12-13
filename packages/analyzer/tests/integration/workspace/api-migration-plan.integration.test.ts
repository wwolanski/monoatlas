/*
 * @scenario-id monoatlas-analyzer-workspace-api-migration-plan
 * @targets package:analyzer
 * @scenario keeps API organization reviewable when a Query integration was selected by the existing seed
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: keeps API organization reviewable when a Query integration was selected by the existing seed
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { planRepositoryChange, seedWorkspace, validateRepositoryChangePlan } from "@monoatlas/analyzer/workspace";

const roots: string[] = [];
const appScope = { kind: "application", applicationId: "client" };
function fixture(options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-api-plan-"));
  roots.push(root);
  seedWorkspace(root, { featureName: "orders", applications: { client: { kind: "react-client", root: "client" } }, architecture: { extensions: { "backend-integration": true } }, ...options });
  return root;
}
function write(root: string, name: string, contents: string) {
  fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
  fs.writeFileSync(path.join(root, name), contents);
}
const api = "client/src/features/orders/infrastructure/api";
const assignment = (file = "fetch.ts", area = "read") => ({ from: `${api}/${file}`, to: `${api}/${area}/${file}` });
const changeFor = (moves = [assignment()]) => ({ kind: "organize-api", scope: appScope, feature: "orders", decisions: { "api-operations": "read-write" }, moves });
const planFor = (root: string, moves?: ReturnType<typeof assignment>[]) => planRepositoryChange({ root, change: changeFor(moves) });
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("explicit API migration planning", () => {
  it("keeps API organization reviewable when a Query integration was selected by the existing seed", () => {
    const root = fixture({ runtime: "react-vite", architecture: {
      extensions: { "backend-integration": true, "server-cache": true },
      decisions: { "server-cache-library": "tanstack-query" },
    }, selection: { examples: [{ id: "tanstack-query-orders", owner: "orders" }] } });
    write(root, `${api}/list-orders-api.ts`, "export const listOrders = async () => [];\n");
    write(root, `${api}/change-order-status-api.ts`, "export const changeOrderStatus = async () => undefined;\n");
    const apiRoot = `${api}/`;
    const plan = planRepositoryChange({ root, change: {
      kind: "organize-api", scope: appScope, feature: "orders", decisions: { "api-operations": "read-write" }, moves: [
        { from: `${apiRoot}list-orders-api.ts`, to: `${apiRoot}read/list-orders-api.ts` },
        { from: `${apiRoot}change-order-status-api.ts`, to: `${apiRoot}write/change-order-status-api.ts` },
      ],
    } });

    expect(plan).toMatchObject({ status: "reviewable", blockers: [] });
    expect(plan.libraryIntegration).toBeUndefined();
  });

  it("includes reordered imports and their initialization review in the validated plan", () => {
    const root = fixture();
    write(root, `${api}/change.ts`, "export const change = () => 42;\n");
    write(root, `${api}/list.ts`, "export const list = () => 42;\n");
    write(root, `${api}/gateway.ts`, "import { change } from './change.js';\nimport { list } from './list.js';\nexport const gateway = { change, list };\n");
    const plan = planFor(root, [assignment("change.ts", "write"), assignment("list.ts")]);
    const update = plan.operations.find((op) => op.path === `${api}/gateway.ts`);
    if (!update) throw new Error("Missing gateway update");
    expect(update.contents).toBe("import { list } from './read/list.js';\nimport { change } from './write/change.js';\nexport const gateway = { change, list };\n");
    expect(update.reason.message).toContain("review the changed evaluation order");
    expect(plan.limitations).toContainEqual(expect.objectContaining({
      code: "import-initialization-order-review", path: `${api}/gateway.ts`,
    }));
    expect(plan.status).toBe("reviewable");
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(true);
    expect(fs.readFileSync(path.join(root, `${api}/gateway.ts`), "utf8")).toContain("from './change.js'");
  });

  it("plans exact moves and literal-only reference updates without guessing file responsibilities", () => {
    const root = fixture();
    write(root, `${api}/helpers.ts`, "export const value = 42;\n");
    write(root, `${api}/fetch.ts`, "// './helpers.js' remains documentation\nimport { value } from './helpers.js';\nexport const fetch = () => value;\n");
    write(root, `${api}/save.ts`, "import { fetch } from './fetch.js';\nexport const save = () => fetch();\n");
    write(root, "client/src/features/orders/index.ts", "export { fetch } from './infrastructure/api/fetch.js';\nexport { save } from './infrastructure/api/save.js';\n");
    write(root, "client/src/app/types.ts", 'export type Result = typeof import("@/features/orders/infrastructure/api/fetch.js").fetch;\n');
    const plan = planFor(root, [assignment(), assignment("save.ts", "write")]);
    expect(plan).toMatchObject({ status: "reviewable", blockers: [], executable: false });
    expect(plan.operations.find((op) => op.kind === "move-file" && op.path.endsWith("/fetch.ts"))).toMatchObject({
      to: `${api}/read/fetch.ts`, contents: "// './helpers.js' remains documentation\nimport { value } from '../helpers.js';\nexport const fetch = () => value;\n",
    });
    expect(plan.operations.find((op) => op.kind === "move-file" && op.path.endsWith("/save.ts"))?.contents).toContain("'../read/fetch.js'");
    expect(plan.operations.find((op) => op.kind === "update-file" && op.path === "client/src/features/orders/index.ts")?.contents).toContain("'./infrastructure/api/read/fetch.js'");
    expect(plan.operations.find((op) => op.path === "client/src/app/types.ts")?.contents).toContain("@/features/orders/infrastructure/api/read/fetch.js");
    expect(plan.operations.some((op) => op.path.endsWith("queries.ts") || op.path.endsWith("commands.ts"))).toBe(false);
    expect(fs.existsSync(path.join(root, `${api}/read`))).toBe(false);
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(true);
  });

  it("respects configured source roots and layer roles", () => {
    const root = fixture({ applications: { client: { kind: "react-client", root: "web/source" } }, architecture: {
      extensions: { "backend-integration": true }, layers: { infrastructure: "adapters" },
    } });
    const from = "web/source/src/features/orders/adapters/api/fetch.ts";
    const to = "web/source/src/features/orders/adapters/api/read/fetch.ts";
    write(root, from, "export const fetch = () => 42;\n");
    const plan = planFor(root, [{ from, to }]);
    expect(plan.status).toBe("reviewable");
    expect(plan.operations).toContainEqual(expect.objectContaining({ kind: "move-file", path: from, to }));
    expect(plan.operations.some((op) => op.path.startsWith("client/src/"))).toBe(false);
  });

  it("pins move destinations and outgoing dependencies while leaving unrelated sibling edits independent", () => {
    const root = fixture();
    write(root, `${api}/fetch.ts`, "import { value } from './helpers.js';\nexport { value };\n");
    write(root, `${api}/helpers.ts`, "export const value = 42;\n");
    const plan = planFor(root);
    expect(plan.preconditions).toContainEqual({ path: `${api}/read/fetch.ts`, kind: "missing" });
    write(root, "client/src/features/billing/infrastructure/api/unrelated.ts", "// unrelated work\n");
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(true);
    // Fresh planning may include the new sibling in its explanatory context;
    // validation retains the reviewed local context and source preconditions.
    expect(planFor(root).comparison?.comparedOwners).toEqual(expect.arrayContaining(["orders", "repository"]));
    write(root, `${api}/helpers.ts`, "export const value = 43;\n");
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(false);
  });

  it("retains extensionless alias references and literal dynamic import suffixes", () => {
    const root = fixture();
    write(root, `${api}/fetch.ts`, "export const fetch = () => 42;\n");
    write(root, `${api}/client.ts`, 'export const load = () => import("@/features/orders/infrastructure/api/fetch?raw#v1");\n');
    const plan = planFor(root);
    expect(plan.status).toBe("reviewable");
    expect(plan.operations.find((op) => op.path === `${api}/client.ts`)?.contents)
      .toBe('export const load = () => import("@/features/orders/infrastructure/api/read/fetch?raw#v1");\n');
  });

  it.each([
    { from: `${api}/fetch.ts`, to: "client/src/features/billing/infrastructure/api/read/fetch.ts" },
    { from: `${api}/fetch.ts`, to: `${api}/cache/fetch.ts` },
    { from: "client/src/features/orders/application/fetch.ts", to: `${api}/read/fetch.ts` },
    { from: `${api}/fetch.ts`, to: `${api}/read/fetch.js` },
  ])("blocks a move outside its resolved role: $from -> $to", (move) => {
    const root = fixture();
    write(root, `${api}/fetch.ts`, "export const fetch = () => 42;\n");
    expect(planFor(root, [move])).toMatchObject({ status: "blocked", blockers: expect.arrayContaining([expect.objectContaining({ code: "invalid-move-scope" })]) });
  });

  it("blocks existing destinations, absent sources and non-directory parents", () => {
    const root = fixture();
    write(root, `${api}/fetch.ts`, "export const fetch = () => 42;\n");
    write(root, `${api}/read/fetch.ts`, "// user destination\n");
    expect(planFor(root).blockers).toContainEqual(expect.objectContaining({ code: "path-collision", path: `${api}/read/fetch.ts` }));
    fs.rmSync(path.join(root, `${api}/read`), { recursive: true });
    write(root, `${api}/read`, "// parent conflict\n");
    expect(planFor(root).status).toBe("blocked");
    fs.rmSync(path.join(root, `${api}/read`));
    fs.rmSync(path.join(root, `${api}/fetch.ts`));
    expect(planFor(root).blockers).toContainEqual(expect.objectContaining({ code: "move-source-missing" }));
  });

  it("blocks file and directory conflicts between two planned destinations before any write", () => {
    const root = fixture();
    write(root, `${api}/fetch.ts`, "export const fetch = () => 42;\n");
    write(root, `${api}/save.ts`, "export const save = () => 42;\n");
    const plan = planFor(root, [assignment(), { from: `${api}/save.ts`, to: `${api}/read/fetch.ts/save.ts` }]);
    expect(plan).toMatchObject({ status: "blocked", blockers: expect.arrayContaining([
      expect.objectContaining({ code: "path-collision", path: `${api}/read/fetch.ts` }),
    ]) });
    expect(fs.existsSync(path.join(root, `${api}/read`))).toBe(false);
  });

  it.each(["../outside.ts", "/outside.ts", "src//file.ts", "src/./file.ts", "C:/outside.ts", "src\\file.ts"])("rejects noncanonical move paths: %s", (from) => {
    const root = fixture();
    expect(() => planFor(root, [{ from, to: `${api}/read/fetch.ts` }])).toThrow(/repository-relative/);
  });

  it("rejects duplicate assignments and moves on add-feature", () => {
    const root = fixture();
    expect(() => planFor(root, [assignment(), assignment()])).toThrow(/repeated assignments/);
    expect(() => planRepositoryChange({ root, change: { ...changeFor(), kind: "add-feature", feature: "billing" } })).toThrow(/moves/);
  });

  it("keeps semantic contract changes out of the first automatic migration", () => {
    const root = fixture();
    write(root, `${api}/fetch.ts`, "export const fetch = () => 42;\n");
    const plan = planRepositoryChange({ root, change: { ...changeFor(), decisions: { "api-operations": "read-write", "api-contracts": "dto" } } });
    expect(plan).toMatchObject({ status: "blocked", blockers: expect.arrayContaining([expect.objectContaining({ code: "unsupported-api-migration" })]) });
  });

  it("allows standard to advanced when DTO choices already match and only operation grouping changes", () => {
    const root = fixture({ architecture: { extensions: { "backend-integration": true }, features: { orders: {
      presets: { "backend-integration": { preset: "standard", version: 1 } },
    } } } });
    write(root, `${api}/fetch.ts`, "export const fetch = () => 42;\n");
    const plan = planRepositoryChange({ root, change: { kind: "organize-api", scope: appScope, feature: "orders", moves: [assignment()],
      presets: { "backend-integration": { preset: "advanced", version: 1 } },
    } });
    expect(plan).toMatchObject({ status: "reviewable", blockers: [] });
    expect(plan.targetContract.applications.client.architecture).toHaveProperty(["features", "orders", "presets", "backend-integration", "preset"], "advanced");
  });

  it("refuses symlink destinations before a migration can be reviewed", () => {
    const root = fixture();
    write(root, `${api}/fetch.ts`, "export const fetch = () => 42;\n");
    fs.symlinkSync(path.join(root, "client/src/shared"), path.join(root, `${api}/read`));
    expect(() => planFor(root)).toThrow(/symbolic link/i);
  });

  it("blocks computed dependencies in feature files with no statically recognized edges", () => {
    const root = fixture();
    write(root, `${api}/fetch.ts`, "export const fetch = () => 42;\n");
    write(root, "client/src/features/orders/composition/lazy.ts", 'const name = "../infrastructure/api/fetch.js";\nexport const load = () => import(name);\n');
    expect(planFor(root)).toMatchObject({ status: "blocked", blockers: expect.arrayContaining([
      expect.objectContaining({ code: "computed-dependency", path: "client/src/features/orders/composition/lazy.ts" }),
    ]) });
  });

  it.each([
    'new URL("./asset.json", import.meta["url"]);',
    'new URL("./asset.json", import.meta[`url`]);',
    "const directory = import.meta.dirname;",
    'const filename = import.meta["filename"];',
    "const property = getLocationProperty(); const location = import.meta[property];",
    "const { url } = import.meta;",
    "const { url: moduleUrl } = import.meta;",
    "const { ...env } = import.meta;",
    "const metadata = import.meta; const location = metadata.url;",
    "consume(import.meta);",
  ])("blocks moved files when import.meta may expose location-dependent metadata: %s", (reference) => {
    const root = fixture();
    write(root, `${api}/fetch.ts`, `${reference}\nexport const fetch = () => 42;\n`);
    expect(planFor(root)).toMatchObject({ status: "blocked", blockers: expect.arrayContaining([
      expect.objectContaining({ code: "path-sensitive-reference", path: `${api}/fetch.ts` }),
    ]) });
  });

  it("permits a known stable import.meta.env access in a moved file", () => {
    const root = fixture();
    write(root, `${api}/fetch.ts`, "export const mode = import.meta.env.MODE;\n");
    expect(planFor(root)).toMatchObject({ status: "reviewable", blockers: [] });
  });

  it.each([
    ["fetch.cjs", "module.filename"],
    ["fetch.cts", "module[\"filename\"]"],
    ["fetch.cjs", "const { path: directory } = module;"],
    ["fetch.cts", "const { ...exports } = module;"],
    ["fetch.cts", "const nodeModule = module; const directory = nodeModule.path;"],
    ["fetch.cjs", 'module.require("./helper.cjs");'],
  ])("blocks moved CommonJS files whose module metadata may depend on location: %s (%s)", (file, reference) => {
    const root = fixture();
    write(root, `${api}/${file}`, `${reference}\nmodule.exports = {};\n`);
    expect(planFor(root, [assignment(file)])).toMatchObject({ status: "blocked", blockers: expect.arrayContaining([
      expect.objectContaining({ code: "path-sensitive-reference", path: `${api}/${file}` }),
    ]) });
  });

  it("permits ordinary module.exports use in a moved CommonJS file", () => {
    const root = fixture();
    write(root, `${api}/fetch.cjs`, "module.exports = { value: 42 };\n");
    expect(planFor(root, [assignment("fetch.cjs")])).toMatchObject({ status: "reviewable", blockers: [] });
  });
});
