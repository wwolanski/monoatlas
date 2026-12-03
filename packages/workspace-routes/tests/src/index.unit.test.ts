import { expect, test } from "vitest";

import { resolveWorkspacePage } from "../../src/index.ts";

test("chooses the home page for each host and preserves the query string", () => {
  expect(resolveWorkspacePage("/", "structure")).toEqual({ kind: "redirect", url: "/structure", status: 302 });
  expect(resolveWorkspacePage("/?rule=TEST-001", "structure")).toEqual({ kind: "redirect", url: "/rules?rule=TEST-001", status: 302 });
  expect(resolveWorkspacePage("/?draft=1", "operations")).toEqual({ kind: "redirect", url: "/operations?draft=1", status: 302 });
});

test("serves canonical pages and redirects HTML paths and trailing slashes", () => {
  expect(resolveWorkspacePage("/rules?rule=TEST-001", "structure")).toEqual({ kind: "document", url: "/index.html?rule=TEST-001" });
  expect(resolveWorkspacePage("/index.html?rule=TEST-001", "operations")).toEqual({ kind: "redirect", url: "/rules?rule=TEST-001", status: 308 });
  expect(resolveWorkspacePage("/operations/", "operations")).toEqual({ kind: "redirect", url: "/operations", status: 308 });
});

test("leaves asset and API URLs to the host", () => {
  expect(resolveWorkspacePage("/assets/main.js", "structure")).toBeUndefined();
  expect(resolveWorkspacePage("/api/workspace", "operations")).toBeUndefined();
});
