import { describe, expect, it } from "vitest";

import { isRecord, jsonView, outputBytes } from "#cli/presentation/json-view.js";

function view(value: unknown, options: Parameters<typeof jsonView>[1] = {}) {
  const output: unknown = JSON.parse(jsonView(value, options, "report"));
  if (!isRecord(output)) throw new Error("Expected an object view");
  return output;
}

describe("bounded JSON views", () => {
  it("preserves small documents and identifies large collections by pointer", () => {
    expect(view({ status: "ready" })).toEqual({ status: "ready" });
    const rows = Array.from({ length: 300 }, (_, index) => ({ index, summary: "x".repeat(90) }));
    expect(view({ rows }).fields).toEqual([{ pointer: "/rows", type: "array", count: 300 }]);
    const page = view({ rows }, { select: "/rows", offset: 250, limit: 50 });
    expect(page.value).toEqual(rows.slice(250));
    expect(page.nextOffset).toBeNull();
  });

  it("returns the next unread offset when the byte budget fills early", () => {
    const source = Array.from({ length: 20 }, (_, id) => ({ id, name: "語".repeat(900) }));
    const page = view(source, { limit: 20 });
    if (typeof page.nextOffset !== "number") throw new Error("Expected a numeric page cursor");
    expect(page.nextOffset).toBeGreaterThan(0);
    expect(page.nextOffset).toBeLessThan(20);
    expect(page.value).toEqual(source.slice(0, page.nextOffset));
    expect(view(source, { offset: page.nextOffset, limit: 1 }).value).toEqual([source[page.nextOffset]]);
  });

  it("points into a large item and resolves escaped keys plus actual own properties", () => {
    const source = { ["__proto__"]: { "a/b": [{ "~text": "z".repeat(30000) }] } };
    const pointer = "/__proto__/a~1b";
    expect(view(source, { select: pointer }).value).toEqual([{ pointer: pointer + "/0", type: "object", count: 1 }]);
    expect(view(source, { select: pointer + "/0/~0text", offset: 29998, limit: 4 }).value).toBe("zz");
    expect(() => view(source, { select: "/constructor" })).toThrow(/Unknown JSON pointer/);
    expect(() => view(source, { select: pointer + "/length" })).toThrow(/Unknown JSON pointer/);
  });

  it("honors explicit scalar string limits and handles out-of-range offsets", () => {
    expect(view("ab".repeat(10), { select: "" }).value).toBe("ab".repeat(10));
    expect(view("ab".repeat(10), { select: "", limit: 12 }).value).toBe("ab".repeat(6));
    expect(view([], { offset: Number.MAX_SAFE_INTEGER })).toMatchObject({ value: [], nextOffset: null, total: 0 });
  });

  it("bounds output for huge property names, long selected pointers and deep external documents", () => {
    const key = "界".repeat(12500);
    const source = { [key]: true, next: 1 };
    for (const options of [{}, { select: "" }, { select: "/" + key }]) {
      expect(Buffer.byteLength(jsonView(source, options, "report"))).toBeLessThanOrEqual(outputBytes);
    }
    expect(view(source, { select: "" }).nextOffset).toBe(1);
    let deep: unknown = "leaf";
    for (let depth = 0; depth < 9000; depth += 1) deep = { n: deep };
    expect(view(deep).fields).toEqual([{ pointer: "/n", type: "object", count: 1 }]);
    expect(view(deep, { select: "/n" })).toHaveProperty("value.n.pointer", "/n/n");
  });
});
