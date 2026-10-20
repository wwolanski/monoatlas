import Ajv from "ajv";
import { describe, expect, it } from "vitest";

import {
  architectureConfigSchema,
  architectureDecisionCatalog,
  createReferenceArchitecture,
  createSeedDesign,
  createSeedProject,
  getArchitectureSeedPlan,
  getSeedExclusionReason,
  normalizeArchitecture,
  validateArchitectureCatalog,
} from "@/architecture/index.js";

const defaultPaths = { source: "src", features: "src/features", packages: null, tests: null };

function reference(input = {}, featureName = "orders", paths = defaultPaths) {
  const architecture = normalizeArchitecture({ version: 2, ...input });
  return createReferenceArchitecture({ architecture, paths, featureName });
}

function pathsOf(result) {
  return new Set(result.nodes.map(({ path }) => path));
}

function policyNode(result, module, responsibility, suffix = "") {
  return result.nodes.find((node) => node.statePolicy?.module === module &&
    node.statePolicy.responsibility === responsibility && (!suffix || node.path.endsWith(suffix)));
}

function stateDesign(uiEngine, workflowEngine, runtime = null) {
  return createSeedDesign({
    featureNames: ["orders"],
    runtime,
    architecture: {
      version: 2,
      extensions: { "ui-state": true, "workflow-state": true },
      features: { orders: { decisions: {
        "ui-state-engine": uiEngine,
        "workflow-engine": workflowEngine,
      } } },
    },
  });
}

function stateContributionNode(catalog, moduleId, responsibility) {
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
  it.each([
    ["colocated", "src/features/orders/application/state", null],
    ["file", "src/features/orders/application/state/orders.selectors.ts", null],
    ["directory", "src/features/orders/application/state/selectors", "src/features/orders/application/state/selectors/selectors.ts"],
  ])("composes application-state selector placement %s independently", (choice, structuralPath, baseFilePath) => {
    const result = reference({
      extensions: { "client-state": true },
      decisions: { "state-selectors": choice },
    });
    const paths = pathsOf(result);

    expect(paths.has(structuralPath)).toBe(true);
    const selectorPaths = [...paths].filter((path) => path.startsWith("src/features/orders/application/state/") && path.includes("selectors"));
    expect(selectorPaths).toEqual(choice === "colocated" ? [] : choice === "file" ? [structuralPath] : [structuralPath, baseFilePath]);
    expect([...paths].some((path) => path.startsWith("src/features/orders/ui/store"))).toBe(false);
    expect(policyNode(result, "client-state", "store")).toMatchObject({ role: "state", statePolicy: { engine: "custom", status: "contract-only" } });
    expect(result.decisionRecord.find(({ id }) => id === "ui-state-selectors")).toMatchObject({ active: false, value: "colocated" });
  });

  it.each([
    ["colocated", "src/features/orders/ui/store", null],
    ["file", "src/features/orders/ui/orders.selectors.ts", null],
    ["directory", "src/features/orders/ui/selectors", "src/features/orders/ui/selectors/selectors.ts"],
  ])("composes UI-state selector placement %s without enabling application state", (choice, structuralPath, baseFilePath) => {
    const result = reference({
      extensions: { "ui-state": true },
      decisions: { "ui-state-selectors": choice, "ui-state-engine": "zustand" },
    });
    const paths = pathsOf(result);

    expect(paths.has(structuralPath)).toBe(true);
    const selectorPaths = [...paths].filter((path) => path.startsWith("src/features/orders/ui/") && path.includes("selectors"));
    expect(selectorPaths).toEqual(choice === "colocated" ? [] : choice === "file" ? [structuralPath] : [structuralPath, baseFilePath]);
    expect(paths.has("src/features/orders/application/state")).toBe(false);
    expect(result.nodes.filter(({ statePolicy }) => statePolicy).every(({ statePolicy }) => statePolicy.module === "ui-state")).toBe(true);
    expect(policyNode(result, "ui-state", "store")).toMatchObject({ role: "ui", statePolicy: { engine: "zustand", status: "contract-only" } });
    expect(result.decisionRecord.find(({ id }) => id === "state-selectors")).toMatchObject({ active: false, value: "colocated" });
  });

  it("keeps selector schema options feature-scoped and resolvable", () => {
    const validate = new Ajv({ allErrors: true }).compile(architectureConfigSchema);
    const config = {
      version: 2,
      features: { orders: {
        extensions: { "client-state": true, "ui-state": true, "workflow-state": true },
        decisions: {
          "state-selectors": "directory",
          "ui-state-selectors": "file",
          "ui-state-engine": "zustand",
          "workflow-engine": "xstate",
        },
      } },
    };

    expect(validate(config)).toBe(true);
    const invalid = structuredClone(config);
    invalid.features.orders.decisions["ui-state-selectors"] = "split-file";
    expect(validate(invalid)).toBe(false);
    const result = reference(config);
    expect(pathsOf(result).has("src/features/orders/application/state/selectors")).toBe(true);
    expect(pathsOf(result).has("src/features/orders/ui/orders.selectors.ts")).toBe(true);
  });

  it("preserves custom layer paths and role ownership when UI store and workflow run together", () => {
    const result = reference({
      layers: { application: "usecases", ui: "presentation" },
      extensions: { "ui-state": true, "workflow-state": true },
      decisions: { "ui-state-engine": "zustand", "ui-state-binding": "hooks", "workflow-engine": "xstate" },
    });

    const store = policyNode(result, "ui-state", "store");
    const binding = policyNode(result, "ui-state", "binding");
    const workflow = policyNode(result, "workflow-state", "workflow");
    expect(store).toMatchObject({ path: "src/features/orders/presentation/store", role: "ui", statePolicy: { engine: "zustand", binding: "hooks" } });
    expect(binding).toMatchObject({ path: "src/features/orders/presentation/state-hooks", role: "ui", statePolicy: { responsibility: "binding", engine: "zustand" } });
    expect(workflow).toMatchObject({ path: "src/features/orders/usecases/workflows", role: "application", statePolicy: { engine: "xstate" } });
    expect(workflow.statePolicy).not.toHaveProperty("binding");
    expect(workflow.statePolicy).not.toHaveProperty("writes");
  });

  it("rejects malformed state contracts in the architecture catalog", () => {
    const unknownEngineDecision = structuredClone(architectureDecisionCatalog);
    unknownEngineDecision.modules["ui-state"].state.engineDecision = "missing-engine-decision";
    expect(() => validateArchitectureCatalog(unknownEngineDecision))
      .toThrow(/modules\.ui-state\.state: decision missing-engine-decision must belong to this module/);

    const wrongModuleDecision = structuredClone(architectureDecisionCatalog);
    wrongModuleDecision.modules["ui-state"].state.engineDecision = "workflow-engine";
    expect(() => validateArchitectureCatalog(wrongModuleDecision))
      .toThrow(/modules\.ui-state\.state: decision workflow-engine must belong to this module/);

    const unsupportedResponsibility = structuredClone(architectureDecisionCatalog);
    const selectorNode = stateContributionNode(unsupportedResponsibility, "ui-state", "selector");
    selectorNode.stateRole = "reducer";
    expect(() => validateArchitectureCatalog(unsupportedResponsibility))
      .toThrow(new RegExp(`nodes\\.${selectorNode.nodeId}: stateRole requires a supported responsibility and a state owner`));

    const nonUiBinding = structuredClone(architectureDecisionCatalog);
    const bindingNode = stateContributionNode(nonUiBinding, "ui-state", "binding");
    bindingNode.path = "{application}/state-hooks";
    bindingNode.role = "application";
    expect(() => validateArchitectureCatalog(nonUiBinding))
      .toThrow(new RegExp(`nodes\\.${bindingNode.nodeId}: state bindings belong to UI`));

    const unknownApiEngine = structuredClone(architectureDecisionCatalog);
    unknownApiEngine.stateApis[0].engine = "missing-engine";
    expect(() => validateArchitectureCatalog(unknownApiEngine)).toThrow(/stateApis: invalid package API classification/);

    const unknownApiKind = structuredClone(architectureDecisionCatalog);
    unknownApiKind.stateApis[0].kind = "transition";
    expect(() => validateArchitectureCatalog(unknownApiKind)).toThrow(/stateApis: invalid package API classification/);
  });

  it("resolves inherited state choices, removes locally disabled nodes and rejects inactive explicit choices", () => {
    const architecture = {
      version: 2,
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

  it("lets optional selector files be omitted while preserving their structural boundary", () => {
    const separateFile = reference({
      extensions: { "ui-state": true },
      decisions: { "ui-state-selectors": "file" },
    });
    const optionalFile = separateFile.nodes.find(({ nodeId }) => nodeId === "feature.ui-state-selectors.file.feature-selectors-file");
    expect(optionalFile).toBeDefined();
    expect(getSeedExclusionReason(optionalFile, separateFile)).toBeNull();
    const withoutFile = getArchitectureSeedPlan(separateFile, { selection: {
      excluded: [{ nodeId: optionalFile.nodeId, owner: "orders" }],
    } });
    expect(withoutFile.entries.some(({ path }) => path.endsWith("/orders.selectors.ts"))).toBe(false);
    expect(withoutFile.entries.some(({ path }) => path === "src/features/orders/ui/store")).toBe(true);

    const directoryLayout = reference({ extensions: { "ui-state": true }, decisions: { "ui-state-selectors": "directory" } });
    const selectorDirectory = directoryLayout.nodes.find(({ nodeId }) => nodeId === "feature.ui-state-selectors.directory.state-selectors");
    expect(getSeedExclusionReason(selectorDirectory, directoryLayout)).toMatch(/Required/);
    expect(() => getArchitectureSeedPlan(directoryLayout, { selection: {
      excluded: [{ nodeId: selectorDirectory.nodeId, owner: "orders" }],
    } })).toThrow(/Required/);
  });

  it("expands UI-state presets and records local deviations without changing application state", () => {
    const exact = reference({ features: { orders: {
      extensions: { "ui-state": true },
      presets: { "ui-state": { preset: "selectors", version: 1 } },
    } } });
    expect(exact.presetRecord).toMatchObject([{ module: "ui-state", preset: "selectors", status: "exact" }]);
    expect(exact.decisionRecord.find(({ id }) => id === "ui-state-selectors")).toMatchObject({ value: "directory", source: "preset" });
    expect(policyNode(exact, "ui-state", "selector")).toMatchObject({ role: "ui" });
    expect(exact.nodes.some(({ module }) => module === "client-state")).toBe(false);

    const modified = reference({ features: { orders: {
      extensions: { "ui-state": true },
      presets: { "ui-state": { preset: "selectors", version: 1 } },
      decisions: { "ui-state-binding": "hooks" },
    } } });
    expect(modified.presetRecord).toMatchObject([{ status: "modified", deviations: [
      { id: "ui-state-binding", presetValue: "direct", value: "hooks", source: "feature" },
    ] }]);
    expect(policyNode(modified, "ui-state", "binding")).toMatchObject({ path: "src/features/orders/ui/state-hooks", statePolicy: { binding: "hooks" } });
  });

  it("keeps selected engine contracts out of package dependencies and generated runtime files", () => {
    const custom = createSeedProject(stateDesign("custom", "custom", "react-vite"));
    const adapters = createSeedProject(stateDesign("zustand", "xstate", "react-vite"));
    const packageJson = (project) => JSON.parse(project.entries.find(({ path }) => path === "package.json").content);
    const generatedFiles = (project) => project.entries
      .filter(({ kind, path }) => kind === "file" && path !== ".repoatlas/config.yaml")
      .map(({ path, content }) => [path, content]);

    expect(packageJson(adapters).dependencies).toEqual(packageJson(custom).dependencies);
    expect(packageJson(adapters).dependencies).not.toHaveProperty("zustand");
    expect(packageJson(adapters).dependencies).not.toHaveProperty("xstate");
    expect(generatedFiles(adapters)).toEqual(generatedFiles(custom));

    const structural = createSeedProject(stateDesign("zustand", "xstate"));
    const structuralManifest = structural.entries.find(({ path }) => path === "package.json");
    if (structuralManifest) {
      const dependencies = JSON.parse(structuralManifest.content).dependencies ?? {};
      expect(dependencies).not.toHaveProperty("zustand");
      expect(dependencies).not.toHaveProperty("xstate");
    }
    expect(structural.entries.some(({ path }) => path === "src/features/orders/ui/store")).toBe(true);
    expect(structural.entries.some(({ path }) => path === "src/features/orders/application/workflows")).toBe(true);
  });

  it("keeps state engine API metadata explicitly contract-only", () => {
    expect(architectureDecisionCatalog.stateEngines).toEqual(expect.objectContaining({
      zustand: expect.objectContaining({ status: "contract-only", rawWrites: ["setState"] }),
      xstate: expect.objectContaining({ status: "contract-only" }),
    }));
    expect(architectureDecisionCatalog.stateApis.some(({ package: packageName }) => packageName === "zustand")).toBe(true);
    expect(architectureDecisionCatalog.stateApis.some(({ package: packageName }) => packageName === "xstate")).toBe(true);
  });
});
