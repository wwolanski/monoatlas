/*
 * @scenario-id monoatlas-analyzer-response-port-types
 * @targets package:analyzer
 * @scenario observes Response alongside explicit port declarations
 * @flow Compare DOM and non-DOM projects, then resolve local and imported names.
 * @expect An unrecognized global remains unknown and explicit port names retain precedence.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import ts from "typescript";
import { afterEach, expect, it } from "vitest";

import { collectPortAdapterFacts } from "#src/features/repository/composition/operations/typescript.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

it.each([true, false])("keeps Response uncertain with DOM library enabled: %s", (dom) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-response-types-"));
  roots.push(root);
  const write = (file: string, source: string) => {
    const absolute = path.join(root, file);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, source);
    return absolute;
  };
  const base = "src/features/storage";
  const port = write(`${base}/application/ports/store.ts`, `
    export interface Store { read(): string }
    export interface Response { send(): string }
  `);
  const global = write(`${base}/infrastructure/adapters/global.ts`, `
    import type { Store } from "../../application/ports/store.js";
    export function store(response: Response): Store { throw new Error(); }
    export function response(): Promise<Response> { throw new Error(); }
  `);
  const local = write(`${base}/infrastructure/adapters/local.ts`, `
    interface Response { data: string }
    export function localResponse(): Response { throw new Error(); }
  `);
  const imported = write(`${base}/infrastructure/adapters/imported.ts`, `
    import type { Response } from "../../application/ports/store.js";
    export function importedResponse(): Response { throw new Error(); }
  `);
  const configFile = write("tsconfig.json", JSON.stringify({ compilerOptions: { noEmit: true, strict: true, types: [],
    lib: dom ? ["ES2022", "DOM"] : ["ES2022"] }, include: ["src"] }));
  const config = ts.readConfigFile(configFile, (fileName) => ts.sys.readFile(fileName));
  const project = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
  expect(project.errors).toEqual([]);
  const diagnostics = ts.getPreEmitDiagnostics(ts.createProgram(project.fileNames, project.options));
  expect(diagnostics.some((diagnostic) => diagnostic.code === 2304 &&
    ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n").includes("Response"))).toBe(!dom);
  const graph = collectPortAdapterFacts({ root, settings: { root, alias: "@", paths: { source: "src", features: "src/features" } },
    references: [{ nodes: [
      { nodeId: "feature.application", owner: "storage", path: `${base}/application`, role: "application", kind: "directory" },
      { nodeId: "feature.ports-dir", owner: "storage", path: `${base}/application/ports`, role: "application", kind: "directory" },
      { nodeId: "feature.infrastructure", owner: "storage", path: `${base}/infrastructure`, role: "infrastructure", kind: "directory" },
      { nodeId: "feature.adapters-dir", owner: "storage", path: `${base}/infrastructure/adapters`, role: "infrastructure", kind: "directory" },
    ] }], files: [port, global, local, imported] });
  const point = (name: string) => graph.adapterPoints.find((item) => item.name === name);
  expect(point("store")).toMatchObject({ status: "declared", ports: [expect.stringContaining("#Store")] });
  expect(point("response")).toMatchObject({ status: "unknown", reason: "unresolved-type:Response" });
  expect(point("localResponse")).toMatchObject({ status: "invalid", ports: [] });
  expect(point("importedResponse")).toMatchObject({ status: "declared", ports: [expect.stringContaining("#Response")] });
});
