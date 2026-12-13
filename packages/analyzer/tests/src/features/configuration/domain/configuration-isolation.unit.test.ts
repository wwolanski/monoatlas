import fs from "node:fs";

import { describe, expect, it, vi } from "vitest";

import { resolveRepositoryConfig } from "@monoatlas/analyzer/config";

import { explicitFixtureConfig } from "../../../../../../../tests/support/explicit-fixture-config.js";

describe("configuration interpretation", () => {
  it("resolves explicit values independently of repository state and CWD", () => {
    const authored: unknown = explicitFixtureConfig({
      paths: { source: "client/src", tsconfig: null },
      tools: { knip: { directory: "client" } },
    });
    const methods = ["existsSync", "statSync", "readFileSync", "readdirSync"] as const;
    const spies: { mockRestore(): void }[] = methods.map((method) =>
      vi.spyOn(fs, method).mockImplementation(() => { throw new Error("Unexpected filesystem discovery"); }));
    spies.push(vi.spyOn(process, "cwd").mockImplementation(() => { throw new Error("Unexpected CWD lookup"); }));
    try {
      expect(resolveRepositoryConfig(authored, "/repository")).toMatchObject({
        root: "/repository", tooling: { paths: { source: "client/src" }, tools: { knip: { directory: "client" } } },
      });
      expect(resolveRepositoryConfig(authored, "/another-repository")).toMatchObject({
        root: "/another-repository", tooling: { paths: { source: "client/src" }, tools: { knip: { directory: "client" } } },
      });
      expect(authored).toMatchObject({ tooling: { paths: { source: "client/src" } } });
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});
