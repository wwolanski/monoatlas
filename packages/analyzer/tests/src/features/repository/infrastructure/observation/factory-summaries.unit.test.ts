import ts from "typescript";
import { describe, expect, it } from "vitest";

import { factorySummaries } from "#src/features/repository/infrastructure/observation/factory-summaries.js";

function summarize(source: string) {
  return factorySummaries(ts.createSourceFile("factories.ts", source, ts.ScriptTarget.Latest, true));
}

describe("factorySummaries", () => {
  it("recognizes direct, projected, and locally aliased returned parameters", () => {
    expect(summarize(`
      export function identity<T>(value: T) { return value; }
      export const project = (adapter: Adapter) => ({ load: adapter.load });
      export { local as exposed };
      function local(value: unknown) { const result = value; return result; }
    `)).toEqual([
      { exported: "identity", line: 2, parameter: 0 },
      // A projected member may also be plain data. Only its origin is proven.
      { exported: "project", line: 3, parameter: 0 },
      { exported: "exposed", line: 4, parameter: 0 },
    ]);
  });

  it("tracks the exported name of a default factory", () => {
    expect(summarize("export default function identity<T>(value: T) { return value; }")).toEqual([
      { exported: "default", line: 1, parameter: 0 },
    ]);
  });

  it("recognizes object, instance, and callable creation", () => {
    expect(summarize(`
      export function create() { return { run() {} }; }
      export const freeze = () => Object.freeze({ run() {} });
      export function construct() { return new Adapter(); }
      export function closure() { return () => 1; }
      export class AdapterFactory {}
    `)).toMatchObject([
      { exported: "create", creates: true },
      { exported: "freeze", creates: true },
      { exported: "construct", creates: true },
      { exported: "closure", creates: true },
      { exported: "AdapterFactory", creates: true },
    ]);
  });

  it("preserves typed port identity while excluding callable port delegation", () => {
    expect(summarize(`
      export const identity = (loader: FontLoaderPort) => loader;
      export const load = (loader: FontLoaderPort) => loader.load();
    `)).toEqual([
      { exported: "identity", line: 2, parameter: 0 },
      { exported: "load", line: 3 },
    ]);
  });

  it("reports exported declarations and ignores non-factory return transforms", () => {
    expect(summarize(`export function calculate(value: number) { return value + 1; } export { external };`)).toEqual([
      { exported: "calculate", line: 1 },
    ]);
  });

  it("does not infer identity through shadowed parameters or mutable aliases", () => {
    expect(summarize(`
      export function shadow(input: unknown) { { const input = {}; return input; } }
      export function mutable(input: unknown) { let result = input; result = {}; return result; }
    `)).toEqual([
      { exported: "shadow", line: 2 },
      { exported: "mutable", line: 3 },
    ]);
  });
});
