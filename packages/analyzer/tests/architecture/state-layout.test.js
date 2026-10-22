import { describe, expect, it } from "vitest";

import { createReferenceArchitecture, createSeedDesign, createSeedProject } from "@/architecture/index.js";
import { resolveArchitecturePath } from "@/architecture/node-inspection.js";

const architecture = {
  extensions: { "client-state": true, "ui-state": true, "workflow-state": true },
  decisions: { "state-engine": "zustand", "state-binding": "hooks", "workflow-engine": "xstate" },
};

describe("predictable state containers", () => {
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
