/*
 * @scenario-id repoatlas-analyzer-providers-port-adapter-observation
 * @targets package:analyzer
 * @scenario reports declarations independently of controls, without executing user modules
 * @flow Create bounded repository fixtures → run the provider adapter → inspect facts, results, and evidence.
 * @expect The analyzer reports the verified result: reports declarations independently of controls, without executing user modules
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { materializeRepositoryConfig } from "@repoatlas/analyzer/architecture";
import { resolveRepositoryConfig } from "@repoatlas/analyzer/config";
import { observePortAdapterRelations, runPortAdapterObservationStage } from "../../../src/infrastructure/repository/port-adapter-observation.js";
import { createResolverContext } from "../../../src/infrastructure/repository/resolver-context.js";
import { explicitFixtureConfig } from "../../support/explicit-fixture-config.js";

const roots = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));
function fixture(extra = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-pa-observation-"));
  roots.push(root);
  const authored = explicitFixtureConfig({ paths: { source: "src", features: "src/features" }, architecture: { features: {
    orders: { extensions: { "ports-and-adapters": true } }, preview: { extensions: { "ports-and-adapters": false } },
  } }, ...extra });
  const resolved = resolveRepositoryConfig(materializeRepositoryConfig(authored), root);
  const config = resolved;
  const put = (file, contents) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), contents);
  };
  return { root, config, put, resolverContext: createResolverContext() };
}

describe("port and adapter observation stage", () => {
  it("reports declarations independently of controls, without executing user modules", () => {
    const context = fixture();
    context.put("src/features/orders/application/ports/load.ts", "export type Load = () => string;");
    context.put("src/features/orders/infrastructure/adapters/memory.ts", "import type { Load } from '../../application/ports/load.js';\nexport const memory: Load = () => 'loaded';\nthrow new Error('Do not execute');");
    context.put("src/features/preview/infrastructure/storage/unrelated.ts", "this is not valid TypeScript (");
    const graph = observePortAdapterRelations(context);
    expect(graph.status).toBe("observed");
    expect(graph.relations.some((relation) => relation.kind === "implementation")).toBe(true);
    expect(graph.symbols.some((symbol) => symbol.owner === "preview")).toBe(false);
    expect(JSON.parse(JSON.stringify(graph))).toEqual(graph);
  });

  it("reports parser failure as an execution error rather than a rule violation", () => {
    const context = fixture();
    context.put("src/features/orders/infrastructure/adapters/broken.ts", "export function broken( {");
    const result = runPortAdapterObservationStage(context);
    expect(result.diagnostics).toEqual([]);
    expect(result.errors).toEqual([expect.objectContaining({ stage: "port-adapter-relations" })]);
    expect(result.portsAndAdapters.status).toBe("error");
    expect(result.execution).toEqual([]);
  });

  it("does not follow symlinks and retains unknown when no code was observed", () => {
    const context = fixture();
    context.put("outside.ts", "throw new Error('not observed');");
    fs.mkdirSync(path.join(context.root, "src/features/orders"), { recursive: true });
    fs.symlinkSync(path.join(context.root, "outside.ts"), path.join(context.root, "src/features/orders/link.ts"));
    const graph = observePortAdapterRelations(context);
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
    const graph = observePortAdapterRelations({ ...context, scopePath: "src/features/preview", files: [source] });
    expect(graph).toMatchObject({ status: "not-run", symbols: [], relations: [], unknown: [] });
    expect(graph.boundaries.every((boundary) => ["preview", "repository"].includes(boundary.owner))).toBe(true);
  });
});
