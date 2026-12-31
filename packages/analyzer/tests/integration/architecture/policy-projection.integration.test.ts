/*
 * @scenario-id monoatlas-analyzer-architecture-policy-projection
 * @targets package:analyzer
 * @scenario keeps the component and hook boundary fixed while activating the hook prohibition only for components only
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: keeps the component and hook boundary fixed while activating the hook prohibition only for components only
 */

import { spawnSync } from "node:child_process";

import { describe, expect, it } from "vitest";

import { resolvePolicyModel } from "#src/features/architecture/domain/policy-model.js";
import {
  createReferenceArchitecture, getArchitectureSeedPlan, resolveArchitecturePolicyModel,
  getArchitecturePolicyProjection, getArchitecturePolicyInspection, explainArchitectureControl,
  comparePolicyEffects, getControlCoverage, getRuleArchitectureMetadata, architectureDecisionCatalog, getNodeInspection,
} from "@monoatlas/analyzer/architecture";
import { lintMessageRegistry } from "@monoatlas/analyzer/registry";

type Model = ReturnType<typeof resolveArchitecturePolicyModel>;
type Reference = ReturnType<typeof createReferenceArchitecture>;
type Mutable<T> = { -readonly [P in keyof T]: Mutable<T[P]> };
function mutableCopy<T>(input: T): Mutable<T> {
  return structuredClone(input);
}
const reference = (decisions = {}, options = {}) => createReferenceArchitecture({
  featureName: "orders", architecture: { decisions, ...options },
});
const model = (decisions = {}, options = {}) => resolveArchitecturePolicyModel({ references: [reference(decisions, options)] });
const local = (value: Model) => value.effects.find((effect) => effect.definitionId === "ui-local-state");
const inspect = (value: Model, path = "src/features/orders/ui/components/View.tsx") =>
  getArchitecturePolicyInspection(value, { path, kind: "file" });
const evaluation = (inspection: ReturnType<typeof inspect>, id = "ui-local-state") => inspection.effects.find(({ effect }) => effect.definitionId === id)?.evaluation;

describe("M3 public policy projections and explanations", () => {
  it("keeps the component and hook boundary fixed while activating the hook prohibition only for components only", () => {
    const before = reference({ "ui-hooks": "directory", "ui-local-state": "components" });
    const after = reference({ "ui-hooks": "directory", "ui-local-state": "components-and-hooks" });
    expect(before.nodes.map(({ path, rules }) => ({ path, rules })))
      .toEqual(after.nodes.map(({ path, rules }) => ({ path, rules })));
    const models = [before, after].map((entry) => resolveArchitecturePolicyModel({ references: [entry] }));
    const projections = models.map((value) => getArchitecturePolicyProjection(value, { effectId: "ui-local-state" }));
    expect(projections[0].nodes.map(({ path }) => path)).toEqual(projections[1].nodes.map(({ path }) => path));
    expect(models.map((value) => local(value)!.checks.map(({ rule }) => rule))).toEqual([["STATE-011"], ["STATE-011"]]);
    const hookPath = "src/features/orders/ui/hooks/use-filter.ts";
    expect(evaluation(inspect(models[0]))!.conditions.map(({ id }) => id)).toContain("component-or-hook-function");
    expect(evaluation(inspect(models[1]))!.conditions.map(({ id }) => id)).toContain("component-or-hook-function");
    expect(evaluation(inspect(models[0], hookPath), "ui-hook-local-state")!.permission).toBe("conditional");
    expect(evaluation(inspect(models[1], hookPath), "ui-hook-local-state")).toBeUndefined();
    expect(comparePolicyEffects(models[0], models[1]).changes.find(({ definitionId }) => definitionId === "ui-hook-local-state"))
      .toMatchObject({ status: "changed", semanticChange: true });
  });

  it("reports an explicit unchanged contract after an unrelated application decision changes", () => {
    const flat = model({ "use-case-organization": "flat" });
    const readWrite = model({ "use-case-organization": "read-write" });
    const result = comparePolicyEffects(flat, readWrite);
    expect(result).toMatchObject({ status: "unchanged", semanticChange: false });
    expect(result.changes.every(({ status, description }) => status === "unchanged" && description.includes("unchanged"))).toBe(true);
    for (const definitionId of ["application-presentation-boundary", "application-transport-boundary", "core-domain-direct-io", "core-shared-direct-io", "application-direct-io"]) {
      expect(result.changes.find(({ definitionId: id }) => id === definitionId)).toMatchObject({ status: "unchanged", semanticChange: false });
    }
    const applicationEffect = (value: Model) => value.effects.find(({ definitionId }) => definitionId === "application-direct-io");
    expect(applicationEffect(flat)!.locations.map(({ path }) => path)).not.toEqual(applicationEffect(readWrite)!.locations.map(({ path }) => path));
    expect(getArchitecturePolicyProjection(readWrite, { effectId: "application-direct-io" }).effects[0].locations)
      .toEqual(applicationEffect(readWrite)!.locations);

    const readWriteReference = reference({ "use-case-organization": "read-write" });
    const applicationRoot = readWriteReference.nodes.find(({ nodeId }) => nodeId === "feature.application");
    const hiddenPath = readWriteReference.nodes.find(({ kind, owner, path }) => kind === "file" && owner === "orders" && path.startsWith(`${applicationRoot!.path}/`))!.path;
    const hidden = resolveArchitecturePolicyModel({ references: [readWriteReference],
      nodes: readWriteReference.nodes.filter(({ path }) => path !== hiddenPath) });
    const hiddenProjection = getArchitecturePolicyProjection(hidden, { effectId: "application-direct-io" });
    expect(hiddenProjection.hiddenTargets).toContainEqual(expect.objectContaining({ path: hiddenPath }));
    expect(comparePolicyEffects(flat, hidden)).toMatchObject({ status: "unchanged", semanticChange: false });
  });

  it("retains core descendants whose resolved permission differs from the stable root", () => {
    const before = model();
    const after = mutableCopy(before);
    const effect = after.effects.find(({ definitionId }) => definitionId === "application-direct-io");
    const root = after.boundaries.find(({ owner, nodeId }) => owner === effect!.owner && nodeId === "feature.application");
    const descendant = effect!.locations.find(({ path }) => path.startsWith(`${root!.path}/`));
    expect(descendant).toBeDefined();
    descendant!.permission = "allowed";
    const change = comparePolicyEffects(before, after).changes.find(({ definitionId }) => definitionId === "application-direct-io");
    expect(change).toMatchObject({ status: "changed", changed: expect.arrayContaining(["scope"]), semanticChange: true });
  });

  it("does not turn redundant example files into a changed hook responsibility", () => {
    const previous = model({ "ui-state-engine": "react" }, { extensions: { "ui-state": true } });
    const current = model({ "ui-state-engine": "zustand" }, { extensions: { "ui-state": true } });
    const examples = (value: Model) => value.nodes.filter(({ path }) => path.includes("/ui/components/")).map(({ path }) => path);
    expect(examples(previous)).not.toEqual(examples(current));
    const result = comparePolicyEffects(previous, current);
    expect(result.changes.find(({ definitionId }) => definitionId === "ui-hook-placement"))
      .toMatchObject({ status: "unchanged", changed: [], semanticChange: false });
    expect(result.changes.find(({ definitionId }) => definitionId === "ui-local-state"))
      .toMatchObject({ status: "unchanged", changed: [], semanticChange: false });
    expect(result.changes.find(({ definitionId }) => definitionId === "ui-zustand-runtime-state"))
      .toMatchObject({ status: "changed", semanticChange: true });
  });

  it("keeps narrower declared model files when comparing inherited file responsibilities", () => {
    const ref = reference({ "ui-hooks": "directory", "ui-model": "directory" });
    const modelDirectory = ref.nodes.find(({ uiRole }) => uiRole === "model")!;
    const modelPath = `${modelDirectory.path}/format.model.ts`;
    ref.nodes.push({ ...modelDirectory, path: modelPath, kind: "file", nodeId: "test.ui-model-file" });
    const full = resolveArchitecturePolicyModel({ references: [ref] });
    const ordinary = mutableCopy(ref);
    const parent = ref.nodes.find(({ owner, uiRole }) => owner === "orders" && uiRole === "components")!;
    ordinary.nodes.push({ ...parent, path: `${parent.path}/optional-example.tsx`, kind: "file", nodeId: "test.ordinary-example",
      contentKind: "example", uiRole: undefined, open: false, allowFiles: false });
    const withExample = resolveArchitecturePolicyModel({ references: [ordinary] });
    expect(comparePolicyEffects(full, withExample)).toMatchObject({ status: "unchanged", semanticChange: false });
    expect(getArchitecturePolicyProjection(full, { effectId: "ui-model-runtime-boundary" }).nodes.some(({ path }) => path === modelPath)).toBe(true);
    const withoutModel = mutableCopy(ref);
    withoutModel.nodes = withoutModel.nodes.filter(({ uiRole }) => uiRole !== "model");
    const change = comparePolicyEffects(full, resolveArchitecturePolicyModel({ references: [withoutModel] }));
    expect(change.changes.find(({ definitionId }) => definitionId === "ui-model-runtime-boundary"))
      .toMatchObject({ status: "changed", changed: expect.arrayContaining(["scope"]), semanticChange: true });
  });

  it("separates changed origins from changed architectural constraints", () => {
    const result = comparePolicyEffects(model(), model({ "ui-local-state": "components" }));
    const change = result.changes.find(({ definitionId }) => definitionId === "ui-local-state");
    expect(change).toMatchObject({ status: "unchanged", changed: [], semanticChange: false });
    expect(result.changes.find(({ definitionId }) => definitionId === "ui-hook-local-state"))
      .toMatchObject({ status: "origins-only", semanticChange: false });
  });

  it("tracks only the runtime engine origin actually consumed by local-state evaluation", () => {
    const previous = model({ "ui-state-engine": "zustand" }, { extensions: { "ui-state": true } });
    const current = model({ "ui-state-engine": "zustand" }, { extensions: { "ui-state": true },
      features: { orders: { decisions: { "ui-state-engine": "zustand" } } } });
    const changes = comparePolicyEffects(previous, current).changes;
    expect(changes.find(({ definitionId }) => definitionId === "ui-zustand-runtime-state"))
      .toMatchObject({ status: "origins-only", changed: ["origins"], semanticChange: false });
    expect(changes.find(({ definitionId }) => definitionId === "ui-hook-placement"))
      .toMatchObject({ status: "unchanged", changed: [], semanticChange: false });
  });

  it("keeps per-feature overrides and identities isolated and supports add/remove", () => {
    const architecture = { decisions: { "ui-local-state": "components" },
      features: { orders: { decisions: { "ui-local-state": "components-and-hooks" } } } };
    const references = ["orders", "billing"].map((featureName) => createReferenceArchitecture({ architecture, featureName }));
    const value = resolveArchitecturePolicyModel({ references });
    const effects = value.effects.filter(({ definitionId }) => definitionId === "ui-local-state");
    expect(effects.map(({ owner, parameters }) => [owner, parameters.mode])).toEqual([["billing", undefined], ["orders", undefined]]);
    expect(effects[0].parameters).toEqual(effects[1].parameters);
    expect(new Set(effects.map(({ instanceId }) => instanceId)).size).toBe(2);
    expect(effects.every(({ origins }) => origins.every(({ decision }) => decision?.id !== "ui-local-state"))).toBe(true);
    const hookEffects = value.effects.filter(({ definitionId }) => definitionId === "ui-hook-local-state");
    expect(hookEffects.find(({ owner }) => owner === "orders")!.applicability).toBe("out-of-scope");
    expect(hookEffects.find(({ owner }) => owner === "billing")!.applicability).toBe("applicable");
    const projection = getArchitecturePolicyProjection(value, { effectId: "ui-local-state", owner: "orders" });
    expect(projection.nodes.filter(({ path }) => path.includes("/billing/")).every(({ effects }) => effects.length === 0)).toBe(true);
    const added = comparePolicyEffects(resolveArchitecturePolicyModel(), value);
    expect(added.changes.every(({ status }) => status === "added")).toBe(true);
    expect(comparePolicyEffects(value, resolveArchitecturePolicyModel()).changes.every(({ status }) => status === "removed")).toBe(true);
  });

  it("preserves real preset and override origins without attributing backend choices to UI effects", () => {
    const architecture = { extensions: { "backend-integration": true }, features: {
      orders: { presets: { "backend-integration": { preset: "standard", version: 1 } },
        decisions: { "ui-local-state": "components-and-hooks" } },
      billing: { presets: { "backend-integration": { preset: "simple", version: 1 } } },
    } };
    const references = ["orders", "billing"].map((featureName) => createReferenceArchitecture({ architecture, featureName }));
    const previous = resolveArchitecturePolicyModel({ references });
    const explicit = mutableCopy(architecture);
    Object.assign(explicit.features.orders.decisions, { "api-contracts": "dto" });
    const nextReferences = ["orders", "billing"].map((featureName) => createReferenceArchitecture({ architecture: explicit, featureName }));
    const current = resolveArchitecturePolicyModel({ references: nextReferences });
    const apiDecision = (ref: Reference) => {
      const node = ref.nodes.find(({ path }) => path.endsWith("/infrastructure/api"));
      return getNodeInspection(node!, ref.decisionRecord, ref.policyBindings, ref.flows, ref.presetRecord)
        .decisions.find(({ id }) => id === "api-contracts");
    };
    expect(apiDecision(references[0])).toMatchObject({ value: "dto", source: "preset", owner: "orders" });
    expect(apiDecision(nextReferences[0])).toMatchObject({ value: "dto", source: "feature", owner: "orders" });
    expect(apiDecision(references[1])).toMatchObject({ value: "colocated", source: "preset", owner: "billing" });
    const localEffects = previous.effects.filter(({ definitionId }) => definitionId === "ui-hook-local-state");
    expect(localEffects.find(({ owner }) => owner === "orders")).toMatchObject({ parameters: { mode: "components-and-hooks" },
      origins: expect.arrayContaining([expect.objectContaining({ decision: expect.objectContaining({ id: "ui-local-state", source: "feature" }) })]) });
    expect(localEffects.find(({ owner }) => owner === "billing")!.parameters.mode).toBe("components");
    expect(localEffects.flatMap(({ origins }) => origins).some(({ decision }) => decision?.source === "preset")).toBe(false);
    expect(comparePolicyEffects(previous, current).changes.find(({ definitionId }) => definitionId === "ui-hook-local-state"))
      .toMatchObject({ status: "unchanged", semanticChange: false });
    expect(getArchitecturePolicyProjection(current, { effectId: "ui-local-state", owner: "orders" }).nodes
      .filter(({ path }) => path.includes("/billing/")).every(({ effects }) => effects.length === 0)).toBe(true);
  });

  it("uses resolved roles and paths after renaming a layer and client source root", () => {
    const before = model();
    const ref = createReferenceArchitecture({ featureName: "orders", paths: { source: "client/src", features: "client/src/modules" },
      architecture: { layers: { ui: "ui" } } });
    const after = resolveArchitecturePolicyModel({ references: [ref] });
    expect(local(after)!.instanceId).toBe(local(before)!.instanceId);
    expect(evaluation(inspect(after, "client/src/modules/orders/ui/components/View.tsx"))!.permission).toBe("conditional");
    expect(comparePolicyEffects(before, after).changes.find(({ definitionId }) => definitionId === "ui-local-state")!.changed).toContain("scope");
    const localStatePaths = getArchitecturePolicyProjection(after, { effectId: "ui-local-state", owner: "orders" }).nodes
      .filter(({ effects }) => effects.length).map(({ path }) => path);
    expect(localStatePaths).toContain("client/src/modules/orders/ui/components");
    expect(localStatePaths).not.toContain("client/src/app/layout");
  });

  it("retains component permissions and optional model file targets before filtering seed rows", () => {
    const ref = reference({ "ui-model": "directory", "ui-hooks": "directory", "ui-local-state": "components-and-hooks" });
    const modelDirectory = ref.nodes.find(({ owner, uiRole }) => owner === "orders" && uiRole === "model")!;
    const modelPath = `${modelDirectory.path}/normalize.model.ts`;
    ref.nodes.push({ ...modelDirectory, path: modelPath, kind: "file", nodeId: "test.ui-model-file" });
    const full = resolveArchitecturePolicyModel({ references: [ref] });
    const seedReference = mutableCopy(ref);
    seedReference.nodes = seedReference.nodes.filter(({ path }) => path !== modelPath).map((node) =>
      node.nodeId === "feature.ui-components" ? { ...node, required: true, presence: "required" } : node);
    const plan = getArchitectureSeedPlan(seedReference, { selection: { starters: true } });
    const filtered = resolveArchitecturePolicyModel({ references: [ref], nodes: plan.entries });
    const components = ref.nodes.find(({ owner, uiRole }) => owner === "orders" && uiRole === "components")!;
    const collapsed = resolveArchitecturePolicyModel({ references: [ref], nodes: [components] });
    const state = (value: Model) => getArchitecturePolicyProjection(value, { effectId: "ui-local-state" }).nodes
      .find(({ path }) => path === components.path)!.effects[0];
    expect(state(full).evaluation.permission).toBe("conditional");
    expect(state(filtered)).toEqual(state(full));
    expect(state(collapsed)).toEqual(state(full));
    expect(filtered.nodes.some(({ path }) => path === modelPath)).toBe(false);
    expect(getArchitecturePolicyProjection(filtered, { effectId: "ui-model-runtime-boundary" }).hiddenTargets)
      .toContainEqual({ instanceId: full.effects.find(({ definitionId }) => definitionId === "ui-model-runtime-boundary")!.instanceId, path: modelPath });
    expect(evaluation(inspect(filtered, modelPath), "ui-model-runtime-boundary")).toMatchObject({ permission: "conditional" });
    expect(evaluation(inspect(filtered, modelPath))).toBeUndefined();
  });

  it("does not grant an ordinary-hook allowance to a state binding child", () => {
    const value = model({ "ui-hooks": "directory", "ui-local-state": "components-and-hooks", "ui-state-engine": "react" },
      { extensions: { "ui-state": true } });
    const parent = getArchitecturePolicyInspection(value, { path: "src/features/orders/ui/hooks", kind: "directory" });
    expect(evaluation(parent)!.permission).toBe("mixed");
    expect(evaluation(inspect(value, "src/features/orders/ui/hooks/ui-state/use-draft.ts"))).toBeUndefined();
    expect(evaluation(inspect(value, "src/features/orders/ui/hooks/use-filter.ts"))!.permission).toBe("conditional");
    const previous = model({ "ui-hooks": "directory", "ui-local-state": "components-and-hooks" });
    expect(comparePolicyEffects(previous, value).changes.find(({ definitionId }) => definitionId === "ui-local-state"))
      .toMatchObject({ status: "changed", changed: expect.arrayContaining(["scope"]), semanticChange: true });
  });

  it.each([
    { engine: "react", expected: undefined },
    { engine: "zustand", expected: { permission: "conditional", conditions: [expect.objectContaining({ id: "zustand-runtime-retention" })] } },
    { engine: "custom", expected: undefined },
  ])("preserves $engine runtime conditions separately from component state", ({ engine, expected }) => {
    const value = model({ "ui-state-engine": engine }, { extensions: { "ui-state": true } });
    const runtime = value.boundaries.find(({ statePolicy }) => statePolicy?.responsibility === "runtime");
    const result = runtime
      ? evaluation(inspect(value, `${runtime.path}/Provider.tsx`), "ui-zustand-runtime-state")
      : undefined;
    expect(result === undefined ? undefined : { permission: result.permission, conditions: result.conditions }).toEqual(expected);
  });

  it("explains model purity using its actual ui-model cause and optional structure", () => {
    const value = model({ "ui-model": "directory" });
    const path = "src/features/orders/ui/model/view-model.ts";
    const explanation = explainArchitectureControl(value, { path, kind: "file", ruleId: "BOUNDARY-033" });
    const purityExplanation = explanation.effects.find(({ effect }) => effect.definitionId === "ui-model-runtime-boundary");
    expect(explanation).toMatchObject({ status: "available", execution: null });
    expect(purityExplanation!.effect).toMatchObject({ definitionId: "ui-model-runtime-boundary", parameters: { placement: "directory" } });
    expect(purityExplanation!.effect.origins.map(({ decision }) => decision!.id)).toEqual(expect.arrayContaining(["ui-model", "ui-model-mappers", "ui-model-formatters"]));
    expect(evaluation(inspect(value, path), "ui-model-runtime-boundary")).toMatchObject({ permission: "conditional" });
    expect(evaluation(inspect(value, path), "ui-model-input-purity")).toMatchObject({ permission: "conditional" });
    expect(evaluation(inspect(value, path), "ui-model-effect-purity")).toMatchObject({ permission: "conditional" });
    expect(value.boundaries.find(({ uiRole }) => uiRole === "model")).toMatchObject({ presence: "optional", kind: "directory" });
    expect(getArchitecturePolicyProjection(value, { policyId: "ui-ownership" }).effects.map(({ definitionId }) => definitionId))
      .toEqual(expect.arrayContaining(["ui-model-input-purity", "ui-model-effect-purity", "ui-model-runtime-boundary"]));
  });

  it("keeps disabled/excluded checker coverage and rule evidence separate from effect execution", () => {
    const value = model();
    const path = "src/features/orders/ui/components/View.tsx";
    const definition = lintMessageRegistry.architecture["STATE-011"];
    for (const status of ["disabled", "excepted", "passed", "unknown"]) {
      const executor = definition.executors[0];
      const coverage = getControlCoverage({ path, rules: ["STATE-011"], definitions: [definition],
        controls: { "STATE-011": { enabled: status !== "disabled" } }, exceptedRules: status === "excepted" ? ["STATE-011"] : [],
        ...(status === "passed" || status === "unknown" ? { execution: { apiVersion: "monoatlas.execution/v1", records: [
          { executor, ruleId: "STATE-011", status: "completed", scope: { kind: "paths", description: "Selected component", coverage: "observed", paths: status === "passed" ? [path] : [] } },
        ] } } : {}) });
      const explanation = explainArchitectureControl(value, { path, kind: "file", ruleId: "STATE-011", coverage });
      expect(explanation.coverage!.status).toBe(status);
      expect(explanation.effects[0]).toMatchObject({ execution: null, evaluation: { permission: "conditional" },
        coverage: [expect.objectContaining({ status })] });
    }
    const withoutEvidence = explainArchitectureControl(value, { path, kind: "file", ruleId: "STATE-011" });
    expect(withoutEvidence.coverage).toBeNull();
    expect(withoutEvidence.execution).toBeNull();
  });

  it("states missing profile, missing decisions, outside scope and unsupported projection explicitly", () => {
    expect(getArchitecturePolicyProjection(resolveArchitecturePolicyModel(), { effectId: "ui-local-state" })).toMatchObject({ status: "no-profile", effects: [] });
    const incomplete = mutableCopy(reference());
    incomplete.decisionRecord = incomplete.decisionRecord.filter(({ id }) => id !== "ui-local-state");
    const value = resolveArchitecturePolicyModel({ references: [incomplete] });
    expect(evaluation(inspect(value))!.permission).toBe("conditional");
    expect(inspect(value, "src/features/billing/ui/components/View.tsx")).toMatchObject({ status: "available" });
    expect(inspect(value, "src/features/billing/ui/components/View.tsx").effects.map(({ effect }) => effect.checks[0].rule))
      .toEqual(expect.arrayContaining(["STYLE-004", "STYLE-006"]));
    expect(inspect(value, "src/features/orders/misc/api")).toMatchObject({ status: "unrecognized", effects: [] });
    expect(inspect(value, "src/features/orders/domain/Value.ts").effects.map(({ effect }) => effect.checks[0].rule))
      .toEqual(expect.arrayContaining(["STYLE-004", "STYLE-006"]));
    expect(getArchitecturePolicyProjection(value, { effectId: "unmapped" })).toMatchObject({ status: "unsupported", effects: [] });
    expect(getRuleArchitectureMetadata("BOUNDARY-001").projection.support).toBe("unsupported");
    expect(getRuleArchitectureMetadata("BOUNDARY-033").effects[0].inputs.find(({ source }) => source === "decision")!.decision).not.toHaveProperty("value");
  });

  it("reports an unevaluated mapped effect as unsupported without turning it into a prohibition", () => {
    const catalog = mutableCopy(architectureDecisionCatalog);
    catalog.policyEffects.definitions.push({ ...mutableCopy(catalog.policyEffects.definitions[0]), id: "future-ui-effect" });
    const value = resolvePolicyModel(catalog, { references: [reference()] });
    const projection = getArchitecturePolicyProjection(value, { effectId: "future-ui-effect" });
    expect(projection).toMatchObject({ status: "unsupported", effects: [{ projection: { support: "unsupported" } }] });
    expect(projection.nodes.flatMap(({ effects }) => effects).map(({ evaluation }) => evaluation.permission))
      .not.toContain("forbidden");
  });

  it("serializes every public read and ignores visible-row and source ordering in comparisons", () => {
    const value = model();
    const changed = mutableCopy(value);
    changed.effects.reverse();
    changed.effects.forEach((effect) => { effect.locations.reverse(); effect.origins.reverse(); });
    changed.nodes = [];
    expect(comparePolicyEffects(value, changed).status).toBe("unchanged");
    const state = model({ "ui-state-engine": "zustand" }, { extensions: { "ui-state": true } });
    const reordered = mutableCopy(state);
    reordered.effects.reverse();
    reordered.effects.forEach((effect) => effect.locations.sort((a, b) => {
      const runtimeFirst = (location: typeof a) => location.conditions.some(({ id }) => id === "owned-zustand-store-retention") ? 0 : 1;
      return runtimeFirst(a) - runtimeFirst(b) || b.path.localeCompare(a.path);
    }));
    expect(getArchitecturePolicyProjection(reordered, { effectId: "ui-local-state" }))
      .toMatchObject({ nodes: getArchitecturePolicyProjection(state, { effectId: "ui-local-state" }).nodes });
    for (const result of [value, getArchitecturePolicyProjection(value, { effectId: "ui-local-state" }), inspect(value),
      explainArchitectureControl(value, { path: "src/features/orders/ui/components/View.tsx", ruleId: "STATE-013" }),
      comparePolicyEffects(value, changed)]) {
      expect(Reflect.get(result, "then")).toBeUndefined();
      expect(JSON.parse(JSON.stringify(result))).toEqual(result);
    }
  });

  it("rejects malformed paths, conflicting owners and invalid selections", () => {
    const value = model();
    expect(() => void Reflect.apply(getArchitecturePolicyProjection, undefined, [value])).toThrow(/Select one/);
    expect(() => void Reflect.apply(getArchitecturePolicyProjection, undefined, [value, { effectId: "ui-local-state", policyId: "ui-ownership" }])).toThrow(/Select one/);
    for (const path of ["/etc/passwd", "../ui", "src//ui", "C:/source"]) expect(() => inspect(value, path)).toThrow(/normalized path/);
    expect(() => resolveArchitecturePolicyModel({ references: [reference(), reference({ "ui-local-state": "components-and-hooks" })] })).toThrow(/collision/);
  });

  it("imports and evaluates the public browser APIs while Node, ESLint and providers are blocked", () => {
    const child = spawnSync(process.execPath, ["--conditions=browser", "--input-type=module", "-e", `
      import { registerHooks } from 'node:module';
      registerHooks({ resolve(specifier, context, next) {
        if (/^(node:|eslint|typescript|knip|ajv)/.test(specifier)) throw new Error('Forbidden browser dependency: ' + specifier);
        return next(specifier, context);
      } });
      const api = await import('@monoatlas/analyzer/architecture');
      const value = api.resolveArchitecturePolicyModel({references:[api.createReferenceArchitecture({featureName:'orders'})]});
      const projection = api.getArchitecturePolicyProjection(value,{effectId:'ui-local-state'});
      const inspection = api.getArchitecturePolicyInspection(value,{path:'src/features/orders/ui/components/View.tsx',kind:'file'});
      console.log(JSON.stringify({status:projection.status,permission:inspection.effects[0].evaluation.permission,
        comparison:api.comparePolicyEffects(value,value).status}));
    `], { encoding: "utf8", timeout: 10_000 });
    expect(child.error).toBeUndefined();
    expect(child.status, child.stderr).toBe(0);
    expect(JSON.parse(child.stdout)).toMatchObject({ status: "ready", comparison: "unchanged" });
  });
});
