import { describe, expect, it } from "vitest";
import ts from "typescript";
import { createSeedDesign, createSeedProject, getArchitectureSeedPlan } from "@/public/architecture.js";

function generated({ explicitPorts = false, layout = "flat", selected = true, starters = true, root = "client" } = {}) {
  return createSeedProject(createSeedDesign({
    applications: { client: { kind: "react-client", root } },
    featureNames: ["orders"],
    architecture: {
      features: { orders: {
        extensions: { "explicit-ports": explicitPorts },
        decisions: { "use-case-organization": layout },
      } },
    },
    selection: { starters, examples: selected ? [{ id: "injected-operation", owner: "orders" }] : [] },
  }));
}

const fileMap = (project) => Object.fromEntries(project.entries.filter((entry) => entry.kind === "file")
  .map((entry) => [entry.path, entry]));
const transpile = (source) => ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText;
const moduleUrl = (source) => `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;

describe("injected-operation seed example", () => {
  it.each([
    [false, "client/src/features/orders/application/use-cases/_injected-operation.types.example.ts"],
    [true, "client/src/features/orders/application/ports/_injected-operation.types.example.ts"],
  ])("uses the resolved %s explicit-ports choice for its contract location", (explicitPorts, contractPath) => {
    const files = fileMap(generated({ explicitPorts }));
    const useCasePath = "client/src/features/orders/application/use-cases/_injected-operation.example.ts";
    const adapterPath = "client/src/features/orders/infrastructure/storage/_in-memory-operation.example.ts";
    const compositionPath = "client/src/features/orders/composition/_injected-operation.example.ts";

    expect(files[contractPath].content).toContain("export interface OperationPort");
    expect(files[contractPath]).toMatchObject({ contentKind: "example", exampleSet: "injected-operation" });
    expect(files[useCasePath].content).toContain("await port.execute(input)");
    expect(files[useCasePath].content).toContain(explicitPorts
      ? 'from "@/features/orders/application/ports/_injected-operation.types.example.js"'
      : 'from "@/features/orders/application/use-cases/_injected-operation.types.example.js"');
    expect(files[adapterPath].content).toContain("new Map<string, string>()");
    expect(files[adapterPath].content).toContain("values.set(input.key, input.value)");
    expect(files[adapterPath].content).toContain("import type { OperationInput, OperationPort }");
    expect(files[adapterPath].content).toContain("createInMemoryOperationAdapter(): {");
    expect(files[adapterPath].content).toContain("return Promise.resolve();");
    expect(files[adapterPath].content).toContain(explicitPorts
      ? 'from "@/features/orders/application/ports/_injected-operation.types.example.js"'
      : 'from "@/features/orders/application/use-cases/_injected-operation.types.example.js"');
    expect(files[compositionPath].content).toContain('from "@/features/orders/application/use-cases/_injected-operation.example.js"');
    expect(files[compositionPath].content).toContain('from "@/features/orders/infrastructure/storage/_in-memory-operation.example.js"');
    expect(files["client/src/features/orders/application/ports/ports.ts"] !== undefined).toBe(explicitPorts);
  });

  it("follows the resolved write-use-case directory and remains absent unless selected", () => {
    const selected = fileMap(generated({ layout: "read-write" }));
    expect(selected["client/src/features/orders/application/write/_injected-operation.example.ts"]?.content)
      .toContain("runInjectedOperation");
    expect(selected["client/src/features/orders/composition/_injected-operation.example.ts"]?.content)
      .toContain('from "@/features/orders/application/write/_injected-operation.example.js"');

    const unselected = fileMap(generated({ selected: false }));
    expect(Object.keys(unselected).some((name) => name.includes("injected-operation"))).toBe(false);
  });

  it("keeps selected example files and directory parents when starters are disabled and the application root is renamed", () => {
    const project = generated({ explicitPorts: true, layout: "read-write", starters: false, root: "portal" });
    const files = fileMap(project);
    const paths = [
      "portal/src/features/orders/application/ports/_injected-operation.types.example.ts",
      "portal/src/features/orders/application/write/_injected-operation.example.ts",
      "portal/src/features/orders/infrastructure/storage/_in-memory-operation.example.ts",
      "portal/src/features/orders/composition/_injected-operation.example.ts",
    ];

    for (const path of paths) expect(files[path]).toBeDefined();
    expect(files[paths[3]].content).toContain('from "@/features/orders/application/write/_injected-operation.example.js"');
    expect(files[paths[3]].content).toContain('from "@/features/orders/infrastructure/storage/_in-memory-operation.example.js"');
    for (const path of ["application/ports", "application/write", "infrastructure/storage", "composition"])
      expect(project.entries.some((entry) => entry.kind === "directory" && entry.path === `portal/src/features/orders/${path}`)).toBe(true);
  });

  it.each([[false, "flat"], [false, "read-write"], [true, "flat"], [true, "read-write"]])(
    "keeps seed plan and runtime composition imports aligned for explicit ports %s and %s use cases", (explicitPorts, layout) => {
      const project = generated({ explicitPorts, layout });
      const plan = getArchitectureSeedPlan(project.references[0], { selection: project.design.selection });
      const path = "client/src/features/orders/composition/_injected-operation.example.ts";

      expect(plan.entries.find((entry) => entry.path === path)?.content).toBe(fileMap(project)[path].content);
    });

  it.each([false, true])("runs the injected operation through its in-memory adapter with explicit ports %s", async (explicitPorts) => {
    const files = fileMap(generated({ explicitPorts }));
    const adapter = transpile(files["client/src/features/orders/infrastructure/storage/_in-memory-operation.example.ts"].content);
    const useCase = transpile(files["client/src/features/orders/application/use-cases/_injected-operation.example.ts"].content);
    const compositionPath = "client/src/features/orders/composition/_injected-operation.example.ts";
    const composition = transpile(files[compositionPath].content)
      .replace('"@/features/orders/application/use-cases/_injected-operation.example.js"', JSON.stringify(moduleUrl(useCase)))
      .replace('"@/features/orders/infrastructure/storage/_in-memory-operation.example.js"', JSON.stringify(moduleUrl(adapter)));
    const module = await import(moduleUrl(composition));

    await expect(module.runInMemoryInjectedOperation()).resolves.toBe("injected operation");
  });
});
