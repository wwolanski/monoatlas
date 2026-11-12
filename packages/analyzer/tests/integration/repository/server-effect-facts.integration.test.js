/*
 * @scenario-id repoatlas-analyzer-repository-server-effect-facts
 * @targets package:analyzer
 * @scenario collects syntax-only Node I/O and environment facts through TS aliases and skips shadowed globals
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: collects syntax-only Node I/O and environment facts through TS aliases and skips shadowed globals
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { collectServerEffectFacts } from "@/infrastructure/repository/server-effect-facts.js";

const roots = [];

function repository() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-server-effects-"));
  roots.push(root);
  return root;
}

function write(root, relative, source) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, source);
  return filename;
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("collectServerEffectFacts", () => {
  it("collects syntax-only Node I/O and environment facts through TS aliases and skips shadowed globals", () => {
    const root = repository();
    write(root, "src/application/place-order.ts", `
      import { readFile as read } from "node:fs/promises";
      import { env } from "node:process";
      const http = require("http");
      export async function placeOrder() {
        await read("order.json");
        http.request({ host: "orders.local" });
        const port: string | undefined = process.env.PORT;
        return env.HOME ?? port;
      }
      function local(process: { env: { PORT: string } }) {
        return process.env.PORT;
      }
    `);

    const result = collectServerEffectFacts({ root, files: ["src/application/place-order.ts"] });
    expect(result.errors).toEqual([]);
    expect(result.unknown).toEqual([]);
    expect(result.effects.filter((effect) => effect.directIo || effect.processEnvironment)).toEqual([
      { path: "src/application/place-order.ts", line: 6, column: 15, api: "readFile", kind: "storage", directIo: true },
      { path: "src/application/place-order.ts", line: 7, column: 9, api: "request", kind: "network", directIo: true },
      { path: "src/application/place-order.ts", line: 8, column: 42, api: "process.env", kind: "environment", processEnvironment: true },
      { path: "src/application/place-order.ts", line: 9, column: 16, api: "process.env", kind: "environment", processEnvironment: true },
    ]);
  });

  it("returns parser and source read failures as explicit errors", () => {
    const root = repository();
    write(root, "src/broken.ts", "export const value: = 1;");
    const result = collectServerEffectFacts({ root, files: ["src/broken.ts", "src/missing.ts"] });
    expect(result.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ stage: "server-architecture", field: "src/broken.ts", message: expect.stringContaining("Could not parse source:") }),
      expect.objectContaining({ stage: "server-architecture", field: "src/missing.ts", message: expect.stringContaining("Could not read source file:") }),
    ]));
  });

  it("collects package dependency facts by imported symbol and does not spread sibling barrel exports", () => {
    const root = repository();
    write(root, "src/application/parse.ts", "export function parse(value: string) { return value; }");
    write(root, "src/application/barrel.ts", `
      export { parse } from "./parse.js";
      export { fastify } from "fastify";
    `);
    write(root, "src/application/handler.ts", `
      import { parse } from "./barrel.js";
      import type { FastifyRequest } from "fastify";
      export const handle = (request: FastifyRequest) => parse(request.url);
    `);

    const result = collectServerEffectFacts({
      root,
      files: ["src/application/handler.ts", "src/application/barrel.ts"],
      settings: { alias: "@", paths: { source: "src" } },
    });
    expect(result.errors).toEqual([]);
    expect(result.unknown).toEqual([]);
    const handlerPackages = result.effects.filter((effect) => effect.path.endsWith("handler.ts") && effect.dependencyPackage);
    expect(handlerPackages).toEqual([
      expect.objectContaining({
        path: "src/application/handler.ts",
        dependencyPackage: "fastify",
        dependencySpecifier: "fastify",
      }),
    ]);
    expect(result.effects.filter((effect) => effect.path.endsWith("handler.ts") && effect.dependencyPath)
      .map((effect) => effect.dependencyPath)).toEqual(["src/application/barrel.ts", "src/application/parse.ts"]);
    expect(result.effects.filter((effect) => effect.path.endsWith("barrel.ts") && effect.dependencyPackage)).toEqual([
      expect.objectContaining({
        dependencyPackage: "fastify",
        dependencySpecifier: "fastify",
        dependencyForm: "re-export",
      }),
    ]);
  });

  it("reports unresolved dynamic imports as unknown dependency facts", () => {
    const root = repository();
    write(root, "src/application/load.ts", "export const load = (name: string) => import(name);");

    const result = collectServerEffectFacts({ root, files: ["src/application/load.ts"] });
    expect(result.errors).toEqual([]);
    expect(result.unknown).toEqual([
      expect.objectContaining({ path: "src/application/load.ts", reason: "The dynamic import address is not a static string." }),
    ]);
  });
});
