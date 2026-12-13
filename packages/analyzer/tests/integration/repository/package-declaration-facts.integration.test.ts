/*
 * @scenario-id monoatlas-analyzer-repository-package-declaration-facts
 * @targets package:analyzer
 * @scenario follows an exported interface through local type and import aliases to Fastify
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: follows an exported interface through local type and import aliases to Fastify
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { evaluatePackageContractGraph } from "#src/features/architecture/domain/package-contract-graph.js";
import { collectPublicDeclarationFacts } from "#src/features/repository/infrastructure/observation/package-declaration-facts.js";

const roots: string[] = [];
const entryPath = "packages/contracts/dist/index.d.ts";
const entry = { workspaceId: "contracts", key: ".", entry: { kind: "runtime" }, host: "node" as "node" | "browser", resolverHost: "node",
  target: entryPath, status: "resolved" };

afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

const write = (root: string, filename: string, contents: string) => {
  const absolute = path.join(root, filename);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, contents);
  return absolute;
};

function writeTypesPackage(root: string, name: string, declarations: string) {
  write(root, `node_modules/${name}/package.json`, JSON.stringify({ name, version: "1.0.0", types: "index.d.ts" }));
  write(root, `node_modules/${name}/index.d.ts`, declarations);
}

function fixture({ distribution = "publishable", manifestName = "@shop/contracts", declarations = {} }: { distribution?: "publishable" | "source"; manifestName?: string; declarations?: Record<string, string> } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-package-declarations-"));
  roots.push(root);
  write(root, "packages/contracts/package.json", JSON.stringify({ name: manifestName, type: "module" }));
  for (const [filename, contents] of Object.entries(declarations)) write(root, filename, contents);
  const contracts = {
    id: "contracts", root: "packages/contracts", owner: { kind: "package", packageId: "contracts" },
    managed: true, manifest: { name: manifestName, dependencies: {} as Record<string, string> },
    packageContract: { kind: "contracts", distribution, entries: { ".": { source: "src/index.ts", capabilities: ["node"], kind: "runtime" } } },
  };
  const inventory: { nodes: Parameters<typeof collectPublicDeclarationFacts>[0]["inventory"]["nodes"][number][] } = { nodes: [contracts] };
  const collect = (declarationEntries = [entry]) => collectPublicDeclarationFacts({ root, inventory, declarationEntries });
  return { root, inventory, contracts, collect };
}

function evaluatorFindings({ contracts, facts, entryKind = "types" }: { contracts: ReturnType<typeof fixture>["contracts"]; facts: ReturnType<typeof collectPublicDeclarationFacts>; entryKind?: "types" | "runtime" }) {
  const declaredEntry = { source: "src/index.ts", capabilities: ["node"], kind: entryKind };
  const node = { ...contracts, packageContract: { ...contracts.packageContract, entries: { ".": declaredEntry } } };
  const result = evaluatePackageContractGraph({ nodes: [node], edges: [], packageContractFacts: {
    entries: [{ workspaceId: node.id, key: ".", host: "node", entry: declaredEntry, sourceTarget: entryPath, status: "resolved" }],
    typeLeaks: facts.typeLeaks,
    declarationEdges: facts.declarationEdges.map((edge) => ({ ...edge, packageName: edge.packageName ?? undefined })),
  } });
  return result.findings;
}

describe("public package declaration facts", () => {
  it("follows an exported interface through local type and import aliases to Fastify", () => {
    const { root, contracts, collect } = fixture({ declarations: { [entryPath]: [
      'import type { FastifyRequest as FrameworkRequest } from "fastify";',
      "type InternalRequest = FrameworkRequest;",
      "export interface PublicRequest extends InternalRequest {}",
      "",
    ].join("\n") } });
    writeTypesPackage(root, "fastify", "export interface FastifyRequest { method: string }\n");

    const facts = collect();
    expect(facts.typeLeaks).toEqual([expect.objectContaining({
      workspaceId: "contracts", declaredWorkspaceId: "contracts", host: "node", packageName: "fastify",
    })]);
    expect(facts.declarationEdges).toEqual(expect.arrayContaining([
      expect.objectContaining({ workspaceId: "contracts", surfaceWorkspaceId: "contracts", path: entryPath,
        specifier: "fastify", kind: "type", status: "resolved" }),
    ]));
    expect(facts.typeLeaks[0].chain).toEqual([expect.objectContaining({ path: entryPath, specifier: "fastify" })]);
    expect(evaluatorFindings({ contracts, facts }).filter((finding) => finding.ruleId === "API-007")).toHaveLength(1);
    expect(facts.errors).toEqual([]);
  });

  it("does not treat an unused private framework import as part of the public surface", () => {
    const { collect } = fixture({ declarations: { [entryPath]: [
      'import type { FastifyRequest as UnusedRequest } from "fastify";',
      "export interface PublicValue { value: string }",
      "",
    ].join("\n") } });

    const facts = collect();
    expect(facts.typeLeaks).toEqual([]);
    expect(facts.declarationEdges).toEqual([]);
  });

  it("follows a locally renamed export to the declaration it exposes", () => {
    const { collect } = fixture({ declarations: { [entryPath]: [
      'import type { FastifyRequest as FrameworkRequest } from "fastify";',
      "interface InternalRequest extends FrameworkRequest {}",
      "export { InternalRequest as PublicRequest };",
      "",
    ].join("\n") } });

    const facts = collect();
    expect(facts.typeLeaks).toEqual([expect.objectContaining({ packageName: "fastify", path: entryPath })]);
  });

  it("follows named and wildcard local declaration re-exports without over-following named exports", () => {
    const declarations = {
      [entryPath]: 'export { PublicRequest } from "./api.js";\n',
      "packages/contracts/dist/api.d.ts": [
        'import type { FastifyRequest as FrameworkRequest } from "fastify";',
        'import type { PrismaClient as DatabaseClient } from "@prisma/client";',
        "export interface PublicRequest extends FrameworkRequest {}",
        "export type PrivateDatabaseSurface = DatabaseClient;",
        "",
      ].join("\n"),
    };
    const named = fixture({ declarations });
    writeTypesPackage(named.root, "fastify", "export interface FastifyRequest { method: string }\n");
    writeTypesPackage(named.root, "@prisma/client", "export interface PrismaClient { connect(): void }\n");
    const namedFacts = named.collect();
    expect(namedFacts.typeLeaks.map((leak) => leak.packageName)).toEqual(["fastify"]);
    expect(namedFacts.declarationEdges).toEqual(expect.arrayContaining([
      expect.objectContaining({ specifier: "./api.js", packageName: null, surfaceWorkspaceId: "contracts" }),
      expect.objectContaining({ specifier: "fastify", packageName: "fastify", surfaceWorkspaceId: "contracts" }),
    ]));

    const wildcard = fixture({ declarations: {
      ...declarations,
      [entryPath]: 'export * from "./api.js";\n',
    } });
    writeTypesPackage(wildcard.root, "fastify", "export interface FastifyRequest { method: string }\n");
    writeTypesPackage(wildcard.root, "@prisma/client", "export interface PrismaClient { connect(): void }\n");
    const wildcardFacts = wildcard.collect();
    expect(wildcardFacts.typeLeaks.map((leak) => leak.packageName).sort()).toEqual(["@prisma/client", "fastify"]);
  });

  it("keeps non-framework external types in declaration evidence without producing API-007", () => {
    const { root, contracts, collect } = fixture({ declarations: { [entryPath]: [
      'export type PublicSchema = import("zod").ZodType;',
      "",
    ].join("\n") } });
    writeTypesPackage(root, "zod", "export interface ZodType { readonly _output: unknown }\n");
    const facts = collect();
    contracts.manifest.dependencies.zod = "^4.0.0";

    expect(facts.declarationEdges).toEqual(expect.arrayContaining([
      expect.objectContaining({ packageName: "zod", specifier: "zod", workspaceId: "contracts", surfaceWorkspaceId: "contracts" }),
    ]));
    expect(facts.typeLeaks).toEqual(expect.arrayContaining([expect.objectContaining({ packageName: "zod" })]));
    expect(evaluatorFindings({ contracts, facts }).filter((finding) => finding.ruleId === "API-007")).toEqual([]);
  });

  it("attributes transitive workspace declaration dependencies to their physical package and surface", () => {
    const { root, inventory, collect } = fixture({ declarations: {
      [entryPath]: 'export { PublicRequest } from "../../domain/dist/api.js";\n',
      "packages/domain/package.json": JSON.stringify({ name: "@shop/domain", type: "module" }),
      "packages/domain/dist/api.d.ts": [
        'import type { FastifyRequest as FrameworkRequest } from "fastify";',
        "export interface PublicRequest extends FrameworkRequest {}",
        "",
      ].join("\n"),
    } });
    const domain = { id: "domain", root: "packages/domain", owner: { kind: "package", packageId: "domain" },
      managed: true, manifest: { name: "@shop/domain", dependencies: {} as Record<string, string> },
      packageContract: { kind: "pure", distribution: "publishable", entries: {} } };
    inventory.nodes.push(domain);
    writeTypesPackage(root, "fastify", "export interface FastifyRequest { method: string }\n");
    const facts = collect();
    expect(facts.typeLeaks).toEqual([expect.objectContaining({
      workspaceId: "contracts", declaredWorkspaceId: "domain", host: "node", packageName: "fastify",
    })]);
    expect(facts.declarationEdges).toEqual(expect.arrayContaining([
      expect.objectContaining({ workspaceId: "domain", surfaceWorkspaceId: "contracts", specifier: "fastify" }),
    ]));
    expect(facts.typeLeaks[0].chain).toEqual([
      expect.objectContaining({ path: entryPath, specifier: "../../domain/dist/api.js" }),
      expect.objectContaining({ path: "packages/domain/dist/api.d.ts", specifier: "fastify" }),
    ]);
    expect(fs.existsSync(path.join(root, "packages/domain/dist/api.d.ts"))).toBe(true);
  });

  it("traces dependencies through mapped, conditional, and inferred type transformations", () => {
    const { root, collect } = fixture({ declarations: { [entryPath]: [
      'import type { FastifyRequest as FrameworkRequest } from "fastify";',
      "export type PublicShape<T> = T extends infer U ? { [K in keyof U]: U[K] } : never;",
      "export type PublicRequest = PublicShape<FrameworkRequest>;",
      "",
    ].join("\n") } });
    writeTypesPackage(root, "fastify", "export interface FastifyRequest { method: string }\n");

    const facts = collect();
    expect(facts.typeLeaks).toEqual(expect.arrayContaining([
      expect.objectContaining({ packageName: "fastify", path: entryPath }),
    ]));
    expect(facts.unknown.filter((item) => item.rule === "API-007")).toEqual([]);
    expect(facts.errors).toEqual([]);
  });

  it("reports malformed declaration syntax as an analysis error", () => {
    const { collect } = fixture({ declarations: { [entryPath]: "export interface Broken { value: ; }\n" } });

    expect(collect().errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ stage: "package-contract-declarations", code: "parse-error", field: entryPath }),
    ]));
  });

  it("traces inferred source signatures through external declaration types", () => {
    const sourceEntry = { ...entry, target: "packages/contracts/src/index.ts" };
    const { root, collect } = fixture({ distribution: "source", declarations: {
      "packages/contracts/src/index.ts": [
        'import { createRequest } from "fastify";',
        "export const makePublicValue = () => createRequest();",
        "",
      ].join("\n"),
    } });
    writeTypesPackage(root, "fastify", [
      "export interface FastifyRequest { method: string }",
      "export function createRequest(): FastifyRequest;",
      "",
    ].join("\n"));

    const facts = collect([sourceEntry]);
    expect(facts.unknown.filter((item) => item.rule === "API-007")).toEqual([]);
    expect(facts.typeLeaks).toEqual(expect.arrayContaining([
      expect.objectContaining({ packageName: "fastify", path: sourceEntry.target }),
    ]));
    expect(facts.declarationEdges).toEqual(expect.arrayContaining([
      expect.objectContaining({ specifier: "fastify", path: sourceEntry.target, status: "resolved" }),
    ]));
    expect(facts.errors).toEqual([]);
  });

  it("follows inferred return types through private local aliases", () => {
    const sourceEntry = { ...entry, target: "packages/contracts/src/index.ts" };
    const { root, collect } = fixture({ distribution: "source", declarations: {
      [sourceEntry.target]: [
        'import type { FastifyInstance } from "fastify";',
        "type PrivateShape = { server: FastifyInstance };",
        "export function makePublicValue() { return null as unknown as PrivateShape; }",
        "",
      ].join("\n"),
    } });
    writeTypesPackage(root, "fastify", "export interface FastifyInstance { ready(): Promise<void> }\n");

    const facts = collect([sourceEntry]);
    expect(facts.typeLeaks).toEqual(expect.arrayContaining([
      expect.objectContaining({ packageName: "fastify", path: sourceEntry.target }),
    ]));
    expect(facts.declarationEdges).toEqual(expect.arrayContaining([
      expect.objectContaining({ specifier: "fastify", path: sourceEntry.target, status: "resolved" }),
    ]));
    expect(facts.unknown.filter((item) => item.rule === "API-007")).toEqual([]);
  });

  it("does not include implementation-only imports in inferred public signatures", () => {
    const sourceEntry = { ...entry, target: "packages/contracts/src/index.ts" };
    const { root, collect } = fixture({ distribution: "source", declarations: {
      [sourceEntry.target]: [
        'import { inspectRequest, readDefault } from "fastify";',
        "export function makePublicValue() { inspectRequest(); return { value: 1 }; }",
        "export const initialized = readDefault();",
        "export const makePublicArrow = () => readDefault();",
        "export function withDefault(value = readDefault()): number { return value; }",
        "",
      ].join("\n"),
    } });
    writeTypesPackage(root, "fastify", "export function inspectRequest(): void;\nexport function readDefault(): number;\n");

    const facts = collect([sourceEntry]);
    expect(facts.typeLeaks).toEqual([]);
    expect(facts.declarationEdges).toEqual([]);
    expect(facts.unknown.filter((item) => item.rule === "API-007")).toEqual([]);
  });

  it("keeps installed declaration dependencies attributed to the installed package", () => {
    const { root, collect } = fixture({ declarations: { [entryPath]: [
      'import type { ExternalOptions } from "@vendor/runtime";',
      "export interface Options { runtime: ExternalOptions }",
    ].join("\n") } });
    writeTypesPackage(root, "@vendor/runtime", [
      'import type { ExternalValue } from "external-types";',
      "export interface ExternalOptions { value: ExternalValue }",
    ].join("\n"));
    writeTypesPackage(root, "external-types", "export interface ExternalValue { name: string }\n");

    const facts = collect();
    expect(facts.declarationEdges).toEqual([expect.objectContaining({ packageName: "@vendor/runtime" })]);
    expect(facts.errors).toEqual([]);
  });

  it("accepts an explicit source signature without requiring an emitted declaration", () => {
    const sourceEntry = { ...entry, target: "packages/contracts/src/index.ts" };
    const { collect } = fixture({ distribution: "source", declarations: {
      "packages/contracts/src/index.ts": [
        "export interface PublicValue { input: string }",
        "export function makePublicValue(input: string): PublicValue { return { input }; }",
        "",
      ].join("\n"),
    } });

    const facts = collect([sourceEntry]);
    expect(facts.unknown.filter((item) => item.rule === "API-007")).toEqual([]);
    expect(facts.errors).toEqual([]);
  });

  it("marks a missing relative declaration re-export as unknown", () => {
    const { collect } = fixture({ declarations: { [entryPath]: 'export * from "./missing.js";\n' } });

    const facts = collect();
    expect(facts.unknown).toEqual(expect.arrayContaining([
      expect.objectContaining({ rule: "DEPS-016", workspaceId: "contracts", path: entryPath,
        reason: expect.stringMatching(/no available type target/i) }),
    ]));
    expect(facts.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "missing-type-dependency", field: entryPath }),
    ]));
  });

  it("resolves JSON assets referenced by emitted public declarations for every host", () => {
    const jsonEntry = { ...entry, target: "packages/contracts/dist/index.d.ts" };
    const { root, collect } = fixture({ declarations: {
      [jsonEntry.target]: [
        'import type Assets from "../assets/game-languages.json";',
        "export type Language = keyof typeof Assets;",
        "",
      ].join("\n"),
      "packages/contracts/assets/game-languages.json": JSON.stringify({ en: { name: "English" } }),
    } });

    const facts = collect([
      { ...jsonEntry, host: "browser", resolverHost: "browser" },
      { ...jsonEntry, host: "node", resolverHost: "node" },
    ]);

    expect(facts.errors).toEqual([]);
    expect(facts.unknown).toEqual([]);
    expect(facts.declarationEdges).toEqual(expect.arrayContaining([
      expect.objectContaining({ host: "browser", specifier: "../assets/game-languages.json", status: "resolved" }),
      expect.objectContaining({ host: "node", specifier: "../assets/game-languages.json", status: "resolved" }),
    ]));
    expect(fs.existsSync(path.join(root, "packages/contracts/assets/game-languages.json"))).toBe(true);
  });

  it("does not emit files while binding public declaration symbols", () => {
    const { root, collect } = fixture({ declarations: { [entryPath]: "export interface PublicValue { value: string }\n" } });
    const pathsBefore = fs.readdirSync(path.join(root, "packages/contracts/dist"));

    collect();

    expect(fs.readdirSync(path.join(root, "packages/contracts/dist"))).toEqual(pathsBefore);
    expect(pathsBefore).toEqual(["index.d.ts"]);
  });

  it("keeps a missing JSON declaration dependency unknown for both hosts", () => {
    const { collect } = fixture({ declarations: {
      [entryPath]: 'import type Assets from "../assets/missing.json"; export type Language = keyof typeof Assets;',
    } });
    const facts = collect([entry, { ...entry, host: "browser", resolverHost: "browser" }]);

    for (const host of ["node", "browser"]) {
      expect(facts.unknown).toContainEqual(expect.objectContaining({
        rule: "DEPS-016", host, path: entryPath, reason: expect.stringMatching(/no available type target/i),
      }));
    }
    expect(facts.errors).toContainEqual(expect.objectContaining({ code: "missing-type-dependency", field: entryPath }));
  });
});
