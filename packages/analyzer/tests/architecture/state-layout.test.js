import { describe, expect, it } from "vitest";

import { createReferenceArchitecture, createSeedDesign, createSeedProject } from "@/public/architecture.js";
import { resolveArchitecturePath } from "@/domain/architecture/node-inspection.js";

const architecture = {
  extensions: { "client-state": true, "ui-state": true, "workflow-state": true },
  decisions: { "state-engine": "zustand", "state-binding": "hooks", "workflow-engine": "xstate" },
};

describe("predictable state containers", () => {
  const bindings = [
    { module: "client-state", prefix: "state", path: "features/orders/presentation/hooks/application-state", owner: "orders" },
    { module: "ui-state", prefix: "ui-state", path: "features/orders/presentation/hooks/ui-state", owner: "orders" },
    { module: "global-state", prefix: "global-state", path: "app/hooks/global-state", owner: "repository" },
  ];

  it.each(bindings)("materializes the selected $module custom binding independently of starters", ({ module, prefix, path, owner }) => {
    for (const starters of [true, false]) for (const binding of ["direct", "hooks"]) {
      const project = createSeedProject(createSeedDesign({ featureNames: ["orders", "billing"],
        applications: { shop: { kind: "react-client", root: "apps/shop" } }, selection: { starters }, architecture: {
          layers: { ui: "presentation" },
          extensions: { [module]: true },
          decisions: { [`${prefix}-engine`]: "custom", [`${prefix}-binding`]: binding, "ui-hooks": "colocated" },
        } }));
      const directory = `apps/shop/src/${path}`;
      const entries = project.entries.filter((entry) => entry.path === directory || entry.path.startsWith(`${directory}/`));
      if (binding === "direct") {
        expect(entries).toEqual([]);
        continue;
      }
      expect(entries.map((entry) => entry.path)).toEqual([directory, `${directory}/.gitkeep`]);
      expect(entries[0]).toMatchObject({ kind: "directory", owner, required: false, presence: "optional",
        statePolicy: { module, responsibility: "binding", engine: "custom", binding: "hooks" } });
      expect(entries[1]).toMatchObject({ kind: "file", contentKind: "structural", required: false,
        templateId: "seed.directory-marker", templateVersion: 1 });
      expect(project.entries.some((entry) => entry.path === directory.slice(0, directory.lastIndexOf("/")))).toBe(true);
    }
  });

  it.each(bindings)("replaces the $module binding marker with generated Zustand source", ({ module, prefix, path }) => {
    const project = createSeedProject(createSeedDesign({ featureNames: ["orders"], architecture: {
      layers: { ui: "presentation" }, extensions: { [module]: true },
      decisions: { [`${prefix}-engine`]: "zustand", [`${prefix}-binding`]: "hooks" },
    } }));
    const directory = `client/src/${path}`;
    expect(project.entries.some((entry) => entry.path === directory)).toBe(true);
    expect(project.entries.some((entry) => entry.path.startsWith(`${directory}/`) && entry.path.endsWith(".ts"))).toBe(true);
    expect(project.entries.some((entry) => entry.path === `${directory}/.gitkeep`)).toBe(false);
  });

  it.each(["colocated", "directory"])("keeps definitions, %s selectors and React adapters in distinct containers", (selectors) => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: {
      ...architecture, decisions: { ...architecture.decisions, "state-selectors": selectors, "ui-state-selectors": selectors },
    } });
    const paths = reference.nodes.map((node) => node.path);
    for (const suffix of ["application/state/store", "application/state/workflows", "ui/state/store"]) {
      expect(paths).toContain(`src/features/orders/${suffix}`);
    }
    expect(paths.some((path) => /state-runtime|workflow-runtime|state\/runtime/.test(path))).toBe(false);
    expect(paths.includes("src/features/orders/ui/state/selectors")).toBe(selectors === "directory");
    expect(paths.includes("src/features/orders/application/state/selectors")).toBe(selectors === "directory");
    for (const [owner, module] of [["application-state", "client-state"], ["ui-state", "ui-state"], ["workflow-state", "workflow-state"]]) {
      const providerPath = `src/features/orders/ui/providers/${owner}`;
      expect(reference.nodes.find((node) => node.path === providerPath)).toMatchObject({ required: false, presence: "optional" });
      expect(resolveArchitecturePath(reference, `${providerPath}/custom-context.ts`, "file").node.statePolicy)
        .toMatchObject({ module, responsibility: "runtime" });
      expect(resolveArchitecturePath(reference, `src/features/orders/ui/hooks/${owner}/custom-hook.ts`, "file").node.statePolicy)
        .toMatchObject({ module, responsibility: "binding" });
    }
    expect(resolveArchitecturePath(reference, "src/features/orders/ui/providers/unowned/helper.ts", "file").kind).toBe("unrecognized");
  });

  it("does not add state or provider containers to an ordinary React feature", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    expect(reference.nodes.some((node) => /\/(?:state|providers)(?:\/|$)/.test(node.path) && node.owner === "orders")).toBe(false);
  });

  it.each(["custom", "react", "zustand"])("explains the selected %s UI implementation in seed source", (engine) => {
    const project = createSeedProject(createSeedDesign({ applications: { client: { kind: "react-client", root: "client" } }, featureNames: ["orders"], architecture: {
      extensions: { "ui-state": true }, decisions: { "ui-state-engine": engine },
    } }));
    const model = project.entries.find((entry) => entry.path === "client/src/features/orders/ui/state/store/state.ts");
    expect(model.content).toMatch(/UI|ui-state/);
    expect(model.content).toMatch(/\/\*|\/\//);
    expect(model.content).not.toContain("prototype");
  });
});
