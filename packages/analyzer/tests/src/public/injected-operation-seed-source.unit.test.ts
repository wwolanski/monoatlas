import ts from "typescript";
import { describe, expect, it } from "vitest";

import { createSeedDesign, createSeedProject, getArchitectureSeedPlan } from "#src/public/architecture.js";

function generated({ explicitPorts = false, backendIntegration = false, httpClient = "shared", featureNames = ["orders"], layout = "flat", selected = true, starters = true, root = "client" } = {}) {
  return createSeedProject(createSeedDesign({
    applications: { client: { kind: "react-client", root } },
    featureNames,
    architecture: {
      decisions: { "http-client": httpClient },
      features: Object.fromEntries(featureNames.map((owner) => [owner, {
        extensions: { "ports-and-adapters": explicitPorts, "backend-integration": backendIntegration },
        decisions: { "use-case-organization": layout },
      }])),
    },
    selection: { starters, examples: selected ? featureNames.map((owner) => ({ id: "injected-operation", owner })) : [] },
  }));
}

const fileMap = (project: ReturnType<typeof generated>) => Object.fromEntries(project.entries.filter((entry) => entry.kind === "file")
  .map((entry) => [entry.path, { ...entry, content: entry.content! }]));
const transpile = (source: string) => ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText;
type RequestOptions = { body: string; signal: AbortSignal };
type Request = { url: string; options: RequestOptions };
type SendRequest = (url: string, options: RequestOptions) => Promise<{ ok: boolean; status: number }>;
interface Adapter {
  execute(input: { key: string; value: string }, options?: { signal: AbortSignal }): Promise<void>;
}
interface OperationExports {
  createInMemoryOperationAdapter(): Adapter & { read(input: { key: string }): string | undefined };
  createHttpOperationAdapter(send: SendRequest): Adapter;
  runInMemoryInjectedOperation(): Promise<string>;
  runHttpInjectedOperation(send: SendRequest): Promise<void>;
}
const moduleUrl = (source: string) => `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;

async function operationModule<K extends keyof OperationExports>(source: string, name: K): Promise<Pick<OperationExports, K>> {
  const loaded: unknown = await import(moduleUrl(source));
  if (typeof loaded !== "object" || loaded === null || typeof Object.getOwnPropertyDescriptor(loaded, name)?.value !== "function") {
    throw new TypeError(`Generated module must export ${name}()`);
  }
  return loaded as Pick<OperationExports, K>;
}

describe("injected-operation seed example", () => {
  it.each([
    [false, "client/src/features/orders/application/use-cases/_injected-operation.types.example.ts"],
    [true, "client/src/features/orders/application/ports/_injected-operation-port.types.example.ts"],
  ])("uses the resolved %s ports-and-adapters choice for its contract location", (explicitPorts, contractPath) => {
    const files = fileMap(generated({ explicitPorts }));
    const useCasePath = "client/src/features/orders/application/use-cases/_injected-operation.example.ts";
    const adapterPath = explicitPorts
      ? "client/src/features/orders/infrastructure/adapters/_in-memory-operation-adapter.example.ts"
      : "client/src/features/orders/infrastructure/storage/_in-memory-operation.example.ts";
    const obsoleteAdapterPath = explicitPorts
      ? "client/src/features/orders/infrastructure/storage/_in-memory-operation.example.ts"
      : "client/src/features/orders/infrastructure/adapters/_in-memory-operation-adapter.example.ts";
    const compositionPath = "client/src/features/orders/composition/_injected-operation.example.ts";

    expect(files[contractPath].content).toContain("export interface OperationPort");
    expect(files[contractPath]).toMatchObject({ contentKind: "example", exampleSet: "injected-operation" });
    expect(files[useCasePath].content).toContain("await port.execute(input, options)");
    expect(files[useCasePath].content).toContain(explicitPorts
      ? 'from "@/features/orders/application/ports/_injected-operation-port.types.example.js"'
      : 'from "@/features/orders/application/use-cases/_injected-operation.types.example.js"');
    expect(files[adapterPath].content).toContain("new Map<string, string>()");
    expect(files[adapterPath].content).toContain("values.set(input.key, input.value)");
    expect(files[adapterPath].content).toContain("import type { OperationInput, OperationPort, OperationOptions }");
    expect(files[adapterPath].content).toContain("createInMemoryOperationAdapter(): OperationPort &");
    expect(files[adapterPath].content).toContain("if (options?.signal?.aborted)");
    expect(files[adapterPath].content).toContain(explicitPorts
      ? 'from "@/features/orders/application/ports/_injected-operation-port.types.example.js"'
      : 'from "@/features/orders/application/use-cases/_injected-operation.types.example.js"');
    expect(files[obsoleteAdapterPath]).toBeUndefined();
    expect(files[compositionPath].content).toContain('from "@/features/orders/application/use-cases/_injected-operation.example.js"');
    expect(files[compositionPath].content).toContain(`from "@/features/orders/infrastructure/${explicitPorts ? "adapters/_in-memory-operation-adapter" : "storage/_in-memory-operation"}.example.js"`);
    expect(files[compositionPath].content).toContain("const adapter = createInMemoryOperationAdapter();");
    expect(files[compositionPath].content).toContain("await runInjectedOperation(adapter,");
    expect(files[compositionPath].content).not.toContain("createOperationAdapter");
    expect(files[compositionPath].content).not.toContain(" as ReturnType");
    const publicEntry = files["client/src/features/orders/index.ts"]?.content;
    expect(publicEntry).toContain("runInMemoryInjectedOperation");
    expect(publicEntry).not.toContain("runHttpInjectedOperation");
    expect(files["client/src/features/orders/application/ports/operations-port.ts"] !== undefined).toBe(explicitPorts);
    expect(files["client/src/features/orders/infrastructure/adapters/_http-operation-adapter.example.ts"] !== undefined).toBe(false);
    expect(files["client/src/shared/http/_injected-operation-http.example.ts"]).toBeUndefined();
    expect(files["client/src/features/orders/index.ts"]?.content).not.toContain("runHttpInjectedOperation");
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
      "portal/src/features/orders/application/ports/_injected-operation-port.types.example.ts",
      "portal/src/features/orders/application/write/_injected-operation.example.ts",
      "portal/src/features/orders/infrastructure/adapters/_in-memory-operation-adapter.example.ts",
      "portal/src/features/orders/composition/_injected-operation.example.ts",
    ];

    for (const path of paths) expect(files[path]).toBeDefined();
    expect(files["portal/src/features/orders/infrastructure/storage/_in-memory-operation-adapter.example.ts"]).toBeUndefined();
    expect(files[paths[3]].content).toContain('from "@/features/orders/application/write/_injected-operation.example.js"');
    expect(files[paths[3]].content).toContain('from "@/features/orders/infrastructure/adapters/_in-memory-operation-adapter.example.js"');
    for (const path of ["application/ports", "application/write", "infrastructure/adapters", "composition"])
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
    const adapterPath = explicitPorts
      ? "client/src/features/orders/infrastructure/adapters/_in-memory-operation-adapter.example.ts"
      : "client/src/features/orders/infrastructure/storage/_in-memory-operation.example.ts";
    const adapter = transpile(files[adapterPath].content);
    const adapterModule = await operationModule(adapter, "createInMemoryOperationAdapter");
    const memory = adapterModule.createInMemoryOperationAdapter();
    await expect(memory.execute({ key: "empty", value: "" })).rejects.toThrow("value must not be empty");
    const controller = new AbortController();
    const pending = memory.execute({ key: "aborted", value: "ignored" }, { signal: controller.signal });
    controller.abort();
    await expect(pending)
      .rejects.toMatchObject({ name: "AbortError" });
    expect(memory.read({ key: "aborted" })).toBeUndefined();
    const useCase = transpile(files["client/src/features/orders/application/use-cases/_injected-operation.example.ts"].content);
    const compositionPath = "client/src/features/orders/composition/_injected-operation.example.ts";
    const composition = transpile(files[compositionPath].content)
      .replace('"@/features/orders/application/use-cases/_injected-operation.example.js"', JSON.stringify(moduleUrl(useCase)))
      .replace(`"@/features/orders/infrastructure/${explicitPorts ? "adapters/_in-memory-operation-adapter" : "storage/_in-memory-operation"}.example.js"`, JSON.stringify(moduleUrl(adapter)));
    const module = await operationModule(composition, "runInMemoryInjectedOperation");

    await expect(module.runInMemoryInjectedOperation()).resolves.toBe("injected operation");
  });

  it("emits the HTTP adapter only for a selected example with backend integration and exercises its contract", async () => {
    const files = fileMap(generated({ explicitPorts: true, backendIntegration: true }));
    const httpPath = "client/src/features/orders/infrastructure/adapters/_http-operation-adapter.example.ts";
    expect(files[httpPath]).toBeDefined();
    const publicEntry = files["client/src/features/orders/index.ts"]?.content;
    expect(publicEntry).toContain("runInMemoryInjectedOperation");
    expect(publicEntry).toContain("runHttpInjectedOperation");
    const transportPath = "client/src/shared/http/_injected-operation-http.example.ts";
    expect(files[transportPath]).toMatchObject({ contentKind: "example", exampleSet: "injected-operation", owner: "repository" });
    const transportSource = transpile(files[transportPath].content);
    const httpSource = transpile(files[httpPath].content)
      .replace('"@/shared/http/_injected-operation-http.example.js"', JSON.stringify(moduleUrl(transportSource)));
    const http = await operationModule(httpSource, "createHttpOperationAdapter");
    const calls: Request[] = [];
    const adapter = http.createHttpOperationAdapter((url, options) => {
      calls.push({ url, options });
      return Promise.resolve({ ok: true, status: 204 });
    });
    const input = { key: "example", value: "injected operation" };
    await expect(adapter.execute(input)).resolves.toBeUndefined();
    expect(calls[0].url).toBe("/operations");
    expect(JSON.parse(calls[0].options.body)).toEqual(input);
    await expect(adapter.execute({ key: "example", value: "" })).rejects.toThrow("value must not be empty");
    const failed = http.createHttpOperationAdapter(() => Promise.resolve({ ok: false, status: 503 }));
    await expect(failed.execute(input)).rejects.toThrow("status 503");

    const controller = new AbortController();
    let listenerRemoved = false;
    const canceled = http.createHttpOperationAdapter((_url: string, options: RequestOptions) => new Promise((_resolve, reject) => {
      const abort = () => reject(new DOMException("aborted", "AbortError"));
      options.signal.addEventListener("abort", abort, { once: true });
      options.signal.addEventListener("abort", () => { listenerRemoved = true; }, { once: true });
    }));
    const pending = canceled.execute(input, { signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(listenerRemoved).toBe(true);

    const compositionPath = "client/src/features/orders/composition/_injected-operation.example.ts";
    const composition = files[compositionPath].content;
    expect(composition).toContain("export async function runHttpInjectedOperation");
    expect(composition).toContain("const adapter = createHttpOperationAdapter(request);");
    const useCaseSource = transpile(files["client/src/features/orders/application/use-cases/_injected-operation.example.ts"].content);
    const memorySource = transpile(files["client/src/features/orders/infrastructure/adapters/_in-memory-operation-adapter.example.ts"].content);
    const wiredCompositionSource = transpile(composition)
      .replace('"@/features/orders/application/use-cases/_injected-operation.example.js"', JSON.stringify(moduleUrl(useCaseSource)))
      .replace('"@/features/orders/infrastructure/adapters/_in-memory-operation-adapter.example.js"', JSON.stringify(moduleUrl(memorySource)))
      .replace('"@/features/orders/infrastructure/adapters/_http-operation-adapter.example.js"', JSON.stringify(moduleUrl(httpSource)));
    const wiredComposition = await operationModule(wiredCompositionSource, "runHttpInjectedOperation");
    let composedRequest: Request | undefined;
    await wiredComposition.runHttpInjectedOperation((url, options) => {
      composedRequest = { url, options };
      return Promise.resolve({ ok: true, status: 204 });
    });
    expect(composedRequest!.url).toBe("/operations");
    expect(JSON.parse(composedRequest!.options.body)).toEqual({ key: "example", value: "injected operation" });

    const project = generated({ explicitPorts: true, backendIntegration: true });
    const plan = getArchitectureSeedPlan(project.references[0], { selection: project.design.selection });
    expect(plan.entries.find((entry) => entry.path === compositionPath)?.content).toBe(composition);
    expect(plan.entries.find((entry) => entry.path === httpPath)?.content).toBe(files[httpPath].content);
  });

  it.each([
    ["shared", "client/src/shared/http/_injected-operation-http.example.ts", "@/shared/http/_injected-operation-http.example.js"],
    ["feature", "client/src/features/orders/infrastructure/http/_injected-operation-http.example.ts", "@/features/orders/infrastructure/http/_injected-operation-http.example.js"],
  ])("places the HTTP transport helper in the resolved %s boundary", (httpClient, helperPath, specifier) => {
    const files = fileMap(generated({ explicitPorts: true, backendIntegration: true, httpClient, starters: false }));
    expect(files[helperPath]).toMatchObject({ technical: true, module: "transport", role: "infrastructure", contentKind: "example", exampleSet: "injected-operation" });
    expect(files[helperPath].content).toContain("export async function requestOperation");
    expect(files[helperPath].content).not.toContain("features/orders/application");
    expect(files["client/src/features/orders/infrastructure/adapters/_http-operation-adapter.example.ts"].content)
      .toContain(`from "${specifier}"`);
  });

  it("generates one repository HTTP helper shared by multiple selected feature examples", () => {
    const project = generated({ explicitPorts: true, backendIntegration: true, featureNames: ["orders", "payments"] });
    const files = fileMap(project);
    const helperPath = "client/src/shared/http/_injected-operation-http.example.ts";
    expect(project.entries.filter((entry) => entry.kind === "file" && entry.path === helperPath)).toHaveLength(1);
    expect(files[helperPath]).toMatchObject({ owner: "repository", technical: true, module: "transport", contentKind: "example", exampleSet: "injected-operation" });
    expect(files[helperPath].provenance!.filter((entry) => entry.kind === "example").map((entry) => entry.owner).sort())
      .toEqual(["orders", "payments"]);
    for (const owner of ["orders", "payments"]) {
      expect(files[`client/src/features/${owner}/infrastructure/adapters/_http-operation-adapter.example.ts`].content)
        .toContain('from "@/shared/http/_injected-operation-http.example.js"');
    }
  });
});
