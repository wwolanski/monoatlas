/*
 * @scenario-id monoatlas-analyzer-checks-type-locality-ports
 * @targets package:analyzer
 * @scenario keeps a single-consumer port with inferred composition: %s
 * @flow Build source and test fixtures → run the repository checker → inspect its diagnostics and evidence.
 * @expect The analyzer reports the verified result: keeps a single-consumer port with inferred composition: %s
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { analyzeTypeLocality } from "#src/features/repository/composition/operations/typescript-observations.js";

const roots: string[] = [];
type LocalityOptions = Omit<Parameters<typeof analyzeTypeLocality>[0], "root" | "publicApiFiles">;
const ports = "src/features/library/application/ports";
const adapter = "src/features/library/infrastructure/adapters/memory.ts";
const composition = "src/features/library/composition/library.ts";
const references = [{ nodes: [
  { nodeId: "feature.application", owner: "library", path: "src/features/library/application", role: "application" },
  { nodeId: "feature.ports-dir", owner: "library", path: ports, role: "application" },
  { nodeId: "feature.infrastructure", owner: "library", path: "src/features/library/infrastructure", role: "infrastructure" },
  { nodeId: "feature.composition", owner: "library", path: "src/features/library/composition", role: "composition" },
] }];

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

function project(files: Record<string, string>, options: LocalityOptions = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-port-locality-"));
  roots.push(root);
  for (const [file, contents] of Object.entries({
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, module: "ESNext", moduleResolution: "Bundler",
      lib: ["ES2022"], types: [] }, include: ["src/**/*.ts"] }),
    ...files,
  })) {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents);
  }
  return analyzeTypeLocality({ root, publicApiFiles: [], portReferences: references, ...options });
}

describe("type locality respects recognized application port ownership", () => {
  it.each([
    "export interface StorePort { load(): string }",
    "export type StorePort = { load: () => string }",
    "export type StorePort = () => string",
    "export interface StorePort { (): string }",
  ])("keeps a single-consumer port with inferred composition: %s", (declaration) => {
    const files = {
      [`${ports}/store.types.ts`]: declaration,
      [adapter]: 'import type { StorePort } from "../../application/ports/store.types.js"; export function createStore(): StorePort { throw new Error(); }',
      [composition]: 'import { createStore } from "../infrastructure/adapters/memory.js"; export const store = createStore();',
    };
    expect(project(files)).toEqual([]);
    expect(project(files, { portReferences: [] })).toEqual([expect.objectContaining({ code: "TYPE-004", name: "StorePort" })]);
  });

  it("preserves transitive named signature types through private aliases, imports, and recursive shapes", () => {
    expect(project({
      [`${ports}/store.types.ts`]: `
        import type { Request as Input, Result } from "./payload.types.js";
        type Envelope = { request: Input };
        export interface StorePort { save(input: Envelope): Promise<Result> }
      `,
      [`${ports}/payload.types.ts`]: `
        export type Entry = { id: string; parent?: Entry };
        export type Request = { entry: Entry };
        export type Result = { ok: boolean };
      `,
      [adapter]: `
        import type { StorePort } from "../../application/ports/store.types.js";
        import type { Entry, Request, Result } from "../../application/ports/payload.types.js";
        const id = (entry: Entry) => entry.id;
        const save = async (input: { request: Request }): Promise<Result> => ({ ok: Boolean(id(input.request.entry)) });
        export function createStore(): StorePort { return { save }; }
      `,
    })).toEqual([]);
  });

  it("does not exempt unused ports, unrelated siblings, misleading names, or operation types outside ports", () => {
    const diagnostics = project({
      [`${ports}/store.types.ts`]: `
        export interface StorePort { load(): string }
        export type FakePort = { id: string };
        export type Helper = { value: number };
        export interface UnusedPort { write(): void }
      `,
      "src/features/library/application/outside.types.ts": "export interface OutsidePort { load(): string }",
      [adapter]: `
        import type { StorePort, FakePort, Helper } from "../../application/ports/store.types.js";
        import type { OutsidePort } from "../../application/outside.types.js";
        export function createStore(helper: Helper, fake: FakePort, outside: OutsidePort): StorePort {
          return { load: () => fake.id + helper.value + outside.load() };
        }
      `,
    });
    expect(diagnostics.map(({ code, name }) => [code, name])).toEqual([
      ["TYPE-004", "OutsidePort"], ["TYPE-004", "FakePort"], ["TYPE-004", "Helper"], ["TYPE-003", "UnusedPort"],
    ]);
  });

  it("retains dedicated-file requirements and makes extraction safe without extra annotations", () => {
    const files = (suffix: string) => ({
      [`${ports}/store${suffix}.ts`]: "export interface StorePort { load(): string }",
      [adapter]: `import type { StorePort } from "../../application/ports/store${suffix}.js"; export function createStore(): StorePort { return { load: () => "ok" }; }`,
      "src/features/library/application/load.ts": `import type { StorePort } from "./ports/store${suffix}.js"; export const load = (port: StorePort) => port.load();`,
    });
    expect(project(files(""))).toEqual([expect.objectContaining({ code: "TYPE-001", name: "StorePort" })]);
    expect(project(files(".types"))).toEqual([]);
  });

  it("requires direct consumers for a recursive port that has no external use", () => {
    expect(project({
      [`${ports}/unused.ts`]: `
        export interface RecursiveUnusedPort { clone(): RecursiveUnusedPort }
      `,
    })).toEqual([expect.objectContaining({ code: "TYPE-003", name: "RecursiveUnusedPort" })]);
  });

  it("does not turn TYPE-001 into TYPE-004 when related ports move together", () => {
    const files = (suffix: string) => ({
      [`${ports}/store${suffix}.ts`]: "export interface StorePort { load(): string }; export type ReaderPort = () => StorePort;",
      [adapter]: `
        import type { StorePort, ReaderPort } from "../../application/ports/store${suffix}.js";
        export function createStore(): StorePort { return { load: () => "ok" }; }
        export function createReader(): ReaderPort { return createStore; }
      `,
      [composition]: 'import { createReader } from "../infrastructure/adapters/memory.js"; export const reader = createReader();',
    });
    expect(project(files(""))).toEqual([expect.objectContaining({ code: "TYPE-001", name: "StorePort" })]);
    expect(project(files(".types"))).toEqual([]);
  });

  it("keeps TYPE-004 controls independent from unused export controls", () => {
    const files = {
      [`${ports}/store.types.ts`]: "export interface StorePort { load(): string }; export type Helper = { id: string }; export type Unused = string;",
      [adapter]: 'import type { StorePort, Helper } from "../../application/ports/store.types.js"; export function createStore(helper: Helper): StorePort { return { load: () => helper.id }; }',
    };
    for (const control of [false, { exceptions: [`${ports}/store.types.ts`] }]) {
      expect(project(files, { ruleControls: { "TYPE-004": control } })).toEqual([expect.objectContaining({ code: "TYPE-003", name: "Unused" })]);
    }
    expect(project(files, { ruleControls: { "TYPE-004": { severity: "warning" } } }))
      .toEqual(expect.arrayContaining([expect.objectContaining({ code: "TYPE-004", name: "Helper", severity: "warning" })]));
  });

  it("does not spread signature protection across another feature's port boundary", () => {
    const otherPorts = "src/features/other/application/ports";
    expect(project({
      [`${ports}/store.types.ts`]: `import type { Payload } from "../../../other/application/ports/payload.types.js"; export interface StorePort { save(payload: Payload): void }`,
      [`${otherPorts}/payload.types.ts`]: "export type Payload = { id: string }",
      [adapter]: 'import type { StorePort } from "../../application/ports/store.types.js"; export function createStore(): StorePort { return { save: () => {} }; }',
    }, { portReferences: [...references, { nodes: [{ nodeId: "feature.ports-dir", owner: "other", path: otherPorts, role: "application" }] }] }))
      .toEqual([expect.objectContaining({ code: "TYPE-004", name: "Payload" })]);
  });
});
