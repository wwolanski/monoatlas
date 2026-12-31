import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { collectWorkflowRealization } from "#src/features/analysis/infrastructure/checks/workflow-realization.js";

const roots: string[] = [];
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-workflow-realization-"));
  roots.push(root);
  return root;
}
function write(root: string, file: string, source: string) {
  const absolute = path.join(root, file);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, source);
}
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("workflow realization facts", () => {
  it("keeps actor destructuring separate across the real work scheduler loops", () => {
    const root = process.cwd();
    const definition = "packages/analyzer/src/features/analysis/application/state/workflows/work-machine.ts";
    const consumer = "packages/analyzer/src/features/analysis/composition/workflow-state/work-scheduler.ts";
    const observed = collectWorkflowRealization({ root, definitionFiles: [definition], productionFiles: [consumer], engine: "xstate",
      resolvedImports: [{ source: consumer, specifier: "#src/features/analysis/application/state/workflows/work-machine.js", target: definition }] });
    expect(observed.definitions).toEqual(expect.arrayContaining([expect.objectContaining({ consumers: expect.arrayContaining([
      expect.objectContaining({ path: consumer, symbol: "send" }), expect.objectContaining({ path: consumer, symbol: "getSnapshot" }),
    ]) })]));
  });

  it("links an imported XState machine only when its created actor is started", () => {
    const root = fixture();
    write(root, "src/workflow.ts", `import { createMachine } from "xstate";\nexport const checkoutFlow = createMachine({ initial: "idle", states: { idle: {} } });\n`);
    write(root, "src/actor.ts", `import { createActor } from "xstate";\nimport { checkoutFlow } from "./workflow.js";\nexport const actor = createActor(checkoutFlow);\nactor.start();\n`);
    write(root, "outside/actor.ts", `import { createActor } from "xstate";\nimport { checkoutFlow } from "../src/workflow.js";\nexport const actor = createActor(checkoutFlow);\n`);
    const evidence = collectWorkflowRealization({ root, definitionFiles: ["src/workflow.ts"], productionFiles: ["src/actor.ts"], engine: "xstate" });
    expect(evidence.complete).toBe(true);
    expect(evidence.definitions).toHaveLength(1);
    expect(evidence.definitions[0]?.site).toMatchObject({ path: "src/workflow.ts", symbol: "checkoutFlow" });
    expect(evidence.definitions[0]?.consumers).toMatchObject([{ path: "src/actor.ts", symbol: "start" }]);

    const definitionOnly = collectWorkflowRealization({ root, definitionFiles: ["src/workflow.ts"], productionFiles: [], engine: "xstate" });
    expect(definitionOnly.definitions[0]?.consumers).toEqual([]);
  });

  it("recognizes machines from aliased setup and createMachine without treating setup itself as a machine", () => {
    const root = fixture();
    write(root, "src/workflow.ts", `
      import { setup as configure, createMachine as makeMachine } from "xstate";
      export const options = configure({});
      export const configuredMachine = configure({}).createMachine({ initial: "idle", states: { idle: {} } });
      export const directMachine = makeMachine({ initial: "idle", states: { idle: {} } });
    `);
    const evidence = collectWorkflowRealization({ root, definitionFiles: ["src/workflow.ts"], productionFiles: [], engine: "xstate" });
    expect(evidence.definitions.map(({ site }) => site.symbol)).toEqual(["configuredMachine", "directMachine"]);
  });

  it("recognizes a custom transition object and an imported runtime method, but not a type-only import", () => {
    const root = fixture();
    write(root, "src/workflow.ts", `export const checkoutWorkflow = { initial: "idle", states: { idle: { on: { START: "ready" } } } };\n`);
    write(root, "src/actor.ts", `import { checkoutWorkflow } from "./workflow.js";\ncheckoutWorkflow.start();\n`);
    write(root, "src/types.ts", `import type { checkoutWorkflow } from "./workflow.js";\nvoid checkoutWorkflow;\n`);
    const evidence = collectWorkflowRealization({ root, definitionFiles: ["src/workflow.ts"], productionFiles: ["src/actor.ts", "src/types.ts"], engine: "custom" });
    expect(evidence.definitions).toHaveLength(1);
    expect(evidence.definitions[0]?.consumers).toMatchObject([{ path: "src/actor.ts", symbol: "start" }]);
  });

  it("uses a resolved graph edge for an import whose resolver target is supplied by the caller", () => {
    const root = fixture();
    write(root, "src/workflow.ts", `import { createMachine } from "xstate";\nexport const checkoutFlow = createMachine({ initial: "idle", states: { idle: {} } });\n`);
    write(root, "src/actor.ts", `import { checkoutFlow as flow } from "@workflow";\nimport { createActor } from "xstate";\nconst actor = createActor(flow);\nactor.send({ type: "START" });\n`);
    const evidence = collectWorkflowRealization({ root, definitionFiles: ["src/workflow.ts"], productionFiles: ["src/actor.ts"], engine: "xstate",
      resolvedImports: [{ source: "src/actor.ts", specifier: "@workflow", target: "src/workflow.ts" }] });
    expect(evidence.definitions[0]?.consumers).toMatchObject([{ path: "src/actor.ts", symbol: "send" }]);
  });

  it("recognizes work-scheduler actor creation through returned objects, for-of destructuring, and actual methods", () => {
    const root = fixture();
    write(root, "src/workflow.ts", `import { createMachine } from "xstate"; export const workMachine = createMachine({ initial: "pending", states: { pending: {} } });`);
    write(root, "src/work-scheduler.ts", `
      import { createActor as spawn } from "xstate";
      import { workMachine } from "./workflow.js";
      const workers = plan.map(({ task }) => {
        const actor = spawn(workMachine);
        return { task, actor };
      });
      for (const { actor } of workers) {
        if (actor.getSnapshot().matches("pending")) actor.send({ type: "ready" });
      }
    `);
    const evidence = collectWorkflowRealization({ root, definitionFiles: ["src/workflow.ts"], productionFiles: ["src/work-scheduler.ts"], engine: "xstate" });
    expect(evidence.complete).toBe(true);
    expect(evidence.definitions[0]?.consumers).toMatchObject([
      { path: "src/work-scheduler.ts", symbol: "getSnapshot" }, { path: "src/work-scheduler.ts", symbol: "send" },
    ]);
  });

  it("recognizes direct actor factory chains followed by start or snapshot reads", () => {
    const root = fixture();
    write(root, "src/workflow.ts", `import { createMachine } from "xstate"; export const orders = createMachine({ initial: "idle", states: { idle: {} } });`);
    write(root, "src/runtime.ts", `
      import { createActor as create } from "xstate";
      import { orders } from "./workflow.js";
      export const started = create(orders).start();
      export const current = create(orders).getSnapshot();
    `);
    const evidence = collectWorkflowRealization({ root, definitionFiles: ["src/workflow.ts"], productionFiles: ["src/runtime.ts"], engine: "xstate" });
    expect(evidence.complete).toBe(true);
    expect(evidence.definitions[0]?.consumers).toMatchObject([
      { path: "src/runtime.ts", symbol: "start" }, { path: "src/runtime.ts", symbol: "getSnapshot" },
    ]);
  });

  it("recognizes a started actor created from an imported workflow factory result", () => {
    const root = fixture();
    write(root, "src/cloud-restore.actor.ts", `
      import { setup } from "xstate";
      export function createCloudRestoreMachine(port: unknown) {
        return setup({}).createMachine({ initial: "checking", states: { checking: {} } });
      }
    `);
    write(root, "src/cloud-actors.ts", `
      import { createActor } from "xstate";
      import { createCloudRestoreMachine } from "./cloud-restore.actor.js";
      const actor = createActor(createCloudRestoreMachine(port), { input }).start();
      actor.send({ type: "CANCEL" });
    `);
    const evidence = collectWorkflowRealization({ root, definitionFiles: ["src/cloud-restore.actor.ts"],
      productionFiles: ["src/cloud-actors.ts"], engine: "xstate" });
    expect(evidence.complete).toBe(true);
    expect(evidence.definitions[0]?.site.symbol).toBe("createCloudRestoreMachine");
    expect(evidence.definitions[0]?.consumers).toMatchObject([
      { path: "src/cloud-actors.ts", symbol: "start" }, { path: "src/cloud-actors.ts", symbol: "send" },
    ]);
  });

  it("does not treat a disconnected or shadowed workflow factory result as actor use", () => {
    const root = fixture();
    write(root, "src/workflow.ts", `
      import { setup } from "xstate";
      export function createWorkflow() {
        return setup({}).createMachine({ initial: "idle", states: { idle: {} } });
      }
    `);
    write(root, "src/disconnected.ts", `
      import { createActor } from "xstate";
      import { createWorkflow } from "./workflow.js";
      const actor = createActor(createWorkflow());
    `);
    write(root, "src/shadowed.ts", `
      import { createActor } from "xstate";
      import { createWorkflow } from "./workflow.js";
      function run(createWorkflow: () => unknown) {
        createActor(createWorkflow()).start();
      }
    `);
    const evidence = collectWorkflowRealization({ root, definitionFiles: ["src/workflow.ts"],
      productionFiles: ["src/disconnected.ts", "src/shadowed.ts"], engine: "xstate" });
    expect(evidence.definitions[0]?.consumers).toEqual([]);
    expect(evidence.unresolvedUses.some((reason) => reason.includes("created in src/disconnected.ts"))).toBe(true);
    expect(evidence.unresolvedUses.some((reason) => reason.includes("src/shadowed.ts"))).toBe(false);
  });

  it("rejects type-only and shadowed createActor spellings and leaves unused actor creation unresolved", () => {
    const root = fixture();
    write(root, "src/workflow.ts", `import { createMachine } from "xstate"; export const checkoutFlow = createMachine({ initial: "idle", states: { idle: {} } });`);
    write(root, "src/type-only.ts", `import type { createActor } from "xstate"; import { checkoutFlow } from "./workflow.js"; const actor = createActor(checkoutFlow); actor.start();`);
    write(root, "src/shadowed.ts", `import { createActor } from "xstate"; import { checkoutFlow } from "./workflow.js"; function run(createActor: (value: unknown) => any) { const actor = createActor(checkoutFlow); actor.start(); }`);
    write(root, "src/unused.ts", `import { createActor } from "xstate"; import { checkoutFlow } from "./workflow.js"; const actor = createActor(checkoutFlow); function unrelated(actor: { start(): void }) { actor.start(); }`);
    const evidence = collectWorkflowRealization({ root, definitionFiles: ["src/workflow.ts"],
      productionFiles: ["src/type-only.ts", "src/shadowed.ts", "src/unused.ts"], engine: "xstate" });
    expect(evidence.definitions[0]?.consumers).toEqual([]);
    expect(evidence.unresolvedUses.some((reason) => reason.includes("created in src/unused.ts"))).toBe(true);
    expect(evidence.unresolvedUses.some((reason) => reason.includes("src/type-only.ts"))).toBe(false);
    expect(evidence.unresolvedUses.some((reason) => reason.includes("src/shadowed.ts"))).toBe(false);
  });

  it("links a custom workflow factory call by its imported binding", () => {
    const root = fixture();
    write(root, "src/workflow.ts", `export function createWorkflow() { return { initial: "idle", transitions: { START: "ready" } }; }\n`);
    write(root, "src/actor.ts", `import { createWorkflow } from "./workflow.js";\nexport const checkoutFlow = createWorkflow();\n`);
    const evidence = collectWorkflowRealization({ root, definitionFiles: ["src/workflow.ts"], productionFiles: ["src/actor.ts"], engine: "custom" });
    expect(evidence.definitions).toHaveLength(1);
    expect(evidence.definitions[0]?.site.symbol).toBe("createWorkflow");
    expect(evidence.definitions[0]?.consumers).toMatchObject([{ path: "src/actor.ts", symbol: "createWorkflow" }]);
  });

  it("does not treat an empty named factory as a workflow definition", () => {
    const root = fixture();
    write(root, "src/workflow.ts", `export function createWorkflow() { return {}; }\n`);
    write(root, "src/actor.ts", `import { createWorkflow } from "./workflow.js";\nexport const checkoutFlow = createWorkflow();\n`);
    const evidence = collectWorkflowRealization({ root, definitionFiles: ["src/workflow.ts"], productionFiles: ["src/actor.ts"], engine: "custom" });
    expect(evidence.definitions).toEqual([]);
    expect(evidence.unresolvedDefinitions).toEqual([]);
  });

  it("does not resolve a private definition through an import and reports uncertain computed transition shapes", () => {
    const root = fixture();
    write(root, "src/private.ts", `const checkoutFlow = { initial: "idle", states: { idle: {} } };\n`);
    write(root, "src/private-consumer.ts", `import { checkoutFlow } from "./private.js";\ncheckoutFlow.start();\n`);
    write(root, "src/uncertain.ts", `export function buildFlow(states: object) { return { initial: "idle", ["states"]: states }; }\n`);
    const privateEvidence = collectWorkflowRealization({ root, definitionFiles: ["src/private.ts"], productionFiles: ["src/private-consumer.ts"], engine: "custom" });
    expect(privateEvidence.definitions).toHaveLength(1);
    expect(privateEvidence.definitions[0]?.consumers).toEqual([]);
    const uncertain = collectWorkflowRealization({ root, definitionFiles: ["src/uncertain.ts"], productionFiles: [], engine: "custom" });
    expect(uncertain.definitions).toEqual([]);
    expect(uncertain.complete).toBe(false);
    expect(uncertain.unresolvedDefinitions[0]).toContain("buildFlow");
  });

  it("keeps unreadable inventory entries unresolved", () => {
    const evidence = collectWorkflowRealization({ root: fixture(), definitionFiles: ["src/missing.ts"], productionFiles: [], engine: "custom" });
    expect(evidence.complete).toBe(false);
    expect(evidence.unresolvedDefinitions[0]).toContain("Unable to parse workflow definition source");
  });
});
