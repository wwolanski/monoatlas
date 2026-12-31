import ts from "typescript";
import { describe, expect, it } from "vitest";

import { createSeedDesign, createSeedProject } from "#src/public/architecture.js";

function generated({ examples = false, root = "client", features = ["orders"], state = false, query = false, starters = true }: {
  examples?: boolean; root?: string; features?: string[]; state?: boolean; query?: boolean; starters?: boolean;
} = {}) {
  return createSeedProject(createSeedDesign({
    applications: { client: { kind: "react-client", root } },
    featureNames: features,
    architecture: {
      extensions: { "workflow-state": true, ...(state ? { "client-state": true } : {}),
        ...(query ? { "backend-integration": true, "server-cache": true } : {}) },
      decisions: { "workflow-engine": "xstate", "ui-hooks": "directory",
        ...(state ? { "state-engine": "zustand" } : {}),
        ...(query ? { "server-cache-library": "tanstack-query" } : {}) },
    },
    selection: { starters, examples: examples ? features.map((owner) => ({ id: "order-fulfillment", owner })) : [] },
  }));
}

const files = (project: ReturnType<typeof createSeedProject>) => Object.fromEntries(project.entries.filter((entry) => entry.kind === "file")
  .map((entry) => [entry.path, entry.content]));

describe("XState seed runtime", () => {
  it("omits optional workflow placeholders in a minimal new design", () => {
    const output = files(generated({ starters: false }));
    expect(output["client/src/features/orders/ui/components/workflow-panel.tsx"]).toBeUndefined();
    expect(output["client/src/features/orders/composition/workflow-scope.tsx"]).toBeUndefined();
  });

  it("generates actor logic, injected effects and neutral starter consumer with optional metadata", () => {
    const output = files(generated({ examples: false }));
    const base = "client/src/features/orders";
    const machine = output[`${base}/application/state/workflows/workflow.ts`];
    expect(output[`${base}/application/state/workflows/workflow.types.ts`]).toContain("workflow-engine=xstate");
    expect(machine).toContain("orders workflow machine: process status and transitions");
    expect(machine).toContain("RETRY begins a failed operation again");
    expect(machine).toContain("export const workflowMachine = setup({");
    expect(machine).toContain("input.executeWorkflow(input.request, input.attempt, signal)");
    expect(machine).toContain('CANCEL: { target: "cancelled" }');
    expect(machine).toContain('RETRY: { target: "running", actions: "retryRequest" }');
    expect(machine).not.toMatch(/from "react"|fetch\(|setTimeout\(|createActor\(/);
    expect(output[`${base}/ui/providers/workflow-state/workflow-provider.tsx`])
      .toContain("WorkflowActorProvider({ children, actor }");
    expect(output[`${base}/ui/providers/workflow-state/workflow-provider.tsx`]).toContain("it does not create workflow lifecycle or effects");
    expect(output[`${base}/composition/workflow-scope.tsx`])
      .toContain("useActorRef(workflowMachine, { input: { executeWorkflow: injectedEffect ?? executeWorkflow } })");
    expect(output[`${base}/composition/workflow-scope.tsx`]).toContain("composition owns one actor and its injected infrastructure effect");
    expect(output[`${base}/infrastructure/workflow-effects/execute-workflow.ts`])
      .toContain('signal.removeEventListener("abort", abort)');
    expect(output[`${base}/infrastructure/workflow-effects/execute-workflow.ts`]).toContain("orders infrastructure adapter");
    expect(output[`${base}/ui/providers/workflow-state/workflow-context.ts`]).toContain("createContext<WorkflowActor | null>(null)");
    expect(output[`${base}/composition/state-scope.tsx`]).toContain("<WorkflowProvider>{children}</WorkflowProvider>");
    expect(output[`${base}/ui/hooks/workflow-state/use-workflow.ts`]).toContain("useSelector(useWorkflowActor(), selectWorkflowStatus)");
    expect(output[`${base}/ui/hooks/workflow-state/use-workflow.ts`])
      .toContain('useWorkflowActor(): Pick<WorkflowActor, "send" | "getSnapshot" | "subscribe">');
    expect(output[`${base}/ui/components/workflow-panel.tsx`]).toContain('actor.send({ type: "START", request: "example" })');
    const panel = generated({ examples: false }).entries.find((entry) => entry.path === `${base}/ui/components/workflow-panel.tsx`);
    expect(panel).toMatchObject({ contentKind: "starter", required: false, presence: "optional" });
    expect(JSON.parse(output[".monoatlas/knip.json"]!)).toHaveProperty("workspaces.client.entry",
      expect.arrayContaining(["src/features/orders/ui/hooks/workflow-state/use-workflow.ts"]));
    expect(JSON.parse(output["client/package.json"]!)).toMatchObject({ dependencies: { xstate: "5.33.3", "@xstate/react": "6.1.0" } });
  });

  it("namespaces and attributes the explicitly selected order-fulfillment example", () => {
    const project = generated({ examples: true });
    const panel = project.entries.find((entry) => entry.exampleSet === "order-fulfillment" &&
      entry.path.endsWith("_order-fulfillment.example.tsx"));
    const effect = project.entries.find((entry) => entry.exampleSet === "order-fulfillment" &&
      entry.path.endsWith("_submit-order.example.ts"));
    expect(panel?.content).toContain("Fulfill order 1042");
    expect(panel?.content).toContain('request: "retry-order-1007"');
    expect(effect?.content).toContain("Inventory confirmation timed out.");
    const composition = project.entries.find((entry) => entry.path ===
      "client/src/features/orders/composition/_order-fulfillment-runtime.example.tsx");
    expect(composition?.content).toContain('import { executeWorkflow } from "@/features/orders/infrastructure/workflow-effects/_submit-order.example.js";');
    expect(composition?.content).not.toContain("executeWorkflow as defaultExecuteWorkflow");
    expect(composition?.content).toContain("executeWorkflow: injectedEffect");
    expect(composition?.content).toContain("executeWorkflow: injectedEffect ?? executeWorkflow");
    const { diagnostics = [] } = ts.transpileModule(composition?.content ?? "", {
      fileName: composition?.path ?? "workflow.tsx", reportDiagnostics: true,
      compilerOptions: { jsx: ts.JsxEmit.Preserve },
    });
    expect(diagnostics).toEqual([]);
    expect(panel).toMatchObject({ contentKind: "example", required: false, exampleSet: "order-fulfillment" });
    expect(panel?.reason).toMatchObject({ code: "selected-example" });
    expect(Array.isArray(panel?.provenance)).toBe(true);
    expect(project.entries.filter((entry) => entry.templateId === "seed.runtime.xstate")
      .every((entry) => entry.exampleSet === "order-fulfillment" && entry.contentKind === "example")).toBe(true);
  });

  it("keeps managed workflow bindings under the fixed UI hooks boundary", () => {
    const output = files(generated());
    expect(output["client/src/features/orders/ui/hooks/workflow-state/use-workflow.ts"]).toContain("useWorkflowActor");
    expect(output["client/src/features/orders/ui/hooks/workflow-state/use-workflow.ts"]).toContain("workflow UI hooks (directory hook placement)");
    const panel = output["client/src/features/orders/ui/components/workflow-panel.tsx"];
    expect(panel).toContain('actor.send({ type: "START", request: "example" })');
    expect(panel).toContain('actor.send({ type: "RETRY" })');
    expect(panel).toContain('actor.send({ type: "CANCEL" })');
    for (const [path, content] of Object.entries(output).filter(([path]) => /\.tsx?$/.test(path))) {
      const { diagnostics = [] } = ts.transpileModule(content!, {
        fileName: path,
        reportDiagnostics: true,
        compilerOptions: { jsx: ts.JsxEmit.Preserve },
      });
      expect(diagnostics, path).toEqual([]);
    }
  });

  it("uses resolved source paths and creates independent feature composition", () => {
    const output = files(generated({ root: "web/client", features: ["orders", "billing"] }));
    for (const owner of ["orders", "billing"]) {
      const provider = output[`web/client/src/features/${owner}/composition/workflow-scope.tsx`];
      expect(provider).toContain(`from "@/features/${owner}/application/state/workflows/workflow.js"`);
      expect(provider).toContain(`from "@/features/${owner}/infrastructure/workflow-effects/execute-workflow.js"`);
      expect(output[`web/client/src/features/${owner}/composition/greeting-feature.tsx`]).toContain("<WorkflowPanel />");
    }
  });

  it("composes workflow actors alongside Query and Zustand without sharing their state", () => {
    const output = files(generated({ state: true, query: true }));
    const scope = output["client/src/features/orders/composition/state-scope.tsx"];
    expect(scope).toContain("WorkflowProvider");
    expect(scope).toContain("ApplicationStateProvider");
    expect(JSON.parse(output["client/package.json"]!)).toMatchObject({ dependencies: {
      xstate: "5.33.3", zustand: "5.0.15", "@tanstack/react-query": expect.any(String),
    } });
    expect(output["client/src/features/orders/application/state/workflows/workflow.ts"]).not.toMatch(/zustand|tanstack/);
  });
});
