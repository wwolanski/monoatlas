import { describe, expect, it } from "vitest";

import { createReferenceArchitecture } from "#src/features/architecture/domain/reference.js";
import { resolveRuleApplications } from "#src/features/rules/composition/rule-applications.js";
import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import { inspectRule, mergeRuleRegistries, validateRuleRegistry } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import { composeRuleApplications, compareRuleApplications, readApplicationControls } from "#src/features/rules/domain/rule-applications.js";
import { defineRepoExtension } from "@monoatlas/analyzer/extension";

import type { ReferenceArchitecture } from "@monoatlas/analyzer/architecture";

const definition = defineMessage({ code: "PURITY-002", family: "PURITY", subject: "input-write", summary: "A transformation does not mutate its input.",
  reason: "Mutating caller-owned data can create hidden changes for other consumers.",
  fix: "Return a transformed copy and leave the supplied input unchanged.",
  configuration: { architecture: { status: "unmapped", effects: [], reason: "Input immutability is a semantic requirement with no declared architecture effects." }, inputs: [{ path: "transformation input writes", role: "checker-facts", description: "The checker examines statically recognized writes to the transformation input." }] },
  executors: [{ provider: "monoatlas-test", integration: "native", rule: "input-write" }],
  parametersSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"], additionalProperties: false } });
type Composition = Parameters<typeof composeRuleApplications>[0];
type Source = Composition["sources"][number];
type ApplicationModel = ReturnType<typeof resolveRuleApplications>;

const source = (overrides: Partial<Source> = {}): Source => ({ ruleId: "PURITY-002", scope: "feature", owner: "orders",
  target: { id: "selectors", owner: "orders", module: "client-state", paths: ["src/orders/selectors"] },
  parameters: { path: "src/orders/selectors" }, conditions: [], origins: [{ policy: "selectors" }], applicability: "applicable", unresolvedInputs: [], ...overrides });
const resolve = (sources: Source[], rules?: Composition["rules"]) => composeRuleApplications({ definitions: [definition], sources, rules });
const extensionRegistry = (architecture: { status: "unmapped" | "declared"; effects: string[]; reason: string }) => {
  const extensionDefinition = defineMessage({
    code: "CUSTOM-997", kind: "rule", family: "CUSTOM", subject: "source-code",
    summary: "The custom requirement must hold.",
    reason: "The extension owns this independent requirement.",
    fix: "Change the source to satisfy the requirement.",
    configuration: { architecture, inputs: [{ path: "custom source facts", role: "checker-facts", description: "The custom checker examines source facts." }] },
    executors: [{ provider: "monoatlas-custom", integration: "custom-eslint-rule", rule: "monoatlas-custom/custom-rule" }],
  });
  const extension = defineRepoExtension({
    registry: { custom: { customRule: extensionDefinition } },
    rules: { "custom-rule": { ruleId: "CUSTOM-997", rule: { meta: { type: "problem", schema: [], messages: { violation: "Custom requirement failed." } }, create: () => ({}) } } },
  });
  return mergeRuleRegistries(lintMessageRegistry, extension.registry);
};

describe("rule applications", () => {
  it("keeps new UI policies inactive without an explicit owner decision", () => {
    const ids = ["STYLE-007", "STYLE-008", "STYLE-009", "STYLE-010", "STYLE-011", "STYLE-012", "STYLE-013", "STYLE-014", "STYLE-015", "STYLE-016", "STYLE-017", "BOUNDARY-074", "BOUNDARY-075", "TYPESCRIPT-008"];
    for (const model of [resolveRuleApplications(), resolveRuleApplications({ rules: Object.fromEntries(ids.map((id) => [id, true])) })]) {
      expect(model.applications.map(({ ruleId }) => ruleId).filter((ruleId) => ids.includes(ruleId))).toEqual([]);
    }
  });

  it("accepts the warn alias in raw overrides and projects canonical severity", () => {
    const rules = { "PURITY-002": { severity: "warn" as const, enabled: false } };
    expect(resolve([source()], readApplicationControls(rules)).applications[0].controls)
      .toMatchObject({ severity: "warning", enabled: false });
    expect(resolve([source()], rules)).toEqual(resolve([source()], readApplicationControls(rules)));
    expect(rules["PURITY-002"].severity).toBe("warn");
  });

  it("keeps two activation origins and evaluates one application", () => {
    const model = resolve([source(), source({ origins: [{ policy: "purity" }] }), source()]);
    expect(model.applications).toHaveLength(1);
    expect(model.applications[0].origins).toEqual([{ policy: "purity" }, { policy: "selectors" }]);
    expect(model.applications[0].execution).toEqual({ status: "not-run" });
    const comparison = compareRuleApplications(model, resolve([source()]));
    expect(comparison.disable).toEqual([]);
    expect(comparison.originsOnly).toHaveLength(1);
  });

  it("ignores an inactive source without disabling the active obligation", () => {
    const model = resolve([source(), source({ applicability: "out-of-scope", parameters: {} })]);
    expect(model.applications[0].applicability).toBe("applicable");
  });

  it("retains known activation and unresolved influence", () => {
    const model = resolve([source(), source({ applicability: "unknown", origins: [{ policy: "unresolved-source" }], unresolvedInputs: [{ field: "target" }] })]);
    expect(model.applications[0]).toMatchObject({ applicability: "applicable", unresolvedInputs: expect.arrayContaining([{ field: "target" }]), origins: expect.arrayContaining([{ policy: "unresolved-source" }]) });
  });

  it("rejects contradictory active parameters irrespective of source order", () => {
    const conflicting = source({ parameters: { path: "different" } });
    for (const sources of [[source(), conflicting], [conflicting, source()]]) expect(() => resolve(sources)).toThrow(/Conflicting parameters/);
  });

  it("validates resolved parameters and activation references", () => {
    expect(() => resolve([source({ parameters: {} })])).toThrow(/path.*required/);
    expect(() => resolve([source({ parameters: { path: 42 } })])).toThrow(/path.*string/);
    expect(() => resolve([source({ ruleId: "UNKNOWN-001" })])).toThrow(/Unknown activation rule/);
    expect(() => composeRuleApplications({ definitions: [definition, definition], sources: [] })).toThrow(/Duplicate/);
  });

  it("distinguishes source and operation-target owners", () => {
    const model = resolve([source(), source({ target: { ...source().target, owner: "billing" } }), source({ owner: "billing" })]);
    expect(new Set(model.applications.map(({ id }) => id)).size).toBe(3);
  });

  it("reports path renames as change with stable application identity", () => {
    const before = resolve([source()]);
    const after = resolve([source({ target: { ...source().target, paths: ["src/state/queries"] }, parameters: { path: "src/state/queries" } })]);
    const diff = compareRuleApplications(before, after);
    expect(before.applications[0].id).toBe(after.applications[0].id);
    expect(diff.change).toHaveLength(1);
    expect(diff.enable).toEqual([]);
    expect(diff.disable).toEqual([]);
  });

  it("does not let controls activate an out-of-scope obligation", () => {
    const before = resolve([source({ applicability: "out-of-scope" })], { "PURITY-002": true });
    const after = resolve([source()], { "PURITY-002": { enabled: false, severity: "warning", exceptions: ["src/legacy/**"] } });
    const diff = compareRuleApplications(before, after);
    expect(diff.enable[0]).toMatchObject({ applicability: "applicable", controls: { enabled: false, severity: "warning", exceptions: ["src/legacy/**"] }, execution: { status: "not-run" } });
  });

  it("never turns unknown into a false enable or empty success", () => {
    const before = resolve([source()]);
    const after = resolve([source({ applicability: "unknown" })]);
    const diff = compareRuleApplications(before, after);
    expect(diff.unresolved).toHaveLength(1);
    expect(diff.disable).toEqual([]);
    expect(diff.enable).toEqual([]);
    expect(diff.change).toEqual([]);
    expect(compareRuleApplications(after, after).unresolved).toEqual([]);
  });

  it("keeps known application changes out of unresolved when runtime context remains incomplete", () => {
    const unresolvedRuntimeContext = [{ source: "state-contract", field: "statePolicy", status: "context-required" }];
    const before = resolve([source({ unresolvedInputs: unresolvedRuntimeContext })]);
    const after = resolve([source({ target: { ...source().target, paths: ["src/orders/next-selectors"] },
      parameters: { path: "src/orders/next-selectors" }, unresolvedInputs: unresolvedRuntimeContext })]);
    const diff = compareRuleApplications(before, after);
    expect(diff.change).toHaveLength(1);
    expect(diff.unresolved).toEqual([]);
    expect(diff.enable).toEqual([]);
    expect(diff.disable).toEqual([]);
  });

  it("normalizes list order and duplicate origins", () => {
    const before = resolve([source({ conditions: [{ id: "b" }, { id: "a" }], origins: [{ id: "b" }, { id: "a" }] })]);
    const after = resolve([source({ conditions: [{ id: "a" }, { id: "b" }], origins: [{ id: "a" }, { id: "b" }, { id: "b" }] })]);
    expect(compareRuleApplications(before, after).unchanged).toHaveLength(1);
  });
  it("distinguishes unknown-source provenance changes from unknown semantic changes", () => {
    const before = resolve([source({ applicability: "unknown", origins: [{ policy: "before" }] })]);
    const after = resolve([source({ applicability: "unknown", origins: [{ policy: "after" }] })]);
    const comparison = compareRuleApplications(before, after);
    expect(comparison.originsOnly).toHaveLength(1);
    expect(comparison.unresolved).toEqual([]);
    expect(comparison.enable).toEqual([]);
    expect(comparison.disable).toEqual([]);
  });
});

describe("resolved architecture application contract", () => {
  const reference = (featureName: string, decisions: Record<string, string> = {}, layers?: Record<string, string>) => createReferenceArchitecture({ featureName, architecture: { decisions, ...(layers ? { layers } : {}) } });
  const hook = (model: ApplicationModel, owner: string) => {
    const found = model.applications.find((entry) => entry.ruleId === "PLACEMENT-001" && entry.owner === owner);
    if (!found) throw new Error(`Missing hook application for ${owner}`);
    return found;
  };

  it("keeps the static requirement unchanged across scope and unrelated choices", () => {
    const description = inspectRule(lintMessageRegistry, "PLACEMENT-001");
    const before = resolveRuleApplications({ references: [reference("orders"), reference("billing")] });
    const after = resolveRuleApplications({ references: [reference("orders", { "ui-hooks": "directory" }), reference("billing")] });
    expect(hook(before, "orders").applicability).toBe("applicable");
    expect(hook(after, "orders").applicability).toBe("applicable");
    expect(hook(before, "billing")).toEqual(hook(after, "billing"));
    expect(inspectRule(lintMessageRegistry, "PLACEMENT-001")).toEqual(description);
    const unrelated = resolveRuleApplications({ references: [reference("orders", { "ui-hooks": "directory", "use-case-organization": "read-write" }), reference("billing")] });
    expect(hook(unrelated, "orders")).toEqual(hook(after, "orders"));
  });

  it("resolves conditional selectors separately from controls", () => {
    const selectors = (value: string) => resolveRuleApplications({ references: [createReferenceArchitecture({ featureName: "orders", architecture: { extensions: { "client-state": true }, decisions: { "state-selectors": value } } })], rules: { "BOUNDARY-031": false } });
    const before = selectors("colocated"), after = selectors("directory");
    const application = after.applications.find((entry) => entry.ruleId === "BOUNDARY-031" && entry.target.id === "client-state-selectors");
    if (!application) throw new Error("Missing selector application");
    expect(application).toMatchObject({ applicability: "applicable", controls: { enabled: false } });
    expect(compareRuleApplications(before, after).enable.some((entry) => entry.id === application.id)).toBe(true);
  });

  it("isolates selector application paths by UI, client and repository state module", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: {
      extensions: { "client-state": true, "ui-state": true, "global-state": true },
      decisions: { "state-selectors": "directory", "ui-state-selectors": "directory", "global-state-selectors": "directory" },
    } });
    const model = resolveRuleApplications({ references: [reference] });
    const targets = [
      ["client-state", "orders", "src/features/orders/application/state/selectors"],
      ["ui-state", "orders", "src/features/orders/ui/state/selectors"],
      ["global-state", "repository", "src/app/state/selectors"],
    ];
    for (const ruleId of ["BOUNDARY-031", "PURITY-001", "PURITY-002"]) {
      const applications = model.applications.filter((entry) => entry.ruleId === ruleId &&
        ["client-state-selectors", "ui-state-selectors", "global-state-selectors"].includes(entry.target.id));
      expect(applications).toHaveLength(3);
      for (const [module, owner, directory] of targets) {
        const application = applications.find((entry) => entry.target.module === module);
        if (!application) throw new Error(`Missing selector for ${module}`);
        expect(application).toMatchObject({ owner, applicability: "applicable", target: { owner, module } });
        expect(application.target.selector).toMatchObject({ stateRole: ["selector"] });
        expect(application.target.paths).toContain(directory);
        expect(application.target.paths.every((path) => path === directory || path.startsWith(`${directory}/`))).toBe(true);
      }
    }
  });

  it("keeps UI presentation input-purity targets separate from state selector targets", () => {
    const model = resolveRuleApplications({ references: [createReferenceArchitecture({ featureName: "orders", architecture: {
      extensions: { "client-state": true, "ui-state": true, "global-state": true },
      decisions: { "state-selectors": "directory", "ui-state-selectors": "directory", "global-state-selectors": "directory", "ui-model": "directory" },
    } })] });
    const presentation = model.applications.find((entry) => entry.ruleId === "PURITY-002" && entry.target.id === "ui-model-input-purity");
    if (!presentation) throw new Error("Missing presentation application");
    expect(presentation.target.selector).toMatchObject({ uiRole: ["formatter", "mapper", "model"] });
    expect(presentation.target.selector).not.toHaveProperty("stateRole");
    expect(presentation.target.paths).toContain("src/features/orders/ui/model/view-model.ts");
    expect(presentation.target.paths.some((path) => path.includes("state/selectors"))).toBe(false);
  });

  it("keeps fixed core application targets rooted while application descendants change", () => {
    const build = (organization: string) => resolveRuleApplications({ references: [createReferenceArchitecture({ featureName: "orders", architecture: {
      extensions: { "client-state": true }, decisions: { "use-case-organization": organization },
    } })] });
    const before = build("flat");
    const after = build("read-write");
    const coreRuleIds = ["BOUNDARY-035", "BOUNDARY-036", "BOUNDARY-037", "BOUNDARY-038"];
    const beforeCore = before.applications.filter(({ ruleId }) => coreRuleIds.includes(ruleId));
    const afterCore = after.applications.filter(({ ruleId }) => coreRuleIds.includes(ruleId));
    const keyed = (applications: ApplicationModel["applications"]) => new Map(applications.map((application) => [application.id, application]));
    const left = keyed(beforeCore);
    const right = keyed(afterCore);
    const stateReference: Pick<ReferenceArchitecture, "nodes"> = createReferenceArchitecture({ featureName: "orders", architecture: {
      extensions: { "client-state": true }, decisions: { "use-case-organization": "flat" },
    } });
    const root = stateReference.nodes.find(({ nodeId }) => nodeId === "feature.application");
    if (!root) throw new Error("Missing application root");
    const stateNodes = stateReference.nodes.filter(({ owner, role }) => owner === "orders" && role === "state");
    expect(stateNodes.length).toBeGreaterThan(0);
    expect([...left.keys()].sort()).toEqual([...right.keys()].sort());
    for (const [id, application] of left) {
      const next = right.get(id);
      if (!next) throw new Error(`Missing next application ${id}`);
      expect(next.target.paths).toEqual(application.target.paths);
      const isCoreStateBoundary = ["BOUNDARY-035", "BOUNDARY-036", "BOUNDARY-038"].includes(application.ruleId) && application.owner === "orders";
      const coreBoundaryMatches = !isCoreStateBoundary || (
        application.target.paths.length === 1 && application.target.paths[0] === root.path &&
        ["application", "state"].every((role) => application.target.selector?.role.includes(role)) &&
        stateNodes.every(({ path }) => application.target.paths.some((target) => path === target || path.startsWith(`${target}/`)))
      );
      expect(coreBoundaryMatches).toBe(true);
    }
    expect(compareRuleApplications(before, after).change.some(({ ruleId }) => coreRuleIds.includes(ruleId))).toBe(false);
  });

  it("reports the real mapper placement target and parameter change", () => {
    const referenceForMapperPlacement = (placement: string) => reference("orders", {
      "ui-model": "directory", "ui-model-mappers": placement, "ui-model-formatters": "directory",
    });
    const before = resolveRuleApplications({ references: [referenceForMapperPlacement("colocated")] });
    const after = resolveRuleApplications({ references: [referenceForMapperPlacement("directory")] });
    const application = (model: ApplicationModel) => model.applications.find((entry) => entry.ruleId === "PURITY-002" && entry.target.id === "ui-model-input-purity");
    const beforeApplication = application(before);
    const afterApplication = application(after);
    if (!beforeApplication || !afterApplication) throw new Error("Missing mapper placement application");
    expect(beforeApplication.target.paths).toEqual([
      "src/features/orders/ui/model",
      "src/features/orders/ui/model/formatters",
      "src/features/orders/ui/model/formatters/formatters.ts",
      "src/features/orders/ui/model/view-model.ts",
    ]);
    expect(afterApplication.target.paths).toEqual([
      "src/features/orders/ui/model",
      "src/features/orders/ui/model/formatters",
      "src/features/orders/ui/model/formatters/formatters.ts",
      "src/features/orders/ui/model/mappers",
      "src/features/orders/ui/model/mappers/mappers.ts",
      "src/features/orders/ui/model/view-model.ts",
    ]);
    expect(beforeApplication.parameters).toMatchObject({ mappers: "colocated", placement: "directory" });
    expect(afterApplication.parameters).toMatchObject({ mappers: "directory", placement: "directory" });
    const comparison = compareRuleApplications(before, after);
    expect(comparison.change).toContainEqual(expect.objectContaining({
      ruleId: "PURITY-002",
      before: expect.objectContaining({ target: expect.objectContaining({ paths: beforeApplication.target.paths }), parameters: beforeApplication.parameters }),
      after: expect.objectContaining({ target: expect.objectContaining({ paths: afterApplication.target.paths }), parameters: afterApplication.parameters }),
    }));
    expect(comparison.unresolved.some(({ ruleId }) => ruleId === "PURITY-002")).toBe(false);
  });

  it("resolves component and hook paths while excluding specialized shared runtimes from STATE-011", () => {
    const references = [createReferenceArchitecture({ featureName: "orders", architecture: {
      extensions: { "ui-state": true }, decisions: { "ui-state-engine": "zustand" },
    } })];
    const application = resolveRuleApplications({ references }).applications.find(({ ruleId }) => ruleId === "STATE-011");
    if (!application) throw new Error("Missing STATE-011 application");
    expect(application.target.paths).toContain("src/features/orders/ui/components");
    expect(application.target.paths).toContain("src/features/orders/ui/hooks");
    expect(application.target.paths).not.toContain("src/features/orders/ui/providers/ui-state");
    expect(application.target.paths).not.toContain("src/features/orders/ui/hooks/ui-state");
    expect(application.target.paths.every((path) => path.startsWith("src/features/orders/ui/"))).toBe(true);
  });

  it("keeps feature UI placement stable when another layer is renamed", () => {
    const before = resolveRuleApplications({ references: [reference("orders", { "ui-hooks": "directory" })] });
    const after = resolveRuleApplications({ references: [reference("orders", { "ui-hooks": "directory" }, { infrastructure: "adapters" })] });
    expect(hook(after, "orders").id).toBe(hook(before, "orders").id);
    expect(hook(after, "orders").target.paths).toContain("src/features/orders/ui/hooks");
    expect(compareRuleApplications(before, after).change.some(({ ruleId }) => ruleId === "PLACEMENT-001")).toBe(false);
  });

  it("allows only the compiler's reserved project validation kind", () => {
    expect(() => defineMessage({ code: "TEST-901", summary: "Test", kind: "project-validation" })).toThrow(/Only TYPECHECK/);
    expect(inspectRule(lintMessageRegistry, "TYPECHECK-001").rule.kind).toBe("project-validation");
    expect(() => validateRuleRegistry({ one: { a: definition }, two: { b: definition } })).toThrow(/Duplicate rule ID/);
  });
  it("resolves declared rule option parameters without architecture choices in rule controls", () => {
    const parameterized = defineMessage({ code: "QUALITY-901", summary: "Review files beyond the configured threshold.",
      reason: "Large files can obscure distinct responsibilities.",
      fix: "Split the file along responsibility boundaries.",
      parametersSchema: { type: "object", properties: { threshold: { type: "integer" } }, required: ["threshold"], additionalProperties: false },
      configuration: { optionsSchema: { type: "object", properties: { threshold: { type: "integer", default: 100 } }, additionalProperties: false } } });
    const registry = { quality: { parameterized } };
    const before = resolveRuleApplications({ registry });
    const after = resolveRuleApplications({ registry, rules: { "QUALITY-901": { options: { threshold: 200 } } } });
    expect(before.applications[0].parameters).toEqual({ threshold: 100 });
    expect(after.applications[0].parameters).toEqual({ threshold: 200 });
    expect(compareRuleApplications(before, after).change).toHaveLength(1);
  });
  it("does not expose an illustrative feature owner in a repository-only reference", () => {
    const input = reference("reference");
    const model = resolveRuleApplications({ references: [{ ...input, nodes: input.nodes.filter(({ owner }) => owner === "repository") }] });
    expect(model.applications.every(({ owner }) => owner === "repository")).toBe(true);
    expect(model.applications.some(({ ruleId }) => ruleId === "TYPECHECK-001")).toBe(true);
  });
});

describe("extension rule effect mappings", () => {
  it("keeps an explicitly unmapped extension available without inventing an architecture effect", () => {
    const registry = extensionRegistry({ status: "unmapped", effects: [], reason: "This source policy has no architecture effect mapping." });

    const application = resolveRuleApplications({ registry }).applications.find(({ ruleId }) => ruleId === "CUSTOM-997");

    expect(application).toMatchObject({
      ruleId: "CUSTOM-997",
      applicability: "applicable",
      origins: [{ kind: "registry", ruleId: "CUSTOM-997" }],
    });
  });

  it("rejects a declared extension mapping that the architecture catalog does not bind to the rule", () => {
    const registry = extensionRegistry({ status: "declared", effects: ["ui-model-input-purity"], reason: "This extension claims a catalog effect." });

    expect(() => resolveRuleApplications({ registry })).toThrow(/Effect ui-model-input-purity does not reference rule CUSTOM-997/);
  });

  it("validates declared mappings supplied in a partial registry", () => {
    const fullRegistry = extensionRegistry({ status: "declared", effects: ["ui-model-input-purity"], reason: "This extension claims a catalog effect." });
    const registry = { custom: fullRegistry.custom };

    expect(() => resolveRuleApplications({ registry })).toThrow(/Effect ui-model-input-purity does not reference rule CUSTOM-997/);
  });

  it("rejects unknown effects supplied in a partial registry", () => {
    const fullRegistry = extensionRegistry({ status: "declared", effects: ["extension-made-effect"], reason: "This extension claims an effect." });
    const registry = { custom: fullRegistry.custom };

    expect(() => resolveRuleApplications({ registry })).toThrow(/Rule CUSTOM-997 references unknown effect extension-made-effect/);
  });
});
