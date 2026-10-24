import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  architectureDecisionCatalog as catalog, createReferenceArchitecture,
  getPolicyEffectMetadata, getRuleArchitectureMetadata, validateArchitectureCatalog,
  validatePolicyEffectDefinitions, validatePolicyEffectInstances, validatePolicyEffectRegistry,
} from "@repoatlas/analyzer/architecture";
import { inspectRule, lintMessageRegistry, validateRuleConfiguration } from "@repoatlas/analyzer/registry";
import { combinePolicyEffectConstraints } from "@/domain/architecture/policy-effect-overlap.js";

const copy = () => structuredClone(catalog);
const effect = (metadata, owner = "orders", id = "ui-local-state") =>
  metadata.effects.find((entry) => entry.owner === owner && entry.definitionId === id);
const reference = (mode = "components", featureName = "orders") => createReferenceArchitecture({
  architecture: { decisions: { "ui-local-state": mode } }, featureName,
});

describe("M1 policy effect metadata contract", () => {
  it("exposes operational support and catalog option requirements without selecting candidate values", () => {
    const metadata = getRuleArchitectureMetadata("ARCH-032");
    expect(metadata.apiVersion).toBe("repoatlas.rule-architecture-metadata/v3");
    expect(metadata.projection.support).toBe("spatial");
    expect(metadata.effects.every(({ projection }) => projection.support === "spatial" && !projection.reason.includes("scheduled"))).toBe(true);
    const local = metadata.effects[0];
    const hooks = local.inputs.find(({ id }) => id === "ui-hooks").decision;
    expect(hooks.options.find(({ value }) => value === "directory").requiresNodes)
      .toEqual(catalog.decisions["ui-hooks"].options.directory.requiresNodes);
    const state = local.inputs.find(({ source }) => source === "state-contract");
    const ui = state.contracts.find(({ module }) => module === "ui-state").decisions;
    const react = ui.engineDecision.options.find(({ value }) => value === "react");
    expect(react).toMatchObject({
      requiresDecisions: { "ui-state-binding": ["hooks"], "ui-state-access": ["actions"] },
      requiresNodes: catalog.decisions["ui-state-engine"].options.react.requiresNodes,
    });
    expect(ui.engineDecision.requires).toBe("ui-state");
    expect(ui.bindingDecision.id).toBe("ui-state-binding");
    expect(ui.accessDecision.id).toBe("ui-state-access");
    for (const input of local.inputs) {
      if (input.decision) expect(input.decision).not.toHaveProperty("value");
      for (const contract of input.contracts ?? []) for (const decision of Object.values(contract.decisions)) {
        expect(decision).not.toHaveProperty("value");
        expect(decision).not.toHaveProperty("active");
      }
    }
    expect(JSON.parse(JSON.stringify(metadata))).toEqual(metadata);
    react.requiresDecisions["ui-state-binding"].push("direct");
    const freshReact = getRuleArchitectureMetadata("ARCH-032").effects[0].inputs.find(({ source }) => source === "state-contract")
      .contracts.find(({ module }) => module === "ui-state").decisions.engineDecision.options.find(({ value }) => value === "react");
    expect(freshReact.requiresDecisions["ui-state-binding"]).toEqual(["hooks"]);
    expect(getRuleArchitectureMetadata("ARCH-028").projection).toMatchObject({ support: "unsupported", reason: expect.any(String) });
    expect(effect(getPolicyEffectMetadata([reference()])).projection.support).toBe("metadata-only");
  });

  it("joins many decisions to one effect and one rule to several effects without copying option schemas", () => {
    expect(validatePolicyEffectRegistry()).toBe(catalog.policyEffects);
    const metadata = getRuleArchitectureMetadata("ARCH-032");
    const local = metadata.effects[0];
    expect(local.kind).toBe("mechanism-use");
    expect(local.inputs.filter(({ source }) => source === "decision").map(({ id }) => id))
      .toEqual(["ui-local-state", "ui-hooks", "ui-model"]);
    const mode = local.inputs.find(({ parameter }) => parameter === "mode");
    expect(mode.decision).toMatchObject({ id: "ui-local-state", scope: "feature", module: "ui" });
    expect(mode.decision.options.map(({ value }) => value)).toEqual(["components", "components-and-hooks"]);
    expect(mode.decision).not.toHaveProperty("value");
    expect(getRuleArchitectureMetadata("STRUCTURE-002").effects.map(({ id }) => id))
      .toEqual(["ui-hook-structure", "ui-model-structure"]);
    expect(local.inputs.find(({ source }) => source === "state-contract").contracts)
      .toEqual(expect.arrayContaining([expect.objectContaining({ module: "ui-state", decisions: expect.objectContaining({
        engineDecision: expect.objectContaining({ id: "ui-state-engine" }),
      }) })]));
    expect(local.inputs.find(({ source }) => source === "state-contract").contracts)
      .toEqual(expect.arrayContaining([expect.objectContaining({ module: "global-state", scope: "repository" })]));
    expect(inspectRule(lintMessageRegistry, "ARCH-032").configuration.options.supported).toBe(false);
    expect(inspectRule(lintMessageRegistry, "ARCH-032").configuration.architecture.effects).toEqual(["ui-local-state"]);
    const control = inspectRule(lintMessageRegistry, "ARCH-032").configuration.schema.oneOf.find(({ type }) => type === "object");
    expect(control.properties.options.additionalProperties).toBe(false);
    expect(control.properties.options.properties).toEqual({});
    expect(() => validateRuleConfiguration(lintMessageRegistry, {
      "ARCH-032": { options: { "ui-local-state": "components-and-hooks" } },
    })).toThrow(/additional properties/);
  });

  it("keeps feature parameters, actual origins and stable identities separate", () => {
    const architecture = {
      decisions: { "ui-local-state": "components-and-hooks" },
      features: { orders: { decisions: { "ui-local-state": "components" } } },
    };
    const orders = createReferenceArchitecture({ architecture, featureName: "orders" });
    const billing = createReferenceArchitecture({ architecture, featureName: "billing" });
    const result = getPolicyEffectMetadata([orders, billing]);
    expect(effect(result).parameters.mode).toBe("components");
    expect(effect(result, "billing").parameters.mode).toBe("components-and-hooks");
    expect(effect(result).instanceId).not.toBe(effect(result, "billing").instanceId);
    expect(effect(result).origins).toEqual(expect.arrayContaining([
      expect.objectContaining({ parameter: "mode", purpose: "establishment", decision: expect.objectContaining({ source: "feature", owner: "orders" }) }),
      expect.objectContaining({ parameter: "mode", purpose: "parameterization", decision: expect.objectContaining({ source: "feature" }) }),
      expect.objectContaining({ parameter: "hooks", purpose: "target", decision: expect.objectContaining({ source: "blueprint" }) }),
    ]));
    expect(effect(result, "billing").origins.find(({ parameter }) => parameter === "mode").decision.source).toBe("configuration");
    expect(effect(getPolicyEffectMetadata([reference()])).instanceId)
      .toBe(effect(getPolicyEffectMetadata([reference("components-and-hooks")])).instanceId);
    expect(getPolicyEffectMetadata([billing, orders])).toEqual(result);
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
    expect(effect(result).execution).toBeNull();
    expect(effect(result).projection.support).toBe("metadata-only");
    expect(effect(result).unresolvedInputs).toEqual(expect.arrayContaining([
      expect.objectContaining({ source: "role", status: "context-required" }),
      expect.objectContaining({ source: "state-contract", status: "context-required" }),
    ]));
  });

  it("states missing support and missing profile explicitly, without permission or passed evidence", () => {
    expect(getPolicyEffectMetadata()).toEqual({ apiVersion: "repoatlas.policy-effect-metadata/v1", status: "no-profile", effects: [] });
    expect(getRuleArchitectureMetadata("ARCH-028")).toMatchObject({ status: "unmapped", effects: [], reason: expect.any(String) });
    const incomplete = structuredClone(reference());
    incomplete.decisionRecord = incomplete.decisionRecord.filter(({ id }) => id !== "ui-local-state");
    expect(effect(getPolicyEffectMetadata([incomplete]))).toMatchObject({ applicability: "unknown", parameters: { mode: null }, execution: null });
    const inactive = structuredClone(reference());
    inactive.decisionRecord.find(({ id }) => id === "ui-local-state").active = false;
    expect(effect(getPolicyEffectMetadata([inactive])).applicability).toBe("out-of-scope");
    expect(() => getRuleArchitectureMetadata("ARCH-999")).toThrow(/Unknown rule/);
  });

  it.each([
    ["unknown decision", (c) => { c.policyEffects.definitions[0].parameters.placement.id = "unknown"; }, /unknown decision/],
    ["unknown rule", (c) => { c.policyEffects.definitions[0].checks[0].rule = "ARCH-999"; }, /unknown rule/],
    ["unknown policy", (c) => { c.policyEffects.definitions[0].policy = "unknown"; }, /unknown policy/],
    ["incompatible scope", (c) => { c.policyEffects.definitions[0].scope = "repository"; }, /scope/],
    ["unknown scope on both owners", (c) => { c.modules.ui.scope = "bogus"; c.policyEffects.definitions[0].scope = "bogus"; }, /scope/],
    ["unknown role", (c) => { c.policyEffects.definitions[0].targets.uiRole = ["store"]; }, /unknown reference/],
    ["target outside area", (c) => { c.policyEffects.definitions[0].targets.role = ["domain"]; }, /outside/],
    ["invalid decision value", (c) => { c.policyEffects.definitions[0].when = [{ decision: "ui-hooks", values: ["invalid"] }]; }, /unknown reference/],
    ["unbound condition", (c) => { c.policyEffects.definitions[0].when = [{ decision: "state-engine", values: ["custom"] }]; }, /bound decision/],
    ["contradictory conditions", (c) => { c.policyEffects.definitions[0].when = [
      { decision: "ui-hooks", values: ["colocated"] }, { decision: "ui-hooks", values: ["directory"] },
    ]; }, /conflicting conditions/],
    ["identity collision", (c) => { c.policyEffects.definitions.push(structuredClone(c.policyEffects.definitions[0])); }, /identity collision/],
    ["overlap without resolution", (c) => { delete c.policyEffects.definitions[0].combination; }, /overlapping constraints/],
    ["last-write-wins conflict", (c) => { c.policyEffects.definitions[0].combination = "last-wins"; }, /overlapping constraints/],
    ["duplicated option schema", (c) => { c.policyEffects.definitions[0].parameters.placement.options = ["directory"]; }, /unknown field/],
  ])("rejects %s", (_label, mutate, expected) => {
    const invalid = copy();
    mutate(invalid);
    const rules = Object.values(lintMessageRegistry).flatMap(Object.values).map(({ code }) => code);
    expect(() => validatePolicyEffectDefinitions(invalid, { ruleIds: rules })).toThrow(expected);
    expect(() => validateArchitectureCatalog(invalid, { ruleIds: rules })).toThrow(expected);
  });

  it("validates reciprocal registry references without importing registry into architecture domain", () => {
    const registry = structuredClone(lintMessageRegistry);
    registry.architecture.uiLocalState.configuration.architecture.effects = ["unknown"];
    expect(() => validatePolicyEffectRegistry(catalog, registry)).toThrow(/unknown effect/);
    registry.architecture.uiLocalState.configuration.architecture.effects = ["ui-model-purity"];
    expect(() => validatePolicyEffectRegistry(catalog, registry)).toThrow(/does not reference rule/);
    registry.architecture.uiLocalState.configuration.architecture = { status: "unmapped", effects: [], reason: "Not integrated" };
    expect(() => validatePolicyEffectRegistry(catalog, registry)).toThrow(/does not declare effect/);
  });

  it("rejects instance value/scope tampering and collisions with conflicting parameters", () => {
    const first = effect(getPolicyEffectMetadata([reference()]));
    const second = effect(getPolicyEffectMetadata([reference("components-and-hooks")]));
    expect(() => validatePolicyEffectInstances(catalog, [first, second])).toThrow(/identity collision/);
    expect(() => validatePolicyEffectInstances(catalog, [{ ...first, parameters: { ...first.parameters, mode: "anything" } }])).toThrow(/incompatible value/);
    expect(() => validatePolicyEffectInstances(catalog, [{ ...first, scope: "repository" }])).toThrow(/scope/);
    expect(() => validatePolicyEffectInstances(catalog, [{ ...first, definitionId: "unknown" }])).toThrow(/unknown effect/);
    expect(() => getPolicyEffectMetadata([reference(), reference("components-and-hooks")])).toThrow(/identity collision/);
    expect(() => validatePolicyEffectInstances(catalog, [{ ...first, execution: { status: "passed" } }])).toThrow(/execution evidence/);
    expect(() => validatePolicyEffectInstances(catalog, [{ ...first, origins: [] }])).toThrow(/provenance/);
    const wrongOrigin = structuredClone(first);
    wrongOrigin.origins[0].decision.module = "domain";
    expect(() => validatePolicyEffectInstances(catalog, [wrongOrigin])).toThrow(/provenance/);
    const wrongContext = structuredClone(first);
    wrongContext.unresolvedInputs[0].purposes = ["parameterization"];
    expect(() => validatePolicyEffectInstances(catalog, [wrongContext])).toThrow(/context dependency/);
    expect(() => validatePolicyEffectInstances(catalog, [{ ...first, projection: { support: "metadata-only", reason: "Changed" } }])).toThrow(/projection/);
    expect(() => validatePolicyEffectInstances(catalog, [{ ...first, targets: { role: ["domain"] } }])).toThrow(/scope/);
    expect(() => validatePolicyEffectInstances(catalog, [{ ...first, checks: [{ rule: "ARCH-999" }] }])).toThrow(/checks/);
  });

  it("rejects unresolved conflicts and conjoins overlapping permission/denial independently of order", () => {
    const local = effect(getPolicyEffectMetadata([reference()]));
    const model = effect(getPolicyEffectMetadata([reference()]), "orders", "ui-model-purity");
    const conflicting = [
      { instanceId: local.instanceId, combination: local.combination, permission: "allowed" },
      { instanceId: model.instanceId, combination: model.combination, permission: "forbidden" },
    ];
    expect(() => combinePolicyEffectConstraints([{ ...conflicting[0], combination: undefined }, conflicting[1]]))
      .toThrow(/conflict resolution/);
    const resolved = combinePolicyEffectConstraints(conflicting);
    expect(resolved.permission).toBe("forbidden");
    expect(resolved.constraints).toHaveLength(2);
    expect(combinePolicyEffectConstraints([...conflicting].reverse())).toEqual(resolved);
    const withState = (permission) => [conflicting[0], { ...conflicting[1], permission }];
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
      const api = await import("@repoatlas/analyzer/architecture");
      const { lintMessageRegistry } = await import("@repoatlas/analyzer/registry");
      const data = api.getPolicyEffectMetadata([api.createReferenceArchitecture({ featureName: "orders" })]);
      console.log(JSON.stringify({ data, rule: lintMessageRegistry.architecture.uiLocalState.configuration.architecture }));
    `], { encoding: "utf8", timeout: 10_000 });
    expect(child.error).toBeUndefined();
    expect(child.status, child.stderr).toBe(0);
    expect(JSON.parse(child.stdout)).toMatchObject({ data: { status: "metadata-only" }, rule: { effects: ["ui-local-state"] } });
  });
});
