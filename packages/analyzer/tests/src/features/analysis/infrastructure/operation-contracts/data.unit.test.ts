import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { collectDataFacts } from "#src/features/analysis/infrastructure/operation-contracts/data.js";
import { dataEntrySchemas, evaluateData } from "#src/features/architecture/domain/operation-contracts/data.js";

type OperationSourceContext = Parameters<typeof collectDataFacts>[2];
type OperationEntry = Parameters<typeof collectDataFacts>[1];

function context(file: string, text: string): OperationSourceContext {
  const root = path.resolve("/virtual-data-contracts");
  const absolute = path.join(root, file);
  const options = { target: ts.ScriptTarget.Latest, module: ts.ModuleKind.ESNext, strict: true, types: [], skipLibCheck: true };
  const host = ts.createCompilerHost(options);
  const getSourceFile = host.getSourceFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  const readFile = host.readFile.bind(host);
  host.getSourceFile = (name, version, onError, shouldCreateNewSourceFile) => path.resolve(name) === absolute
    ? ts.createSourceFile(name, text, version, true, ts.ScriptKind.TS)
    : getSourceFile(name, version, onError, shouldCreateNewSourceFile);
  host.fileExists = (name) => path.resolve(name) === absolute || fileExists(name);
  host.readFile = (name) => path.resolve(name) === absolute ? text : readFile(name);
  const program = ts.createProgram([absolute], options, host);
  const sourceFile = program.getSourceFile(absolute);
  if (!sourceFile) throw new Error(`Could not load test source ${absolute}.`);
  return {
    cwd: root,
    program,
    checker: program.getTypeChecker(),
    sourceFile,
    testOnly: false,
    source: (sourcePath: string) => sourcePath === file ? sourceFile : undefined,
    relative: (sourcePath: string) => path.relative(root, sourcePath).split(path.sep).join("/"),
    resolve: () => null,
  };
}

function analyze(ruleId: string, entry: OperationEntry, text: string) {
  const sourceContext = context(entry.file, text);
  return evaluateData(ruleId, entry, collectDataFacts(ruleId, entry, sourceContext));
}

describe("operation-contract data rules", () => {
  it("detects a lost caller signal on a typed callback assignment and accepts direct, rest, and combined forwarding", () => {
    const file = "src/search.ts";
    const entry = { file, operation: "port", implementation: "search" };
    const header = `type Search = (request: string, signal?: AbortSignal) => AbortSignal | undefined;
      const own = new AbortController();
      const port = (_request: string, signal?: AbortSignal) => signal;`;
    expect(analyze("API-013", entry, `${header}\nexport const search: Search = (request) => port(request, own.signal);`)).toEqual([
      expect.objectContaining({ values: { implementation: "search", operation: "port" }, line: 4 }),
    ]);
    expect(analyze("API-013", entry,
      `${header}\nexport const search: Search = (request, signal) => port(request, combine(signal, own.signal));\nfunction combine(...signals: AbortSignal[]): AbortSignal { return signals[0]; }`)).toEqual([]);
    expect(analyze("API-013", entry, `${header}\nexport const search: Search = (...args) => port(...args);`)).toEqual([]);
    expect(analyze("API-013", entry,
      `${header}\nexport const search: Search = function namedSearch(request, signal) { return port.apply(undefined, arguments); };`)).toEqual([]);
    expect(analyze("API-013", entry,
      `${header}\nexport const search: Search = function namedSearch(request) { return port.apply(undefined, arguments); };`)).toEqual([]);
  });

  it("flags raw Response.json DTO returns and leaves unrelated json methods and unknown returns alone", () => {
    const file = "src/api.ts";
    const entry = { file, adapter: "batch" };
    expect(analyze("API-014", entry,
      `export function batch<T>(response: Response) { return response.json() as Promise<T>; }`)).toEqual([
      expect.objectContaining({ values: { adapter: "batch", resultType: "T" } }),
    ]);
    expect(analyze("API-014", entry,
      `type Batch = { rows: string[] }; interface Source { json(): Promise<Batch> } export function batch(source: Source) { return source.json() as Promise<Batch>; }`)).toEqual([]);
    expect(analyze("API-014", entry,
      `interface Source { load(): Promise<unknown> } export function batch(source: Source): Promise<unknown> { return source.load(); }`)).toEqual([]);
    expect(analyze("API-014", entry, "export function batch(response: Response) { return response.json(); }"))
      .toEqual([expect.objectContaining({ unknown: expect.stringContaining("output contract") })]);
    expect(analyze("API-014", { ...entry, readers: ["load"] },
      `type Batch = { rows: string[] }; interface Source { load(): Promise<Batch> } export function batch(source: Source) { return source.load(); }`)).toEqual([
      expect.objectContaining({ values: { adapter: "batch", resultType: "Batch" } }),
    ]);
  });

  it("reports known extra methods and reserves unknown evidence for proxy or callable index shapes", () => {
    const file = "src/adapter.ts";
    const entry = { file, adapter: "makeAdapter", port: "Port" };
    expect(analyze("API-016", entry,
      `type Port = { load: () => string }; type Bridge = { load: () => string; unrelated: () => void }; export function makeAdapter(bridge: Bridge): Port { return { ...bridge }; }`)).toEqual([
      expect.objectContaining({ values: { adapter: "makeAdapter", method: "unrelated", port: "Port" } }),
    ]);
    expect(analyze("API-016", entry,
      `type Port = { load: () => string }; type Bridge = { load: () => string; [key: string]: string | (() => string) }; export function makeAdapter(bridge: Bridge): Port { return bridge; }`)).toEqual([
      expect.objectContaining({ unknown: expect.stringContaining("dynamic operation shape") }),
    ]);
    expect(analyze("API-016", entry,
      `type Port = { load: () => string }; type Bridge = { load: () => string; [key: string]: string }; export function makeAdapter(bridge: Bridge): Port { return bridge; }`)).toEqual([]);
    expect(analyze("API-016", entry,
      `type Port = { load: () => string }; export function makeAdapter(bridge: any): Port { return bridge; }`))
      .toEqual([expect.objectContaining({ unknown: expect.stringContaining("dynamic operation shape") })]);
    expect(analyze("API-016", entry,
      `type Port = { load: () => string }; type Bridge = { load: () => string; unrelated: () => void }; export function makeAdapter(bridge: Bridge): Port { return new Proxy(bridge, {}); }`)).toEqual([
      expect.objectContaining({ unknown: expect.stringContaining("returns a Proxy") }),
    ]);
  });

  it("publishes closed schemas for only these entries, with a repository-relative file", () => {
    expect(Object.keys(dataEntrySchemas).sort()).toEqual(["API-013", "API-014", "API-016"]);
    for (const schema of Object.values(dataEntrySchemas)) {
      expect(schema.additionalProperties).toBe(false);
      expect(schema.required).toContain("file");
      expect(schema.properties.file.pattern).toContain("\\.\\.");
    }
    expect(dataEntrySchemas["API-014"].required).not.toContain("operation");
  });
});
