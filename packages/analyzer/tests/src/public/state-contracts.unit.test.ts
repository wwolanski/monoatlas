import { Ajv } from "ajv";
import { describe, expect, it } from "vitest";

import {
  architectureConfigSchema,
  architectureDecisionCatalog,
  createReferenceArchitecture,
  createSeedDesign,
  createSeedProject,
  getArchitectureSeedPlan,
  getArchitectureOptions,
  getSeedExclusionReason,
  materializeArchitecture,
  normalizeArchitecture,
  validateArchitectureCatalog,
} from "#src/public/architecture.js";
import { mutableFixture, type MutableFixture } from "#tests/support/mutable-fixture.js";

const defaultPaths = { source: "src", features: "src/features", packages: null, tests: null };

function reference(input = {}, featureName = "orders", paths = defaultPaths) {
  const architecture = normalizeArchitecture({ version: 2, ...input })!;
  return createReferenceArchitecture({ architecture, paths, featureName });
}

function pathsOf(result: ReturnType<typeof reference>) {
  return new Set(result.nodes.map(({ path }) => path));
}

function policyNode(result: ReturnType<typeof reference>, module: string, responsibility: string, suffix = "") {
  return result.nodes.find((node) => node.statePolicy?.module === module &&
    node.statePolicy.responsibility === responsibility && (!suffix || node.path.endsWith(suffix)));
}

function stateDesign(uiEngine: string, workflowEngine: string) {
  return createSeedDesign({
    applications: { client: { kind: "react-client", root: "client" } },
    featureNames: ["orders"],
    selection: { starters: true },
    architecture: {
      version: 2 as const,
      extensions: { "ui-state": true, "workflow-state": true },
      features: { orders: { decisions: {
        "ui-state-engine": uiEngine,
        "workflow-engine": workflowEngine,
      } } },
    },
  });
}

function stateContributionNode(catalog: MutableFixture<typeof architectureDecisionCatalog>, moduleId: string, responsibility: string) {
  const contributions = [
    ...Object.values(catalog.extensions),
    ...Object.values(catalog.decisions).flatMap((decision) => Object.values(decision.options)
      .map((option) => ({ ...option, module: decision.module }))),
  ];
  return contributions.flatMap((contribution) => contribution.nodes ?? [])
    .find((node) => (node.module ?? contributions.find((entry) => entry.nodes?.includes(node))?.module) === moduleId &&
      node.stateRole === responsibility);
}

describe("state responsibility contracts", () => {
  it("keeps subscription granularity independent of selector placement and module ownership", () => {
    for (const selectors of ["colocated", "directory"]) for (const subscriptions of ["selected", "atomic"]) {
      const result = reference({ extensions: { "client-state": true, "ui-state": true }, decisions: {
        "state-engine": "zustand", "ui-state-engine": "zustand", "state-selectors": selectors,
        "ui-state-selectors": selectors, "state-subscriptions": subscriptions, "ui-state-subscriptions": "selected",
      } });
      expect(policyNode(result, "client-state", "store")!.statePolicy).toMatchObject({ subscriptions, engine: "zustand" });
      expect(policyNode(result, "ui-state", "store")!.statePolicy).toMatchObject({ subscriptions: "selected", engine: "zustand" });
      expect(result.policyBindings.some(({ id }) => id === "zustand-atomic")).toBe(subscriptions === "atomic");
    }
    expect(() => reference({ extensions: { "ui-state": true }, decisions: { "ui-state-subscriptions": "atomic" } })).toThrow(/requires ui-state-engine=zustand/);
    expect(policyNode(reference({ extensions: { "ui-state": true } }), "ui-state", "store")!.statePolicy).not.toHaveProperty("subscriptions");
  });

  it("keeps local React hooks available without a managed state module", () => {
    const result = reference({ decisions: { "ui-hooks": "directory", "ui-model": "directory" } });
    expect(result.moduleRecord.find(({ id }) => id === "ui")).toMatchObject({ enabled: true });
    expect(result.nodes.some(({ statePolicy }) => statePolicy)).toBe(false);
    expect(pathsOf(result)).toContain("src/features/orders/ui/hooks");
    expect(pathsOf(result)).toContain("src/features/orders/ui/model");
    expect(result.decisionRecord.find(({ id }) => id === "ui-state-engine")).toMatchObject({ active: false });
  });

  it("defaults shared UI state to a runnable React contract with a separate consumer boundary", () => {
    const result = reference({ extensions: { "ui-state": true } });
    expect(policyNode(result, "ui-state", "store")!.statePolicy).toMatchObject({ engine: "react", binding: "hooks", writes: "actions", status: "runtime" });
    expect(policyNode(result, "ui-state", "runtime")!.path).toBe("src/features/orders/ui/providers/ui-state");
    expect(policyNode(result, "ui-state", "binding")!.path).toBe("src/features/orders/ui/hooks/ui-state");
    expect(policyNode(result, "ui-state", "runtime")).toMatchObject({ presence: "optional", required: false });
    expect(policyNode(result, "ui-state", "binding")).toMatchObject({ presence: "optional", required: false });
    expect(result.nodes.find(({ nodeId }) => nodeId === "feature.ui-hooks")!.statePolicy).toBeUndefined();
    const options = getArchitectureOptions(result, result.nodes.find(({ role }) => role === "feature")!, { featureName: "orders" });
    for (const id of ["ui-state-binding", "ui-state-access"]) {
      expect(options.decisions.find((entry) => entry.id === id)!.options.find(({ value }) => value === "direct"))
        .toMatchObject({ available: false, reasons: [expect.objectContaining({ code: "invalid-composition" })] });
    }
  });

  it("checks the complete supported shared-state choice product and shares one hooks parent", () => {
    const outcomes = [];
    for (const engine of ["react", "custom", "zustand"]) for (const selectors of ["colocated", "directory"])
      for (const binding of ["direct", "hooks"]) for (const writes of ["direct", "actions"]) {
          const config = { extensions: { "ui-state": true, "client-state": true }, decisions: {
            "ui-state-engine": engine, "ui-state-selectors": selectors, "ui-state-binding": binding,
            "ui-state-access": writes, "ui-hooks": "directory", "state-binding": "hooks",
          } };
          try {
            outcomes.push({ engine, selectors, binding, writes, result: reference(config), error: null });
          } catch (error) {
            outcomes.push({ engine, selectors, binding, writes, result: null, error });
          }
        }
    const invalidNativeChoices = outcomes.filter(({ engine, binding, writes }) =>
      engine === "react" && (binding !== "hooks" || writes !== "actions"));
    const validChoices = outcomes.filter((outcome) => !invalidNativeChoices.includes(outcome));
    expect(outcomes.length).toBe(24);
    expect(invalidNativeChoices.map(({ error }) => Boolean(error instanceof Error && /requires ui-state-(binding|access)/.test(error.message))))
      .toEqual(invalidNativeChoices.map(() => true));
    expect(validChoices.map(({ error, result, engine, binding }) => {
      const parents = result?.nodes.filter(({ nodeId }) => nodeId === "feature.ui-hooks") ?? [];
      const clientBinding = result ? policyNode(result, "client-state", "binding") : undefined;
      const uiRuntime = result ? policyNode(result, "ui-state", "runtime") : undefined;
      return [
        error === null,
        Boolean(result) && pathsOf(result!).size === result!.nodes.length,
        parents.length === 1,
        parents[0]?.module === "ui",
        parents[0]?.provenance.length === 2 + Number(binding === "hooks"),
        clientBinding?.statePolicy!.module === "client-state",
        Boolean(uiRuntime) === (engine !== "custom"),
      ];
    })).toEqual(validChoices.map(() => [true, true, true, true, true, true, true]));
  });

  it("checks native constraints after inheritance and explicit preset deviations", () => {
    expect(() => reference({ extensions: { "ui-state": true }, decisions: { "ui-state-engine": "custom", "ui-state-binding": "direct" },
      features: { orders: { decisions: { "ui-state-engine": "react" } } } })).toThrow(/requires ui-state-binding=hooks/);
    expect(() => reference({ features: { orders: { extensions: { "ui-state": true },
      presets: { "ui-state": { preset: "compact", version: 2 } }, decisions: { "ui-state-access": "direct" } } } })).toThrow(/requires ui-state-access=actions/);
  });

  it("requires native state for its optional example even through the direct seed-plan API", () => {
    const selection = { examples: [{ id: "product-filters", owner: "orders" }] };
    expect(() => getArchitectureSeedPlan(reference(), { selection })).toThrow(/Enable ui-state/);
    expect(() => getArchitectureSeedPlan(reference({ extensions: { "ui-state": true }, decisions: { "ui-state-engine": "zustand" } }), { selection }))
      .toThrow(/Select ui-state-engine=react/);
    expect(getArchitectureSeedPlan(reference({ extensions: { "ui-state": true } }), { selection }).entries
      .filter(({ exampleSet }) => exampleSet === "product-filters")).toHaveLength(3);
  });

  it.each([
    ["colocated", "src/features/orders/application/state/store", null],
    ["directory", "src/features/orders/application/state/selectors", "src/features/orders/application/state/selectors/selectors.ts"],
  ])("composes application-state selector placement %s independently", (choice, structuralPath, baseFilePath) => {
    const result = reference({
      extensions: { "client-state": true },
      decisions: { "state-selectors": choice },
    });
    const paths = pathsOf(result);

    expect(paths.has(structuralPath)).toBe(true);
    const selectorPaths = [...paths].filter((path) => path.startsWith("src/features/orders/application/state/") && path.includes("selectors"));
    expect(selectorPaths).toEqual(choice === "colocated" ? [] : [structuralPath, baseFilePath]);
    expect([...paths].some((path) => path.startsWith("src/features/orders/ui/state"))).toBe(false);
    expect(policyNode(result, "client-state", "store")).toMatchObject({ role: "state", statePolicy: { engine: "custom", status: "contract-only" } });
    expect(result.decisionRecord.find(({ id }) => id === "ui-state-selectors")).toMatchObject({ active: false, value: "colocated" });
  });

  it.each([
    ["colocated", "src/features/orders/ui/state/store", null],
    ["directory", "src/features/orders/ui/state/selectors", "src/features/orders/ui/state/selectors/selectors.ts"],
  ])("composes UI-state selector placement %s without enabling application state", (choice, structuralPath, baseFilePath) => {
    const result = reference({
      extensions: { "ui-state": true },
      decisions: { "ui-state-selectors": choice, "ui-state-engine": "zustand" },
    });
    const paths = pathsOf(result);

    expect(paths.has(structuralPath)).toBe(true);
    const selectorPaths = [...paths].filter((path) => path.startsWith("src/features/orders/ui/") && path.includes("selectors"));
    expect(selectorPaths).toEqual(choice === "colocated" ? [] : [structuralPath, baseFilePath]);
    expect(paths.has("src/features/orders/application/state")).toBe(false);
    expect(result.nodes.filter(({ statePolicy }) => statePolicy).every(({ statePolicy }) => statePolicy!.module === "ui-state")).toBe(true);
    expect(policyNode(result, "ui-state", "store")).toMatchObject({ role: "ui", statePolicy: { engine: "zustand", status: "runtime" } });
    expect(result.decisionRecord.find(({ id }) => id === "state-selectors")).toMatchObject({ active: false, value: "colocated" });
  });

  it("keeps selector schema options feature-scoped and resolvable", () => {
    const validate = new Ajv({ allErrors: true }).compile(architectureConfigSchema);
    const draft = {
      version: 2 as const,
      features: { orders: {
        extensions: { "client-state": true, "ui-state": true, "workflow-state": true },
        decisions: {
          "state-selectors": "directory",
          "ui-state-selectors": "directory",
          "ui-state-engine": "zustand",
          "workflow-engine": "xstate",
        },
      } },
    };

    const config = materializeArchitecture(draft, { featureNames: ["orders"] });
    expect(validate(config)).toBe(true);
    const invalid = mutableFixture(config);
    invalid!.features.orders.decisions["ui-state-selectors"] = "file";
    expect(validate(invalid)).toBe(false);
    expect(() => reference({ extensions: { "ui-state": true }, decisions: { "ui-state-selectors": "file" } })).toThrow(TypeError);
    const result = reference(draft);
    expect(pathsOf(result).has("src/features/orders/application/state/selectors")).toBe(true);
    expect(pathsOf(result).has("src/features/orders/ui/state/selectors")).toBe(true);
  });

  it("preserves custom layer paths and role ownership when UI store and workflow run together", () => {
    const result = reference({
      layers: { application: "usecases", ui: "ui" },
      extensions: { "ui-state": true, "workflow-state": true },
      decisions: { "ui-state-engine": "zustand", "ui-state-binding": "hooks", "workflow-engine": "xstate" },
    });

    const store = policyNode(result, "ui-state", "store");
    const binding = policyNode(result, "ui-state", "binding");
    const workflow = policyNode(result, "workflow-state", "workflow");
    expect(store).toMatchObject({ path: "src/features/orders/ui/state/store", role: "ui", statePolicy: { engine: "zustand", binding: "hooks" } });
    expect(binding).toMatchObject({ path: "src/features/orders/ui/hooks/ui-state", role: "ui", statePolicy: { responsibility: "binding", engine: "zustand" } });
    expect(workflow).toMatchObject({ path: "src/features/orders/usecases/state/workflows", role: "application", statePolicy: { engine: "xstate" } });
    expect(workflow!.statePolicy).not.toHaveProperty("binding");
    expect(workflow!.statePolicy).not.toHaveProperty("writes");
  });

  it("rejects malformed state contracts in the architecture catalog", () => {
    const unknownEngineDecision = mutableFixture(architectureDecisionCatalog);
    unknownEngineDecision.modules["ui-state"].state!.engineDecision = "missing-engine-decision";
    expect(() => validateArchitectureCatalog(unknownEngineDecision))
      .toThrow(/modules\.ui-state\.state: decision missing-engine-decision must belong to this module/);

    const wrongModuleDecision = mutableFixture(architectureDecisionCatalog);
    wrongModuleDecision.modules["ui-state"].state!.engineDecision = "workflow-engine";
    expect(() => validateArchitectureCatalog(wrongModuleDecision))
      .toThrow(/modules\.ui-state\.state: decision workflow-engine must belong to this module/);

    const unsupportedResponsibility = mutableFixture(architectureDecisionCatalog);
    const selectorNode = stateContributionNode(unsupportedResponsibility, "ui-state", "selector");
    Object.assign(selectorNode!, { stateRole: "reducer" });
    expect(() => validateArchitectureCatalog(unsupportedResponsibility))
      .toThrow(new RegExp(`nodes\\.${selectorNode!.nodeId}: stateRole requires a supported responsibility and a state owner`));

    const nonUiBinding = mutableFixture(architectureDecisionCatalog);
    const bindingNode = stateContributionNode(nonUiBinding, "ui-state", "binding");
    bindingNode!.path = "{ui}/hooks/ui-state";
    bindingNode!.role = "application";
    expect(() => validateArchitectureCatalog(nonUiBinding))
      .toThrow(/node role "application" does not match its ui import boundary/);

    const unknownApiEngine = mutableFixture(architectureDecisionCatalog);
    unknownApiEngine.stateApis[0].engine = "missing-engine";
    expect(() => validateArchitectureCatalog(unknownApiEngine)).toThrow(/stateApis: invalid package API classification/);

    const unknownApiKind = mutableFixture(architectureDecisionCatalog);
    Object.assign(unknownApiKind.stateApis[0], { kind: "transition" });
    expect(() => validateArchitectureCatalog(unknownApiKind)).toThrow(/stateApis: invalid package API classification/);
  });

  it("resolves inherited state choices, removes locally disabled nodes and rejects inactive explicit choices", () => {
    const architecture = {
      version: 2 as const,
      extensions: { "ui-state": true },
      decisions: { "ui-state-engine": "zustand" },
      features: { offline: { extensions: { "ui-state": false } } },
    };
    const online = reference(architecture, "online");
    const offline = reference(architecture, "offline");

    expect(policyNode(online, "ui-state", "store")).toMatchObject({ statePolicy: { engine: "zustand" } });
    expect(offline.nodes.some(({ module }) => module === "ui-state")).toBe(false);
    expect(offline.decisionRecord.find(({ id }) => id === "ui-state-engine")).toMatchObject({ active: false, value: "zustand" });
    expect(() => reference({ decisions: { "ui-state-engine": "zustand" } })).toThrow(/requires enabled extension "ui-state"/);
  });

  it("keeps custom-engine colocated selectors optional and selected directory boundaries optional", () => {
    const colocated = reference({ extensions: { "ui-state": true }, decisions: { "ui-state-engine": "custom" } });
    const withoutDirectory = getArchitectureSeedPlan(colocated);
    expect(withoutDirectory.entries.some(({ path }) => path === "src/features/orders/ui/state/store")).toBe(true);
    expect(withoutDirectory.entries.some(({ path }) => path === "src/features/orders/ui/state/selectors")).toBe(false);
    const directoryLayout = reference({ extensions: { "ui-state": true }, decisions: { "ui-state-selectors": "directory" } });
    const selectorDirectory = directoryLayout.nodes.find(({ nodeId }) => nodeId === "feature.ui-state-selectors.directory.state-selectors");
    expect(selectorDirectory).toMatchObject({ presence: "optional", required: false });
    expect(getSeedExclusionReason(selectorDirectory!, directoryLayout)).toMatch(/controlled by decision/);
    expect(() => getArchitectureSeedPlan(directoryLayout, { selection: {
      excluded: [{ nodeId: selectorDirectory!.nodeId, owner: "orders" }],
    } })).toThrow(/controlled by decision/);
  });

  it("expands UI-state presets and records local deviations without changing application state", () => {
    const exact = reference({ features: { orders: {
      extensions: { "ui-state": true },
      presets: { "ui-state": { preset: "encapsulated", version: 2 } },
    } } });
    expect(exact.presetRecord).toMatchObject([{ module: "ui-state", preset: "encapsulated", status: "exact" }]);
    expect(exact.decisionRecord.find(({ id }) => id === "ui-state-selectors")).toMatchObject({ value: "directory", source: "preset" });
    expect(policyNode(exact, "ui-state", "selector")).toMatchObject({ role: "ui" });
    expect(exact.nodes.some(({ module }) => module === "client-state")).toBe(false);

    const modified = reference({ features: { orders: {
      extensions: { "ui-state": true },
      presets: { "ui-state": { preset: "encapsulated", version: 2 } },
      decisions: { "ui-state-selectors": "colocated" },
    } } });
    expect(modified.presetRecord).toMatchObject([{ status: "modified", deviations: [
      { id: "ui-state-selectors", presetValue: "directory", value: "colocated", source: "feature" },
    ] }]);
    expect(policyNode(modified, "ui-state", "binding")).toMatchObject({ path: "src/features/orders/ui/hooks/ui-state", statePolicy: { binding: "hooks" } });
  });

  it("generates independently selected Zustand and XState runtimes", () => {
    const custom = createSeedProject(stateDesign("custom", "custom"));
    const adapters = createSeedProject(stateDesign("zustand", "xstate"));
    const packageJson = (project: typeof adapters) => JSON.parse(project.entries.find(({ path }) => path === "client/package.json")!.content!) as { dependencies: Record<string, string> };

    expect(packageJson(adapters).dependencies).toEqual({ ...packageJson(custom).dependencies, zustand: "5.0.15", xstate: "5.33.3", "@xstate/react": "6.1.0" });
    expect(packageJson(custom).dependencies).not.toHaveProperty("xstate");
    expect(adapters.entries.some(({ content }) => content?.includes("createUiState"))).toBe(true);

    expect(adapters.entries.some(({ path }) => path === "client/src/features/orders/ui/state")).toBe(true);
    expect(adapters.entries.some(({ path }) => path === "client/src/features/orders/application/state/workflows")).toBe(true);
  });

  it("declares available Zustand and XState runtimes", () => {
    expect(architectureDecisionCatalog.stateEngines).toEqual(expect.objectContaining({
      zustand: expect.objectContaining({ status: "runtime", rawWrites: ["setState"] }),
      xstate: expect.objectContaining({ status: "runtime" }),
    }));
    expect(architectureDecisionCatalog.stateApis.some(({ package: packageName }) => packageName === "zustand")).toBe(true);
    expect(architectureDecisionCatalog.stateApis.some(({ package: packageName }) => packageName === "xstate")).toBe(true);
  });
});
