/*
 * @scenario-id monoatlas-analyzer-architecture-policy-effects
 * @targets package:analyzer
 * @scenario exposes operational support and catalog option requirements without selecting candidate values
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: exposes operational support and catalog option requirements without selecting candidate values
 */

import { spawnSync } from "node:child_process";

import { describe, expect, it } from "vitest";

import { combinePolicyEffectConstraints } from "#src/features/architecture/domain/policy-effect-overlap.js";
import {
  architectureDecisionCatalog, createReferenceArchitecture,
  getPolicyEffectMetadata, getRuleArchitectureMetadata, validateArchitectureCatalog,
  validatePolicyEffectDefinitions, validatePolicyEffectInstances, validatePolicyEffectRegistry,
} from "@monoatlas/analyzer/architecture";
import { inspectRule, lintMessageRegistry, validateRuleConfiguration } from "@monoatlas/analyzer/registry";

type Mutable<T> = { -readonly [P in keyof T]: Mutable<T[P]> };
interface CatalogFixture {
  modules: Record<string, { scope: string }>;
  policyEffects: { definitions: {
    scope: string; policy: string; parameters: Record<string, { id: string; options?: string[] }>;
    checks: { rule: string }[]; targets: Record<string, string[]>; when: object[]; combination?: string;
  }[] };
}
const copy = () => structuredClone(architectureDecisionCatalog) as typeof architectureDecisionCatalog & CatalogFixture;
const effect = (metadata: ReturnType<typeof getPolicyEffectMetadata>, owner = "orders", id = "ui-local-state") =>
  metadata.effects.find((entry) => entry.owner === owner && entry.definitionId === id)!;
const reference = (mode = "components", featureName = "orders") => createReferenceArchitecture({
  architecture: { decisions: { "ui-local-state": mode } }, featureName,
});

describe("M1 policy effect metadata contract", () => {
  it("exposes operational support and catalog option requirements without selecting candidate values", () => {
    const metadata = getRuleArchitectureMetadata("STATE-011");
    expect(metadata.apiVersion).toBe("monoatlas.rule-architecture-metadata/v3");
    expect(metadata.projection.support).toBe("spatial");
    expect(metadata.effects.every(({ projection }) => projection.support === "spatial" && !projection.reason.includes("scheduled"))).toBe(true);
    const local = metadata.effects[0];
    const hooks = local.inputs.find((input) => "id" in input && input.id === "ui-hooks")!.decision;
    expect(hooks!.options.find(({ value }) => value === "directory")!.requiresNodes)
      .toEqual(architectureDecisionCatalog.decisions["ui-hooks"].options.directory.requiresNodes);
    const state = local.inputs.find(({ source }) => source === "state-contract");
    const ui = state!.contracts!.find(({ module }) => module === "ui-state")!.decisions;
    const react = ui.engineDecision.options.find(({ value }) => value === "react");
    expect(react).toMatchObject({
      requiresDecisions: { "ui-state-binding": ["hooks"], "ui-state-access": ["actions"] },
      requiresNodes: architectureDecisionCatalog.decisions["ui-state-engine"].options.react.requiresNodes,
    });
    expect(ui.engineDecision.requires).toBe("ui-state");
    expect(ui.bindingDecision.id).toBe("ui-state-binding");
    expect(ui.accessDecision.id).toBe("ui-state-access");
    const inputDecisions = local.inputs.flatMap((input) => [
      ...(input.decision ? [input.decision] : []),
      ...(input.contracts ?? []).flatMap((contract) => Object.values(contract.decisions)),
    ]);
    expect(inputDecisions.flatMap((decision) => [
      ...(Object.hasOwn(decision, "value") ? ["value"] : []),
      ...(Object.hasOwn(decision, "active") ? ["active"] : []),
    ])).toEqual([]);
    expect(JSON.parse(JSON.stringify(metadata))).toEqual(metadata);
    (react!.requiresDecisions!["ui-state-binding"] as string[]).push("direct");
    const freshReact = getRuleArchitectureMetadata("STATE-011").effects[0].inputs.find(({ source }) => source === "state-contract")!
      .contracts!.find(({ module }) => module === "ui-state")!.decisions.engineDecision.options.find(({ value }) => value === "react");
    expect(freshReact!.requiresDecisions!["ui-state-binding"]).toEqual(["hooks"]);
    expect(getRuleArchitectureMetadata("BOUNDARY-001").projection).toMatchObject({ support: "unsupported", reason: expect.any(String) });
    expect(effect(getPolicyEffectMetadata([reference()])).projection.support).toBe("metadata-only");
  });

  it("joins many decisions to one effect and one rule to several effects without copying option schemas", () => {
    expect(validatePolicyEffectRegistry()).toBe(architectureDecisionCatalog.policyEffects);
    const metadata = getRuleArchitectureMetadata("STATE-011");
    const local = metadata.effects[0];
    expect(local.kind).toBe("mechanism-use");
    expect(local.inputs.flatMap((input) => input.source === "decision" ? [input.id] : []))
      .toEqual(["ui-hooks", "ui-model"]);
    expect(local.inputs.some(({ parameter }) => parameter === "mode")).toBe(false);
    expect(getRuleArchitectureMetadata("STRUCTURE-004").effects.map(({ id }) => id))
      .toEqual(["ui-hook-structure", "ui-model-structure"]);
    expect(local.inputs.find(({ source }) => source === "state-contract")!.contracts)
      .toEqual(expect.arrayContaining([expect.objectContaining({ module: "ui-state", decisions: expect.objectContaining({
        engineDecision: expect.objectContaining({ id: "ui-state-engine" }),
      }) })]));
    expect(local.inputs.find(({ source }) => source === "state-contract")!.contracts)
      .toEqual(expect.arrayContaining([expect.objectContaining({ module: "global-state", scope: "repository" })]));
    expect(inspectRule(lintMessageRegistry, "STATE-011").configuration.options.supported).toBe(false);
    expect(inspectRule(lintMessageRegistry, "STATE-011").configuration.architecture.effects).toEqual(["ui-local-state"]);
    const control = inspectRule(lintMessageRegistry, "STATE-011").configuration.schema.oneOf.find(({ type }) => type === "object");
    if (!control || !("properties" in control)) throw new Error("Missing object schema for STATE-011");
    expect(control.properties.options.additionalProperties).toBe(false);
    expect(control.properties.options.properties).toEqual({});
    expect(() => validateRuleConfiguration(lintMessageRegistry, {
      "STATE-011": { options: { "ui-local-state": "components-and-hooks" } },
    })).toThrow(/additional properties/);
  });

  it("keeps STATE-011 independent of the feature hook-state choice", () => {
    const architecture = {
      decisions: { "ui-local-state": "components-and-hooks" },
      features: { orders: { decisions: { "ui-local-state": "components" } } },
    };
    const orders = createReferenceArchitecture({ architecture, featureName: "orders" });
    const billing = createReferenceArchitecture({ architecture, featureName: "billing" });
    const result = getPolicyEffectMetadata([orders, billing]);
    expect(effect(result).parameters).not.toHaveProperty("mode");
    expect(effect(result, "billing").parameters).not.toHaveProperty("mode");
    expect(effect(result).instanceId).not.toBe(effect(result, "billing").instanceId);
    expect(effect(result).origins).toEqual(expect.arrayContaining([
      expect.objectContaining({ parameter: "hooks", purpose: "target", decision: expect.objectContaining({ source: "blueprint" }) }),
    ]));
    expect(effect(result).origins.some(({ decision }) => decision?.id === "ui-local-state")).toBe(false);
    expect(effect(result, "billing").origins.some(({ decision }) => decision?.id === "ui-local-state")).toBe(false);
    expect(effect(getPolicyEffectMetadata([reference()])).parameters)
      .toEqual(effect(getPolicyEffectMetadata([reference("components-and-hooks")])).parameters);
    expect(getPolicyEffectMetadata([billing, orders])).toEqual(result);
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
    expect(effect(result).execution).toBeNull();
    expect(effect(result).projection.support).toBe("metadata-only");
    expect(effect(result).unresolvedInputs).toEqual(expect.arrayContaining([
      expect.objectContaining({ source: "role", status: "context-required" }),
      expect.objectContaining({ source: "state-contract", status: "context-required" }),
    ]));
  });

  it("changes atomic state applications only when their own activation conditions change", () => {
    const state = (access: string, selectors = "colocated", localState = "components-and-hooks", strategy = "selected") => createReferenceArchitecture({
      featureName: "orders",
      architecture: { extensions: { "client-state": true, "ui-state": true }, decisions: {
        "state-engine": "zustand", "state-access": access, "state-selectors": selectors, "state-subscriptions": strategy,
        "state-binding": "hooks", "ui-state-engine": "zustand", "ui-state-selectors": selectors,
        "ui-state-binding": "hooks", "ui-state-subscriptions": strategy, "ui-local-state": localState,
      } },
    });
    const applications = (reference: ReturnType<typeof createReferenceArchitecture>) => Object.fromEntries(getPolicyEffectMetadata([reference]).effects
      .map(({ definitionId, applicability }) => [definitionId, applicability]));

    const actions = applications(state("actions"));
    const direct = applications(state("direct"));
    expect(actions["client-state-writes"]).toBe("applicable");
    expect(direct["client-state-writes"]).toBe("out-of-scope");
    expect(actions["client-state-binding"]).toBe(direct["client-state-binding"]);

    const colocated = applications(state("actions", "colocated"));
    const separated = applications(state("actions", "directory"));
    expect(colocated["client-state-selectors"]).toBe("out-of-scope");
    expect(separated["client-state-selectors"]).toBe("applicable");
    expect(colocated["client-state-selector-binding"]).toBe("out-of-scope");
    expect(separated["client-state-selector-binding"]).toBe("applicable");

    const hooks = applications(state("actions", "colocated", "components-and-hooks"));
    const components = applications(state("actions", "colocated", "components"));
    expect(hooks["ui-local-state"]).toBe(components["ui-local-state"]);
    expect(hooks["ui-local-state"]).toBe("applicable");
    expect(components["ui-local-state"]).toBe("applicable");
    expect(hooks["ui-hook-local-state"]).toBe("out-of-scope");
    expect(components["ui-hook-local-state"]).toBe("applicable");

    for (const selectors of ["colocated", "directory"]) {
      const selected = applications(state("actions", selectors, undefined, "selected"));
      const atomic = applications(state("actions", selectors, undefined, "atomic"));
      for (const prefix of ["client-state", "ui-state"]) {
        expect(selected[`${prefix}-subscriptions`]).toBe("applicable");
        expect(atomic[`${prefix}-subscriptions`]).toBe("applicable");
        expect(selected[`${prefix}-atomic-subscriptions`]).toBe("out-of-scope");
        expect(atomic[`${prefix}-atomic-subscriptions`]).toBe("applicable");
      }
    }
  });

  it("states missing support and missing profile explicitly, without permission or passed evidence", () => {
    expect(getPolicyEffectMetadata()).toEqual({ apiVersion: "monoatlas.policy-effect-metadata/v1", status: "no-profile", effects: [] });
    expect(getRuleArchitectureMetadata("BOUNDARY-001")).toMatchObject({ status: "unmapped", effects: [], reason: expect.any(String) });
    const incomplete = structuredClone(reference()) as Mutable<ReturnType<typeof reference>>;
    incomplete.decisionRecord = incomplete.decisionRecord.filter(({ id }) => id !== "ui-local-state");
    expect(effect(getPolicyEffectMetadata([incomplete])).applicability).toBe("applicable");
    const inactive = structuredClone(reference()) as Mutable<ReturnType<typeof reference>>;
    inactive.decisionRecord.find(({ id }) => id === "ui-local-state")!.active = false;
    expect(effect(getPolicyEffectMetadata([inactive])).applicability).toBe("applicable");
    expect(() => getRuleArchitectureMetadata("ARCH-999")).toThrow(/Unknown rule/);
  });

  it.each([
    ["unknown decision", (c: CatalogFixture) => { c.policyEffects.definitions[0].parameters.placement.id = "unknown"; }, /unknown decision/],
    ["unknown rule", (c: CatalogFixture) => { c.policyEffects.definitions[0].checks[0].rule = "ARCH-999"; }, /unknown rule/],
    ["unknown policy", (c: CatalogFixture) => { c.policyEffects.definitions[0].policy = "unknown"; }, /unknown policy/],
    ["incompatible scope", (c: CatalogFixture) => { c.policyEffects.definitions[0].scope = "repository"; }, /scope/],
    ["unknown scope on both owners", (c: CatalogFixture) => { c.modules.ui.scope = "bogus"; c.policyEffects.definitions[0].scope = "bogus"; }, /scope/],
    ["unknown role", (c: CatalogFixture) => { c.policyEffects.definitions[0].targets.uiRole = ["store"]; }, /unknown reference/],
    ["target outside area", (c: CatalogFixture) => { c.policyEffects.definitions[0].targets.role = ["domain"]; }, /outside/],
    ["invalid decision value", (c: CatalogFixture) => { c.policyEffects.definitions[0].when = [{ decision: "ui-hooks", values: ["invalid"] }]; }, /unknown reference/],
    ["unbound condition", (c: CatalogFixture) => { c.policyEffects.definitions[0].when = [{ decision: "state-engine", values: ["custom"] }]; }, /bound decision/],
    ["contradictory conditions", (c: CatalogFixture) => { c.policyEffects.definitions[0].when = [
      { decision: "ui-hooks", values: ["directory"] }, { decision: "ui-hooks", values: ["directory"] },
    ]; }, /conflicting conditions/],
    ["identity collision", (c: CatalogFixture) => { c.policyEffects.definitions.push(structuredClone(c.policyEffects.definitions[0])); }, /identity collision/],
    ["overlap without resolution", (c: CatalogFixture) => { delete c.policyEffects.definitions[0].combination; }, /overlapping constraints/],
    ["last-write-wins conflict", (c: CatalogFixture) => { c.policyEffects.definitions[0].combination = "last-wins"; }, /overlapping constraints/],
    ["duplicated option schema", (c: CatalogFixture) => { c.policyEffects.definitions[0].parameters.placement.options = ["directory"]; }, /unknown field/],
  ])("rejects %s", (_label, mutate, expected) => {
    const invalid = copy();
    mutate(invalid);
    const rules = Object.values(lintMessageRegistry).flatMap((messages) => Object.values(messages)).map(({ code }) => code);
    expect(() => validatePolicyEffectDefinitions(invalid, { ruleIds: rules })).toThrow(expected);
    expect(() => validateArchitectureCatalog(invalid, { ruleIds: rules })).toThrow(expected);
  });

  it("validates reciprocal registry references without importing registry into architecture domain", () => {
    const registry = structuredClone(lintMessageRegistry) as Mutable<typeof lintMessageRegistry>;
    registry.architecture["STATE-011"].configuration.architecture.effects = ["unknown"];
    expect(() => validatePolicyEffectRegistry(architectureDecisionCatalog, registry)).toThrow(/unknown effect/);
    registry.architecture["STATE-011"].configuration.architecture.effects = ["ui-model-runtime-boundary"];
    expect(() => validatePolicyEffectRegistry(architectureDecisionCatalog, registry)).toThrow(/does not reference rule/);
    registry.architecture["STATE-011"].configuration.architecture = { status: "unmapped", effects: [], reason: "Not integrated" };
    expect(() => validatePolicyEffectRegistry(architectureDecisionCatalog, registry)).toThrow(/does not declare effect/);
  });

  it("rejects instance value/scope tampering and collisions with conflicting parameters", () => {
    const first = effect(getPolicyEffectMetadata([reference()]));
    const second = effect(getPolicyEffectMetadata([reference("components-and-hooks")]));
    expect(() => validatePolicyEffectInstances(architectureDecisionCatalog, [first, second])).toThrow(/identity collision/);
    expect(() => validatePolicyEffectInstances(architectureDecisionCatalog, [{ ...first, parameters: { ...first.parameters, mode: "anything" } }])).toThrow(/unknown field "mode"/);
    expect(() => validatePolicyEffectInstances(architectureDecisionCatalog, [{ ...first, scope: "repository" }])).toThrow(/scope/);
    expect(() => validatePolicyEffectInstances(architectureDecisionCatalog, [{ ...first, definitionId: "unknown" }])).toThrow(/unknown effect/);
    expect(() => getPolicyEffectMetadata([reference(), reference("components-and-hooks")])).toThrow(/identity collision/);
    expect(() => validatePolicyEffectInstances(architectureDecisionCatalog, [Object.assign({ ...first }, { execution: { status: "passed" } })])).toThrow(/execution evidence/);
    expect(() => validatePolicyEffectInstances(architectureDecisionCatalog, [{ ...first, origins: [] }])).toThrow(/provenance/);
    const wrongOrigin = structuredClone(first);
    Object.assign(wrongOrigin.origins[0].decision!, { module: "domain" });
    expect(() => validatePolicyEffectInstances(architectureDecisionCatalog, [wrongOrigin])).toThrow(/provenance/);
    const wrongContext = structuredClone(first);
    Object.assign(wrongContext.unresolvedInputs[0], { purposes: ["parameterization"] });
    expect(() => validatePolicyEffectInstances(architectureDecisionCatalog, [wrongContext])).toThrow(/context dependency/);
    expect(() => validatePolicyEffectInstances(architectureDecisionCatalog, [{ ...first, projection: { support: "metadata-only", reason: "Changed" } }])).toThrow(/projection/);
    expect(() => validatePolicyEffectInstances(architectureDecisionCatalog, [{ ...first, targets: { role: ["domain"] } }])).toThrow(/scope/);
    expect(() => validatePolicyEffectInstances(architectureDecisionCatalog, [Object.assign({ ...first }, { checks: [{ rule: "ARCH-999" }] })])).toThrow(/checks/);
  });

  it("rejects unresolved conflicts and conjoins overlapping permission/denial independently of order", () => {
    const local = effect(getPolicyEffectMetadata([reference()]));
    const model = effect(getPolicyEffectMetadata([reference()]), "orders", "ui-model-runtime-boundary");
    type Constraint = Parameters<typeof combinePolicyEffectConstraints>[0][number];
    const conflicting: Constraint[] = [
      { instanceId: local.instanceId, combination: local.combination, permission: "allowed" },
      { instanceId: model.instanceId, combination: model.combination, permission: "forbidden" },
    ];
    expect(() => void Reflect.apply(combinePolicyEffectConstraints, undefined, [[{ ...conflicting[0], combination: undefined }, conflicting[1]]]))
      .toThrow(/conflict resolution/);
    const resolved = combinePolicyEffectConstraints(conflicting);
    expect(resolved.permission).toBe("forbidden");
    expect(resolved.constraints).toHaveLength(2);
    expect(combinePolicyEffectConstraints([...conflicting].reverse())).toEqual(resolved);
    const withState = (permission: Constraint["permission"]) => [conflicting[0], { ...conflicting[1], permission }];
    expect(combinePolicyEffectConstraints(withState("conditional")).permission).toBe("conditional");
    expect(combinePolicyEffectConstraints(withState("mixed")).permission).toBe("mixed");
    expect(combinePolicyEffectConstraints(withState("out-of-scope")).permission).toBe("allowed");
    expect(combinePolicyEffectConstraints(withState("unknown")).permission).toBe("unknown");
    expect(combinePolicyEffectConstraints(withState("unsupported")).permission).toBe("unknown");
    expect(combinePolicyEffectConstraints([]).permission).toBe("unknown");
  });

  it("imports pilot metadata under browser conditions without tool adapters or Node dependencies", () => {
    const child = spawnSync(process.execPath, ["--conditions=browser", "--input-type=module", "-e", `
      import { registerHooks } from "node:module";
      registerHooks({ resolve(specifier, context, next) {
        if (/^(node:|eslint|typescript|knip|ajv)/.test(specifier)) throw new Error("Forbidden browser dependency: " + specifier);
        return next(specifier, context);
      } });
      const api = await import("@monoatlas/analyzer/architecture");
      const { lintMessageRegistry } = await import("@monoatlas/analyzer/registry");
      const data = api.getPolicyEffectMetadata([api.createReferenceArchitecture({ featureName: "orders" })]);
      console.log(JSON.stringify({ data, rule: lintMessageRegistry.architecture["STATE-011"].configuration.architecture }));
    `], { encoding: "utf8", timeout: 10_000 });
    expect(child.error).toBeUndefined();
    expect(child.status, child.stderr).toBe(0);
    expect(JSON.parse(child.stdout)).toMatchObject({ data: { status: "metadata-only" }, rule: { effects: ["ui-local-state"] } });
  });
});
