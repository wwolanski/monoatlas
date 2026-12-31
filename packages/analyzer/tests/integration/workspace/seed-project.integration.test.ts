/*
 * @scenario-id monoatlas-analyzer-workspace-seed-project
 * @targets package:analyzer
 * @scenario checks TypeScript module extensions added to a generated feature
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: checks TypeScript module extensions added to a generated feature
 */

import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { linkWorkspaceNodeModules } from "#tests/support/link-workspace-node-modules.js";
import { seedJson, seedObject } from "#tests/support/seed-json.js";
import { analyzeRepository, inspectRepositoryPath } from "@monoatlas/analyzer";
import { createSeedDesign, createSeedProject, normalizeSeedSelection, architectureDecisionCatalog } from "@monoatlas/analyzer/architecture";
import { loadConfig } from "@monoatlas/analyzer/config";
import { seedWorkspace, planRepositoryChange } from "@monoatlas/analyzer/workspace";


const roots: string[] = [];
function repository() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-seed-project-"));
  roots.push(root);
  return root;
}
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));
const clientApplication = { client: { kind: "react-client" as const, root: "client" } };
const createClientSeedDesign = (options = {}) => createSeedDesign({ applications: clientApplication, ...options });
const seedClientWorkspace = (root: string, options = {}) => seedWorkspace(root, { applications: clientApplication, ...options });

describe("portable seed projection", () => {
  it("checks TypeScript module extensions added to a generated feature", async () => {
    const root = repository();
    seedClientWorkspace(root, { featureName: "orders", selection: { starters: true } });
    linkWorkspaceNodeModules(root);
    const files = ["mts", "cts"].map((extension) => `client/src/features/orders/domain/value.${extension}`);
    for (const file of files) {
      fs.writeFileSync(path.join(root, file), "export const value: any = 1;\n");
    }
    const invalid = await analyzeRepository({ root, command: "lint", eslintArgs: ["--eslint-only"] });
    expect(invalid.errors).toEqual([]);
    expect(invalid.diagnostics.filter((entry) => entry.ruleId === "@typescript-eslint/no-explicit-any")
      .map((entry) => entry.location?.file).sort()).toEqual([...files].sort());
    for (const file of files) {
      fs.writeFileSync(path.join(root, file), "export const value: number = 1;\n");
    }
    const valid = await analyzeRepository({ root, command: "lint", eslintArgs: ["--eslint-only"] });
    expect(valid.errors).toEqual([]);
    expect(valid.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
  });

  it("renders equivalent key and instance order into identical file contents", () => {
    const left = createClientSeedDesign({ featureNames: ["orders", "billing"], architecture: {
      extensions: { "backend-integration": true }, decisions: { "api-operations": "read-write", "api-contracts": "dto" },
    } });
    const right = createClientSeedDesign({ featureNames: ["billing", "orders"], architecture: {
      decisions: { "api-contracts": "dto", "api-operations": "read-write" }, extensions: { "backend-integration": true },
    } });
    expect(JSON.stringify(left)).toBe(JSON.stringify(right));
    expect(createSeedProject(left).entries).toEqual(createSeedProject(right).entries);
  });
  it("renders every decision option with its selected modules and valid content fingerprints", () => {
    const extensions = Object.fromEntries(Object.keys(architectureDecisionCatalog.extensions).map((id) => [id, true]));
    for (const [id, decision] of Object.entries(architectureDecisionCatalog.decisions)) {
      for (const value of Object.keys(decision.options)) {
        const decisions: Record<string, string> = { "global-state-engine": "zustand", ...(decision.scope === "feature" ? {} : { [id]: value }) };
        const featureDecisions: Record<string, string> = { "ui-state-engine": "zustand" };
        if (decision.scope === "feature") featureDecisions[id] = value;
        else decisions[id] = value;
        for (const [requiredId, allowed] of Object.entries(decision.options[value].requiresDecisions ?? {})) {
          const target = architectureDecisionCatalog.decisions[requiredId].scope === "feature" ? featureDecisions : decisions;
          if (!allowed.includes(target[requiredId])) target[requiredId] = allowed[0];
        }
        const project = createSeedProject(createClientSeedDesign({ featureNames: ["orders"], architecture: {
          extensions, decisions, features: { orders: { decisions: featureDecisions } },
        }, selection: { starters: true } }));
        expect(new Set(project.entries.map((entry) => entry.path)).size).toBe(project.entries.length);
        const byPath = new Map(project.entries.map((entry) => [entry.path, entry]));
        const missingParents = project.entries.map((entry) => path.posix.dirname(entry.path))
          .filter((parent) => parent !== "." && byPath.get(parent)?.kind !== "directory");
        expect(missingParents).toEqual([]);
        const files = project.entries.filter((entry) => entry.kind === "file");
        expect(files.map(({ path, contentFingerprint }) => [path, contentFingerprint])).toEqual(files.map((entry) => [
          entry.path, createHash("sha256").update(entry.content!).digest("hex"),
        ]));
        const store = byPath.get("client/src/features/orders/application/state/store/store.ts")!.content!;
        const isZustand = featureDecisions["state-engine"] === "zustand";
        const provider = byPath.get("client/src/features/orders/ui/providers/application-state/application-state-provider.tsx")?.content ?? "";
        expect(store.includes("export function createApplicationState()")).toBe(isZustand);
        expect(store.includes('from "zustand/vanilla"')).toBe(isZustand);
        expect(provider.includes("useState(createApplicationState)")).toBe(isZustand);
        expect(store.includes("With colocated selectors, keep pure derived reads beside this store")).toBe(!isZustand);
      }
    }
  });

  it("keeps native UI state and atomic Zustand subscriptions independent across feature owners", () => {
    const project = createSeedProject(createClientSeedDesign({ featureNames: ["orders", "billing"], architecture: {
      extensions: { "client-state": true, "ui-state": true },
      features: {
        orders: { decisions: { "state-engine": "zustand", "state-subscriptions": "atomic", "state-binding": "hooks" } },
        billing: { decisions: { "ui-state-engine": "zustand", "ui-state-subscriptions": "atomic", "ui-state-binding": "direct" } },
      },
    }, selection: { examples: [
      { id: "cart-state", owner: "orders" }, { id: "product-filters", owner: "orders" },
      { id: "order-draft", owner: "billing" },
    ] } }));
    const byPath = new Map(project.entries.map((entry) => [entry.path, entry]));
    expect(byPath.get("client/src/features/orders/composition/_product-filters.example.tsx")?.content)
      .toContain("<ProductList />");
    expect(byPath.get("client/src/features/orders/ui/state/store/_product-filters.example.ts")?.content).toContain("productFiltersReducer");
    expect(byPath.get("client/src/features/orders/ui/hooks/application-state/_use-cart.example.ts")?.content)
      .toContain("useStore(useCartStore(), selectCartItems)");
    expect(byPath.get("client/src/features/billing/ui/state/store/_order-draft-store.example.ts")?.content).toContain("createOrderDraftState");
    expect(byPath.get("client/src/features/billing/ui/components/_order-draft-form.example.tsx")?.content)
      .toContain("useStore(store, selectDeliveryInstructions)");
    expect([...byPath.keys()].some((entryPath) => entryPath.startsWith("client/src/features/billing/ui/providers/application-state/"))).toBe(false);
    expect(byPath.has("client/src/features/orders/ui/providers/ui-state/_product-filters-provider.example.tsx")).toBe(true);
    expect(byPath.has("client/src/features/billing/ui/hooks/ui-state/_use-order-draft.example.ts")).toBe(false);
  });

  it("keeps add-feature plans structural and leaves the runnable runtime untouched", () => {
    const root = repository();
    seedClientWorkspace(root, { featureName: "orders", selection: { starters: true } });
    const runtimeFiles = ["domain/greeting.ts", "application/use-cases/greet.ts", "ui/components/greeting-form.tsx"]
      .map((relative) => `client/src/features/orders/${relative}`);
    const runtimeContents = runtimeFiles.map((file) => fs.readFileSync(path.join(root, file), "utf8"));
    const plan = planRepositoryChange({ root, change: { kind: "add-feature", scope: { kind: "application", applicationId: "client" }, feature: "billing" } });
    const projection = createSeedProject(createClientSeedDesign({ featureNames: ["billing"], selection: { starters: true } })).entries
      .filter((entry) => entry.path.startsWith("client/src/features/billing") && entry.templateId !== "seed.runtime.react-vite");
    expect(plan.status).toBe("reviewable");
    expect(plan.operations.map((entry) => entry.path).sort()).toEqual([
      ".monoatlas/config.yaml",
      ...projection.map((entry) => entry.path), "client/src/features/billing/index.ts",
    ].sort());
    expect(plan.operations.some((entry) => entry.path.includes("greeting"))).toBe(false);
    for (const file of projection.filter((entry) => entry.kind === "file")) {
      expect(plan.operations.find((entry) => entry.path === file.path)).toMatchObject({ contents: file.content, templateVersion: file.templateVersion });
    }
    expect(runtimeFiles.map((file) => fs.readFileSync(path.join(root, file), "utf8"))).toEqual(runtimeContents);
  });

  it("preserves removed and edited source files on a repeated seed", () => {
    const root = repository();
    seedClientWorkspace(root, { featureName: "orders", selection: { starters: true } });
    const file = path.join(root, "client/src/app/routes/routes.ts");
    fs.unlinkSync(file);
    expect(() => seedClientWorkspace(root, { featureName: "orders", selection: { starters: true } })).toThrow("explicit change plan");
    expect(fs.existsSync(file)).toBe(false);
    fs.writeFileSync(file, "// User-owned routing\n");
    expect(() => seedClientWorkspace(root, { featureName: "orders", selection: { starters: true } })).toThrow("different content");
    expect(fs.readFileSync(file, "utf8")).toBe("// User-owned routing\n");
  });

  it("keeps API organization within its module when another responsibility needs repair", () => {
    const root = repository();
    seedClientWorkspace(root, { featureName: "orders", architecture: { extensions: { "backend-integration": true, "client-state": true } },
      selection: { starters: true } });
    fs.rmSync(path.join(root, "client/src/features/orders/application/state"), { recursive: true });
    const plan = planRepositoryChange({ root, change: { kind: "organize-api", scope: { kind: "application", applicationId: "client" }, feature: "orders", decisions: { "api-operations": "read-write" } } });
    const creates = plan.operations.filter((entry) => ["create-file", "create-directory"].includes(entry.kind));
    expect(creates).toEqual([]);
    expect(plan.operations.some((entry) => entry.path.startsWith("client/src/features/orders/application/state"))).toBe(false);
  });

  it("preserves scaffolding preferences for a retired API variant without blocking its plan", () => {
    const root = repository();
    const selection = { excluded: [{ nodeId: "feature.api-dto", owner: "orders" }] };
    seedClientWorkspace(root, { featureName: "orders", architecture: {
      extensions: { "backend-integration": true }, decisions: { "api-contracts": "dto" },
    }, selection });
    const plan = planRepositoryChange({ root, change: { kind: "organize-api", scope: { kind: "application", applicationId: "client" }, feature: "orders", decisions: { "api-contracts": "colocated" } } });
    expect(plan.status).not.toBe("blocked");
    expect(plan.targetContract.applications.client.scaffolding).toHaveProperty("selection.excluded", selection.excluded);
    expect(plan.operations.filter((entry) => entry.kind === "create-file")).toEqual([]);
  });

  it("validates complete design documents and independently versioned scaffolding", () => {
    const design = createClientSeedDesign();
    for (const key of ["apiVersion", "catalogFingerprint", "architecture", "applications", "paths", "selection"]) {
      const incomplete = structuredClone(design);
      Reflect.deleteProperty(incomplete, key);
      expect(() => createSeedProject(incomplete)).toThrow("requires");
    }
    const rootForInvalid = repository();
    for (const invalid of [null, { ...design, architecture: null }, { ...design, featureNames: null },
      { ...design, selection: { excluded: null, examples: [] } }]) {
      expect(() => seedClientWorkspace(rootForInvalid, { design: invalid })).toThrow(TypeError);
      expect(fs.readdirSync(rootForInvalid)).toEqual([]);
    }
    expect(() => createClientSeedDesign({ selection: { excluded: [{ nodeId: "unknown.role", owner: "repository" }] } })).toThrow("Unknown seed node");
    expect(() => createClientSeedDesign({ selection: { excluded: [{ nodeId: "feature.domain-model", owner: "missing" }] } })).toThrow("not a selected feature");
    const canonical = createClientSeedDesign({ featureNames: ["orders"], selection: { excluded: [
      { nodeId: "repository.shared-domain-dir", owner: "repository" }, { nodeId: "repository.shared-domain", owner: "repository" },
    ] } });
    expect(canonical.selection.excluded).toEqual([{ nodeId: "repository.shared-domain-dir", owner: "repository" }]);
    const multiFeature = createClientSeedDesign({ featureNames: ["billing", "orders"] });
    const reopened = createClientSeedDesign({ architecture: multiFeature.architecture, applications: multiFeature.applications,
      paths: { packages: multiFeature.paths.packages }, selection: multiFeature.selection });
    expect(Object.keys(reopened.architecture.features)).toEqual(["billing", "orders"]);
    const reopenedProject = createSeedProject(reopened);
    expect(reopenedProject.references).toHaveLength(2);
    expect(reopenedProject.entries.some(({ path }) => path === "client/src/features/billing/index.ts")).toBe(true);
    expect(reopenedProject.entries.some(({ path }) => path === "client/src/features/orders/index.ts")).toBe(true);
    const invalid = structuredClone(multiFeature);
    Reflect.set(invalid, "apiVersion", "monoatlas.seed-design/v999");
    expect(() => createSeedProject(invalid))
      .toThrow("Expected monoatlas.seed-design/v2. Export a new seed design.");
    const root = repository();
    seedClientWorkspace(root);
    const file = path.join(root, ".monoatlas/config/applications/client.yaml");
    const config = seedJson(fs.readFileSync(file, "utf8"));
    seedObject(config, "scaffolding").version = 999;
    fs.writeFileSync(file, JSON.stringify(config));
    expect(() => loadConfig(root)).toThrow("applications.client.scaffolding.version");
  });

  it("keeps repository areas shared and optional base files local to their feature owner", () => {
    const design = createClientSeedDesign({ featureNames: ["billing", "orders"], selection: { starters: true, excluded: [
      { nodeId: "repository.shared-domain-dir", owner: "repository" },
      { nodeId: "feature.domain-model", owner: "orders" },
    ] } });
    const project = createSeedProject(design);
    expect(project.entries.some((entry) => entry.path === "client/src/shared/domain")).toBe(false);
    expect(project.entries.some((entry) => entry.path === "client/src/features/orders/domain/model.ts")).toBe(false);
    expect(project.entries.some((entry) => entry.path === "client/src/features/billing/domain/model.ts")).toBe(true);
  });

  it("rejects architecture contributions, examples and required roots as persisted exclusions", () => {
    const architecture = { extensions: { "backend-integration": true }, decisions: { "use-case-organization": "flat" } };
    const forbidden = [
      ["feature.use-case-organization.flat.application-use-cases", "orders"],
      ["feature.storage-dir", "orders"],
      ["feature.composition", "orders"],
      ["transport.shared-http", "repository"],
      ["repository.features", "repository"],
      ["feature.public-entry", "orders"],
      ["feature.example.inventory-reservation.directory", "orders"],
    ];
    for (const [nodeId, owner] of forbidden) {
      const selection = { excluded: [{ nodeId, owner }] };
      expect(() => normalizeSeedSelection(selection), nodeId).toThrow(TypeError);
      expect(() => createClientSeedDesign({ featureNames: ["orders"], architecture, selection }), nodeId).toThrow(TypeError);
    }

    const optionalFile = { excluded: [{ nodeId: "feature.domain-model", owner: "orders" }] };
    expect(() => normalizeSeedSelection(optionalFile)).not.toThrow();
    expect(() => createSeedProject(createClientSeedDesign({ featureNames: ["orders"], selection: optionalFile }))).not.toThrow();
  });

  it("preserves valid optional file preferences while their authored option or extension is inactive", () => {
    const flat = createClientSeedDesign({ featureNames: ["orders"], architecture: { decisions: { "use-case-organization": "flat" } },
      selection: { excluded: [{ nodeId: "feature.use-cases", owner: "orders" }] } });
    const readWrite = createClientSeedDesign({ featureNames: ["orders"], architecture: { decisions: { "use-case-organization": "read-write" } },
      selection: { excluded: [...flat.selection.excluded,
        { nodeId: "feature.app-queries", owner: "orders" }, { nodeId: "feature.app-commands", owner: "orders" }] } });
    const readWriteProject = createSeedProject(readWrite);
    expect(readWrite.selection.excluded).toEqual(expect.arrayContaining([...flat.selection.excluded]));
    expect(readWriteProject.entries.some((entry) => entry.path.endsWith("/application/use-cases/use-cases.ts"))).toBe(false);
    expect(readWriteProject.entries.some((entry) => entry.path.endsWith("/application/read/queries.ts"))).toBe(false);
    expect(readWriteProject.entries.some((entry) => entry.path.endsWith("/application/write/commands.ts"))).toBe(false);
    const flatAgain = createClientSeedDesign({ featureNames: ["orders"], architecture: { decisions: { "use-case-organization": "flat" } },
      selection: readWrite.selection });
    expect(createSeedProject(flatAgain).entries.some((entry) => entry.path.endsWith("/application/use-cases/use-cases.ts"))).toBe(false);
    expect(flatAgain.selection.excluded).toEqual(readWrite.selection.excluded);
    const readWriteAgain = createClientSeedDesign({ featureNames: ["orders"], architecture: { decisions: { "use-case-organization": "read-write" } },
      selection: flatAgain.selection });
    expect(createSeedProject(readWriteAgain).entries.some((entry) => entry.path.endsWith("/application/read/queries.ts"))).toBe(false);
    expect(createSeedProject(readWriteAgain).entries.some((entry) => entry.path.endsWith("/application/write/commands.ts"))).toBe(false);

    const backend = createClientSeedDesign({ featureNames: ["orders"], architecture: { extensions: { "backend-integration": true } },
      selection: { starters: true, excluded: [{ nodeId: "feature.api-gateway", owner: "orders" }] } });
    const noBackend = createClientSeedDesign({ featureNames: ["orders"], selection: backend.selection });
    expect(noBackend.selection.excluded).toEqual(backend.selection.excluded);
    expect(createSeedProject(noBackend).entries.some((entry) => entry.path.endsWith("/infrastructure/api/gateway.ts"))).toBe(false);
    const backendAgain = createClientSeedDesign({ featureNames: ["orders"], architecture: { extensions: { "backend-integration": true } },
      selection: noBackend.selection });
    const backendAgainPaths = createSeedProject(backendAgain).entries.map((entry) => entry.path);
    expect(backendAgain.selection.excluded).toEqual(backend.selection.excluded);
    expect(backendAgainPaths).toContain("client/src/features/orders/infrastructure/api");
    expect(backendAgainPaths).not.toContain("client/src/features/orders/infrastructure/api/gateway.ts");
  });

  it("generates an explicitly selected domain example that passes all providers", async () => {
    const root = repository();
    const seed = seedClientWorkspace(root, { featureName: "orders", selection: { examples: [{ id: "inventory-reservation", owner: "orders" }] } });
    linkWorkspaceNodeModules(root);
    expect(seed.projection.some((entry: { contentKind?: string; path: string }) => entry.contentKind === "example")).toBe(true);
    const result = await analyzeRepository({ root });
    expect(result.errors, JSON.stringify(result.errors)).toEqual([]);
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    expect(result.ok).toBe(true);
    expect(fs.readFileSync(path.join(root, "client/src/app/main.ts"), "utf8")).toContain("createRoot");
    expect(seed.projection.some((entry: { contentKind?: string; path: string }) => entry.path === "client/src/app/main.ts")).toBe(true);
  });

  it("recognizes active base files with persisted exclusions for inactive variants", async () => {
    const root = repository();
    const selection = { excluded: [
      { nodeId: "feature.api-dto", owner: "orders" },
      { nodeId: "feature.domain-model", owner: "orders" },
    ] };
    seedClientWorkspace(root, { featureNames: ["orders", "billing"], architecture: {
      extensions: { "backend-integration": true },
    }, selection: { starters: true, ...selection } });
    linkWorkspaceNodeModules(root);
    const result = await analyzeRepository({ root });
    expect(result.errors).toEqual([]);
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error").map(({ ruleId, location }) => ({ ruleId, file: location?.file })))
      .toEqual(["billing", "orders"].map((owner) => ({ ruleId: "API-029", file: `client/src/features/${owner}/infrastructure/api` })));
    expect(result.ok).toBe(false);
    const gatewayPath = "client/src/features/orders/infrastructure/api/gateway.ts";
    const gateway = inspectRepositoryPath({ root, target: gatewayPath });
    expect(gateway).toMatchObject({
      status: "declared",
      existence: { exists: true, kind: "file" },
      node: expect.objectContaining({ nodeId: "feature.api-gateway", owner: "orders", path: gatewayPath }),
    });
    const billingModelPath = "client/src/features/billing/domain/model.ts";
    const billingModel = inspectRepositoryPath({ root, target: billingModelPath });
    expect(billingModel).toMatchObject({
      status: "declared",
      existence: { exists: true, kind: "file" },
      node: expect.objectContaining({ nodeId: "feature.domain-model", owner: "billing", path: billingModelPath }),
    });
    expect(fs.existsSync(path.join(root, "client/src/features/orders/domain/model.ts"))).toBe(false);
    expect(loadConfig(root).applications.client.scaffolding).toHaveProperty("selection.excluded", selection.excluded);
  });
});
