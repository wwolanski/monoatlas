/*
 * @scenario-id monoatlas-analyzer-providers-port-adapter-observation
 * @targets package:analyzer
 * @scenario observes declarations independently of controls, without executing user modules
 * @flow Create bounded repository fixtures → observe source facts → inspect recognized relations.
 * @expect The analyzer reports the verified result: observes declarations independently of controls, without executing user modules
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { PortAdapterGraph } from "#src/features/architecture/index.js";
import { materializeRepositoryConfig } from "@monoatlas/analyzer/architecture";
import { resolveRepositoryConfig } from "@monoatlas/analyzer/config";

import { explicitFixtureConfig } from "../../../../../tests/support/explicit-fixture-config.js";
import { observePortAdapterRelations } from "../../../src/features/repository/infrastructure/observation/port-adapter-observation.js";
import { createResolverContext } from "../../../src/features/repository/infrastructure/observation/resolver-context.js";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));
function fixture(extra = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-pa-observation-"));
  roots.push(root);
  const authored = explicitFixtureConfig({ paths: { source: "src", features: "src/features" }, architecture: { features: {
    orders: { extensions: { "ports-and-adapters": true } }, preview: { extensions: { "ports-and-adapters": false } },
  } }, ...extra });
  const resolved = resolveRepositoryConfig(materializeRepositoryConfig(authored), root);
  const config = { ...resolved, ignores: Array.isArray(resolved.tooling.ignores) ? resolved.tooling.ignores : [] };
  const put = (file: string, contents: string) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), contents);
  };
  return { root, config, put, resolverContext: createResolverContext() };
}

describe("port and adapter observation", () => {
  it("reports declarations independently of controls, without executing user modules", () => {
    const context = fixture();
    context.put("src/features/orders/application/ports/load.ts", "export type Load = () => string;");
    context.put("src/features/orders/infrastructure/adapters/memory.ts", "import type { Load } from '../../application/ports/load.js';\nexport const memory: Load = () => 'loaded';\nthrow new Error('Do not execute');");
    context.put("src/features/preview/infrastructure/storage/unrelated.ts", "this is not valid TypeScript (");
    const graph: Pick<PortAdapterGraph, "symbols" | "relations" | "boundaries" | "unknown"> & { status: string } = observePortAdapterRelations(context);
    expect(graph.status).toBe("observed");
    expect(graph.relations.some((relation) => relation.kind === "implementation")).toBe(true);
    expect(graph.symbols.some((symbol) => symbol.owner === "preview")).toBe(false);
    expect(JSON.parse(JSON.stringify(graph))).toEqual(graph);
  });

  it("does not follow symlinks and retains unknown when no code was observed", () => {
    const context = fixture();
    context.put("outside.ts", "throw new Error('not observed');");
    fs.mkdirSync(path.join(context.root, "src/features/orders"), { recursive: true });
    fs.symlinkSync(path.join(context.root, "outside.ts"), path.join(context.root, "src/features/orders/link.ts"));
    const graph: Pick<PortAdapterGraph, "symbols" | "relations" | "boundaries" | "unknown"> & { status: string } = observePortAdapterRelations(context);
    expect(graph.status).toBe("unknown");
    expect(graph.unknown).toEqual(expect.arrayContaining([expect.objectContaining({ code: "symlink-not-scanned" })]));
    expect(graph.symbols).toEqual([]);
  });

  it("retains not-run when application architecture has no active ports-and-adapters extension", () => {
    const context = fixture({ architecture: { extensions: { "ports-and-adapters": false } } });
    expect(observePortAdapterRelations(context)).toMatchObject({ status: "not-run", symbols: [], relations: [] });
  });

  it("keeps an opted-out preview not-run even when another feature is active", () => {
    const context = fixture();
    const source = "src/features/preview/infrastructure/storage/unrelated.ts";
    context.put(source, "this is not valid TypeScript (");
    const graph: Pick<PortAdapterGraph, "symbols" | "relations" | "boundaries" | "unknown"> & { status: string } = observePortAdapterRelations({ ...context, scopePath: "src/features/preview", files: [source] });
    expect(graph).toMatchObject({ status: "not-run", symbols: [], relations: [], unknown: [] });
    expect(graph.boundaries.every((boundary) => ["preview", "repository"].includes(boundary.owner))).toBe(true);
  });
});
