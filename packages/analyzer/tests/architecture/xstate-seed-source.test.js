import ts from "typescript";
import { describe, expect, it } from "vitest";

import { createSeedDesign, createSeedProject } from "@/architecture/index.js";

function generated({ examples = true, paths, features = ["orders"], hooks = "directory", state = false, query = false } = {}) {
  return createSeedProject(createSeedDesign({
    featureNames: features,
    ...(paths ? { paths } : {}),
    architecture: {
      extensions: { "workflow-state": true, ...(state ? { "client-state": true } : {}),
        ...(query ? { "backend-integration": true, "server-cache": true } : {}) },
      decisions: { "workflow-engine": "xstate", "ui-hooks": hooks,
        ...(state ? { "state-engine": "zustand" } : {}),
        ...(query ? { "server-cache-library": "tanstack-query" } : {}) },
    },
    selection: { examples: examples ? features.map((owner) => ({ id: "xstate-workflow", owner })) : [] },
  }));
}

const files = (project) => Object.fromEntries(project.entries.filter((entry) => entry.kind === "file")
  .map((entry) => [entry.path, entry.content]));

describe("XState seed runtime", () => {
  it("generates actor logic, injected effects and instance providers without the optional panel", () => {
    const output = files(generated({ examples: false }));
    const base = "src/features/orders";
    const machine = output[`${base}/application/workflows/workflow.ts`];
    expect(machine).toContain("export const workflowMachine = setup({");
    expect(machine).toContain("input.executeWorkflow(input.request, input.attempt, signal)");
    expect(machine).toContain('CANCEL: { target: "cancelled" }');
    expect(machine).toContain('RETRY: { target: "running", actions: "retryRequest" }');
    expect(machine).not.toMatch(/from "react"|fetch\(|setTimeout\(|createActor\(/);
    expect(output[`${base}/composition/workflow-provider.tsx`])
      .toContain("useActorRef(workflowMachine, { input: { executeWorkflow } })");
    expect(output[`${base}/infrastructure/workflow-effects/execute-workflow.ts`])
      .toContain('signal.removeEventListener("abort", abort)');
    expect(output[`${base}/ui/workflow-runtime/workflow-context.ts`]).toContain("createContext<WorkflowActor | null>(null)");
    expect(output[`${base}/composition/state-scope.tsx`]).toContain("<WorkflowProvider>{children}</WorkflowProvider>");
    expect(output[`${base}/ui/hooks/workflow-state/use-workflow.ts`]).toContain("useSelector(useWorkflowActor(), selectWorkflowStatus)");
    expect(output[`${base}/ui/hooks/workflow-state/use-workflow.ts`])
      .toContain('useWorkflowActor(): Pick<WorkflowActor, "send" | "getSnapshot" | "subscribe">');
    expect(output[`${base}/ui/components/workflow-panel.tsx`]).toBeUndefined();
    expect(JSON.parse(output[".repoatlas/knip.json"]).entry).toContain(`${base}/ui/hooks/workflow-state/use-workflow.ts`);
    expect(JSON.parse(output["package.json"]).dependencies).toMatchObject({ xstate: "5.33.3", "@xstate/react": "6.1.0" });
  });

  it.each(["directory", "colocated"])("keeps managed workflow bindings with %s UI hooks", (hooks) => {
    const output = files(generated({ hooks }));
    expect(output["src/features/orders/ui/hooks/workflow-state/use-workflow.ts"]).toContain("useWorkflowActor");
    const panel = output["src/features/orders/ui/components/workflow-panel.tsx"];
    expect(panel).toContain('actor.send({ type: "START", request: "example" })');
    expect(panel).toContain('actor.send({ type: "RETRY" })');
    expect(panel).toContain('actor.send({ type: "CANCEL" })');
    for (const [path, content] of Object.entries(output).filter(([path]) => /\.tsx?$/.test(path))) {
      expect(ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true).parseDiagnostics, path).toEqual([]);
    }
  });

  it("uses resolved source paths and creates independent feature composition", () => {
    const output = files(generated({ paths: { source: "client" }, features: ["orders", "billing"] }));
    for (const owner of ["orders", "billing"]) {
      const provider = output[`client/features/${owner}/composition/workflow-provider.tsx`];
      expect(provider).toContain(`from "@/features/${owner}/application/workflows/workflow.js"`);
      expect(provider).toContain(`from "@/features/${owner}/infrastructure/workflow-effects/execute-workflow.js"`);
      expect(output[`client/features/${owner}/composition/greeting-feature.tsx`]).toContain("<WorkflowPanel />");
    }
  });

  it("composes workflow actors alongside Query and Zustand without sharing their state", () => {
    const output = files(generated({ state: true, query: true }));
    const scope = output["src/features/orders/composition/state-scope.tsx"];
    expect(scope).toContain("WorkflowProvider");
    expect(scope).toContain("ApplicationStateProvider");
    expect(JSON.parse(output["package.json"]).dependencies).toMatchObject({
      xstate: "5.33.3", zustand: "5.0.15", "@tanstack/react-query": expect.any(String),
    });
    expect(output["src/features/orders/application/workflows/workflow.ts"]).not.toMatch(/zustand|tanstack/);
  });
});
