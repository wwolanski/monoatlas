import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { applyRepositoryChangePlan } from "@repoatlas/analyzer";
import { planRepositoryChange, recoverRepositoryChangePlan, seedWorkspace, validateRepositoryChangePlan } from "@repoatlas/analyzer/workspace";

const roots = [];
function fixture(options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-state-plan-"));
  roots.push(root);
  seedWorkspace(root, { featureName: "orders", ...options });
  return root;
}
const read = (root, relative) => fs.readFileSync(path.join(root, relative), "utf8");
const config = (root) => parse(read(root, ".repoatlas/config.yaml"));
const enableState = { kind: "configure-state", feature: "orders", extensions: { "ui-state": true } };
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("controlled state configuration lifecycle", () => {
  it("plans local boundaries without writes and preserves inherited, sibling and rule choices", () => {
    const root = fixture({ architecture: { features: { billing: { decisions: { "ui-hooks": "directory" } } } } });
    const original = read(root, ".repoatlas/config.yaml");
    const plan = planRepositoryChange({ root, change: enableState });

    expect(plan).toMatchObject({ status: "requires-work", blockers: [], stateChange: { apiVersion: "repoatlas.state-change/v1", before: [] } });
    expect(plan.stateChange.after).toContainEqual(expect.objectContaining({ path: "src/features/orders/ui/state/runtime", responsibility: "runtime", engine: "react" }));
    expect(plan.operations).toContainEqual(expect.objectContaining({ kind: "create-directory", path: "src/features/orders/ui/hooks/ui-state" }));
    expect(plan.operations.every((entry) => entry.path === ".repoatlas/config.yaml" || entry.path.startsWith("src/features/orders/"))).toBe(true);
    expect(plan.targetContract.architecture.features.billing).toEqual(config(root).architecture.features.billing);
    expect(plan.targetContract.architecture.decisions).toEqual(config(root).architecture.decisions);
    expect(plan.targetContract.rules).toEqual(config(root).rules);
    expect(plan.policies).toMatchObject({ controls: [], requiresSeparateReview: false });
    expect(read(root, ".repoatlas/config.yaml")).toBe(original);
    expect(fs.existsSync(path.join(root, "src/features/orders/ui/state"))).toBe(false);
  });

  it("applies only mechanical work, preserves source, and retains semantic tasks on retry and replan", async () => {
    const root = fixture();
    const source = "src/features/orders/ui/components/local.tsx";
    fs.writeFileSync(path.join(root, source), "export const local = 'preserve';\n");
    const plan = planRepositoryChange({ root, change: enableState });
    const before = read(root, ".repoatlas/config.yaml");
    expect(await applyRepositoryChangePlan({ root, plan, dryRun: true })).toMatchObject({ ok: true, status: "dry-run" });
    expect(read(root, ".repoatlas/config.yaml")).toBe(before);
    const result = await applyRepositoryChangePlan({ root, plan });
    expect(result).toMatchObject({ ok: true, status: "requires-work", verification: { status: "not-run", tasks: plan.tasks } });
    expect(config(root).architecture.features.orders.extensions["ui-state"]).toBe(true);
    expect(read(root, source)).toBe("export const local = 'preserve';\n");
    expect(fs.existsSync(path.join(root, "src/features/orders/ui/state/runtime"))).toBe(true);
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "requires-work", alreadyApplied: true });
    expect(recoverRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "requires-work" });
    const repeated = planRepositoryChange({ root, change: enableState });
    expect(repeated).toMatchObject({ status: "manual", operations: [] });
    expect(repeated.tasks.map(({ code }) => code)).toContain("state-lifecycle");
  });

  it("preserves native source and retires local decisions, presets and example selection when disabling state", async () => {
    const root = fixture({ architecture: { features: { orders: {
      extensions: { "ui-state": true }, decisions: { "ui-state-engine": "react", "ui-hooks": "directory" },
      presets: { "ui-state": { preset: "derived", version: 2 } },
    } } }, selection: { examples: [{ id: "react-ui-state", owner: "orders" }] } });
    const source = "src/features/orders/ui/state/state.ts";
    const before = read(root, source);
    const plan = planRepositoryChange({ root, change: { ...enableState, extensions: { "ui-state": false } } });
    expect(plan.targetContract.architecture.features.orders).toMatchObject({
      extensions: { "ui-state": false }, decisions: { "ui-hooks": "directory" }, presets: {},
    });
    expect(plan.targetContract.architecture.features.orders.decisions).not.toHaveProperty("ui-state-engine");
    expect(plan.targetContract.scaffolding.selection.examples).toEqual([]);
    expect(plan.tasks).toContainEqual(expect.objectContaining({ code: "retired-state-boundary", path: "src/features/orders/ui/state" }));
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "requires-work" });
    expect(read(root, source)).toBe(before);
  });

  it("includes selector-file transitions and custom layer names in the review", () => {
    const root = fixture({ architecture: { layers: { ui: "presentation" }, extensions: { "ui-state": true } } });
    const plan = planRepositoryChange({ root, change: { kind: "configure-state", feature: "orders", decisions: { "ui-state-selectors": "file" } } });
    expect(plan.stateChange.after).toContainEqual(expect.objectContaining({ kind: "file", path: "src/features/orders/presentation/state/selectors.ts", responsibility: "selector" }));
    expect(plan.tasks.map(({ code }) => code)).toEqual(expect.arrayContaining(["state-consumers", "state-lifecycle"]));
    expect(plan.operations.some((entry) => entry.kind === "move-file")).toBe(false);
  });

  it("keeps inherited state choices intact when only one feature disables the module", () => {
    const root = fixture({ architecture: { extensions: { "ui-state": true }, decisions: { "ui-state-selectors": "file" } } });
    const plan = planRepositoryChange({ root, change: { ...enableState, extensions: { "ui-state": false } } });
    expect(plan.stateChange.after).toEqual([]);
    expect(plan.targetContract.architecture.decisions["ui-state-selectors"]).toBe("file");
    expect(plan.targetContract.architecture.extensions["ui-state"]).toBe(true);
  });

  it("retires only exclusions incompatible with a newly selected native runtime", () => {
    const model = { nodeId: "feature.ui-state.definition", owner: "orders" };
    const root = fixture({ architecture: { extensions: { "ui-state": true }, decisions: { "ui-state-engine": "custom" } },
      selection: { excluded: [model, { nodeId: "feature.ui-selectors-directory", owner: "orders" }] } });
    const plan = planRepositoryChange({ root, change: { kind: "configure-state", feature: "orders", decisions: { "ui-state-engine": "react" } } });
    expect(plan.targetContract.scaffolding.selection.excluded).toEqual([{ nodeId: "feature.ui-selectors-directory", owner: "orders" }]);
    expect(config(root).scaffolding.selection.excluded).toContainEqual(model);
    expect(plan.status).toBe("requires-work");
  });

  it.each([
    { decisions: { "api-operations": "read-write" } },
    { policy: { rules: {} } },
    { moves: [{ from: "a", to: "b" }] },
    { extensions: { "ui-state": false }, decisions: { "ui-state-selectors": "file" } },
    { extensions: { "ui-state": true }, decisions: { "ui-state-binding": "direct" } },
  ])("rejects out-of-scope or incompatible requests: %j", (patch) => {
    const root = fixture();
    expect(() => planRepositoryChange({ root, change: { kind: "configure-state", feature: "orders", ...patch } })).toThrow();
  });

  it("rejects stale source observations and blocks absent features or path collisions", async () => {
    const root = fixture();
    const plan = planRepositoryChange({ root, change: enableState });
    fs.writeFileSync(path.join(root, "src/features/orders/ui/components/changed.tsx"), "export const changed = true;\n");
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(false);
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: false, status: "rejected" });
    fs.writeFileSync(path.join(root, "src/features/orders/ui/state"), "a file cannot be a state directory\n");
    const collision = planRepositoryChange({ root, change: enableState });
    expect(collision.status).toBe("blocked");
    expect(collision.blockers).toContainEqual(expect.objectContaining({ code: "path-collision" }));
    const missing = planRepositoryChange({ root, change: { ...enableState, feature: "missing" } });
    expect(missing.blockers).toContainEqual(expect.objectContaining({ code: "feature-not-found" }));
  });

  it("does not claim that adding an inherited state boundary wires a new feature runtime", async () => {
    const root = fixture({ architecture: { extensions: { "ui-state": true } } });
    const plan = planRepositoryChange({ root, change: { kind: "add-feature", feature: "billing" } });
    expect(plan).toMatchObject({ status: "requires-work", stateChange: { before: [] } });
    expect(plan.tasks.map(({ code }) => code)).toContain("state-lifecycle");
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "requires-work", verification: { status: "not-run" } });
  });
});
