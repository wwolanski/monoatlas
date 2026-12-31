import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { collectRoleFacts } from "#src/features/analysis/infrastructure/operation-contracts/roles.js";
import { evaluateRoles } from "#src/features/architecture/domain/operation-contracts/roles.js";

function compilerContext(sources: Record<string, string>, location?: { role: string }) {
  const cwd = "/virtual/monoatlas";
  const files = new Map(Object.entries(sources).map(([file, source]) => [path.resolve(cwd, file), source]));
  const options = { strict: true, noEmit: true, target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Node10, skipLibCheck: true };
  const host = ts.createCompilerHost(options);
  const defaultGetSourceFile = host.getSourceFile.bind(host);
  const defaultReadFile = host.readFile.bind(host);
  const defaultFileExists = host.fileExists.bind(host);
  host.readFile = (file) => files.get(path.resolve(file)) ?? defaultReadFile(file);
  host.fileExists = (file) => files.has(path.resolve(file)) || defaultFileExists(file);
  host.getSourceFile = (file, languageVersion, onError, shouldCreateNewSourceFile) => {
    const source = files.get(path.resolve(file));
    return source === undefined ? defaultGetSourceFile(file, languageVersion, onError, shouldCreateNewSourceFile)
      : ts.createSourceFile(path.resolve(file), source, languageVersion, true);
  };
  const resolveSource = (specifier: string, containingFile: string) => {
    const base = path.resolve(path.dirname(containingFile), specifier);
    return [base, `${base}.ts`, `${base}.tsx`, `${base}.d.ts`, path.join(base, "index.ts")]
      .find((candidate) => files.has(candidate)) ?? null;
  };
  host.resolveModuleNames = (names, containingFile) => names.map((specifier) => {
    const resolved = resolveSource(specifier, containingFile);
    return resolved ? { resolvedFileName: resolved, extension: resolved.endsWith(".tsx") ? ts.Extension.Tsx : ts.Extension.Ts } : undefined;
  });
  const roots = [...files.keys()];
  const program = ts.createProgram(roots, options, host);
  return {
    cwd, program, checker: program.getTypeChecker(), location, testOnly: false, sourceFile: program.getSourceFile(roots[0])!,
    source: (file: string) => program.getSourceFile(path.resolve(cwd, file)),
    relative: (absolute: string) => path.relative(cwd, absolute).replaceAll("\\", "/"),
    resolve: (specifier: string, containingFile: string) => {
      const containing = path.resolve(cwd, containingFile);
      const resolved = resolveSource(specifier, containing);
      return resolved ? path.relative(cwd, resolved).replaceAll("\\", "/") : null;
    },
  };
}

describe("operation-contract role facts", () => {
  it("recognizes typed host calls through Pick, aliases, and destructuring, not DTOs or imports", () => {
    const context = compilerContext({
      "contracts/host.ts": "export interface HostApi { installUpdate(): void; }",
      "ui/settings.ts": `import type { HostApi } from "../contracts/host";
interface Props { api: Pick<HostApi, "installUpdate">; dto: { id: string }; }
export function UpdateSettings({ api }: Props) {
  const { installUpdate: install } = api;
  install();
  api.installUpdate();
  const save = () => undefined;
  save();
  return null;
}`,
    }, { role: "ui" });
    const entry = { file: "ui/settings.ts", hostOperations: [
      { file: "contracts/host.ts", type: "HostApi", methods: ["installUpdate"] },
    ] };
    const facts = collectRoleFacts("BOUNDARY-064", entry, context);
    expect(facts.calls?.map((call) => "operation" in call && call.operation)).toEqual(["installUpdate", "installUpdate"]);
    expect(facts.calls?.map((call) => "view" in call && call.view)).toEqual(["UpdateSettings", "UpdateSettings"]);
    expect(evaluateRoles("BOUNDARY-064", entry, facts)).toHaveLength(2);
    expect(facts.unknown).toEqual([]);
  });

  it("recognizes optional and static-key calls but not unrelated or dynamic calls", () => {
    const context = compilerContext({
      "contracts/host.ts": "export interface HostApi { installUpdate(): void; other(): void } export interface Other { installUpdate(): void }",
      "ui/settings.tsx": `import type { HostApi, Other } from "../contracts/host";
export function View({ api, other, key, onSave }: { api: Pick<HostApi, "installUpdate" | "other">; other: Other; key: string; onSave(): void }) {
  const method = "installUpdate"; const alias = api.installUpdate; const { installUpdate } = api;
  alias(); installUpdate(); api.installUpdate?.(); api[method](); api["installUpdate"]();
  other.installUpdate(); api.other(); onSave(); api[key]; return <button onClick={() => api.installUpdate()} />;
}`,
    }, { role: "ui" });
    const entry = { file: "ui/settings.tsx", hostOperations: [{ file: "contracts/host.ts", type: "HostApi", methods: ["installUpdate"] }] };
    const facts = collectRoleFacts("BOUNDARY-064", entry, context);
    expect(facts.calls).toHaveLength(6);
    expect(facts.calls?.every((call) => "operation" in call && call.operation === "installUpdate")).toBe(true);
    expect(facts.unknown).toEqual([]);
  });

  it("follows a transport error export through re-exports and import aliases", () => {
    const context = compilerContext({
      "shared/errors.ts": "export class HttpError extends Error {}",
      "shared/index.ts": "export { HttpError as TransportError } from \"./errors\";",
      "domain/profile.ts": `import { TransportError as NetworkError } from "../shared";
export function invalidNickname() { throw new NetworkError(400); }
export function ordinaryFailure() { throw new TypeError("status 400"); }`,
    }, { role: "domain" });
    const entry = { file: "domain/profile.ts", layer: "domain", transportErrors: [
      { file: "shared/errors.ts", symbol: "HttpError", kind: "constructor" as const },
    ] };
    const facts = collectRoleFacts("BOUNDARY-065", entry, context);
    expect(facts.calls).toEqual([expect.objectContaining({ symbol: "invalidNickname", errorType: "HttpError" })]);
    expect(evaluateRoles("BOUNDARY-065", entry, facts)).toEqual([expect.objectContaining({
      values: { symbol: "invalidNickname", errorType: "HttpError", layer: "domain" },
    })]);
    expect(facts.unknown).toEqual([]);
  });

  it("recognizes direct persistence while keeping readiness calls available for domain evaluation", () => {
    const context = compilerContext({
      "storage/database.ts": "export interface BusinessDatabase { execute(sql: string): void; ping(): void; }",
      "composition/worker.ts": `import type { BusinessDatabase } from "../storage/database";
declare const options: { database: BusinessDatabase };
export function startSnapshotWorker() { options.database.execute("insert"); options.database.ping(); }`,
    }, { role: "composition" });
    const entry = { file: "composition/worker.ts", role: "composition",
      businessStorage: [{ file: "storage/database.ts", type: "BusinessDatabase", methods: ["execute"] }],
      allowedStorage: [{ file: "storage/database.ts", type: "BusinessDatabase", methods: ["ping"] }] };
    const facts = collectRoleFacts("BOUNDARY-066", entry, context);
    expect(facts.calls?.map((call) => "operation" in call && call.operation).sort()).toEqual(["execute", "ping"]);
    expect(evaluateRoles("BOUNDARY-066", entry, facts)).toEqual([expect.objectContaining({
      values: { entry: "startSnapshotWorker", operation: "execute", resource: "BusinessDatabase" },
    })]);
    expect(facts.unknown).toEqual([]);
  });

  it("recognizes explicitly configured filesystem module operations through import aliases", () => {
    const context = compilerContext({
      "composition/files.ts": `import { writeFile as save } from "node:fs/promises";
export function prepareWorkspace() { void save("/workspace/data.json", "{}"); }`,
    }, { role: "composition" });
    const entry = { file: "composition/files.ts", role: "composition",
      businessStorage: [{ module: "node:fs/promises", methods: ["writeFile"], resource: "workspace data" }] };
    const facts = collectRoleFacts("BOUNDARY-066", entry, context);
    expect(facts.calls).toEqual([expect.objectContaining({
      entry: "prepareWorkspace", operation: "writeFile", resource: "workspace data",
      operationKey: "module:node:fs/promises#writeFile",
    })]);
    expect(evaluateRoles("BOUNDARY-066", entry, facts)).toEqual([expect.objectContaining({
      values: { entry: "prepareWorkspace", operation: "writeFile", resource: "workspace data" },
    })]);
  });

  it("collects literal policy maps and resolves their current layer from explicit paths", () => {
    const context = compilerContext({
      "src/infrastructure/team-policy.ts": `export const requiredRoleByOperation = {
  "team:create": "admin",
  "team:list": "member",
  other: "admin",
} as const;`,
    });
    const entry = { file: "src/infrastructure/team-policy.ts", expectedLayer: "domain",
      layers: { domain: "src/domain", application: "src/application", infrastructure: "src/infrastructure" },
      policies: [{ name: "requiredRoleByOperation", operations: ["team:create"], decisions: ["admin"] }] };
    const facts = collectRoleFacts("PLACEMENT-004", entry, context);
    expect(facts.role).toBe("infrastructure");
    expect(facts.declarations).toEqual([expect.objectContaining({ name: "requiredRoleByOperation", pairs: [
      { operation: "team:create", decision: "admin" }, { operation: "team:list", decision: "member" },
      { operation: "other", decision: "admin" },
    ] })]);
    expect(evaluateRoles("PLACEMENT-004", entry, facts)).toEqual([expect.objectContaining({
      values: { policy: "requiredRoleByOperation", location: "infrastructure", layer: "domain" },
    })]);
  });
});
