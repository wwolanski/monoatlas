import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { collectProtocolFacts } from "#src/features/analysis/infrastructure/operation-contracts/protocol.js";
import { evaluateProtocol, protocolEntrySchemas } from "#src/features/architecture/domain/operation-contracts/protocol.js";

const root = path.resolve("/virtual/monoatlas-protocol-test");

function inspect(ruleId: string, entry: Parameters<typeof collectProtocolFacts>[1], files: Record<string, string>, config: Parameters<typeof collectProtocolFacts>[2]["config"] = {}) {
  const contents = new Map(Object.entries(files).map(([file, text]) => [path.resolve(root, file), text]));
  const options = {
    allowJs: true,
    types: [],
    noEmit: true,
    strict: true,
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
  };
  const host = ts.createCompilerHost(options);
  const originalGetSourceFile = host.getSourceFile.bind(host);
  const originalFileExists = host.fileExists.bind(host);
  const originalReadFile = host.readFile.bind(host);
  host.getSourceFile = (file, languageVersion, onError, shouldCreateNewSourceFile) => {
    const text = contents.get(path.resolve(file));
    return text === undefined
      ? originalGetSourceFile(file, languageVersion, onError, shouldCreateNewSourceFile)
      : ts.createSourceFile(file, text, languageVersion, true, ts.ScriptKind.TSX);
  };
  host.fileExists = (file) => contents.has(path.resolve(file)) || originalFileExists(file);
  host.readFile = (file) => contents.get(path.resolve(file)) ?? originalReadFile(file);
  const program = ts.createProgram([...contents.keys()], options, host);
  const source = (file: string) => program.getSourceFile(path.resolve(root, file));
  const sourceFile = source(entry.file);
  if (!sourceFile) throw new Error("Missing test source file.");
  const context = {
    testOnly: false,
    cwd: root,
    config,
    program,
    checker: program.getTypeChecker(),
    sourceFile,
    source,
    relative: (absolute: string) => path.relative(root, path.resolve(root, absolute)).split(path.sep).join("/"),
    resolve: () => null,
  };
  const facts = collectProtocolFacts(ruleId, entry, context);
  return { facts, findings: evaluateProtocol(ruleId, entry, facts) };
}

const requestSource = `
export type CommunityRequest =
  | { op: "teamList" }
  | { op: "teamCreate" }
  | { op: "status" };
`;

describe("protocol operation contract rules", () => {
  it("uses closed schemas with a required repository-relative source file", () => {
    expect(Object.keys(protocolEntrySchemas).sort()).toEqual(["API-017", "API-018", "API-019"]);
    for (const schema of Object.values(protocolEntrySchemas)) {
      expect(schema.additionalProperties).toBe(false);
      expect(schema.required).toContain("file");
      expect(schema.properties.file.type).toBe("string");
      const pathPattern = new RegExp(schema.properties.file.pattern);
      expect(pathPattern.test("src/protocol.ts")).toBe(true);
      expect(pathPattern.test("../protocol.ts")).toBe(false);
      expect(pathPattern.test("/repo/protocol.ts")).toBe(false);
    }
    expect(protocolEntrySchemas["API-017"].required).toEqual(["file", "requestFile", "requestType", "dispatcher"]);
  });

  it("requires each closed request operation to map explicitly and treats fallback as incomplete", () => {
    const entry = { file: "src/dispatcher.ts", requestFile: "src/dispatcher.ts", requestType: "CommunityRequest", dispatcher: "dispatch" };
    const passed = inspect("API-017", entry, { [entry.file]: `${requestSource}
      export function dispatch(request: CommunityRequest) {
        switch (request.op) {
          case "teamList": return list();
          case "teamCreate": return create();
          case "status": return status();
          default: return fallback(request);
        }
      }` });
    expect(passed.findings).toEqual([]);

    const incomplete = inspect("API-017", entry, { [entry.file]: `${requestSource}
      export function dispatch(request: CommunityRequest) {
        switch (request.op) {
          case "teamList": return list();
          default: return fallback(request);
        }
      }` });
    expect(incomplete.findings).toEqual([
      expect.objectContaining({ values: { dispatcher: "dispatch", variant: "status" } }),
      expect.objectContaining({ values: { dispatcher: "dispatch", variant: "teamCreate" } }),
    ]);
  });

  it("reports prefix-only routing but leaves unresolved dynamic handler maps unknown", () => {
    const entry = { file: "src/dispatcher.ts", requestFile: "src/dispatcher.ts", requestType: "CommunityRequest", dispatcher: "dispatch" };
    const prefix = inspect("API-017", entry, { [entry.file]: `${requestSource}
      export function dispatch(request: CommunityRequest) {
        if (request.op.startsWith("team")) return handle(request);
        return fallback(request);
      }` });
    expect(prefix.findings).toHaveLength(3);
    expect(prefix.findings.every(({ values }) => values?.dispatcher === "dispatch")).toBe(true);

    const dynamic = inspect("API-017", entry, { [entry.file]: `${requestSource}
      declare const handlers: Record<string, (request: CommunityRequest) => unknown>;
      export function dispatch(request: CommunityRequest) { return handlers[request.op](request); }
    ` });
    expect(dynamic.findings).toHaveLength(3);
    expect(dynamic.findings.every(({ unknown }) => unknown?.includes("dynamic delegation"))).toBe(true);
  });

  it("accepts a complete static handler map and diagnoses a missing map key", () => {
    const entry = { file: "src/dispatcher.ts", requestFile: "src/dispatcher.ts", requestType: "CommunityRequest", dispatcher: "dispatch" };
    const source = `${requestSource}
      const handlers = {
        teamList: list,
        teamCreate: create,
        status,
      } satisfies Record<CommunityRequest["op"], (request: CommunityRequest) => unknown>;
      export function dispatch(request: CommunityRequest) { return handlers[request.op](request); }
    `;
    expect(inspect("API-017", entry, { [entry.file]: source }).findings).toEqual([]);
    expect(inspect("API-017", entry, { [entry.file]: source.replace("        status,\n", "") }).findings).toEqual([
      expect.objectContaining({ values: { dispatcher: "dispatch", variant: "status" } }),
    ]);
  });

  it("checks the designated decoder for required-payload operations and permits a decoder that dispatches by op", () => {
    const file = "src/adapter.ts";
    const entry = { file, requestFile: file, requestType: "CommunityRequest", dispatcher: "request", operation: "teamList", expectedDecoder: "teamListResponse" };
    const files = { [file]: `${requestSource}
      const teamListResponse = { parse(value: unknown) { return value; } };
      const communityResponse = { parse(value: unknown) { return value; } };
      export function request(request: CommunityRequest) {
        switch (request.op) {
          case "teamList": return communityResponse.parse(send(request));
          case "teamCreate": return send(request);
          case "status": return send(request);
        }
      }` };
    const mismatch = inspect("API-018", entry, files);
    expect(mismatch.findings).toEqual([
      expect.objectContaining({ values: { operation: "teamList", actualDecoder: "communityResponse", expectedDecoder: "teamListResponse" } }),
    ]);

    const expected = { ...entry, expectedDecoder: "decodeCommunityResponse" };
    const sharedSource = `${requestSource}
      const teamListResponse = { parse(value: unknown) { return value; } };
      const teamCreateResponse = { parse(value: unknown) { return value; } };
      function decodeCommunityResponse(op: CommunityRequest["op"], value: unknown) {
        switch (op) {
          case "teamList": return teamListResponse.parse(value);
          case "teamCreate": return teamCreateResponse.parse(value);
          case "status": return value;
        }
      }
      export function request(request: CommunityRequest) {
        switch (request.op) {
          case "teamList": return decodeCommunityResponse(request.op, send(request));
          case "teamCreate": return decodeCommunityResponse(request.op, send(request));
          case "status": return send(request);
        }
      }`;
    const sharedConfig = { tooling: { rules: { "API-018": { options: { entries: [
      expected, { ...expected, operation: "teamCreate" },
    ] } } } } };
    expect(inspect("API-018", expected, { [file]: sharedSource }, sharedConfig).findings).toEqual([]);
  });

  it("uses literal invoke channel and method pairs, not the bridge property name", () => {
    const file = "src/preload.ts";
    const handlerFile = "src/main.ts";
    const entry = { file, variant: "linux", channel: "updater", bridgeExport: "api", handlerFile, dispatcher: "handleUpdater" };
    const preload = `
      const bridge = { updater: { download: () => ipcRenderer.invoke("updater", "retryDownload") } };
      contextBridge.exposeInMainWorld("api", bridge);
    `;
    const main = `
      export function handleUpdater(_event: unknown, method: string) {
        switch (method) {
          case "retryDownload": return retry();
          case "openDownload": return open();
        }
      }
      ipcMain.handle("updater", handleUpdater);
    `;
    const matched = inspect("API-019", entry, { [file]: preload, [handlerFile]: main });
    expect(matched.findings).toEqual([]);

    const missing = inspect("API-019", entry, { [file]: preload, [handlerFile]: main.replace('case "retryDownload": return retry();', "") });
    expect(missing.findings).toEqual([
      expect.objectContaining({ values: { variant: "linux", channel: "updater", method: "retryDownload" } }),
    ]);

    const unregistered = inspect("API-019", entry, { [file]: preload, [handlerFile]: main.replace('ipcMain.handle("updater", handleUpdater);', "") });
    expect(unregistered.findings).toEqual([
      expect.objectContaining({ values: { variant: "linux", channel: "updater", method: "retryDownload" } }),
    ]);

    const dynamic = inspect("API-019", entry, {
      [file]: preload,
      [handlerFile]: 'function handleUpdater(_event: unknown, method: string) { return dispatchUpdater(method); } ipcMain.handle("updater", handleUpdater);',
    });
    expect(dynamic.findings).toHaveLength(1);
    expect(dynamic.findings[0].unknown).toContain("dynamic delegation");
  });

  it("applies simple variant conditions to both public exposure and handler registration", () => {
    const file = "src/preload.ts";
    const handlerFile = "src/main.ts";
    const base = { file, channel: "updater", bridgeExport: "api", handlerFile, dispatcher: "handleUpdater" };
    const preload = `
      if (process.platform === "win32") {
        contextBridge.exposeInMainWorld("api", { updater: {
          retry: () => ipcRenderer.invoke("updater", "retryDownload")
        } });
      }
    `;
    const main = `
      export function handleUpdater(_event: unknown, method: string) {
        if (process.platform === "win32") {
          switch (method) { case "retryDownload": return retry(); }
        }
      }
      if (process.platform === "win32") ipcMain.handle("updater", handleUpdater);
    `;
    expect(inspect("API-019", { ...base, variant: "win32" }, { [file]: preload, [handlerFile]: main }).findings).toEqual([]);
    expect(inspect("API-019", { ...base, variant: "linux" }, { [file]: preload, [handlerFile]: main }).findings).toEqual([]);
  });

  it("leaves missing invoke arguments and unresolved bridge spreads unknown", () => {
    const file = "src/preload.ts";
    const handlerFile = "src/main.ts";
    const entry = { file, variant: "linux", channel: "updater", bridgeExport: "api", handlerFile, dispatcher: "handleUpdater" };
    const missingArguments = inspect("API-019", entry, {
      [file]: 'contextBridge.exposeInMainWorld("api", { updater: { retry: () => ipcRenderer.invoke() } });',
      [handlerFile]: 'function handleUpdater() {} ipcMain.handle("updater", handleUpdater);',
    });
    expect(missingArguments.findings.some(({ unknown }) => unknown?.includes("static channel and method pair"))).toBe(true);

    const spread = inspect("API-019", entry, {
      [file]: 'contextBridge.exposeInMainWorld("api", { updater: { ...loadUpdaterMethods() } });',
      [handlerFile]: 'function handleUpdater() {} ipcMain.handle("updater", handleUpdater);',
    });
    expect(spread.findings.some(({ unknown }) => unknown?.includes("unresolved exposure or spread"))).toBe(true);
  });
});
