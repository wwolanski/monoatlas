import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import { previewArchitectureDecision, resolveApplicationPaths } from "@repoatlas/analyzer/architecture";
import { applyRepositoryChangePlan } from "@repoatlas/analyzer";
import { planRepositoryChange, recoverRepositoryChangePlan, seedWorkspace, validateRepositoryChangePlan } from "@repoatlas/analyzer/workspace";

const roots = [];
function fixture(options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-state-plan-"));
  roots.push(root);
  seedWorkspace(root, { featureName: "orders", applications: { client: { kind: "react-client", root: "client" } }, ...options });
  return root;
}
const read = (root, relative) => fs.readFileSync(path.join(root, relative), "utf8");
const config = (root) => parse(read(root, ".repoatlas/config.yaml"));
const enableState = { kind: "configure-state", feature: "orders", extensions: { "ui-state": true } };
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("controlled state configuration lifecycle", () => {
  it("pins the same owner-specific requirement diff as preview and preserves disabled controls through apply", async () => {
    const root = fixture({ architecture: { extensions: { "ui-state": true }, decisions: { "ui-state-engine": "zustand" } } });
    // An inherited filesystem owner must participate without a local override.
    fs.mkdirSync(path.join(root, "client/src/features/billing"));
    const filename = path.join(root, ".repoatlas/config.yaml");
    const current = config(root);
    current.rules["BOUNDARY-031"] = { enabled: false, severity: null, exceptions: ["client/src/generated/**"], options: {} };
    fs.writeFileSync(filename, stringify(current));
    const preview = previewArchitectureDecision({ architecture: current.architecture, rules: current.rules,
      paths: resolveApplicationPaths(current.applications, current.paths, { allowResolved: true }),
      featureNames: ["orders", "billing"], featureName: "orders", decision: "ui-state-selectors", value: "directory" });
    const plan = planRepositoryChange({ root, change: { kind: "configure-state", feature: "orders", decisions: { "ui-state-selectors": "directory" } } });
    expect(plan.apiVersion).toBe("repoatlas.change-plan/v2");
    expect(plan.comparison.applications).toEqual(preview.applications);
    expect(plan.comparison.counts).toEqual(preview.counts);
    expect(plan.comparison.consequences).toEqual(preview.consequences);
    expect(plan.comparison.configurationChanges.map(({ path, before, after, requested }) => ({ path, before, after, requested })))
      .toEqual(preview.configurationChanges.map(({ path, before, after, requested }) => ({ path, before, after, requested })));
    expect(plan.comparison.comparedOwners).toEqual(["billing", "orders", "repository"]);
    expect(plan.comparison.requirements.enable).toContainEqual(expect.objectContaining({ ruleId: "BOUNDARY-031", owner: "orders",
      controls: expect.objectContaining({ enabled: false, exceptions: ["client/src/generated/**"] }), execution: { status: "not-run" } }));
    expect(plan.comparison.requirements.disable.some(({ owner }) => owner === "billing")).toBe(false);
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(true);
    const tampered = structuredClone(plan);
    tampered.comparison.requirements.enable = [];
    expect(validateRepositoryChangePlan({ root, plan: tampered }).issues).toContainEqual(expect.objectContaining({ code: "plan-modified" }));
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "requires-work" });
    expect(config(root).rules["BOUNDARY-031"]).toEqual(current.rules["BOUNDARY-031"]);
    expect(validateRepositoryChangePlan({ root, plan }).issues).toContainEqual(expect.objectContaining({ code: "configuration-changed" }));
  });

  it("includes every inherited filesystem owner in repository-wide comparisons", () => {
    const root = fixture();
    fs.mkdirSync(path.join(root, "client/src/features/billing"));
    const plan = planRepositoryChange({ root, change: { kind: "configure-state", scope: { kind: "repository" }, extensions: { "global-state": true } } });
    expect(plan.comparison.comparedOwners).toEqual(["billing", "orders", "repository"]);
    expect(plan.comparison.applications.enable).toContainEqual(expect.objectContaining({ owner: "repository" }));
    expect(plan.targetContract.architecture.features.billing).toBeUndefined();
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(true);
    fs.mkdirSync(path.join(root, "client/src/features/returns"));
    expect(validateRepositoryChangePlan({ root, plan }).issues).toContainEqual(expect.objectContaining({ code: "plan-outdated" }));
  });

  it("plans, validates and applies repository global state without editing feature choices", async () => {
    const root = fixture({ architecture: { features: { billing: { decisions: { "ui-hooks": "directory" } } } } });
    const originalFeatures = structuredClone(config(root).architecture.features);
    const change = { kind: "configure-state", scope: { kind: "repository" }, extensions: { "global-state": true },
      decisions: { "global-state-engine": "zustand", "global-state-subscriptions": "atomic" } };
    const plan = planRepositoryChange({ root, change });
    expect(plan).toMatchObject({ scope: { kind: "repository", path: "client/src/app", module: "global-state" }, status: "requires-work", blockers: [] });
    expect(plan.stateChange.after).toContainEqual(expect.objectContaining({ module: "global-state", engine: "zustand", subscriptions: "atomic" }));
    expect(plan.operations.filter((entry) => entry.kind === "create-directory").every((entry) => entry.path.startsWith("client/src/app/"))).toBe(true);
    expect(plan.targetContract.architecture.features).toEqual(originalFeatures);
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(true);
    expect(await applyRepositoryChangePlan({ root, plan, dryRun: true })).toMatchObject({ ok: true, status: "dry-run" });
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "requires-work" });
    expect(config(root).architecture.features).toEqual(originalFeatures);
    expect(config(root).architecture.extensions["global-state"]).toBe(true);
    expect(fs.existsSync(path.join(root, "client/src/app/state/store"))).toBe(true);

    const source = "client/src/app/state/store/custom-state.ts";
    fs.writeFileSync(path.join(root, source), "export const state = 'preserve';\n");
    const disable = planRepositoryChange({ root, change: { kind: "configure-state", scope: { kind: "repository" },
      extensions: { "global-state": false } } });
    expect(disable.targetContract.architecture.decisions["global-state-engine"]).toBeNull();
    expect(disable.targetContract.architecture.features).toEqual(originalFeatures);
    expect(disable.tasks.map(({ code }) => code)).toContain("retired-state-boundary");
    expect(await applyRepositoryChangePlan({ root, plan: disable })).toMatchObject({ ok: true, status: "requires-work" });
    expect(config(root).architecture.extensions["global-state"]).toBe(false);
    expect(config(root).architecture.features).toEqual(originalFeatures);
    expect(fs.readFileSync(path.join(root, source), "utf8")).toBe("export const state = 'preserve';\n");
    const reset = planRepositoryChange({ root, change: { kind: "configure-state", scope: { kind: "repository" },
      extensions: { "global-state": null } } });
    expect(reset.targetContract.architecture.extensions["global-state"]).toBe(false);
    expect(reset.targetContract.architecture.features).toEqual(originalFeatures);
  });

  it("preserves comments on unrelated template decisions while applying global state", async () => {
    const root = fixture({ architecture: { decisions: { "ui-hooks": "directory" } } });
    const filename = path.join(root, ".repoatlas/config.yaml");
    fs.writeFileSync(filename, stringify(config(root)).replace("ui-hooks: directory", "ui-hooks: directory # preserve template layout"));
    expect(read(root, ".repoatlas/config.yaml")).toContain("# preserve template layout");
    const plan = planRepositoryChange({ root, change: { kind: "configure-state", scope: { kind: "repository" }, extensions: { "global-state": true } } });
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "requires-work" });
    expect(read(root, ".repoatlas/config.yaml")).toContain("ui-hooks: directory # preserve template layout");
  });

  it("prepares the required app parent when planning global state in an incomplete repository", () => {
    const root = fixture();
    fs.rmSync(path.join(root, "client/src/app"), { recursive: true, force: true });
    const plan = planRepositoryChange({ root, change: { kind: "configure-state", scope: { kind: "repository" },
      extensions: { "global-state": true } } });
    expect(plan.operations).toContainEqual(expect.objectContaining({ kind: "create-directory", path: "client/src/app" }));
    expect(plan.operations.filter((entry) => entry.kind === "create-directory").every((entry) => entry.path.startsWith("client/src/app"))).toBe(true);
  });

  it("reports the missing source foundation before applying global state", async () => {
    const root = fixture();
    fs.rmSync(path.join(root, "client/src"), { recursive: true, force: true });
    const plan = planRepositoryChange({ root, change: { kind: "configure-state", scope: { kind: "repository" },
      extensions: { "global-state": true } } });
    expect(plan.status).toBe("blocked");
    expect(plan.blockers).toContainEqual(expect.objectContaining({ code: "repository-foundation-missing", path: "client/src" }));
    expect((await applyRepositoryChangePlan({ root, plan })).ok).toBe(false);
    expect(fs.existsSync(path.join(root, "client/src"))).toBe(false);
  });

  it.each([
    { scope: { kind: "repository" }, feature: "orders", extensions: { "global-state": true } },
    { scope: { kind: "repository" }, decisions: { "ui-state-engine": "react" } },
    { scope: { kind: "repository" }, decisions: { "global-state-engine": "bogus" } },
    { scope: { kind: "other" }, extensions: { "global-state": true } },
  ])("rejects invalid repository configure-state scope or choice: %j", (scope) => {
    const root = fixture();
    expect(() => planRepositoryChange({ root, change: { kind: "configure-state", ...scope } })).toThrow();
  });

  it.each(["configure-state", "configure-library"])("%s adds Zustand dependencies and retains explicit lifecycle work", async (kind) => {
    const root = fixture();
    const change = { kind, feature: "orders", extensions: { "client-state": true }, decisions: { "state-engine": "zustand" } };
    const plan = planRepositoryChange({ root, change });
    expect(plan).toMatchObject({ status: "requires-work", blockers: [] });
    const directories = plan.operations.filter((entry) => entry.kind === "create-directory").map((entry) => entry.path);
    expect(new Set(directories).size).toBe(directories.length);
    expect(plan.stateChange.after).toContainEqual(expect.objectContaining({ engine: "zustand", subscriptions: "selected" }));
    const manifest = plan.operations.find((entry) => entry.path === "package.json");
    expect(JSON.parse(manifest.contents).dependencies.zustand).toBe("5.0.15");
    expect(plan.tasks.map(({ code }) => code)).toEqual(expect.arrayContaining(["state-lifecycle", "verify-library-runtime"]));
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "requires-work", verification: { status: "not-run" } });
    expect(JSON.parse(read(root, "package.json")).dependencies.zustand).toBe("5.0.15");
    expect(fs.existsSync(path.join(root, "client/src/features/orders/application/state/store/store.ts"))).toBe(false);
    const repeated = planRepositoryChange({ root, change });
    expect(repeated.tasks.map(({ code }) => code)).toContain("state-lifecycle");
    expect(repeated.operations).toEqual([]);
  });

  it("retains shared Zustand dependencies and code when one state owner changes engine", async () => {
    const root = fixture({ architecture: { extensions: { "client-state": true, "ui-state": true },
      decisions: { "state-engine": "zustand", "ui-state-engine": "zustand" } },
    selection: { examples: [{ id: "cart-state", owner: "orders" }, { id: "order-draft", owner: "orders" }] } });
    const source = "client/src/features/orders/application/state/store/store.ts";
    const before = read(root, source);
    const plan = planRepositoryChange({ root, change: { kind: "configure-library", feature: "orders", decisions: { "state-engine": "custom" } } });
    expect(plan.targetContract.scaffolding.selection.examples).toEqual([{ id: "order-draft", owner: "orders" }]);
    expect(plan.operations.some((entry) => entry.path === "package.json")).toBe(false);
    expect(plan.libraryIntegration.existingRequirements).toContainEqual(expect.objectContaining({ name: "zustand", requiredBy: ["orders"] }));
    expect(plan.tasks).toContainEqual(expect.objectContaining({ code: "retain-shared-library-dependencies", features: ["orders"] }));
    expect(plan.tasks.filter((entry) => entry.code === "migrate-library-import").some((entry) => entry.path.startsWith("client/src/features/orders/ui/state/"))).toBe(false);
    const exampleSource = "client/src/features/orders/application/state/store/_cart-store.example.ts";
    expect(plan.tasks).toContainEqual(expect.objectContaining({ code: "migrate-library-import", path: exampleSource }));
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "requires-work" });
    expect(read(root, source)).toBe(before);
    expect(JSON.parse(read(root, "package.json")).dependencies.zustand).toBe("5.0.15");
  });

  it("plans local boundaries without writes and preserves inherited, sibling and rule choices", () => {
    const root = fixture({ architecture: { features: { billing: { decisions: { "ui-hooks": "directory" } } } } });
    const original = read(root, ".repoatlas/config.yaml");
    const plan = planRepositoryChange({ root, change: enableState });

    expect(plan).toMatchObject({ status: "requires-work", blockers: [], stateChange: { apiVersion: "repoatlas.state-change/v1", before: [] } });
    expect(plan.stateChange.after).toContainEqual(expect.objectContaining({ path: "client/src/features/orders/ui/providers/ui-state", responsibility: "runtime", engine: "react" }));
    expect(plan.operations).toContainEqual(expect.objectContaining({ kind: "create-directory", path: "client/src/features/orders/ui/state/store" }));
    expect(plan.operations.some((entry) => /\/ui\/(providers|hooks)\//.test(entry.path))).toBe(false);
    expect(plan.operations.every((entry) => entry.path === ".repoatlas/config.yaml" || entry.path.startsWith("client/src/features/orders/"))).toBe(true);
    expect(plan.targetContract.architecture.features.billing).toEqual(config(root).architecture.features.billing);
    expect(plan.targetContract.architecture.decisions).toEqual(config(root).architecture.decisions);
    expect(plan.targetContract.rules).toEqual(config(root).rules);
    expect(plan.policies).toMatchObject({ controls: [], requiresSeparateReview: false });
    expect(read(root, ".repoatlas/config.yaml")).toBe(original);
    expect(fs.existsSync(path.join(root, "client/src/features/orders/ui/state"))).toBe(false);
  });

  it("applies only mechanical work, preserves source, and retains semantic tasks on retry and replan", async () => {
    const root = fixture();
    const source = "client/src/features/orders/ui/components/local.tsx";
    fs.writeFileSync(path.join(root, source), "export const local = 'preserve';\n");
    const plan = planRepositoryChange({ root, change: enableState });
    const before = read(root, ".repoatlas/config.yaml");
    expect(await applyRepositoryChangePlan({ root, plan, dryRun: true })).toMatchObject({ ok: true, status: "dry-run" });
    expect(read(root, ".repoatlas/config.yaml")).toBe(before);
    const result = await applyRepositoryChangePlan({ root, plan });
    expect(result).toMatchObject({ ok: true, status: "requires-work", verification: { status: "not-run", tasks: plan.tasks } });
    expect(config(root).architecture.features.orders.extensions["ui-state"]).toBe(true);
    expect(read(root, source)).toBe("export const local = 'preserve';\n");
    expect(fs.existsSync(path.join(root, "client/src/features/orders/ui/providers/ui-state"))).toBe(false);
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "requires-work", alreadyApplied: true });
    expect(recoverRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "requires-work" });
    const repeated = planRepositoryChange({ root, change: enableState });
    expect(repeated).toMatchObject({ status: "manual", operations: [] });
    expect(repeated.tasks.map(({ code }) => code)).toContain("state-lifecycle");
  });

  it("preserves native source and retires local decisions, presets and example selection when disabling state", async () => {
    const root = fixture({ architecture: { features: { orders: {
      extensions: { "ui-state": true }, decisions: { "ui-state-engine": "react", "ui-hooks": "directory" },
      presets: { "ui-state": { preset: "compact", version: 2 } },
    } } }, selection: { examples: [{ id: "product-filters", owner: "orders" }] } });
    const source = "client/src/features/orders/ui/state/store/state.ts";
    const before = read(root, source);
    const plan = planRepositoryChange({ root, change: { ...enableState, extensions: { "ui-state": false } } });
    expect(plan.targetContract.architecture.features.orders).toMatchObject({
      extensions: { "ui-state": false }, decisions: { "ui-hooks": "directory" }, presets: {},
    });
    expect(plan.targetContract.architecture.features.orders.decisions["ui-state-engine"]).toBeNull();
    expect(plan.targetContract.scaffolding.selection.examples).toEqual([]);
    expect(plan.tasks).toContainEqual(expect.objectContaining({ code: "retired-state-boundary", path: "client/src/features/orders/ui/state" }));
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "requires-work" });
    expect(read(root, source)).toBe(before);
  });

  it("includes selector-directory transitions and custom layer names in the review", () => {
    const root = fixture({ architecture: { layers: { ui: "presentation" }, extensions: { "ui-state": true } } });
    const plan = planRepositoryChange({ root, change: { kind: "configure-state", feature: "orders", decisions: { "ui-state-selectors": "directory" } } });
    expect(plan.stateChange.after).toContainEqual(expect.objectContaining({ kind: "directory", path: "client/src/features/orders/presentation/state/selectors", responsibility: "selector" }));
    expect(plan.tasks.map(({ code }) => code)).toEqual(expect.arrayContaining(["state-consumers", "state-lifecycle"]));
    expect(plan.operations.some((entry) => entry.kind === "move-file")).toBe(false);
  });

  it("connects manual tasks to resolved boundaries and actual consumer files with renamed layers", () => {
    const root = fixture({ architecture: { layers: { ui: "presentation", composition: "assembly" },
      extensions: { "ui-state": true } } });
    const feature = "client/src/features/orders";
    const binding = `${feature}/presentation/hooks/ui-state/use-ui-state.ts`;
    const consumer = `${feature}/presentation/components/customer-draft.tsx`;
    const owner = `${feature}/assembly/customer-session.ts`;
    fs.writeFileSync(path.join(root, consumer), `import { useUiState } from "@/features/orders/presentation/hooks/ui-state/use-ui-state.js";\nexport const Draft = useUiState;\n`);
    fs.writeFileSync(path.join(root, owner), "export const lifetime = 'custom implementation';\n");
    const plan = planRepositoryChange({ root, change: { kind: "configure-state", feature: "orders", decisions: { "ui-state-selectors": "directory" } } });
    const consumers = plan.tasks.find((task) => task.code === "state-consumers");
    expect(consumers.locations).toContainEqual(expect.objectContaining({ phase: "after", module: "ui-state",
      responsibility: "selector", path: `${feature}/presentation/state/selectors`, kind: "directory" }));
    expect(consumers.files).toEqual(expect.arrayContaining([binding, consumer]));
    expect(consumers.files).not.toContain(`${feature}/presentation/state/selectors`);
    const lifecycle = plan.tasks.find((task) => task.code === "state-lifecycle");
    expect(lifecycle.locations).toContainEqual(expect.objectContaining({ phase: "after", responsibility: "runtime", path: `${feature}/presentation/providers/ui-state` }));
    expect(lifecycle.files).toContain(`${feature}/presentation/providers/ui-state/ui-state-provider.tsx`);
    expect(lifecycle.files).not.toContain(owner);
    expect(lifecycle.message).toContain("repoatlas check");
  });

  it("keeps retired runtime navigation without inventing replacement files", () => {
    const root = fixture({ architecture: { extensions: { "ui-state": true } } });
    const plan = planRepositoryChange({ root, change: { ...enableState, extensions: { "ui-state": false } } });
    const lifecycle = plan.tasks.find((task) => task.code === "state-lifecycle");
    expect(lifecycle.locations).toContainEqual(expect.objectContaining({ phase: "before", responsibility: "runtime", path: "client/src/features/orders/ui/providers/ui-state" }));
    expect(lifecycle.locations.some((location) => location.phase === "after" && location.responsibility === "runtime")).toBe(false);
    expect(lifecycle.files).toContain("client/src/features/orders/ui/providers/ui-state/ui-state-provider.tsx");
  });

  it("keeps inherited state choices intact when only one feature disables the module", () => {
    const root = fixture({ architecture: { extensions: { "ui-state": true }, decisions: { "ui-state-selectors": "directory" } } });
    const plan = planRepositoryChange({ root, change: { ...enableState, extensions: { "ui-state": false } } });
    expect(plan.stateChange.after).toEqual([]);
    expect(plan.targetContract.architecture.decisions["ui-state-selectors"]).toBe("directory");
    expect(plan.targetContract.architecture.extensions["ui-state"]).toBe(true);
  });

  it("preserves starter exclusions across a newly selected native runtime", () => {
    const model = { nodeId: "feature.ui-state.definition", owner: "orders" };
    const root = fixture({ architecture: { extensions: { "ui-state": true }, decisions: { "ui-state-engine": "custom" } },
      selection: { excluded: [model, { nodeId: "feature.ui-selectors-directory", owner: "orders" }] } });
    const plan = planRepositoryChange({ root, change: { kind: "configure-state", feature: "orders", decisions: { "ui-state-engine": "react" } } });
    expect(plan.targetContract.scaffolding.selection.excluded).toHaveLength(2);
    expect(plan.targetContract.scaffolding.selection.excluded).toContainEqual(model);
    expect(plan.targetContract.scaffolding.selection.excluded).toContainEqual({ nodeId: "feature.ui-selectors-directory", owner: "orders" });
    expect(config(root).scaffolding.selection.excluded).toContainEqual(model);
    expect(plan.status).toBe("requires-work");
  });

  it.each([
    { decisions: { "api-operations": "read-write" } },
    { policy: { rules: {} } },
    { moves: [{ from: "a", to: "b" }] },
    { extensions: { "ui-state": true }, decisions: { "ui-state-binding": "direct" } },
  ])("rejects out-of-scope or incompatible requests: %j", (patch) => {
    const root = fixture();
    expect(() => planRepositoryChange({ root, change: { kind: "configure-state", feature: "orders", ...patch } })).toThrow();
  });

  it("rejects stale source observations and blocks absent features or path collisions", async () => {
    const root = fixture();
    const plan = planRepositoryChange({ root, change: enableState });
    fs.writeFileSync(path.join(root, "client/src/features/orders/ui/components/changed.tsx"), "export const changed = true;\n");
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(false);
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: false, status: "rejected" });
    fs.writeFileSync(path.join(root, "client/src/features/orders/ui/state"), "a file cannot be a state directory\n");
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
